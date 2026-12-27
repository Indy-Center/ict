/*
 * Where a route goes, for the route map (ict 0020): its text turned into points, from the CMS's
 * fixes, airways and departure procedures. What they don't hold is named as not drawn. The map's
 * view is fitted to the part near Indy Center's area (`mapRoute`, ict 0027). The same data says
 * what a filed airway or procedure passes without naming it (`routeLegs`), and what legs a filed
 * route flies (`drawLegs`), for matching ADRs.
 */
import { nauticalMiles } from './crossing';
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

/** A drawn route's point as the map is given it: the view is fitted to those in view (ict 0027). */
export type MapPoint = Point & { inView: boolean };
export type MapRoute = { points: MapPoint[]; missed: string[] };

/** What `GET /routing/map` answers: each route asked for, and the departure's ADR crossing lines. */
export type RouteMapData = {
	/** False while the CMS has no fixes: nothing can be drawn. */
	available: boolean;
	/** One for each `route` asked for, in order. */
	routes: MapRoute[];
	lines: {
		id: string;
		adr: string;
		points: { latitude: number; longitude: number }[];
		/**
		 * Where the first route asked for crosses the line, within the line's distance and on a leg
		 * it allows, as ADR matching counts it; null when it doesn't.
		 */
		crossing: { latitude: number; longitude: number } | null;
	}[];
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

/** An airway's fixes between two it names, either way round; none when either isn't on it. */
function airwayBetween(airway: Airway, entry = '', exit = ''): FixRef[] {
	const names = airway.fixes.map(({ fix }) => fix);
	const from = names.indexOf(entry);
	const to = names.indexOf(exit);
	if (from === -1 || to === -1) return [];
	return from < to ? airway.fixes.slice(from + 1, to) : airway.fixes.slice(to + 1, from).reverse();
}

/**
 * The names whose fixes decide where a route goes, for asking the CMS (ict 0027). Every one the
 * route names itself, held or not, since a far fix can share its name with a near one; and those
 * a filed airway or departure procedure passes that the index doesn't hold.
 */
export function namesToLookUp(tokens: string[], index: NavIndex): string[] {
	const names = tokens.flatMap((token, i) => {
		const procedure = index.procedures.get(token);
		const airway = index.airways.get(token);
		if (!procedure && !airway) return [token];
		const passed = procedure
			? procedureFixes(procedure, tokens[i + 1])
			: airwayBetween(airway!, tokens[i - 1], tokens[i + 1]);
		return passed.filter((ref) => !index.exact.has(key(ref))).map(({ fix }) => fix);
	});
	return [...new Set(names)];
}

/** Adds fixes to the index, but for those it holds already. */
export function addFixes(index: NavIndex, fixes: Fix[]): void {
	for (const fix of fixes) {
		if (index.exact.has(key(fix))) continue;
		index.exact.set(key(fix), fix);
		index.named.set(fix.fix, [...(index.named.get(fix.fix) ?? []), fix]);
	}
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
		const between = airwayBetween(airway, tokens[i - 1], tokens[i + 1]);
		return { token, kind: 'airway', inside: between.map(({ fix }) => fix) };
	});
}

/** Squared distance in degrees, east-west shortened for the latitude: only for comparing. */
function apart(a: { latitude: number; longitude: number }, b: Point): number {
	const east = (a.longitude - b.longitude) * Math.cos((a.latitude * Math.PI) / 180);
	return (a.latitude - b.latitude) ** 2 + east ** 2;
}

/** What a leg of a drawn route is on: an airway or a departure procedure it names, or neither. */
export type LegOn = { kind: 'direct' } | { kind: 'airway' | 'procedure'; id: string };

/** One leg of a drawn route, between two of its points. */
export type DrawnLeg = {
	from: Point;
	to: Point;
	on: LegOn;
	/**
	 * Where in the route's tokens the leg's end comes from: the fix it names, or the airway or
	 * procedure that passes it. One past the last token for the leg to the arrival airport.
	 */
	at: number;
};

/** A point of a drawn route, with what the leg into it is on and the token it comes from. */
type Placed = Point & {
	on: LegOn;
	at: number;
	/** The fix's own `inArea`; null for an airport, which has none. */
	inArea: boolean | null;
};

const DIRECT: LegOn = { kind: 'direct' };

/**
 * A route's tokens as points, in order, and what couldn't be placed. `stopped` is how many
 * points were placed before the first thing that couldn't be: past it the path is a guess.
 */
function trace(
	tokens: string[],
	departure: string,
	arrival: string,
	index: NavIndex
): { points: Placed[]; missed: string[]; stopped: number | null } {
	const points: Placed[] = [];
	const missed: string[] = [];
	let stopped: number | null = null;
	const miss = (token: string) => {
		stopped ??= points.length;
		missed.push(token);
	};
	const add = (fix: Fix | undefined, on: LegOn, at: number) => {
		if (fix && points.at(-1)?.name !== fix.fix) {
			const { fix: name, latitude, longitude, inArea } = fix;
			points.push({ name, latitude, longitude, on, at, inArea });
		}
	};
	const addAirport = (code: string, at: number) => {
		const airport = index.airports.get(code);
		if (airport) {
			const { latitude, longitude } = airport;
			points.push({ name: code, latitude, longitude, on: DIRECT, at, inArea: null });
		}
	};
	const nearest = (name: string): Fix | undefined => {
		const found = index.named.get(name) ?? [];
		const last = points.at(-1);
		if (!last) return found.find((fix) => fix.inArea) ?? found[0];
		return [...found].sort((a, b) => apart(a, last) - apart(b, last))[0];
	};

	addAirport(departure, -1);
	// The airway just flown, until the fix it is left at is placed: that leg is the airway's too.
	let leaving: LegOn | null = null;
	tokens.forEach((token, i) => {
		const next = tokens[i + 1];
		const exit = leaving;
		leaving = null;
		const procedure = index.procedures.get(token);
		if (procedure) {
			const on: LegOn = { kind: 'procedure', id: token };
			for (const ref of procedureFixes(procedure, next)) add(index.exact.get(key(ref)), on, i);
			return;
		}
		const airway = index.airways.get(token);
		if (airway) {
			const names = airway.fixes.map(({ fix }) => fix);
			const from = names.indexOf(points.at(-1)?.name ?? '');
			const to = names.indexOf(next ?? '');
			if (from === -1 || to === -1) return void miss(token);
			const on: LegOn = { kind: 'airway', id: token };
			const step = from < to ? 1 : -1;
			for (let at = from + step; at !== to; at += step) {
				add(index.exact.get(key(airway.fixes[at])), on, i);
			}
			leaving = on;
			return;
		}
		const fix = nearest(token);
		if (fix) add(fix, exit ?? DIRECT, i);
		else miss(token);
	});
	addAirport(arrival, tokens.length);
	return { points, missed, stopped };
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
	const { points, missed } = trace(tokens, departure, arrival, index);
	return {
		points: points.map(({ name, latitude, longitude }) => ({ name, latitude, longitude })),
		missed
	};
}

/** How near a fix in the area puts an airport in view, in nautical miles. */
const AIRPORT_NEAR_FIX = 20;
/** How far past a route's last point in view the next one is still in view, in nautical miles. */
const ONE_POINT_PAST = 100;

/**
 * Which of a route's points the map's view is fitted to (ict 0027): the departure airport, a fix
 * in the area, an airport near such a fix, and one point past the last of those.
 */
function inView(points: Placed[], index: NavIndex): boolean[] {
	const nearArea = (airport: Point) =>
		[...index.exact.values()].some(
			(fix) => fix.inArea && nauticalMiles(airport, fix) <= AIRPORT_NEAR_FIX
		);
	// The departure airport is the point from before the first token.
	const seen = points.map((point) => point.at === -1 || (point.inArea ?? nearArea(point)));
	const last = seen.lastIndexOf(true);
	const next = points[last + 1];
	if (last !== -1 && next && nauticalMiles(points[last], next) <= ONE_POINT_PAST) {
		seen[last + 1] = true;
	}
	return seen;
}

/** The route as `drawRoute` gives it, each point marked for whether the map's view holds it. */
export function mapRoute(
	text: string,
	departure: string,
	arrival: string,
	index: NavIndex
): MapRoute {
	const tokens = routeTokens(text, departure, arrival);
	const { points, missed } = trace(tokens, departure, arrival, index);
	const seen = inView(points, index);
	return {
		points: points.map(({ name, latitude, longitude }, i) => ({
			name,
			latitude,
			longitude,
			inView: seen[i]
		})),
		missed
	};
}

/**
 * A route's tokens, from `routeTokens()`, as the legs it flies from the departure airport, in
 * order, each with what it is on:
 * - a leg an airway gives is on that airway, the one to the fix it is left at included;
 * - a leg a departure procedure gives is on that procedure, the one into its first fix included:
 *   the runway's part isn't drawn, so from the airport that leg stands for it;
 * - any other leg is direct.
 * They stop at the first thing the route names that can't be placed, since past it the path is
 * a guess; otherwise the last is the leg to the arrival airport, when the index holds it. None
 * without a position for the departure airport: nothing says where the route starts.
 */
export function drawLegs(
	tokens: string[],
	departure: string,
	arrival: string,
	index: NavIndex
): DrawnLeg[] {
	if (!index.airports.has(departure)) return [];
	const { points, stopped } = trace(tokens, departure, arrival, index);
	const placed = stopped === null ? points : points.slice(0, stopped);
	return placed.slice(1).map((to, i) => {
		const { name, latitude, longitude } = placed[i];
		return {
			from: { name, latitude, longitude },
			to: { name: to.name, latitude: to.latitude, longitude: to.longitude },
			on: to.on,
			at: to.at
		};
	});
}
