/*
 * Where a route goes, for the route map (ict 0020): its text turned into points, from the CMS's
 * fixes, airways and departure procedures. Those cover Indy Center's area and a little past, so a
 * route is drawn as far as they go and the rest is named as not drawn. The same data says what
 * a filed airway or procedure passes without naming it (`routeLegs`), for matching ADRs.
 */
import { routeTokens } from './route-text';

/** A fix as a route names it: fixes in different regions share names. */
type FixRef = { fix: string; region: string };

/** `GET /api/routing/v1/fixes`. */
export type Fix = FixRef & {
	/** `WAYPOINT`, or a navaid: `VOR`, `TACAN`, `DME` or `NDB`. */
	kind: string;
	/** Decimal degrees, north positive. */
	latitude: number;
	/** East positive. */
	longitude: number;
	inArea: boolean;
};

/** `GET /api/routing/v1/airports`: every airport the CMS has a position for. */
export type Airport = {
	/** ICAO, or the FAA's where it has none. */
	code: string;
	name: string | null;
	/** Decimal degrees, north positive. */
	latitude: number;
	/** East positive. */
	longitude: number;
};

/** `GET /api/routing/v1/airways`. */
export type Airway = { id: string; fixes: FixRef[] };

/** `GET /api/routing/v1/departure-procedures`. */
export type DepartureProcedure = {
	id: string;
	rnav: boolean;
	commonRoute: FixRef[];
	airports: { airport: string; runwayTransitions: { id: string; fixes: FixRef[] }[] }[];
	transitions: { id: string; fixes: FixRef[] }[];
};

export type NavData = {
	fixes: Fix[];
	airports: Airport[];
	airways: Airway[];
	procedures: DepartureProcedure[];
};

export type Point = { name: string; latitude: number; longitude: number };

export type DrawnRoute = {
	points: Point[];
	/** What the route names that couldn't be placed, in the route's order. */
	missed: string[];
};

/** What `GET /routing/map` answers: each route asked for, and the departure's ADR crossing lines. */
export type RouteMapData = {
	/** False while the CMS has no fixes: nothing can be drawn. */
	available: boolean;
	/** One for each `route` asked for, in order. */
	routes: DrawnRoute[];
	lines: { id: string; adr: string; points: { latitude: number; longitude: number }[] }[];
};

export type NavIndex = {
	named: Map<string, Fix[]>;
	exact: Map<string, Fix>;
	airports: Map<string, Airport>;
	airways: Map<string, Airway>;
	procedures: Map<string, DepartureProcedure>;
};

const key = ({ fix, region }: FixRef) => `${fix}/${region}`;

export function navIndex(nav: NavData): NavIndex {
	const named = new Map<string, Fix[]>();
	for (const fix of nav.fixes) named.set(fix.fix, [...(named.get(fix.fix) ?? []), fix]);
	return {
		named,
		exact: new Map(nav.fixes.map((fix) => [key(fix), fix])),
		airports: new Map(nav.airports.map((airport) => [airport.code, airport])),
		airways: new Map(nav.airways.map((airway) => [airway.id, airway])),
		procedures: new Map(nav.procedures.map((procedure) => [procedure.id, procedure]))
	};
}

/**
 * A departure procedure's fixes as a route flies them: its common route, then the transition the
 * route names next, by its id or its last fix. The runway's own part is left out, since the plan
 * doesn't say the runway. None for a vectored procedure.
 */
function procedureFixes(procedure: DepartureProcedure, next: string | undefined): FixRef[] {
	const transition = procedure.transitions.find(
		({ id, fixes }) => id === next || fixes.at(-1)?.fix === next
	);
	return [...procedure.commonRoute, ...(transition?.fixes ?? [])];
}

/**
 * One part of a filed route, and the fixes it passes without naming them, in order:
 * - an airway: its fixes between the points filed either side of it, either way round. None for
 *   an airway the index doesn't hold, or whose entry or exit isn't on it.
 * - a departure procedure the index holds: its fixes, but for the one filed after it.
 * - anything else, a fix or an arrival: none.
 */
export type Leg = { token: string; kind: 'named' | 'airway' | 'procedure'; inside: string[] };

/** The filed route's tokens, from `routeTokens()`, each with what it stands for. */
export function routeLegs(tokens: string[], index: NavIndex): Leg[] {
	return tokens.map((token, i) => {
		const procedure = index.procedures.get(token);
		if (procedure) {
			const names = procedureFixes(procedure, tokens[i + 1]).map(({ fix }) => fix);
			const inside = [...new Set(names)].filter((name) => name !== tokens[i + 1]);
			return { token, kind: 'procedure', inside };
		}
		const airway = index.airways.get(token);
		if (!airway) return { token, kind: 'named', inside: [] };
		const names = airway.fixes.map(({ fix }) => fix);
		const from = names.indexOf(tokens[i - 1] ?? '');
		const to = names.indexOf(tokens[i + 1] ?? '');
		if (from === -1 || to === -1) return { token, kind: 'airway', inside: [] };
		const between = from < to ? names.slice(from + 1, to) : names.slice(to + 1, from).reverse();
		return { token, kind: 'airway', inside: between };
	});
}

/** Squared distance in degrees, east-west shortened for the latitude: only for comparing. */
function apart(a: { latitude: number; longitude: number }, b: Point): number {
	const east = (a.longitude - b.longitude) * Math.cos((a.latitude * Math.PI) / 180);
	return (a.latitude - b.latitude) ** 2 + east ** 2;
}

/**
 * The route as points. A departure procedure gives its common route, then the transition the
 * route names next; the runway's own part isn't drawn, since the plan doesn't say the runway. An
 * airway gives the fixes between the ones named either side of it. A name several fixes share
 * goes to the nearest to the point before it. The route starts at the departure airport and ends
 * at the arrival; one the index doesn't hold is left out, and isn't counted as missed.
 */
export function drawRoute(
	text: string,
	departure: string,
	arrival: string,
	index: NavIndex
): DrawnRoute {
	const tokens = routeTokens(text, departure, arrival);
	const points: Point[] = [];
	const missed: string[] = [];
	const add = (fix: Fix | undefined) => {
		if (fix && points.at(-1)?.name !== fix.fix) {
			points.push({ name: fix.fix, latitude: fix.latitude, longitude: fix.longitude });
		}
	};
	const addAirport = (code: string) => {
		const airport = index.airports.get(code);
		if (airport) {
			points.push({ name: code, latitude: airport.latitude, longitude: airport.longitude });
		}
	};
	const nearest = (name: string): Fix | undefined => {
		const found = index.named.get(name) ?? [];
		const last = points.at(-1);
		if (!last) return found.find((fix) => fix.inArea) ?? found[0];
		return [...found].sort((a, b) => apart(a, last) - apart(b, last))[0];
	};

	addAirport(departure);
	tokens.forEach((token, i) => {
		const next = tokens[i + 1];
		const procedure = index.procedures.get(token);
		if (procedure) {
			for (const ref of procedureFixes(procedure, next)) add(index.exact.get(key(ref)));
			return;
		}
		const airway = index.airways.get(token);
		if (airway) {
			const names = airway.fixes.map(({ fix }) => fix);
			const from = names.indexOf(points.at(-1)?.name ?? '');
			const to = names.indexOf(next ?? '');
			if (from === -1 || to === -1) return void missed.push(token);
			const step = from < to ? 1 : -1;
			for (let at = from + step; at !== to; at += step) add(index.exact.get(key(airway.fixes[at])));
			return;
		}
		const fix = nearest(token);
		if (fix) add(fix);
		else missed.push(token);
	});
	addAirport(arrival);
	return { points, missed };
}
