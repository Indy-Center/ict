/*
 * Where a drawn route crosses one of an ADR's crossing lines (ict 0020). A line stands for a
 * transition fix: ERAM uses it for a flight whose filed route passes the line without naming
 * the fix. Only the route's legs are read here; whether the line is for this flight (its
 * altitudes, airports and aircraft classes) is the ADR's to say, in `adr.ts`.
 */
import type { DrawnLeg } from './path';
import type { Adr } from './types';

export type CrossingLine = Adr['crossingLines'][number];

type Position = { latitude: number; longitude: number };

export type Crossing = {
	/** The leg that crosses the line. */
	leg: DrawnLeg;
	point: Position;
	/** Nautical miles along the route from the departure airport to the point. */
	distance: number;
};

/** The earth's mean radius, in nautical miles. */
const RADIUS = 3440.065;
/** Lets a leg that ends on a line count as crossing it, whatever the rounding. */
const SLACK = 1e-12;

type Vector = [number, number, number];

const radians = (degrees: number) => (degrees * Math.PI) / 180;

function vector({ latitude, longitude }: Position): Vector {
	const across = Math.cos(radians(latitude));
	return [
		across * Math.cos(radians(longitude)),
		across * Math.sin(radians(longitude)),
		Math.sin(radians(latitude))
	];
}

const cross = (a: Vector, b: Vector): Vector => [
	a[1] * b[2] - a[2] * b[1],
	a[2] * b[0] - a[0] * b[2],
	a[0] * b[1] - a[1] * b[0]
];

const dot = (a: Vector, b: Vector) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Nautical miles between two positions, along the great circle. */
export function nauticalMiles(a: Position, b: Position): number {
	const [from, to] = [vector(a), vector(b)];
	return RADIUS * Math.atan2(Math.hypot(...cross(from, to)), dot(from, to));
}

/**
 * Where the great-circle leg from `a` to `b` meets the one from `c` to `d`; null when they don't
 * meet, or run along each other.
 */
function meet(a: Position, b: Position, c: Position, d: Position): Position | null {
	const [A, B, C, D] = [vector(a), vector(b), vector(c), vector(d)];
	const first = cross(A, B);
	const second = cross(C, D);
	// The two great circles meet at this point and the one opposite it.
	const both = cross(first, second);
	const length = Math.hypot(...both);
	if (length < SLACK) return null;
	// On a leg when it is past the leg's start and before its end, going round the leg's way.
	const on = (p: Vector, start: Vector, end: Vector, normal: Vector) =>
		dot(cross(start, p), normal) >= -SLACK && dot(cross(p, end), normal) >= -SLACK;
	for (const side of [1, -1]) {
		const p: Vector = [
			(both[0] * side) / length,
			(both[1] * side) / length,
			(both[2] * side) / length
		];
		if (on(p, A, B, first) && on(p, C, D, second)) {
			return {
				latitude: (Math.asin(Math.max(-1, Math.min(1, p[2]))) * 180) / Math.PI,
				longitude: (Math.atan2(p[1], p[0]) * 180) / Math.PI
			};
		}
	}
	return null;
}

/** Where a leg first crosses the line, its points joined in order: the crossing nearest its start. */
function crosses(leg: DrawnLeg, points: Position[]): Position | null {
	let first: Position | null = null;
	for (let i = 1; i < points.length; i++) {
		const point = meet(leg.from, leg.to, points[i - 1], points[i]);
		if (point && (!first || nauticalMiles(leg.from, point) < nauticalMiles(leg.from, first))) {
			first = point;
		}
	}
	return first;
}

/** Is the crossed leg of a kind the line allows, and on a route its list allows? */
function allows(line: CrossingLine, { on }: DrawnLeg): boolean {
	const adapted = on.kind !== 'direct';
	if (line.applicability === 'direct' && adapted) return false;
	if (line.applicability === 'adapted' && !adapted) return false;
	if (!line.routeList) return true;
	const listed = adapted && line.routeList.routes.some(({ id }) => id === on.id);
	// A direct leg is on no listed route: it fails a required list and passes a prohibited one.
	return line.routeList.kind === 'required' ? listed : !listed;
}

/**
 * The first place the legs cross the line that counts: within the line's distance of the
 * departure airport along the route, on a leg of a kind the line allows. A crossing that doesn't
 * count is passed over, and a later one of the same line is still looked at. A line with fewer
 * than two points is never crossed.
 */
export function lineCrossing(legs: DrawnLeg[], line: CrossingLine): Crossing | null {
	if (line.points.length < 2) return null;
	let flown = 0;
	for (const leg of legs) {
		if (flown > line.distance) return null;
		const point = crosses(leg, line.points);
		if (point && allows(line, leg)) {
			const distance = flown + nauticalMiles(leg.from, point);
			if (distance <= line.distance) return { leg, point, distance };
		}
		flown += nauticalMiles(leg.from, leg.to);
	}
	return null;
}
