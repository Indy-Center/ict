import { byFacilityAndId, judgeRecord, meetsContent } from './applies';
import type { Flight } from './flight';
import type { NavCriteria } from './pbn';
import { follows, formatRoute, routeTokens } from './route-text';
import { silentRules, withoutOutranked } from './silent';
import type { Adar, AircraftClass } from './types';

/**
 * A route a flight might fly, in the one shape every source builds (ict 0018). A source says
 * what the route is and what it needs; `settle` decides what happens.
 */
export type Candidate = {
	/** The center whose record it is; null for a CDR, which is the FAA's. */
	artcc: string | null;
	/** Unique only within its center and source: find a route by all three (ict 0034). */
	id: string;
	source: 'event' | 'adar' | 'manual' | 'rmt' | 'cdr' | 'adr';
	/** The criteria it names, found when the candidate is built; all are needed. */
	requirements: NavCriteria[];
	/** False for a route ICT accepts when filed and never gives: a CDR, a silent record (`silent.ts`). */
	assignable: boolean;
	/** True when a controller must coordinate before it is used. */
	needsCoordination: boolean;
	/** Did the pilot file this? Given the filed path from `routeTokens()`. */
	filedBy: (filed: string[]) => boolean;
	/** The route text a controller amends to. */
	amendTo: (filed: string[]) => string;
	/** Compared number by number, left to right; lower sorts first. */
	rank: number[];
	/** A short label for the page, such as a CDR's code or an ADR's id; null for most. */
	label: string | null;
	/** An ADR that matched by a crossing line; one without it matched by a transition fix. */
	byLine?: true;
	/** True for a route that hides every one ranked behind it: a silent record never given (ict 0020). */
	hidesRest?: boolean;
	/** The requested altitudes it applies to, in feet. Absent for a route with no range (a CDR). */
	altitudes?: { lower: number; upper: number };
};

/**
 * A record that fits the flight by all ICT can evaluate, and names something it can't (ict 0034).
 * Never a candidate: the flight is settled from the rest, and its row says so. `reason` is ready to
 * show after the record's name (`routeName`).
 */
export type Unchecked = Pick<Candidate, 'source' | 'id' | 'label'> & { reason: string };

/** What a source that names classes and criteria makes of its records for one flight. */
export type Sorted = { candidates: Candidate[]; unchecked: Unchecked[] };

/** How a source picks its candidates. */
export type CandidateOptions = {
	/** Keep those the requested altitude is outside of: for the list of other routes. */
	anyAltitude?: boolean;
};

/** False only for an event route outside its window. */
function inEvent(route: Adar, now: Date): boolean {
	if (!route.event) return true;
	const start = Date.parse(route.event.start);
	const end = Date.parse(route.event.end);
	return now.getTime() >= start && now.getTime() <= end;
}

/** Event routes first, then ADAR and manual, then RMT. */
function tier(route: Adar): number {
	if (route.event) return 0;
	return route.source === 'rmt' ? 2 : 1;
}

const sourceOf = (route: Adar) => (route.event ? 'event' : route.source);

/**
 * The candidates among the CMS's routes: those for the flight's airports, altitude, aircraft class
 * and filed route, an event route only inside its window. Beside them, the unchecked ones.
 * Equipment isn't looked at here, nor which of them applies: `settle` does both.
 */
export function routeCandidates(
	flight: Flight,
	adars: Adar[],
	classes: AircraftClass[],
	navCriteria: NavCriteria[],
	now: Date,
	{ anyAltitude = false }: CandidateOptions = {}
): Sorted {
	const classIndex = byFacilityAndId(classes);
	const criteriaIndex = byFacilityAndId(navCriteria);
	const path = routeTokens(flight.filedRoute, flight.departure, flight.arrival);
	const unchecked: Unchecked[] = [];
	const fitting = adars
		.filter(
			(route) =>
				route.departures.includes(flight.departure) &&
				route.arrivals.includes(flight.arrival) &&
				inEvent(route, now) &&
				(anyAltitude ||
					(flight.altitude >= route.lowerAltitude && flight.altitude <= route.upperAltitude)) &&
				meetsContent(route.departureContentCriteria, path) &&
				meetsContent(route.destinationContentCriteria, path)
		)
		.flatMap((route) => {
			const verdict = judgeRecord(route, flight, classIndex, criteriaIndex);
			if (verdict.state === 'not-for') return [];
			const leave = (reason: string) => {
				unchecked.push({ source: sourceOf(route), id: route.id, label: null, reason });
				return [];
			};
			if (verdict.state === 'unknown') return leave(verdict.reason);
			const text = formatRoute(route.routeString ?? route.silentRouteString ?? '');
			return [{ route, text, criteria: verdict.criteria }];
		});

	const candidates = fitting
		// By id, so a route's place in the list is the last number of its rank.
		.sort(({ route: a }, { route: b }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
		.map(({ route, text, criteria }, place): Candidate => {
			const parts = routeTokens(text);
			const conventional = criteria.length === 0;
			return {
				artcc: route.artcc,
				id: route.id,
				source: sourceOf(route),
				requirements: criteria,
				assignable: true,
				needsCoordination: false,
				filedBy: (filed) => follows(filed, parts),
				amendTo: () => text,
				// An RNAV route before a conventional one, then the lowest order, none last.
				rank: [tier(route), Number(conventional), route.order ?? Infinity, place],
				label: null,
				altitudes: { lower: route.lowerAltitude, upper: route.upperAltitude },
				...silentRules(route, flight)
			};
		});
	return { candidates: withoutOutranked(candidates), unchecked };
}
