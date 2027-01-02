/*
 * One flight, settled from everything ICT holds: every source's candidates are gathered, then
 * `settle` rules on them. The only place the sources are put together, whoever asks: the watch
 * list, the shared record, the list of other routes, or a controller's choice being checked. No
 * rule lives here.
 */
import { adrCandidates } from './adr';
import { routeCandidates, type Candidate, type Unchecked } from './candidate';
import { cdrCandidates, type CdrsByPair } from './cdr';
import { toFlight, type Flight, type VatsimFlightPlan } from './flight';
import type { NavIndex } from './path';
import type { NavCriteria } from './pbn';
import { flyable, hasRoute, needsCoordination, rule, type Settlement } from './settle';
import type { Adar, Adr, AircraftClass } from './types';

/** What a flight is settled from. */
export type Known = {
	/** The CMS's routes: ADAR's, and the RMT, manual and event routes served with them. */
	adars: Adar[];
	cdrsByPair: CdrsByPair;
	adrs: Adr[];
	classes: AircraftClass[];
	navCriteria: NavCriteria[];
	/**
	 * For an ADR's transition fix inside a filed airway or procedure, and its crossing lines.
	 * Without it ADRs match only by a fix the route names.
	 */
	nav?: NavIndex;
};

export type SettledFlight = {
	/** What the rules alone say, before any controller's choice. */
	ruled: Settlement;
	/** The routes it was settled among: those it can fly, of the tier that applies. */
	candidates: Candidate[];
	/** Every ADR that matched it, flyable or not: none unless they were tried. */
	adrs: Candidate[];
	/** True when no route the plan allows fits the flight, so ADRs were looked at. */
	adrsTried: boolean;
	/** The records it was settled without, since ICT can't evaluate them; ADRs only if tried. */
	unchecked: Unchecked[];
};

/**
 * The flight a filed plan is of, null for one there's nothing to check: one that isn't IFR, or a
 * plan VATSIM shouldn't have let through, with no airports or no altitude. Only flight rules `I`
 * count, as in ERAM (the user, 2026-12-28): a composite plan, `Y` or `Z`, "cannot be accepted or
 * processed by current automation" (FAA En Route Automation Flight Planning Interface Guide 3.2,
 * Appendix A, Item 15c5), so ERAM never routes one.
 */
export function ifrFlight(callsign: string, plan: VatsimFlightPlan): Flight | null {
	if (plan.flight_rules.toUpperCase() !== 'I') return null;
	const made = toFlight(callsign, plan);
	return 'problem' in made ? null : made.flight;
}

/** How the candidates are gathered. */
type Gathering = {
	/** Keep the routes for another requested altitude: for the list of other routes. */
	anyAltitude?: boolean;
	/** Every ADR that matches, whether or not a route fits: for the list of other routes. */
	everyAdr?: boolean;
};

/** The CMS's routes that fit the flight, and the CDRs for its airports: every source but ADRs. */
function routesAndCdrs(flight: Flight, known: Known, now: Date, anyAltitude = false) {
	const { adars, classes, navCriteria } = known;
	const routes = routeCandidates(flight, adars, classes, navCriteria, now, { anyAltitude });
	return {
		candidates: [...routes.candidates, ...cdrCandidates(flight, known.cdrsByPair)],
		unchecked: routes.unchecked
	};
}

/**
 * Whether ADRs are tried for the flight: only as the last resort, when no ADAR, manual or RMT
 * route it can fly fits it, a manual route with an event's window included (ict 0010, 0029). A
 * route the plan rules out isn't one; a route it leaves unsure is, RNAV 1 being assumed.
 */
export function triesAdrs(flight: Flight, known: Known, now: Date): boolean {
	return !hasRoute(flyable(flight, routesAndCdrs(flight, known, now).candidates).routes);
}

/**
 * Every source's candidates for the flight. Which of them the flight can fly, and which applies,
 * is `settle`'s to say; ADRs are left out here when a route fits only because matching them is
 * the costly part, and `settle` wouldn't look at them. `unchecked` are the records of the sources
 * looked at that ICT can't evaluate for the flight (ict 0034).
 */
export function gather(flight: Flight, known: Known, now: Date, how: Gathering = {}) {
	const routes = routesAndCdrs(flight, known, now, how.anyAltitude);
	const adrsTried = !hasRoute(flyable(flight, routes.candidates).routes);
	const adrs =
		how.everyAdr || adrsTried
			? adrCandidates(flight, known.adrs, known.classes, known.navCriteria, {
					anyAltitude: how.anyAltitude,
					nav: known.nav
				})
			: { candidates: [], unchecked: [] };
	return {
		candidates: [...routes.candidates, ...adrs.candidates],
		adrs: adrs.candidates,
		adrsTried,
		unchecked: [...routes.unchecked, ...adrs.unchecked]
	};
}

export function settleFlight(flight: Flight, known: Known, now: Date): SettledFlight {
	const { candidates, adrs, adrsTried, unchecked } = gather(flight, known, now);
	const { settlement, among } = rule(flight, candidates);
	return { ruled: settlement, candidates: among, adrs, adrsTried, unchecked };
}

/** A route a controller might give, as `needsCoordination` reads one, with its altitudes if any. */
type Offered = Exclude<Parameters<typeof needsCoordination>[1], 'filed'> & {
	altitudes?: { lower: number; upper: number };
};

/**
 * Whether giving the flight a route must be coordinated, by what the rules say of the flight,
 * whatever was chosen since. `here` is the flight as `settleFlight` settled it. A route for
 * another requested altitude is judged as if the flight had asked for it (the user, 2026-12-28):
 * the altitude is the pilot's to change, and by itself is nothing to coordinate.
 */
export function coordinationOf(flight: Flight, known: Known, now: Date, here: SettledFlight) {
	return (route: Offered): boolean => {
		const { lower, upper } = route.altitudes ?? { lower: -Infinity, upper: Infinity };
		if (flight.altitude >= lower && flight.altitude <= upper) {
			return needsCoordination(here.ruled, route, here.candidates);
		}
		const altitude = flight.altitude > upper ? upper : lower;
		const there = settleFlight({ ...flight, altitude }, known, now);
		return needsCoordination(there.ruled, route, there.candidates);
	};
}
