/**
 * Which airports a controller covers, from the positions they're working.
 *
 * - A center position covers all of Indy Center.
 * - An approach or departure position covers its facility's airport, the towers under it
 *   (Dayton under Columbus), and the untowered fields that go with them.
 * - Anything else (tower, ground, delivery) covers its own airport.
 *
 * Facilities come from the CMS's positions, which give vNAS's tree: each facility with its
 * parent. Untowered fields aren't in that tree, so each goes to the approach facility whose
 * airports it most often shares a route's departure list with.
 */

/** A facility in vNAS's tree: its id and its parent's, null for ZID itself. */
export type Facility = { id: string; parent: string | null };

/** What identity says the controller is working. */
export type WorkedPosition = { facilityId: string; positionType: string; callsign: string };

export const ARTCC = 'ZID';

/** A tower facility's airport: `IND` is `KIND`. */
const airportOf = (facility: string) => `K${facility}`;

/** A position's kind, from its vNAS type or else its callsign's last part. */
function kindOf(position: WorkedPosition): string {
	const type = position.positionType.toUpperCase();
	if (type) return type;
	return position.callsign.toUpperCase().split('_').pop() ?? '';
}

export type Coverage = {
	/** Every airport in Indy Center: tower airports and route departures. */
	all: Set<string>;
	/** Airports under each approach facility (the facilities just below ZID). */
	byApproach: Map<string, Set<string>>;
	/** Each facility's approach facility. */
	approachOf: Map<string, string>;
};

export function buildCoverage(facilities: Facility[], departureLists: string[][]): Coverage {
	const parent = new Map(facilities.map((f) => [f.id, f.parent]));
	const approachOf = new Map<string, string>();
	for (const { id } of facilities) {
		if (id === ARTCC) continue;
		let at = id;
		while (parent.get(at) && parent.get(at) !== ARTCC) at = parent.get(at)!;
		approachOf.set(id, at);
	}

	const byApproach = new Map<string, Set<string>>();
	const add = (approach: string, airport: string) => {
		if (!byApproach.has(approach)) byApproach.set(approach, new Set());
		byApproach.get(approach)!.add(airport);
	};
	const towered = new Map<string, string>();
	for (const [facility, approach] of approachOf) {
		towered.set(airportOf(facility), approach);
		add(approach, airportOf(facility));
	}

	// Untowered fields: tally the approach facilities of the towered airports beside them.
	const tallies = new Map<string, Map<string, number>>();
	for (const list of departureLists) {
		const approaches = list.map((code) => towered.get(code)).filter((a) => a !== undefined);
		for (const code of list) {
			if (towered.has(code)) continue;
			const tally = tallies.get(code) ?? new Map<string, number>();
			for (const approach of approaches) tally.set(approach, (tally.get(approach) ?? 0) + 1);
			tallies.set(code, tally);
		}
	}
	for (const [code, tally] of tallies) {
		const [best] = [...tally].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
		if (best) add(best[0], code);
	}

	const all = new Set([...towered.keys(), ...departureLists.flat()]);
	return { all, byApproach, approachOf };
}

/** The airports these positions cover, or null for all of Indy Center. */
export function coveredAirports(
	positions: WorkedPosition[],
	coverage: Coverage
): Set<string> | null {
	const airports = new Set<string>();
	for (const position of positions) {
		const kind = kindOf(position);
		if (position.facilityId === ARTCC || kind.startsWith('CTR') || kind.startsWith('CENTER')) {
			return null;
		}
		const approach = coverage.approachOf.get(position.facilityId);
		const isApproach = /^(APP|DEP|APPROACH|DEPARTURE)/.test(kind);
		if (isApproach && approach === position.facilityId) {
			for (const airport of coverage.byApproach.get(approach) ?? []) airports.add(airport);
		} else {
			airports.add(airportOf(position.facilityId));
		}
	}
	return airports;
}
