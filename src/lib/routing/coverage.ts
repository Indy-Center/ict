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
 * airports it most often shares a departure list with, a route's or an ADR's. One that shares none
 * goes to no approach: only center and traffic management have it.
 *
 * An airport is watched by the lowest level staffed there: the cab, then the TRACON, then center.
 */

/** A facility in vNAS's tree: its id and its parent's, null for ZID itself. */
export type Facility = { id: string; parent: string | null };

/** What identity says the controller is working. */
export type WorkedPosition = { facilityId: string; callsign: string };

export const ARTCC = 'ZID';

/** A tower facility's airport: `IND` is `KIND`. */
const airportOf = (facility: string) => `K${facility}`;

/** From the lowest up. The cab is delivery, ground and tower together. */
const LEVELS = ['cab', 'tracon', 'center'] as const;
export type Level = (typeof LEVELS)[number];

const LEVEL_BY_SUFFIX: Record<string, Level> = {
	DEL: 'cab',
	GND: 'cab',
	TWR: 'cab',
	APP: 'tracon',
	DEP: 'tracon',
	CTR: 'center'
};

/**
 * A position's level, null for one that's none of them (a ramp, traffic management). The callsign decides: vNAS's
 * type is the kind of facility, so a tower inside a TRACON facility, such as CVG's, is `Tracon`.
 */
export function levelOf(position: WorkedPosition): Level | null {
	const suffix = position.callsign.toUpperCase().split('_').pop() ?? '';
	return LEVEL_BY_SUFFIX[suffix] ?? null;
}

/** A ramp position, which gives no clearances. */
export const isRamp = (position: WorkedPosition) =>
	position.callsign.toUpperCase().endsWith('_RMP');

export type Coverage = {
	/** Every airport in Indy Center: tower airports, and those routes and ADRs depart from. */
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
		const level = levelOf(position);
		if (level === 'center') return null;
		// ZID's other positions (traffic management) have no airport of their own.
		if (position.facilityId === ARTCC) continue;
		const approach = coverage.approachOf.get(position.facilityId);
		if (level === 'tracon' && approach === position.facilityId) {
			for (const airport of coverage.byApproach.get(approach) ?? []) airports.add(airport);
		} else {
			airports.add(airportOf(position.facilityId));
		}
	}
	return airports;
}

/** A controller online: the position they signed on to, its level, and all they're working. */
export type Staffing = {
	level: Level | null;
	primary: WorkedPosition;
	positions: WorkedPosition[];
};

/**
 * The airports staffed at a level below this one, so theirs to watch. A controller counts at the
 * level they signed on to: a center holding an approach's positions top-down is still center.
 */
export function staffedBelow(
	level: Level | null,
	online: Staffing[],
	coverage: Coverage
): Set<string> {
	const airports = new Set<string>();
	if (!level) return airports;
	for (const other of online) {
		if (!other.level || LEVELS.indexOf(other.level) >= LEVELS.indexOf(level)) continue;
		for (const airport of coveredAirports(other.positions, coverage) ?? []) airports.add(airport);
	}
	return airports;
}

/**
 * Who covers an airport, top-down (ict 0015): the lowest level staffed there, so a center does
 * when nobody below is on. Null when nobody does. Of two at one level, the first by callsign.
 *
 * Each position counts for its own airports, at its own level or the one its controller signed on
 * to, whichever is higher: a tower that also holds the approach is the TRACON at the approach's
 * other airports, and a center that holds a tower is still center there. A position at no level,
 * such as a ramp, covers nothing.
 *
 * `staffedBelow` asks another question: which airports a level leaves to the ones under it.
 */
export function coveredBy(
	airport: string,
	online: Staffing[],
	coverage: Coverage
): { level: Level; primary: WorkedPosition } | null {
	const covering = online.flatMap(({ level: signedOn, primary, positions }) => {
		if (!signedOn) return [];
		return positions.flatMap((position) => {
			const own = levelOf(position);
			if (!own || !(coveredAirports([position], coverage)?.has(airport) ?? true)) return [];
			return [{ level: higher(own, signedOn), primary }];
		});
	});
	covering.sort(
		(a, b) =>
			LEVELS.indexOf(a.level) - LEVELS.indexOf(b.level) ||
			(a.primary.callsign < b.primary.callsign ? -1 : 1)
	);
	return covering[0] ?? null;
}

const higher = (a: Level, b: Level) => (LEVELS.indexOf(a) > LEVELS.indexOf(b) ? a : b);
