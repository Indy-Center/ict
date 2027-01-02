/**
 * Which airports a controller covers, from the positions they're working and vNAS's own record of
 * their center (ict 0033).
 *
 * - A center position covers every airport of every TRACON and tower in the record.
 * - An approach or departure position covers the airports vNAS lists under its facility, and those
 *   of the towers under it.
 * - Anything else (tower, ground, delivery) covers its own airport.
 *
 * An airport two TRACONs list is covered by both. One the record lists nowhere is covered by nobody.
 *
 * An airport is watched by the lowest level staffed there: the cab, then the TRACON, then center.
 */

/** A facility in vNAS's record of a center, which is itself the one at the top. */
export type Facility = {
	id: string;
	/** Whether it has a tower at the airport it is named for. */
	hasTower: boolean;
	/** The airports a TRACON lists as its own, as vNAS names them: by FAA identifier. */
	airports: string[];
	children: Facility[];
};

/** What an airport's code is looked up by. */
type AirportCode = { code: string; faa: string | null };

/** What identity says the controller is working. */
export type WorkedPosition = { facilityId: string; callsign: string };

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

/** One center's airports, by the codes flights and routes use. */
export type Coverage = {
	/** The center's own facility id. */
	center: string;
	/** Every airport of every TRACON and tower in the center. */
	all: Set<string>;
	/** Each facility's airports, with those of the facilities under it. */
	byFacility: Map<string, Set<string>>;
	/** The code of the airport vNAS gives this identifier. */
	codeOf: (identifier: string) => string;
};

/**
 * `airports` is the CMS's airports read: a vNAS identifier becomes the `code` of the airport with
 * that FAA identifier, and is used as written when there is none.
 */
export function buildCoverage(center: Facility, airports: AirportCode[]): Coverage {
	const codes = new Map(airports.flatMap(({ faa, code }) => (faa ? [[faa, code] as const] : [])));
	const codeOf = (identifier: string) => codes.get(identifier) ?? identifier;

	const byFacility = new Map<string, Set<string>>();
	const walk = (facility: Facility): Set<string> => {
		const own = facility.hasTower ? [facility.id] : [];
		const under = new Set([...own, ...facility.airports].map(codeOf));
		for (const child of facility.children) for (const code of walk(child)) under.add(code);
		byFacility.set(facility.id, under);
		return under;
	};
	return { center: center.id, all: walk(center), byFacility, codeOf };
}

/** Where the routes served can be used from: all that is read of them here. */
type Departures = { adars: { departures: string[] }[]; adrs: { airports: string[] }[] };

/** Which airports routing is supported at (`routingSupport`). */
export type Support = {
	/** The center that owns this airport; null for one with none, or that isn't held. */
	centerOf: (airport: string) => string | null;
	/** Whether that center has routes loaded. */
	isSupported: (airport: string) => boolean;
};

/**
 * Routing is supported at an airport when the center that owns it has routes loaded: when one ADAR
 * or ADR served departs an airport of that center, whichever airport it is. So a route at an airport
 * of a center with none of its own is never used there, and an airport no center owns has no support.
 */
export function routingSupport(
	airports: { code: string; artcc: string | null }[],
	{ adars, adrs }: Departures
): Support {
	const owners = new Map(airports.map(({ code, artcc }) => [code, artcc]));
	const centerOf = (airport: string) => owners.get(airport) ?? null;
	const departed = [...adars.flatMap((r) => r.departures), ...adrs.flatMap((r) => r.airports)];
	const loaded = new Set(departed.map(centerOf));
	const isSupported = (airport: string) => {
		const center = centerOf(airport);
		return center !== null && loaded.has(center);
	};
	return { centerOf, isSupported };
}

/** The airports these positions cover, or null for all of the center. */
export function coveredAirports(
	positions: WorkedPosition[],
	coverage: Coverage
): Set<string> | null {
	const airports = new Set<string>();
	for (const position of positions) {
		const level = levelOf(position);
		if (level === 'center') return null;
		// The center's other positions (traffic management) have no airport of their own.
		if (position.facilityId === coverage.center) continue;
		const under = level === 'tracon' ? coverage.byFacility.get(position.facilityId) : undefined;
		for (const airport of under ?? [coverage.codeOf(position.facilityId)]) airports.add(airport);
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
