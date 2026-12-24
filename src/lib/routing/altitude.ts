/**
 * Altitude for direction of flight (14 CFR 91.179, IFR): on a magnetic course of 0-179 an odd
 * thousand, on 180-359 an even one; above FL410, eastbound FL450, FL490 and up by 4,000, and
 * westbound FL430, FL470 and up.
 *
 * The course is the great circle from departure to arrival, made magnetic with a straight-line
 * fit of ZID's variation (about 3°W in the west of it to 8°W in the east). A filed route can
 * bend away from that line, so courses within `MARGIN` of north or south aren't judged.
 */

export type LatLon = [number, number];

/** Degrees either side of 0° and 180° where the direction isn't judged. */
export const MARGIN = 5;

/** Below this, terrain and the airport decide, not the direction of flight. */
const LOWEST = 3000;

const radians = (degrees: number) => (degrees * Math.PI) / 180;
const degrees = (rad: number) => (rad * 180) / Math.PI;

/** The initial true course from one point to another, 0-360. */
export function trueCourse([lat1, lon1]: LatLon, [lat2, lon2]: LatLon): number {
	const φ1 = radians(lat1);
	const φ2 = radians(lat2);
	const Δλ = radians(lon2 - lon1);
	const y = Math.sin(Δλ) * Math.cos(φ2);
	const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
	return (degrees(Math.atan2(y, x)) + 360) % 360;
}

/**
 * Magnetic variation in ZID, east positive: about -4.3° at Indianapolis, -7.2° at Columbus and
 * -3.3° at Evansville (NOAA's model for 2026). Only right inside and near ZID.
 */
export function zidVariation(longitude: number): number {
	return -4.3 - 0.85 * (longitude + 86.3);
}

/** The magnetic course from a ZID departure to the arrival. */
export function magneticCourse(departure: LatLon, arrival: LatLon): number {
	const course = trueCourse(departure, arrival) - zidVariation(departure[1]);
	return (course + 360) % 360;
}

/** A right altitude for the direction: eastbound for magnetic 0-179. */
export function rightForDirection(feet: number, eastbound: boolean): boolean {
	if (feet % 1000 !== 0) return false;
	const thousands = feet / 1000;
	if (feet <= 41000) return thousands % 2 === (eastbound ? 1 : 0);
	const first = eastbound ? 45 : 43;
	return thousands >= first && (thousands - first) % 4 === 0;
}

export type AltitudeCheck =
	| { status: 'ok' | 'not-judged'; course: number | null }
	| {
			status: 'wrong';
			course: number;
			eastbound: boolean;
			/** The nearest right altitudes below and above, either missing at the ends. */
			suggestions: number[];
	  };

export function checkAltitude(feet: number, course: number | null): AltitudeCheck {
	if (course === null || feet < LOWEST) return { status: 'not-judged', course };
	const fromNorth = Math.min(course, 360 - course);
	const fromSouth = Math.abs(course - 180);
	if (fromNorth < MARGIN || fromSouth < MARGIN) return { status: 'not-judged', course };

	const eastbound = course < 180;
	if (rightForDirection(feet, eastbound)) return { status: 'ok', course };

	const suggestions: number[] = [];
	const start = Math.floor(feet / 1000) * 1000;
	for (let below = start; below >= LOWEST; below -= 1000) {
		if (below < feet && rightForDirection(below, eastbound)) {
			suggestions.push(below);
			break;
		}
	}
	for (let above = start + 1000; above <= 60000; above += 1000) {
		if (rightForDirection(above, eastbound)) {
			suggestions.push(above);
			break;
		}
	}
	return { status: 'wrong', course, eastbound, suggestions };
}

/** `FL350` at and above 18,000 feet, `11,000 ft` below. */
export function formatAltitude(feet: number): string {
	return feet >= 18000
		? `FL${String(Math.round(feet / 100)).padStart(3, '0')}`
		: `${feet.toLocaleString('en-US')} ft`;
}
