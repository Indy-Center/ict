import { fitsClasses, inEvent, tier } from './candidate';
import type { Flight } from './flight';
import { eligibility, navCapability, type Eligibility, type NavOptions } from './pbn';
import type { AircraftClass, Route } from './types';

/**
 * The check that left no route, the first in the order they're applied, so the controller
 * can tell "nothing for this city pair" from "nothing at this altitude".
 */
export type NoRouteReason = 'airports' | 'event' | 'altitude' | 'aircraft' | 'navigation';

export type Pick =
	| { route: Route; eligibility: Exclude<Eligibility, 'no'> }
	| { route: null; reason: NoRouteReason };

const isRnav = (route: Route) => route.navRequirements.length > 0;

/**
 * Preferred first: by tier; then, for an aircraft that can or may fly RNAV, RNAV routes before
 * conventional ones (the user's rule, 2026-12-24); then lowest order (none last); then lowest id.
 */
export function compareRoutes(a: Route, b: Route, preferRnav = false): number {
	return (
		tier(a) - tier(b) ||
		(preferRnav ? Number(isRnav(b)) - Number(isRnav(a)) : 0) ||
		(a.order ?? Infinity) - (b.order ?? Infinity) ||
		(a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
	);
}

/** The one route for this flight, or why there's none. */
export function pickRoute(
	flight: Flight,
	routes: Route[],
	classes: AircraftClass[],
	now: Date,
	/** `assumeFromEquipment: false` leaves out the RNAV routes a pilot would have to confirm. */
	nav?: NavOptions
): Pick {
	const byCode = new Map(classes.map((found) => [found.code, found]));
	const capability = navCapability(flight.plan, nav);

	const checks: [NoRouteReason, (route: Route) => boolean][] = [
		[
			'airports',
			(route) =>
				route.departures.includes(flight.departure) && route.arrivals.includes(flight.arrival)
		],
		['event', (route) => inEvent(route, now)],
		[
			'altitude',
			(route) => flight.altitude >= route.lowerAltitude && flight.altitude <= route.upperAltitude
		],
		['aircraft', (route) => fitsClasses(route.aircraftClasses, flight, byCode)],
		['navigation', (route) => eligibility(route.navRequirements, capability) !== 'no']
	];

	let left = routes;
	for (const [reason, fits] of checks) {
		left = left.filter(fits);
		if (left.length === 0) return { route: null, reason };
	}

	// Capable or possibly capable: every route left already passed the navigation check.
	const preferRnav = capability.rnav1 || capability.areaNav;
	const [route] = [...left].sort((a, b) => compareRoutes(a, b, preferRnav));
	const verdict = eligibility(route.navRequirements, capability);
	return { route, eligibility: verdict === 'ask' ? 'ask' : 'yes' };
}
