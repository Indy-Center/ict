import { byFacilityAndId, criteriaFor, judgeClasses } from './applies';
import type { Flight } from './flight';
import type { NavCriteria } from './pbn';
import { follows, formatRoute, routeTokens } from './route-text';
import type { Adar, AircraftClass } from './types';

/**
 * A route a flight might fly, in the one shape every source builds (ict 0018). A source says
 * what the route is and what it needs; `settle` decides what happens.
 */
export type Candidate = {
	id: string;
	source: 'event' | 'adar' | 'manual' | 'rmt' | 'cdr' | 'adr';
	/** The criteria it names, found when the candidate is built; all are needed. */
	requirements: NavCriteria[];
	/** False for a route ICT accepts when filed and never gives (a CDR, a silent ADR). */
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
	/** True for a route that hides every one ranked behind it (a silent ADR, ict 0020). */
	hidesRest?: boolean;
	/** The requested altitudes it applies to, in feet. Absent for a route with no range (a CDR). */
	altitudes?: { lower: number; upper: number };
};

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

/**
 * The candidates among the CMS's routes: those for the flight's airports, altitude and aircraft
 * class, an event route only inside its window. Equipment isn't looked at here, nor which of
 * them applies: `settle` does both.
 */
export function routeCandidates(
	flight: Flight,
	adars: Adar[],
	classes: AircraftClass[],
	navCriteria: NavCriteria[],
	now: Date,
	{ anyAltitude = false }: CandidateOptions = {}
): Candidate[] {
	const classIndex = byFacilityAndId(classes);
	const criteriaIndex = byFacilityAndId(navCriteria);
	const fitting = adars
		.filter(
			(route) =>
				route.departures.includes(flight.departure) &&
				route.arrivals.includes(flight.arrival) &&
				inEvent(route, now) &&
				(anyAltitude ||
					(flight.altitude >= route.lowerAltitude && flight.altitude <= route.upperAltitude))
		)
		.flatMap((route) => {
			// Waiting on unchecked records: a silent record, a class list that can't be evaluated and a
			// criteria that isn't defined each leave the route out, and the reason is dropped.
			if (route.routeString === null) return [];
			if (judgeClasses(route.classCriteria, flight, classIndex).state !== 'for') return [];
			const { criteria } = criteriaFor(route.ierrCriteria, criteriaIndex);
			return criteria ? [{ route, text: formatRoute(route.routeString), criteria }] : [];
		});

	return (
		fitting
			// By id, so a route's place in the list is the last number of its rank.
			.sort(({ route: a }, { route: b }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
			.map(({ route, text, criteria }, place) => {
				const parts = routeTokens(text);
				const conventional = criteria.length === 0;
				return {
					id: route.id,
					source: route.event ? 'event' : route.source,
					requirements: criteria,
					assignable: true,
					needsCoordination: false,
					filedBy: (filed) => follows(filed, parts),
					amendTo: () => text,
					// An RNAV route before a conventional one, then the lowest order, none last.
					rank: [tier(route), Number(conventional), route.order ?? Infinity, place],
					label: null,
					altitudes: { lower: route.lowerAltitude, upper: route.upperAltitude }
				};
			})
	);
}
