/*
 * The other routes a controller could give a flight, for the row's "More routes" (the user,
 * 2026-12-26): every route and CDR for its airports and every ADR that fits its filed route, for
 * its aircraft class and what its plan shows it can navigate. A route the flight could fly with a
 * step first is kept, with the step as a note: a requested altitude to change. Nothing here
 * decides anything: the candidates are `gather`'s, as a flight is settled from, and which of them
 * the flight can fly is `flyable`'s to say, as it is for `settle`. Only the tiers aren't applied:
 * a controller may give a route the rules wouldn't.
 */
import type { Candidate } from './candidate';
import { formatAltitude, type Flight } from './flight';
import { routeTokens } from './route-text';
import { flyable, type SettledRoute } from './settle';
import { gather, type Known } from './settle-flight';

export type OtherRoute = SettledRoute & {
	/** What has to happen before the route is given; none when it can be given as it is. */
	notes: string[];
	/** Whether giving it must be coordinated first, by `needsCoordination()`. */
	needsCoordination: boolean;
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
	now: Date,
	shown: string[],
	coordinate: (candidate: Candidate) => boolean
): OtherRoute[] {
	const path = routeTokens(flight.filedRoute, flight.departure, flight.arrival);
	const skip = new Set([path.join(' '), ...shown]);
	const { candidates } = gather(flight, known, now, { anyAltitude: true, everyAdr: true });
	const others: OtherRoute[] = [];
	for (const { candidate, assumed } of flyable(flight, candidates).routes) {
		const text = candidate.amendTo(path);
		const silent = candidate.source === 'adr' && !candidate.assignable;
		if (silent || skip.has(text)) continue;
		skip.add(text);

		const notes: string[] = [];
		const { altitudes } = candidate;
		if (altitudes && flight.altitude > altitudes.upper) {
			notes.push(`Update the requested altitude: ${formatAltitude(altitudes.upper)} or below.`);
		} else if (altitudes && flight.altitude < altitudes.lower) {
			notes.push(`Update the requested altitude: ${formatAltitude(altitudes.lower)} or above.`);
		}
		others.push({
			artcc: candidate.artcc,
			id: candidate.id,
			source: candidate.source,
			text,
			label: candidate.label,
			...(assumed ? { assumed: true as const } : {}),
			...(candidate.byLine ? { byLine: true as const } : {}),
			notes,
			// The row says it with a badge beside the route's name, so it isn't a note.
			needsCoordination: coordinate(candidate)
		});
	}
	return others;
}
