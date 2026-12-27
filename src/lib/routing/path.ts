/*
 * Where a route goes, for the route map (ict 0020): its text turned into points, from the CMS's
 * fixes, airways, departure procedures and arrivals. What they don't hold is named as not drawn.
 * The map's view is fitted to the part near Indy Center's area (`mapRoute`, ict 0027). The same
 * data, but for the arrivals, says what a filed airway or procedure passes without naming it
 * (`routeLegs`), and what legs a filed route flies (`drawLegs`), for matching ADRs.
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

/** `GET /api/routing/v1/arrival-procedures`: each list of fixes runs toward the airport. */
export type ArrivalProcedure = {
	id: string;
	rnav: boolean;
	airports: string[];
	/** As far as the path is the same for every runway. */
	commonRoute: FixRef[];
	/** Two of one arrival can share an id. */
	transitions: { id: string; fixes: FixRef[] }[];
};

export type NavData = {
	fixes: Fix[];
	airports: Airport[];
	airways: Airway[];
	/** The departure procedures. */
	procedures: DepartureProcedure[];
	/** For the map only: matching never reads them. None when left out. */
	arrivals?: ArrivalProcedure[];
};

export type Point = { name: string; latitude: number; longitude: number };

export type DrawnRoute = {
	points: Point[];
	/** What the route names that couldn't be placed, in the route's order. */
	missed: string[];
};

/** A drawn route's point as the map is given it. */
export type MapPoint = Point & {
	/** The view is fitted to the points in view (ict 0027). */
	inView: boolean;
	/**
	 * Whether the leg that ends at this point is dashed: the path there isn't held (ict 0020).
	 * False for a route's first point.
	 */
	dashed: boolean;
};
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
	arrivals: Map<string, ArrivalProcedure>;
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
		procedures: new Map(nav.procedures.map((procedure) => [procedure.id, procedure])),
		arrivals: new Map((nav.arrivals ?? []).map((arrival) => [arrival.id, arrival]))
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
 * An arrival's fixes as a route flies them: a transition, then its common route. The transition
 * is the one whose id is the name filed before the arrival, or whose first fix is the point
 * before it; none if neither. Of several with that id, the one that starts at the name filed,
 * else the first.
 */
function arrivalFixes(
	arrival: ArrivalProcedure,
	filedBefore: string | undefined,
	pointBefore: string | undefined
): FixRef[] {
	const byId = arrival.transitions.filter(({ id }) => id === filedBefore);
	const transition =
		byId.find(({ fixes }) => fixes[0]?.fix === filedBefore) ??
		byId[0] ??
		arrival.transitions.find(({ fixes }) => fixes[0]?.fix === pointBefore);
	return [...(transition?.fixes ?? []), ...arrival.commonRoute];
}

/** The fix a procedure is named for: its name without the one digit that ends it. */
const namedFor = (token: string): string | undefined => /^([A-Z]+)\d$/.exec(token)?.[1];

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
 * route names itself, held or not, since a far fix can share its name with a near one; those a
 * filed airway, departure procedure or arrival passes that the index doesn't hold; and the fix a
 * procedure that gives no points is named for, when the index holds none of that name.
 */
export function namesToLookUp(tokens: string[], index: NavIndex): string[] {
	const isHeld = (ref: FixRef) => index.exact.has(key(ref));
	const lacking = (passed: FixRef[]) => passed.filter((ref) => !isHeld(ref)).map(({ fix }) => fix);
	const standIn = (token: string): string[] => {
		const name = namedFor(token);
		return name && !index.named.has(name) ? [name] : [];
	};
	const names = tokens.flatMap((token, i) => {
		const procedure = index.procedures.get(token);
		const airway = index.airways.get(token);
		if (!procedure && airway) return lacking(airwayBetween(airway, tokens[i - 1], tokens[i + 1]));
		const arrival = index.arrivals.get(token);
		if (!procedure && !arrival) return [token, ...(index.named.has(token) ? [] : standIn(token))];
		// Which transition an arrival is drawn by can depend on what this very lookup finds.
		const ways = procedure
			? [procedureFixes(procedure, tokens[i + 1])]
			: pointsBefore(tokens, i, index).map((name) => arrivalFixes(arrival!, tokens[i - 1], name));
		const held = ways.every((passed) => passed.some(isHeld));
		return [...lacking(ways.flat()), ...(held ? [] : standIn(token))];
	});
	return [...new Set(names)];
}

/**
 * The points a route could be at before this token, by name, the latest first. What the index
 * doesn't hold yet may not be placed, so they go back to the first that is sure to be; undefined
 * comes last when none is.
 */
function pointsBefore(tokens: string[], at: number, index: NavIndex): (string | undefined)[] {
	const found: string[] = [];
	for (let i = at - 1; i >= 0; i--) {
		const token = tokens[i];
		const procedure = index.procedures.get(token);
		const airway = index.airways.get(token);
		const arrival = index.arrivals.get(token);
		if (!procedure && (airway || arrival)) {
			// An airway may not be joined, and an arrival's fixes may be drawn already: none is sure.
			const passes = airway?.fixes ?? [
				...arrival!.transitions.flatMap(({ fixes }) => fixes),
				...arrival!.commonRoute
			];
			found.push(...passes.map(({ fix }) => fix));
			if (airway) continue;
		}
		if (procedure) {
			for (const ref of procedureFixes(procedure, tokens[i + 1]).reverse()) {
				found.push(ref.fix);
				if (index.exact.has(key(ref))) return found;
			}
		}
		for (const name of [procedure ? undefined : token, namedFor(token)]) {
			if (name === undefined) continue;
			found.push(name);
			if (!arrival && index.named.has(name)) return found;
		}
	}
	return [...found, undefined];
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
	dashed: boolean;
};

const DIRECT: LegOn = { kind: 'direct' };

/**
 * A route's tokens as points, in order, and what couldn't be placed. `stopped` is how many
 * points were placed before the first thing that couldn't be: past it the path is a guess.
 *
 * `forMap` also draws what only the map shows (ict 0020), never matching: a filed arrival's fixes,
 * with the leg from there to the airport dashed, since it depends on the runway; and a procedure
 * that gives no points at the fix it is named for, dashed either side.
 */
function trace(
	tokens: string[],
	departure: string,
	arrival: string,
	index: NavIndex,
	forMap = false
): { points: Placed[]; missed: string[]; stopped: number | null } {
	const points: Placed[] = [];
	const missed: string[] = [];
	let stopped: number | null = null;
	/** Which leg out of the last point is dashed: any, only one to the arrival airport, or none. */
	let dashedOut: 'any' | 'airport' | null = null;
	const miss = (token: string) => {
		stopped ??= points.length;
		missed.push(token);
	};
	const place = (point: Omit<Placed, 'dashed'>, dashed: boolean) => {
		// The first point ends no leg.
		points.push({ ...point, dashed: points.length > 0 && dashed });
		dashedOut = null;
	};
	const add = (fix: Fix | undefined, on: LegOn, at: number, dashed = false) => {
		if (fix && points.at(-1)?.name !== fix.fix) {
			const { fix: name, latitude, longitude, inArea } = fix;
			place({ name, latitude, longitude, on, at, inArea }, dashed || dashedOut === 'any');
		}
	};
	const addAirport = (code: string, at: number) => {
		const airport = index.airports.get(code);
		if (airport) {
			const { latitude, longitude } = airport;
			const point = { name: code, latitude, longitude, on: DIRECT, at, inArea: null };
			place(point, dashedOut !== null);
		}
	};
	const isDrawn = (fix: Fix) =>
		points.some(
			({ name, latitude, longitude }) =>
				name === fix.fix && latitude === fix.latitude && longitude === fix.longitude
		);
	const nearest = (name: string): Fix | undefined => {
		const found = index.named.get(name) ?? [];
		const last = points.at(-1);
		if (!last) return found.find((fix) => fix.inArea) ?? found[0];
		return [...found].sort((a, b) => apart(a, last) - apart(b, last))[0];
	};
	/** Draws a procedure at the fix it is named for. False when none is held. */
	const addStandIn = (token: string, at: number): boolean => {
		const name = forMap ? namedFor(token) : undefined;
		const fix = name === undefined ? undefined : nearest(name);
		if (!fix) return false;
		add(fix, DIRECT, at, true);
		dashedOut = 'any';
		return true;
	};
	const heldOf = (refs: FixRef[]) => refs.flatMap((ref) => index.exact.get(key(ref)) ?? []);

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
			const fixes = heldOf(procedureFixes(procedure, next));
			for (const fix of fixes) add(fix, on, i);
			// A vectored one with no such fix is passed over, and isn't missed.
			if (fixes.length === 0) addStandIn(token, i);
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
		const filed = forMap ? index.arrivals.get(token) : undefined;
		if (filed) {
			const fixes = heldOf(arrivalFixes(filed, tokens[i - 1], points.at(-1)?.name));
			if (fixes.length > 0) {
				for (const fix of fixes) if (!isDrawn(fix)) add(fix, DIRECT, i);
				dashedOut = 'airport';
				return;
			}
		}
		const fix = nearest(token);
		if (fix) add(fix, exit ?? DIRECT, i);
		else if (!addStandIn(token, i)) miss(token);
	});
	addAirport(arrival, tokens.length);
	return { points, missed, stopped };
}

/**
 * The route as points. A departure procedure gives its common route, then the transition the
 * route names next; the runway's own part isn't drawn, since the plan doesn't say the runway. An
 * airway gives the fixes between the ones named either side of it. A name several fixes share
 * goes to the nearest to the point before it. An arrival gives the transition filed, then its
 * common route, and a procedure that gives no points is drawn at the fix it is named for (ict
 * 0020). The route starts at the departure airport and ends at the arrival; one the index doesn't
 * hold is left out, and isn't counted as missed.
 */
export function drawRoute(
	text: string,
	departure: string,
	arrival: string,
	index: NavIndex
): DrawnRoute {
	const tokens = routeTokens(text, departure, arrival);
	const { points, missed } = trace(tokens, departure, arrival, index, true);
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

/**
 * The route as `drawRoute` gives it, each point marked for whether the map's view holds it and
 * whether the leg into it is dashed.
 */
export function mapRoute(
	text: string,
	departure: string,
	arrival: string,
	index: NavIndex
): MapRoute {
	const tokens = routeTokens(text, departure, arrival);
	const { points, missed } = trace(tokens, departure, arrival, index, true);
	const seen = inView(points, index);
	return {
		points: points.map(({ name, latitude, longitude, dashed }, i) => ({
			name,
			latitude,
			longitude,
			inView: seen[i],
			dashed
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
 * a guess, and a filed arrival is one such thing: its fixes are the map's only. Otherwise the last
 * is the leg to the arrival airport, when the index holds it. None without a position for the
 * departure airport: nothing says where the route starts.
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
