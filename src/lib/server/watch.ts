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
import { toFlight } from '$lib/routing/flight';
import { otherRoutes, type OtherRoute } from '$lib/routing/others';
import type { NavIndex } from '$lib/routing/path';
import { judge, type NavCriteria, type NavFlightPlan, type NavState } from '$lib/routing/pbn';
import { settle, type Settlement } from '$lib/routing/settle';
import { leftoverPrefiles } from './leftover';
import { facilities, navigation, routeData, type CmsEnv, type RouteData } from './routes-api';
import { readFeed, type FeedFlight, type FeedIndex } from './vatsim';
import { readControllers, type Universe } from './vnas';

/** Faster than this on the ground means the flight is moving: it's past clearance. */
export const TAXI_SPEED = 50;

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
};

/** One flight that needs the controller. */
export type WatchedFlight = ListedFlight & { settlement: Extract<Settlement, { kind: 'issue' }> };

/** One flight that needs nothing done, and why. */
export type ValidFlight = ListedFlight & {
	settlement: Extract<Settlement, { kind: 'valid' }>;
	/** Reason `no-route`, though ADRs matched: the plan rules out every one. Absent otherwise. */
	adrsRuledOut?: true;
};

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
	/** Indy Center's departure airports, and which approach each goes to. */
	coverage: Coverage;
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
	return { data, nav, coverage };
}

/**
 * The IFR departures on the ground at these airports, each settled into one of the two lists, by
 * callsign. The only place flights are settled: whoever is asking, and whichever universe the
 * flights are from. A prefile in `leftover` (`leftoverPrefiles`) is in neither.
 */
export function settleDepartures(
	entries: Iterable<FeedFlight>,
	airports: Set<string>,
	{ data, nav }: Routing,
	now: Date,
	leftover: ReadonlySet<string>
): Pick<Watch, 'flights' | 'valid'> {
	const flights: WatchedFlight[] = [];
	const valid: ValidFlight[] = [];
	for (const entry of entries) {
		if (entry.groundspeed === null && leftover.has(entry.callsign)) continue;
		const plan = entry.plan;
		if (!plan || plan.flight_rules.toUpperCase() !== 'I') continue;
		const departure = plan.departure.trim().toUpperCase();
		if (!airports.has(departure)) continue;
		if (entry.groundspeed !== null && entry.groundspeed > TAXI_SPEED) continue;

		const base = {
			callsign: entry.callsign,
			departure,
			arrival: plan.arrival.trim().toUpperCase(),
			aircraftType: plan.aircraft_short?.toUpperCase() ?? '',
			filedRoute: plan.route.trim(),
			status: entry.groundspeed === null ? ('prefile' as const) : ('ground' as const),
			navBasis: navBasis(plan, data.navCriteria)
		};

		const made = toFlight(entry.callsign, plan);
		// VFR, or a plan VATSIM shouldn't have let through: nothing to check.
		if ('problem' in made) continue;

		const { flight } = made;
		const routes = routeCandidates(flight, data.adars, data.classes, now);
		// An event route that applies wins over everything, so no CDR is recognised (ict 0006).
		const event = routes.some((candidate) => candidate.source === 'event');
		// The last resort, only when no route fits: an ADR never competes with one (ict 0010).
		const tryAdrs = routes.length === 0;
		const adrs = tryAdrs ? adrCandidates(flight, data.adrs, data.classes, { nav }) : [];
		const candidates = [...routes, ...(event ? [] : cdrCandidates(flight, data.cdrs)), ...adrs];
		const settlement = settle(flight, candidates, data.navCriteria);
		// What the row gives already: the routes to give, on a flight that needs one.
		const given =
			settlement.kind === 'issue' ? [settlement.route, ...(settlement.alternatives ?? [])] : [];
		const shown = [settlement.filed, ...given].flatMap((route) => route?.text ?? []);
		const listed = {
			...base,
			aircraftType: flight.aircraftType,
			altitude: flight.altitude,
			others: otherRoutes(flight, { ...data, nav }, data.navCriteria, now, shown),
			adrTried: tryAdrs && data.adrs.some((adr) => adr.airports.includes(departure))
		};
		if (settlement.kind === 'valid') {
			// One the plan allowed would have been given, or accepted if silent.
			const ruledOut = settlement.reason === 'no-route' && adrs.length > 0;
			valid.push({ ...listed, settlement, ...(ruledOut ? { adrsRuledOut: true } : {}) });
		} else flights.push({ ...listed, settlement });
	}

	const byCallsign = (a: ListedFlight, b: ListedFlight) =>
		a.callsign < b.callsign ? -1 : a.callsign > b.callsign ? 1 : 0;
	return { flights: flights.sort(byCallsign), valid: valid.sort(byCallsign) };
}

/** `leftoverPrefiles` for the page: none when the record can't be read, so every prefile is listed. */
async function leftoverOrNone(
	d1: D1Database | undefined,
	feed: FeedIndex,
	airports: Set<string>,
	now: Date
): Promise<ReadonlySet<string>> {
	if (!d1) return new Set();
	try {
		return await leftoverPrefiles(d1, feed.values(), airports, now);
	} catch (error) {
		console.error('Shared record unavailable: no prefile is held back', error);
		return new Set();
	}
}

/**
 * IFR departures on the ground at the member's airports: those that need a reroute or a CDR
 * coordinated, and those that need nothing. Throws when the feed or the routes can't be read.
 */
export async function watch(
	fetcher: typeof fetch,
	env: (CmsEnv & { DB?: D1Database }) | undefined,
	session: SessionContext | null,
	now: Date,
	feedKey?: string
): Promise<Watch> {
	const member = await findMember(fetcher, session, now, feedKey);
	const worked = staffing(member?.self);
	if (!member || !worked) return { scope: { kind: 'offline' }, ...NOTHING };
	const { universe, self } = member;
	const seat: Seat = { universe, instructor: self.role === 'Instructor' };
	const outside = self.artccId !== ARTCC;
	if (outside || isRamp(worked.primary)) {
		const { callsign } = worked.primary;
		const reason = outside ? 'outside' : 'ramp';
		return { scope: { kind: 'unused', reason, callsign }, ...NOTHING };
	}
	const [feed, routing, online] = await Promise.all([
		// VATSIM's flights are the live network's: a sweatbox has none of them.
		universe === 'live' ? readFeed(fetcher, feedKey) : (new Map() as FeedIndex),
		readRouting(fetcher, env),
		othersOnline(fetcher, universe, self, now, feedKey)
	]);
	const { coverage } = routing;
	const { level, positions } = worked;
	const covered = coveredAirports(positions, coverage);
	const below = staffedBelow(level, online, coverage);
	const watched = level && covered ? covered : coverage.all;
	const staffed = [...below].filter((airport) => watched.has(airport)).sort();
	const leftover = await leftoverOrNone(env?.DB, feed, watched, now);

	return {
		scope: scopeOf(),
		...settleDepartures(feed.values(), watched, routing, now, leftover),
		cdrFile: routing.data.cdrFile
	};

	function scopeOf(): Watch['scope'] {
		const airports = [...watched].sort();
		if (!level) return { kind: 'pick', ...seat, airports };
		if (level === 'center' || !covered) return { kind: 'all', ...seat, staffed };
		const callsigns = positions.map((p) => p.callsign).filter(Boolean);
		return { kind: 'session', ...seat, level, callsigns, airports, staffed };
	}
}
