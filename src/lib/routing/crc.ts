/**
 * CRC's dot command that sets the route of the selected aircraft. Dot commands go in the
 * Messages window, so it works in every display (ERAM, STARS, Tower Cab, ASDE-X). The route is
 * the space-separated text `formatRoute()` gives.
 */
export function amendCommand(route: string): string {
	return `.am RTE ${route.trim()}`;
}
