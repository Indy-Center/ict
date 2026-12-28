import type { OnlineController, SessionContext } from '@indy-center/identity';
import {
	ARTCC,
	buildCoverage,
	coveredAirports,
	isRamp,
	levelOf,
	staffedBelow,
	type Coverage,
	type Staffing
} from '$lib/routing/coverage';
import { adrCandidates } from '$lib/routing/adr';
import { routeCandidates } from '$lib/routing/candidate';
import { cdrCandidates } from '$lib/routing/cdr';
import { nauticalMiles } from '$lib/routing/crossing';
import { toFlight } from '$lib/routing/flight';
import { otherRoutes, type OtherRoute } from '$lib/routing/others';
import { namesToLookUp, type NavIndex } from '$lib/routing/path';
import { judge, type NavCriteria, type NavFlightPlan, type NavState } from '$lib/routing/pbn';
import { routeTokens } from '$lib/routing/route-text';
import { needsCoordination, settle, type SettledRoute, type Settlement } from '$lib/routing/settle';
import {
	applyChoice,
	hasFiled,
	openFlights,
	rowKey,
	type FinalSettlement,
	type MadeChoice,
	type OpenFlights
} from './choices';
import { database } from './db';
import { leftoverPrefiles } from './leftover';
import {
	facilities,
	isUnread,
	lookUpFixes,
	navigation,
	routeData,
	type CmsEnv,
	type RouteData
} from './routes-api';
import { sweatboxFeed } from './sweatbox';
import { readFeed, type FeedFlight, type FeedIndex } from './vatsim';
import { readControllers, type Universe } from './vnas';

/** Faster than this on the ground means the flight is moving: it's past clearance. */
export const TAXI_SPEED = 50;

/**
 * A connected flight further than this from its departure airport, in nautical miles, isn't a
 * departure (the user, 2026-12-28): it has landed somewhere and is still connected.
 */
const AT_AIRPORT = 5;

/** What the page shows about any flight, whichever list it's in. */
type ListedFlight = {
	callsign: string;
	departure: string;
	arrival: string;
	aircraftType: string;
	/** Feet. */
	altitude: number;
	filedRoute: string;
	/** `prefile` hasn't connected yet; `ground` is connected and not yet moving. */
	status: 'prefile' | 'ground';
	navBasis: NavBasis;
	/** Other routes the controller could give, best first, for the row's "More routes". */
	others: OtherRoute[];
	/** No route fits, so ERAM's departure routes were looked at, with some for this airport. */
	adrTried: boolean;
	/** The controller's choice the row shows, and who made it. Absent while none applies. */
	choice?: MadeChoice;
	/**
	 * When the choice kept for the flight was made, one that doesn't apply included: null once it's
	 * taken back or when there never was one, absent when the flight has no row, or none could be
	 * read. It changes only when a controller acts, which the page's chime goes by (ict 0015).
	 */
	choiceAt?: string | null;
};

type Issue = Extract<Settlement, { kind: 'issue' }>;

/** One flight that needs the controller. */
export type WatchedFlight = ListedFlight & {
	settlement: Omit<Issue, 'alternatives'> & {
		alternatives?: (SettledRoute & Pick<OtherRoute, 'needsCoordination'>)[];
	};
	/** It's here because a controller put it back. */
	returned?: true;
	/**
	 * By the rules alone its filed route is fine: it's here because a controller gave it another.
	 * Keeping the filed route then only takes that choice back, with nothing to coordinate.
	 */
	validAsFiled?: true;
	/**
	 * By the rules alone it filed a CDR still to be coordinated, and a controller gave it a route
	 * instead: marking the CDR coordinated is still open to them, and replaces that route.
	 */
	cdrToCoordinate?: true;
};

/** One flight that needs nothing done, and why. */
export type ValidFlight = ListedFlight & {
	settlement: Extract<FinalSettlement, { kind: 'valid' }>;
	/** Reason `no-route`, though ADRs matched: the plan rules out every one. Absent otherwise. */
	adrsRuledOut?: true;
};

type Lists = { flights: WatchedFlight[]; valid: ValidFlight[] };

/** A flight as the rules alone settle it, before any controller's choice. */
export type RuledFlight =
	| WatchedFlight
	| (Omit<ValidFlight, 'settlement'> & { settlement: Extract<Settlement, { kind: 'valid' }> });
type RuledLists = { flights: WatchedFlight[]; valid: Exclude<RuledFlight, WatchedFlight>[] };

/** What the plan says of RNAV 1, by phase: a pilot can decline one and not the other. */
/** What the plan shows of each criteria; point-to-point is only ever shown or ruled out. */
export type NavBasis = { departure: NavState; arrival: NavState; pointToPoint: NavState };

/** Where the member is on: which universe, and whether they're instructing there. */
type Seat = { universe: Universe; instructor: boolean };

export type Watch = {
	/**
	 * Whose airports. `session`: a cab's or TRACON's own. `all`: a center's, all of Indy Center.
	 * `pick`: a position that's no cab, TRACON or center (traffic management), so the page lets
	 * them choose. `offline`: the member isn't on a position, so there's nothing to show.
	 * `unused`: a ramp, or a position outside Indy Center, which has no use for the tool.
	 *
	 * `staffed` are the airports among them staffed at a level below. Both lists have their flights
	 * too: the page leaves them out unless the member asks to see them, or is an instructor.
	 */
	scope:
		| (Seat & {
				kind: 'session';
				level: 'cab' | 'tracon';
				callsigns: string[];
				airports: string[];
				staffed: string[];
		  })
		| (Seat & { kind: 'all'; staffed: string[] })
		| (Seat & { kind: 'pick'; airports: string[] })
		| { kind: 'unused'; reason: 'ramp' | 'outside'; callsign: string }
		| { kind: 'offline' };
	/** Both lists have the controllers' choices made already, the same for everyone (ict 0015). */
	flights: WatchedFlight[];
	/** Every other flight considered: each is in exactly one of the two lists (ict 0014). */
	valid: ValidFlight[];
	/** When the CDR list was last uploaded; null before that, or when it can't be read. */
	cdrFile: RouteData['cdrFile'];
};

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
			const self = online.find((c) => String(c.vatsimData.cid) === String(session.user.cid));
			if (self) return { universe, self };
		} catch (error) {
			console.error('Sweatbox controllers unavailable', error);
		}
	}
	return null;
}

/** Who of these is controlling in Indy Center. An observer isn't, nor is anyone inactive. */
export function controlling(online: OnlineController[]): Staffing[] {
	return online
		.filter((c) => c.artccId === ARTCC && c.isActive && !c.isObserver)
		.map(staffing)
		.filter((s) => s !== null);
}

/**
 * Everyone else controlling in Indy Center, in the member's universe. Nobody when vNAS can't say: a
 * flight listed for two controllers is better than one listed for neither.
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
			online.filter((c) => String(c.vatsimData.cid) !== String(self.vatsimData.cid))
		);
	} catch (error) {
		console.error('vNAS controllers unavailable', error);
		return [];
	}
}

function navBasis(plan: NavFlightPlan, criteria: NavCriteria[]): NavBasis {
	const stateOf = (name: string): NavState => {
		const found = criteria.find((known) => known.criteria === name);
		return found ? judge(plan, found).state : 'unsure';
	};
	return {
		departure: stateOf('rnav-departure'),
		arrival: stateOf('rnav-arrival'),
		pointToPoint: stateOf('point-to-point')
	};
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
	/** Indy Center's departure airports, and which approach each goes to. */
	coverage: Coverage;
	/**
	 * True when the ADRs, the CDRs or the navigation data couldn't be read, and flights are settled
	 * without them: the page goes on, and the shared record skips its minute.
	 */
	partial?: boolean;
};

/** Reads it all. Throws when the routes, the classes or the facilities can't be read. */
export async function readRouting(
	fetcher: typeof fetch,
	env: CmsEnv | undefined
): Promise<Routing> {
	const [data, tree, nav] = await Promise.all([
		routeData(fetcher, env),
		facilities(fetcher),
		navigation(fetcher, env)
	]);
	const coverage = buildCoverage(tree, [
		...data.adars.map((adar) => adar.departures),
		...data.adrs.map((adr) => adr.airports)
	]);
	const lookUp = (names: string[]) => lookUpFixes(fetcher, env, nav, names);
	const partial = data.partial || isUnread(nav);
	return { data, nav, lookUp, coverage, ...(partial ? { partial } : {}) };
}

/** A flight that belongs on one of the lists, with the routes that fit it; null for any other. */
function considered(
	entry: FeedFlight,
	airports: Set<string>,
	{ data, nav }: Routing,
	now: Date,
	leftover: ReadonlySet<string>
) {
	if (entry.groundspeed === null && leftover.has(entry.callsign)) return null;
	const plan = entry.plan;
	if (!plan || plan.flight_rules.toUpperCase() !== 'I') return null;
	const departure = plan.departure.trim().toUpperCase();
	if (!airports.has(departure)) return null;
	if (entry.groundspeed !== null && entry.groundspeed > TAXI_SPEED) return null;
	// Only where both positions are known: a prefile has none, and it is listed without one.
	const airport = nav.airports.get(departure);
	if (entry.position && airport && nauticalMiles(entry.position, airport) > AT_AIRPORT) return null;
	const made = toFlight(entry.callsign, plan);
	// VFR, or a plan VATSIM shouldn't have let through: nothing to check.
	if ('problem' in made) return null;
	const { flight } = made;
	const routes = routeCandidates(flight, data.adars, data.classes, now);
	// The last resort, only when no route fits: an ADR never competes with one (ict 0010).
	return { plan, departure, flight, routes, tryAdrs: routes.length === 0 };
}

/** A flight whose far fixes can't be read is held back until it has been in the feed this long. */
const HELD_BACK_FOR = 60 * 1000;

/**
 * When this Worker first saw each flight now in each universe's feed. In memory only, so each
 * instance keeps its own and starts again when it does.
 */
const firstSeen = new Map<Universe, Map<string, number>>();

const flightKey = ({ callsign, plan }: FeedFlight) =>
	[callsign, plan?.departure, plan?.arrival].join(' ').toUpperCase();

/**
 * `settleDepartures` for a universe's whole feed, once the CMS has been asked for the fixes outside
 * Indy Center's area that ADRs are matched with (ict 0027), all in one lookup. A flight that names one
 * the lookup couldn't read is in neither list, so it's never listed as valid and then turned into
 * a reroute; but only until it has been in the feed for a minute, when it is settled from the
 * fixes held. `/routing` and the shared record both settle through this, the record without `open`.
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
	const asking = entries.flatMap((entry) => {
		const found = considered(entry, airports, routing, now, leftover);
		if (!found?.tryAdrs) return [];
		const { filedRoute, departure, arrival } = found.flight;
		const tokens = routeTokens(filedRoute, departure, arrival);
		const names = namesToLookUp(tokens, nav);
		// A name the route files is asked for though it's held near, but isn't waited for. One an
		// airway or a procedure passes is asked for only when that very fix isn't held.
		const far = names.filter((name) => !tokens.includes(name) || !nav.named.has(name));
		return [{ entry, names, far }];
	});
	const failed = await routing.lookUp(asking.flatMap(({ names }) => names));
	// With no ADRs or no navigation data read, nothing is asked for and so nothing fails: every
	// flight ADRs are tried for waits its minute then too (the user, 2026-12-28).
	const waiting = new Set(
		asking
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
	const flights: WatchedFlight[] = [];
	const valid: ValidFlight[] = [];
	for (const entry of entries) {
		const found = considered(entry, airports, routing, now, leftover);
		if (!found) continue;
		const { plan, departure, flight, routes, tryAdrs } = found;

		const base = {
			callsign: entry.callsign,
			departure,
			arrival: plan.arrival.trim().toUpperCase(),
			aircraftType: plan.aircraft_short?.toUpperCase() ?? '',
			filedRoute: plan.route.trim(),
			status: entry.groundspeed === null ? ('prefile' as const) : ('ground' as const),
			navBasis: navBasis(plan, data.navCriteria)
		};

		// An event route that applies wins over everything, so no CDR is recognised (ict 0006).
		/** The flight as the rules settle it, here or at another requested altitude. */
		const settleAt = (at: typeof flight) => {
			const fit = at === flight ? routes : routeCandidates(at, data.adars, data.classes, now);
			const event = fit.some((candidate) => candidate.source === 'event');
			const adrs = fit.length === 0 ? adrCandidates(at, data.adrs, data.classes, { nav }) : [];
			const candidates = [...fit, ...(event ? [] : cdrCandidates(at, data.cdrs)), ...adrs];
			return { adrs, candidates, ruled: settle(at, candidates, data.navCriteria) };
		};
		const { adrs, candidates, ruled } = settleAt(flight);
		const row = open?.get(rowKey(base));
		const { settlement, choice } = applyChoice(ruled, row, base.filedRoute, (route) =>
			hasFiled(flight, route, routing)
		);
		/**
		 * By what the rules say, whatever was chosen since. A route for another requested altitude
		 * is judged as if the flight had asked for it (the user, 2026-12-28): the altitude is the
		 * pilot's to change, and by itself is nothing to coordinate.
		 */
		const coordinate = (
			route: Exclude<Parameters<typeof needsCoordination>[1], 'filed'> & {
				altitudes?: { lower: number; upper: number };
			}
		) => {
			const { lower, upper } = route.altitudes ?? { lower: -Infinity, upper: Infinity };
			if (flight.altitude >= lower && flight.altitude <= upper) {
				return needsCoordination(ruled, route, candidates);
			}
			const there = settleAt({ ...flight, altitude: flight.altitude > upper ? upper : lower });
			return needsCoordination(there.ruled, route, there.candidates);
		};
		// What the row gives already: the routes to give, on a flight that needs one.
		const given =
			settlement.kind === 'issue' ? [settlement.route, ...(settlement.alternatives ?? [])] : [];
		const shown = given.flatMap((route) => route?.text ?? []);
		const filed = settlement.filed ? [settlement.filed.text] : [];
		const known = { ...data, nav };
		const all = otherRoutes(flight, known, data.navCriteria, now, filed, coordinate);
		const listed = {
			...base,
			aircraftType: flight.aircraftType,
			altitude: flight.altitude,
			others: all.filter(({ text }) => !shown.includes(text)),
			adrTried: tryAdrs && data.adrs.some((adr) => adr.airports.includes(departure)),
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
	/** Their universe's flights, by callsign. */
	feed: FeedIndex;
	/** The departure airports their lists are made from. */
	watched: ReadonlySet<string>;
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
 * IFR departures on the ground at the member's airports: those that need a reroute or a CDR
 * coordinated, and those that need nothing. Throws when the flights or the routes can't be read.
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
	const seat: Seat = { universe, instructor: self.role === 'Instructor' };
	const outside = self.artccId !== ARTCC;
	if (outside || isRamp(worked.primary)) {
		const { callsign } = worked.primary;
		const reason = outside ? 'outside' : 'ramp';
		return nothing({ kind: 'unused', reason, callsign });
	}
	const [feed, routing, online] = await Promise.all([
		// The one place it's decided: VATSIM's flights are the live network's, and a sweatbox has its own.
		universe === 'live' ? readFeed(fetcher, feedKey) : sweatboxFeed(env?.DB, universe),
		readRouting(fetcher, env),
		othersOnline(fetcher, universe, self, now, feedKey)
	]);
	const { coverage } = routing;
	const { level, positions } = worked;
	const covered = coveredAirports(positions, coverage);
	const below = staffedBelow(level, online, coverage);
	const watched = level && covered ? covered : coverage.all;
	const staffed = [...below].filter((airport) => watched.has(airport)).sort();
	const { leftover, open } = await readRecord(env?.DB, universe, feed, watched, now);
	const flights = feed.values();
	const lists = await settleWithFarFixes(universe, flights, watched, routing, now, leftover, open);

	return {
		watch: { scope: scopeOf(), ...lists, cdrFile: routing.data.cdrFile },
		watcher: {
			universe,
			callsign: worked.primary.callsign || null,
			feed,
			watched,
			open,
			ruled: () => settleDepartures(feed.values(), watched, routing, now, leftover)
		}
	};

	function scopeOf(): Watch['scope'] {
		const airports = [...watched].sort();
		if (!level) return { kind: 'pick', ...seat, airports };
		if (level === 'center' || !covered) return { kind: 'all', ...seat, staffed };
		const callsigns = positions.map((p) => p.callsign).filter(Boolean);
		return { kind: 'session', ...seat, level, callsigns, airports, staffed };
	}
}
