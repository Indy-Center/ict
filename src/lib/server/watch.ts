import type { OnlineController, SessionContext } from '@indy-center/identity';
import {
	buildCoverage,
	coveredAirports,
	isRamp,
	levelOf,
	routingSupport,
	staffedBelow,
	type Staffing
} from '$lib/routing/coverage';
import { nauticalMiles } from '$lib/routing/crossing';
import { flightId, rowKey } from '$lib/routing/identity';
import type {
	ListedFlight,
	Lists,
	RuledLists,
	Seat,
	Universe,
	ValidFlight,
	Watch,
	WatchedFlight
} from '$lib/routing/listed';
import { otherRoutes } from '$lib/routing/others';
import { namesToLookUp, type NavIndex } from '$lib/routing/path';
import { routeTokens } from '$lib/routing/route-text';
import { applyingRoute, criteriaOf } from '$lib/routing/settle';
import {
	coordinationOf,
	gather,
	ifrFlight,
	settleFlight,
	triesAdrs
} from '$lib/routing/settle-flight';
import { applyChoice, hasFiled, openFlights, type OpenFlights } from './choices';
import { database } from './db';
import { leftoverPrefiles } from './leftover';
import {
	isUnread,
	lookUpFixes,
	navigation,
	readAirports,
	routeData,
	type CmsEnv,
	type RouteData,
	type ServedAirport
} from './routes-api';
import { sweatboxFeed } from './sweatbox';
import { readFeed, type FeedFlight, type FeedIndex } from './vatsim';
import { readCenter, readControllers } from './vnas';

/** Faster than this on the ground means the flight is moving: it's past clearance. */
export const TAXI_SPEED = 50;

/**
 * A connected flight further than this from its departure airport, in nautical miles, isn't a
 * departure (the user, 2026-12-28): it has landed somewhere and is still connected.
 */
const AT_AIRPORT = 5;

/** For a member with no airports to watch. */
const NOTHING = { flights: [], valid: [], cdrFile: { uploadedAt: null } };

/**
 * What a controller is working, null when they aren't on a position. An observer's is the
 * position they opened to observe, which vNAS lists as theirs but not active.
 */
export function staffing(active: OnlineController | null | undefined): Staffing | null {
	if (!active) return null;
	const working = active.positions.filter((p) => p.isActive);
	const signedOn = active.positions.find((p) => p.positionId === active.primaryPositionId);
	const main = signedOn ?? working[0];
	if (!main) return null;
	const primary = toWorked(main);
	const positions = working.length ? working.map(toWorked) : [primary];
	return { level: levelOf(primary), primary, positions };
}

function toWorked(position: OnlineController['positions'][number]) {
	return {
		facilityId: position.facilityId,
		callsign: position.callsign ?? position.defaultCallsign ?? ''
	};
}

/**
 * The universe the member is in, and their entry there. Live wins; only a member who isn't on it
 * is looked for on the sweatboxes, by CID. A feed that can't say counts as them not being on it.
 *
 * A lesson's simulated controllers are in a sweatbox's feed with the CID of the member who
 * started it, so one CID can have many entries there (seen 2026-12-28: nine beside the member's
 * own). Whoever runs a lesson controls every one of them, so they are on the highest position
 * signed on with their CID, simulated ones included (the user, 2026-12-28); between two of one
 * level, their own login, and of those an instructor's. They are an instructor when a login of
 * their own is: a simulated controller's role is never read.
 */
async function findMember(
	fetcher: typeof fetch,
	session: SessionContext | null,
	now: Date,
	feedKey?: string
): Promise<{ universe: Universe; self: OnlineController } | null> {
	if (!session) return null;
	if (session.activeSession) return { universe: 'live', self: session.activeSession };
	for (const universe of ['sweatbox1', 'sweatbox2'] as const) {
		try {
			const online = await readControllers(fetcher, universe, now, feedKey);
			const mine = online.filter((c) => String(c.vatsimData.cid) === String(session.user.cid));
			const [highest] = mine.map((c) => ({ c, place: place(c) })).sort((a, b) => b.place - a.place);
			if (!highest) continue;
			const teaching = mine.some((c) => !simulated(c) && c.role === 'Instructor');
			const role = teaching ? 'Instructor' : simulated(highest.c) ? 'Controller' : highest.c.role;
			return { universe, self: { ...highest.c, role } };
		} catch (error) {
			console.error('Sweatbox controllers unavailable', error);
		}
	}
	return null;
}

/**
 * A controller ATCTrainer signed on for a lesson, which says so in its controller info (read from
 * Sweatbox 1's feed, 2026-12-28). It carries the CID of the member who started the lesson, and
 * counts as staffing like anyone else (the user, 2026-12-28).
 */
const simulated = (c: OnlineController) =>
	/created by ATCTrainer/i.test(c.vatsimData.controllerInfo ?? '');

const HEIGHT = { center: 3, tracon: 2, cab: 1 };

/** Where an entry stands among one CID's: by level, then the member's own, then an instructor's. */
function place(c: OnlineController): number {
	const level = staffing(c)?.level;
	const own = simulated(c) ? 0 : c.role === 'Instructor' ? 2 : 1;
	return (level ? HEIGHT[level] : 0) * 10 + own;
}

/** Who of these is controlling in this center. An observer isn't, nor is anyone inactive. */
export function controlling(online: OnlineController[], artccId: string): Staffing[] {
	return online
		.filter((c) => c.artccId === artccId && c.isActive && !c.isObserver)
		.map(staffing)
		.filter((s) => s !== null);
}

/**
 * Everyone else controlling in the member's center, in their universe, the controllers their own
 * lesson simulates included. Nobody when vNAS can't say: a flight listed for two controllers is
 * better than one listed for neither.
 */
async function othersOnline(
	fetcher: typeof fetch,
	universe: Universe,
	self: OnlineController,
	now: Date,
	feedKey?: string
): Promise<Staffing[]> {
	try {
		const online = await readControllers(fetcher, universe, now, feedKey);
		return controlling(
			online.filter(
				(c) => String(c.vatsimData.cid) !== String(self.vatsimData.cid) || simulated(c)
			),
			self.artccId
		);
	} catch (error) {
		console.error('vNAS controllers unavailable', error);
		return [];
	}
}

/** What flights are settled from. */
export type Routing = {
	data: RouteData;
	/**
	 * For an ADR's transition fix inside a filed airway or procedure. Empty when it can't be read:
	 * ADRs then match only by a fix the route names.
	 */
	nav: NavIndex;
	/** Adds the fixes of these names to `nav`, and gives those that couldn't be asked for. */
	lookUp: (names: string[]) => Promise<ReadonlySet<string>>;
	/** Every airport the CMS serves: what code flights use for it, and which center owns it. */
	airports: ServedAirport[];
	/**
	 * True when the ADRs, the CDRs or the navigation data couldn't be read, and flights are settled
	 * without them: the page goes on, and the shared record skips its minute.
	 */
	partial?: boolean;
};

/** Reads it all. Throws when the routes, the classes, the criteria or the airports can't be read. */
export async function readRouting(
	fetcher: typeof fetch,
	env: CmsEnv | undefined
): Promise<Routing> {
	const asked = readAirports(fetcher, env);
	const routes = routeData(fetcher, env);
	const [data, airports, nav] = await Promise.all([
		routes,
		asked,
		// A fresh read asks for the fixes the routes name, so it's given this read of them.
		navigation(fetcher, env, asked, () => routes)
	]);
	const lookUp = (names: string[]) => lookUpFixes(fetcher, env, nav, names);
	const partial = data.partial || isUnread(nav);
	return { data, nav, lookUp, airports, ...(partial ? { partial } : {}) };
}

/** A flight that belongs on one of the lists; null for any other. */
function considered(
	entry: FeedFlight,
	airports: Set<string>,
	{ nav }: Routing,
	leftover: ReadonlySet<string>
) {
	if (entry.groundspeed === null && leftover.has(entry.callsign)) return null;
	const plan = entry.plan;
	if (!plan) return null;
	const { departure, arrival } = flightId(entry.callsign, plan);
	if (!airports.has(departure)) return null;
	if (entry.groundspeed !== null && entry.groundspeed > TAXI_SPEED) return null;
	// Only where both positions are known: a prefile has none, and it is listed without one.
	const airport = nav.airports.get(departure);
	if (entry.position && airport && nauticalMiles(entry.position, airport) > AT_AIRPORT) return null;
	const flight = ifrFlight(entry.callsign, plan);
	return flight && { plan, departure, arrival, flight };
}

/** A flight whose far fixes can't be read is held back until it has been in the feed this long. */
const HELD_BACK_FOR = 60 * 1000;

/**
 * When this Worker first saw each flight now in each universe's feed. In memory only, so each
 * instance keeps its own and starts again when it does.
 */
const firstSeen = new Map<Universe, Map<string, number>>();

/** A feed's flight, as `firstSeen` keeps it: one with no plan is its callsign alone. */
const flightKey = ({ callsign, plan }: FeedFlight) =>
	plan ? rowKey(flightId(callsign, plan)) : callsign;

/**
 * `settleDepartures` for a universe's whole feed, once the CMS has been asked for the fixes not yet
 * held that ADRs are matched with (ict 0027), for every flight considered, all in one lookup: ADRs
 * are among the other routes of a flight they aren't tried for too. A flight ADRs are tried for
 * that names one the lookup couldn't read is in neither list, so it's never listed as valid and
 * then turned into a reroute; but only until it has been in the feed for a minute, when it is
 * settled from the fixes held. `/routing` and the shared record both settle through this, the record without `open`.
 */
export function settleWithFarFixes(
	universe: Universe,
	feed: Iterable<FeedFlight>,
	airports: Set<string>,
	routing: Routing,
	now: Date,
	leftover: ReadonlySet<string>
): Promise<RuledLists>;
export function settleWithFarFixes(
	universe: Universe,
	feed: Iterable<FeedFlight>,
	airports: Set<string>,
	routing: Routing,
	now: Date,
	leftover: ReadonlySet<string>,
	open: OpenFlights
): Promise<Lists>;
export async function settleWithFarFixes(
	universe: Universe,
	feed: Iterable<FeedFlight>,
	airports: Set<string>,
	routing: Routing,
	now: Date,
	leftover: ReadonlySet<string>,
	open?: OpenFlights
): Promise<Lists> {
	const entries = [...feed];
	const before = firstSeen.get(universe);
	// This call's own, since another can replace the universe's during the lookup.
	const seenAt = new Map(
		entries.map(flightKey).map((key) => [key, before?.get(key) ?? now.getTime()])
	);
	firstSeen.set(universe, seenAt);

	const { nav } = routing;
	const known = { ...routing.data, nav };
	const asking = entries.flatMap((entry) => {
		const found = considered(entry, airports, routing, leftover);
		if (!found) return [];
		const { filedRoute, departure, arrival } = found.flight;
		const tokens = routeTokens(filedRoute, departure, arrival);
		const names = namesToLookUp(tokens, nav);
		// A name the route files is asked for though it's held near, but isn't waited for. One an
		// airway or a procedure passes is asked for only when that very fix isn't held.
		const far = names.filter((name) => !tokens.includes(name) || !nav.named.has(name));
		return [{ entry, names, far, tried: triesAdrs(found.flight, known, now) }];
	});
	const failed = await routing.lookUp(asking.flatMap(({ names }) => names));
	// With no ADRs or no navigation data read, nothing is asked for and so nothing fails: every
	// flight ADRs are tried for waits its minute then too (the user, 2026-12-28).
	const waiting = new Set(
		asking
			.filter(({ tried }) => tried)
			.filter(({ far }) => routing.partial || far.some((name) => failed.has(name)))
			.map(({ entry }) => entry)
			.filter((entry) => now.getTime() - seenAt.get(flightKey(entry))! < HELD_BACK_FOR)
	);
	const ready = entries.filter((entry) => !waiting.has(entry));
	return open
		? settleDepartures(ready, airports, routing, now, leftover, open)
		: settleDepartures(ready, airports, routing, now, leftover);
}

/**
 * The IFR departures on the ground at these airports, each settled into one of the two lists, by
 * callsign. The only place flights are settled: whoever is asking, and whichever universe the
 * flights are from. A prefile in `leftover` (`leftoverPrefiles`) is in neither. `open` is that
 * universe's open rows, whose choices are applied; without it the lists are what the rules alone
 * say. It matches from the fixes held: for a list, call `settleWithFarFixes`.
 */
export function settleDepartures(
	entries: Iterable<FeedFlight>,
	airports: Set<string>,
	routing: Routing,
	now: Date,
	leftover: ReadonlySet<string>
): RuledLists;
export function settleDepartures(
	entries: Iterable<FeedFlight>,
	airports: Set<string>,
	routing: Routing,
	now: Date,
	leftover: ReadonlySet<string>,
	open: OpenFlights
): Lists;
export function settleDepartures(
	entries: Iterable<FeedFlight>,
	airports: Set<string>,
	routing: Routing,
	now: Date,
	leftover: ReadonlySet<string>,
	open?: OpenFlights
): Lists {
	const { data, nav } = routing;
	const known = { ...data, nav };
	const flights: WatchedFlight[] = [];
	const valid: ValidFlight[] = [];
	for (const entry of entries) {
		const found = considered(entry, airports, routing, leftover);
		if (!found) continue;
		const { plan, departure, arrival, flight } = found;

		const base = {
			callsign: entry.callsign,
			departure,
			arrival,
			aircraftType: plan.aircraft_short?.toUpperCase() ?? '',
			filedRoute: plan.route.trim(),
			status: entry.groundspeed === null ? ('prefile' as const) : ('ground' as const)
		};

		const settled = settleFlight(flight, known, now);
		const { adrs, ruled, adrsTried, unchecked } = settled;
		const row = open?.get(rowKey(base));
		const { settlement, choice } = applyChoice(ruled, row, base.filedRoute, (route) =>
			hasFiled(flight, route, routing)
		);
		// By what the rules say, whatever was chosen since.
		const coordinate = coordinationOf(flight, known, now, settled);
		// What the row gives already: the routes to give, on a flight that needs one.
		const given =
			settlement.kind === 'issue' ? [settlement.route, ...(settlement.alternatives ?? [])] : [];
		const shown = given.flatMap((route) => route?.text ?? []);
		const filed = settlement.filed ? [settlement.filed.text] : [];
		const all = otherRoutes(flight, known, now, filed, coordinate);
		const applying = applyingRoute(settlement);
		// A controller can assign any route the row offers, not only those it was settled among.
		const among =
			choice?.kind === 'assigned'
				? gather(flight, known, now, { anyAltitude: true, everyAdr: true }).candidates
				: settled.candidates;
		const criteria = applying && criteriaOf(flight, applying, among);
		// The row says nothing of a silent ADR (the user, 2026-12-27), so nor of what one names.
		const silent =
			settlement.kind === 'valid' && settlement.reason === 'accepted' && applying?.source === 'adr';
		const assumed = silent ? [] : (criteria ?? []).filter(({ state }) => state === 'unsure');
		const listed = {
			...base,
			aircraftType: flight.aircraftType,
			altitude: flight.altitude,
			assumedCriteria: assumed.map(({ facility, id }) => ({ facility, id })),
			// For the shared record, which settles without `open`; the page isn't sent it.
			...(open ? {} : { criteria }),
			others: all.filter(({ text }) => !shown.includes(text)),
			adrTried: adrsTried && data.adrs.some((adr) => adr.airports.includes(departure)),
			unchecked,
			...(choice ? { choice } : {}),
			...(row ? { choiceAt: row.choiceAt?.toISOString() ?? null } : {})
		};
		if (settlement.kind === 'valid') {
			// One the plan allowed would have been given, or accepted if silent.
			const ruledOut = settlement.reason === 'no-route' && adrs.length > 0;
			valid.push({ ...listed, settlement, ...(ruledOut ? { adrsRuledOut: true } : {}) });
			continue;
		}
		const { alternatives, ...issue } = settlement;
		if (choice?.kind === 'assigned') {
			// The coordination is confirmed by now; an altitude to request is still to do.
			const steps = all.find(({ text }) => text === issue.route?.text)?.notes ?? [];
			const notes = [issue.note, ...steps];
			issue.note = notes.filter(Boolean).join(' ') || null;
		}
		flights.push({
			...listed,
			settlement: {
				...issue,
				...(alternatives && {
					alternatives: alternatives.map((route) => ({
						...route,
						needsCoordination: coordinate({ ...route, needsCoordination: false })
					}))
				})
			},
			...(choice?.kind === 'returned' ? { returned: true } : {}),
			...(choice?.kind === 'assigned' && ruled.kind === 'valid' ? { validAsFiled: true } : {}),
			...(choice?.kind === 'assigned' && ruled.kind === 'issue' && ruled.issue === 'coordinate'
				? { cdrToCoordinate: true }
				: {})
		});
	}

	const byCallsign = (a: ListedFlight, b: ListedFlight) =>
		a.callsign < b.callsign ? -1 : a.callsign > b.callsign ? 1 : 0;
	return { flights: flights.sort(byCallsign), valid: valid.sort(byCallsign) };
}

type WatchEnv = CmsEnv & { DB?: D1Database };

/** What an action needs of the member besides their lists. */
export type Watcher = {
	universe: Universe;
	/** The callsign they are working or observing, null for none. */
	callsign: string | null;
	/** They are observing it: their page marks no flight as listed, and they make no choice. */
	observer: boolean;
	/** Their universe's flights, by callsign. */
	feed: FeedIndex;
	/** The departure airports their lists are made from. */
	watched: ReadonlySet<string>;
	/** The center that owns an airport, null for none. */
	centerOf: (airport: string) => string | null;
	/** Its open rows. */
	open: OpenFlights;
	/** As the rules alone settle them, flights held back for a far fix included. */
	ruled: () => RuledLists;
};

type Recorded = { leftover: ReadonlySet<string>; open: OpenFlights };

/**
 * What the page needs of the shared record: `leftoverPrefiles`, and the universe's open rows. None
 * of either when it can't be read: a flight listed again, though it was flown or a controller dealt
 * with it, is better than no list.
 */
async function readRecord(
	d1: D1Database | undefined,
	universe: Universe,
	feed: FeedIndex,
	airports: Set<string>,
	now: Date
): Promise<Recorded> {
	const none = { leftover: new Set<string>(), open: new Map() };
	if (!d1) return none;
	try {
		const [leftover, open] = await Promise.all([
			leftoverPrefiles(d1, feed.values(), airports, now),
			openFlights(database(d1), universe)
		]);
		return { leftover, open };
	} catch (error) {
		console.error('Shared record unavailable: no prefile held back, no choice applied', error);
		return none;
	}
}

/**
 * IFR departures on the ground at those of the member's airports where routing is supported
 * (`routingSupport`): those that need a reroute or a CDR coordinated, and those that need nothing.
 * Throws when the flights, the routes, the airports or vNAS's record of the member's center can't
 * be read.
 */
export async function watch(...args: Parameters<typeof watchAs>): Promise<Watch> {
	return (await watchAs(...args)).watch;
}

/** The same, with who is watching: null for a member with no lists. */
export async function watchAs(
	fetcher: typeof fetch,
	env: WatchEnv | undefined,
	session: SessionContext | null,
	now: Date,
	feedKey?: string
): Promise<{ watch: Watch; watcher: Watcher | null }> {
	const nothing = (scope: Watch['scope']) => ({ watch: { scope, ...NOTHING }, watcher: null });
	const member = await findMember(fetcher, session, now, feedKey);
	const worked = staffing(member?.self);
	if (!member || !worked) return nothing({ kind: 'offline' });
	const { universe, self } = member;
	const instructor = self.role === 'Instructor';
	// An instructor is never held to looking on: they file a sweatbox's flights.
	const seat: Seat = { universe, instructor, observer: !!self.isObserver && !instructor };
	if (isRamp(worked.primary)) {
		return nothing({ kind: 'unused', callsign: worked.primary.callsign });
	}
	const [feed, routing, center, online] = await Promise.all([
		// The one place it's decided: VATSIM's flights are the live network's, and a sweatbox has its own.
		universe === 'live' ? readFeed(fetcher, feedKey) : sweatboxFeed(env?.DB, universe),
		readRouting(fetcher, env),
		readCenter(fetcher, self.artccId, feedKey),
		othersOnline(fetcher, universe, self, now, feedKey)
	]);
	const coverage = buildCoverage(center, routing.airports);
	const { level, positions } = worked;
	const covered = coveredAirports(positions, coverage);
	const below = staffedBelow(level, online, coverage);
	const theirs = [...(level && covered ? covered : coverage.all)];
	const { centerOf, isSupported } = routingSupport(routing.airports, routing.data);
	const watched = new Set(theirs.filter(isSupported));
	const without = theirs.filter((airport) => !isSupported(airport)).map(centerOf);
	const unloaded = [...new Set(without.filter((center) => center !== null))].sort();
	if (watched.size === 0) {
		return nothing({ kind: 'unloaded', centers: unloaded.length ? unloaded : [self.artccId] });
	}
	const staffed = [...below].filter((airport) => watched.has(airport)).sort();
	const { leftover, open } = await readRecord(env?.DB, universe, feed, watched, now);
	const flights = feed.values();
	const lists = await settleWithFarFixes(universe, flights, watched, routing, now, leftover, open);

	return {
		watch: { scope: scopeOf(), ...lists, cdrFile: routing.data.cdrFile },
		watcher: {
			universe,
			callsign: worked.primary.callsign || null,
			observer: seat.observer,
			feed,
			watched,
			centerOf,
			open,
			ruled: () => settleDepartures(feed.values(), watched, routing, now, leftover)
		}
	};

	function scopeOf(): Watch['scope'] {
		const airports = [...watched].sort();
		const listing = { ...seat, ...(unloaded.length ? { unloaded } : {}) };
		if (!level) return { kind: 'pick', ...listing, airports };
		if (level === 'center' || !covered) return { kind: 'all', ...listing, staffed };
		const callsigns = positions.map((p) => p.callsign).filter(Boolean);
		return { kind: 'session', ...listing, level, callsigns, airports, staffed };
	}
}
