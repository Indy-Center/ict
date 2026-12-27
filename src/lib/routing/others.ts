/*
 * The other routes a controller could give a flight, for the row's "More routes" (the user,
 * 2026-12-26): every route and CDR for its airports and every ADR that fits its filed route, for
 * its aircraft class and what its plan shows it can navigate. A route the flight could fly with a
 * step first is kept, with the step as a note: a requested altitude to change, a CDR to
 * coordinate, a pilot to ask. Nothing here decides anything: `settle` does that.
 */
import { adrCandidates } from './adr';
import { routeCandidates, type Candidate } from './candidate';
import { cdrCandidates } from './cdr';
import { formatAltitude, type Flight } from './flight';
import type { NavIndex } from './path';
import type { NavCriteria } from './pbn';
import { routeTokens } from './route-text';
import { compareRanks, judgeCandidate, type SettledRoute } from './settle';
import type { Adar, Adr, AircraftClass, Cdr } from './types';

export type OtherRoute = SettledRoute & {
	/** What has to happen before the route is given; none when it can be given as it is. */
	notes: string[];
	/** Whether giving it must be coordinated first, by `needsCoordination()`. */
	needsCoordination: boolean;
};

/** The note on a route whose `needsCoordination` is true. */
export const COORDINATE = 'Coordinate with traffic management.';

type Known = {
	adars: Adar[];
	cdrs: Cdr[];
	adrs: Adr[];
	classes: AircraftClass[];
	/** To find an ADR by a fix inside a filed airway or procedure, as the watch list does. */
	nav?: NavIndex;
};

/**
 * Best first, as `settle` ranks them. Left out: a route the plan rules out (a conventional route
 * is never ruled out, so an RNAV aircraft is offered those too), a silent ADR, which is never
 * given, and any route whose text is in `shown`, which the row has already. `coordinate` says
 * whether giving a route needs coordination.
 */
export function otherRoutes(
	flight: Flight,
	known: Known,
	criteria: NavCriteria[],
	now: Date,
	shown: string[],
	coordinate: (candidate: Candidate) => boolean
): OtherRoute[] {
	const path = routeTokens(flight.filedRoute, flight.departure, flight.arrival);
	const skip = new Set([path.join(' '), ...shown]);
	const anyAltitude = { anyAltitude: true };
	const candidates = [
		...routeCandidates(flight, known.adars, known.classes, now, anyAltitude),
		...cdrCandidates(flight, known.cdrs),
		...adrCandidates(flight, known.adrs, known.classes, { ...anyAltitude, nav: known.nav }).filter(
			(candidate) => candidate.assignable
		)
	];
	const others: OtherRoute[] = [];
	for (const candidate of candidates.sort((a, b) => compareRanks(a.rank, b.rank))) {
		const { state } = judgeCandidate(flight, candidate, criteria);
		const text = candidate.amendTo(path);
		if (state === 'ruled-out' || skip.has(text)) continue;
		skip.add(text);

		const notes: string[] = [];
		const { altitudes } = candidate;
		if (altitudes && flight.altitude > altitudes.upper) {
			notes.push(`Update the requested altitude: ${formatAltitude(altitudes.upper)} or below.`);
		} else if (altitudes && flight.altitude < altitudes.lower) {
			notes.push(`Update the requested altitude: ${formatAltitude(altitudes.lower)} or above.`);
		}
		const needsCoordination = coordinate(candidate);
		if (needsCoordination) notes.push(COORDINATE);
		others.push({
			id: candidate.id,
			source: candidate.source,
			text,
			label: candidate.label,
			...(state === 'unsure' ? { assumed: true as const } : {}),
			...(candidate.byLine ? { byLine: true as const } : {}),
			notes,
			needsCoordination
		});
	}
	return others;
}
