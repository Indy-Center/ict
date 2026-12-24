/*
 * CRC dot commands for amending a route. They go in the Messages window, so they work in every
 * display (ERAM, STARS, Tower Cab, ASDE-X). `.am RTE` amends the flight plan loaded in the
 * Flight Plan Editor, so `.fp` loads it first; that works for prefiles too.
 */

/** Loads the flight's plan into the Flight Plan Editor. */
export function loadCommand(callsign: string): string {
	return `.fp ${callsign.trim()}`;
}

/** Sets the route of the plan loaded in the Flight Plan Editor. */
export function amendCommand(route: string): string {
	return `.am RTE ${route.trim()}`;
}
