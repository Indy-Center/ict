import type { Candidate } from './candidate';
import type { Flight } from './flight';
import { routeTokens } from './route-text';
import type { Cdr } from './types';

/** After every candidate from the CMS's routes, whose first rank number is lower. */
const CDR_TIER = 3;

/** CDRs by departure and arrival, so a flight's are looked up and not searched for. */
export type CdrsByPair = ReadonlyMap<string, readonly Cdr[]>;

const pairOf = ({ departure, arrival }: { departure: string; arrival: string }) =>
	`${departure} ${arrival}`;

export function cdrsByPair(cdrs: Cdr[]): CdrsByPair {
	const pairs = new Map<string, Cdr[]>();
	for (const cdr of cdrs) {
		const held = pairs.get(pairOf(cdr));
		if (held) held.push(cdr);
		else pairs.set(pairOf(cdr), [cdr]);
	}
	return pairs;
}

/**
 * The CDRs for the flight's airports, as candidates ICT accepts when filed and never gives
 * (ict 0013, 0014). No coordination ranks first, then the code.
 */
export function cdrCandidates(flight: Flight, cdrs: CdrsByPair): Candidate[] {
	return (
		// A copy: the index's own list is shared, and `sort` reorders in place.
		[...(cdrs.get(pairOf(flight)) ?? [])]
			// By code, so a CDR's place in the list is the last number of its rank.
			.sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : 0))
			.map((cdr, place) => {
				const path = routeTokens(cdr.routeString, cdr.departure, cdr.arrival);
				const text = withoutAirports(cdr);
				// The FAA's number doesn't say which end has the RNAV part, so both (ict 0018).
				const rnav = cdr.navEquipment === 2 || cdr.navEquipment === 3;
				return {
					id: cdr.code,
					source: 'cdr',
					requirements: rnav ? ['rnav-departure', 'rnav-arrival'] : [],
					assignable: false,
					needsCoordination: cdr.coordinationRequired,
					// The whole route, so the whole path: not `follows()`.
					filedBy: (filed) =>
						filed.length === path.length && path.every((token, i) => filed[i] === token),
					amendTo: () => text,
					rank: [CDR_TIER, Number(cdr.coordinationRequired), place],
					label: cdr.code
				};
			})
	);
}

/** The route as a controller types it: the FAA's, less the airport at each end. */
export function withoutAirports({ routeString, departure, arrival }: Cdr): string {
	const parts = routeString.split(/\s+/).filter(Boolean);
	if (parts[0] === departure) parts.shift();
	if (parts.at(-1) === arrival) parts.pop();
	return parts.join(' ');
}
