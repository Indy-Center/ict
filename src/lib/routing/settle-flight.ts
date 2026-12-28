/*
 * One flight, settled from everything ICT holds: which sources' routes are its candidates, then
 * `settle`. The only place the sources are put together for a flight to be settled, whoever asks:
 * the watch list, the shared record, or a controller's choice being checked. The rules about a
 * candidate stay in `settle`; the two here are about which candidates there are.
 */
import { adrCandidates } from './adr';
import { routeCandidates, type Candidate } from './candidate';
import { cdrCandidates } from './cdr';
import { toFlight, type Flight, type VatsimFlightPlan } from './flight';
import type { NavIndex } from './path';
import type { NavCriteria } from './pbn';
import { judgeCandidate, needsCoordination, settle, type Settlement } from './settle';
import type { Adar, Adr, AircraftClass, Cdr } from './types';

/** What a flight is settled from. */
export type Known = {
	/** The CMS's routes: ADAR's, and the RMT, manual and event routes served with them. */
	adars: Adar[];
	cdrs: Cdr[];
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
	/** Every candidate it was settled from. */
	candidates: Candidate[];
	/** The ADRs among them: none unless they were tried. */
	adrs: Candidate[];
	/** True when no route the plan allows fits the flight, so ADRs were looked at. */
	adrsTried: boolean;
};

/**
 * Flight rules that depart IFR: `I`, and `Y`, which is IFR first and VFR later (the user,
 * 2026-12-28). `Z` departs VFR, so it isn't one, nor is a plan that gives no rules.
 */
const DEPARTS_IFR = ['I', 'Y'];

/**
 * The flight a filed plan is of, null for one there's nothing to check: one that doesn't depart
 * IFR, or a plan VATSIM shouldn't have let through, with no airports or no altitude.
 */
export function ifrFlight(callsign: string, plan: VatsimFlightPlan): Flight | null {
	if (!DEPARTS_IFR.includes(plan.flight_rules.toUpperCase())) return null;
	const made = toFlight(callsign, plan);
	return 'problem' in made ? null : made.flight;
}

/**
 * Whether ADRs are tried, given the CMS's routes that fit the flight: only as the last resort,
 * when none of them is one the flight can be given (ict 0010). A route the plan rules out
 * doesn't count (the user, 2026-12-28): a flight whose only ADAR needs RNAV 1 it can't fly gets
 * the ADR that fits. A route the plan leaves unsure counts, since RNAV 1 is assumed.
 */
function lacksRoute(flight: Flight, routes: Candidate[], known: Known): boolean {
	return routes.every(
		(route) => judgeCandidate(flight, route, known.navCriteria).state === 'ruled-out'
	);
}

/**
 * Whether ADRs are tried for the flight: when no ADAR, manual or RMT route its plan allows fits
 * it, a manual route with an event's window included. An ADR never competes with one (ict 0010).
 */
export function triesAdrs(flight: Flight, known: Known, now: Date): boolean {
	return lacksRoute(flight, routeCandidates(flight, known.adars, known.classes, now), known);
}

export function settleFlight(flight: Flight, known: Known, now: Date): SettledFlight {
	const routes = routeCandidates(flight, known.adars, known.classes, now);
	const adrsTried = lacksRoute(flight, routes, known);
	const adrs = adrsTried
		? adrCandidates(flight, known.adrs, known.classes, { nav: known.nav })
		: [];
	// An event route that applies wins over everything, so no CDR is recognised (ict 0006).
	const event = routes.some((candidate) => candidate.source === 'event');
	const candidates = [...routes, ...(event ? [] : cdrCandidates(flight, known.cdrs)), ...adrs];
	return { ruled: settle(flight, candidates, known.navCriteria), candidates, adrs, adrsTried };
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
