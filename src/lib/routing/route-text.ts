/** Reading and comparing route text: what a pilot filed, and what a source publishes. */

/** ADAR's dotted form as a controller types it: `..FIXAA..FIXBB.STAR1.` gives `FIXAA FIXBB STAR1`. */
export function formatRoute(routeString: string): string {
	return routeString.split('.').filter(Boolean).join(' ');
}

/**
 * The parts of a filed route that name the path: no DCT, no speed and level groups, no airports
 * at the ends, and SID or STAR transitions (`BOJID4.JST`) split into their parts.
 */
export function routeTokens(route: string, departure = '', arrival = ''): string[] {
	return route
		.toUpperCase()
		.split(/[\s.]+/)
		.map((token) => token.split('/')[0])
		.filter(
			(token) =>
				token &&
				token !== 'DCT' &&
				token !== departure &&
				token !== arrival &&
				!/^(IFR|VFR)$/.test(token) &&
				!/^[NKM]\d{3,4}([FAMS]\d{3,4})?$/.test(token)
		);
}

/** True when the filed route runs through the route's parts in order, side by side. */
export function follows(filed: string[], route: string[]): boolean {
	if (route.length === 0) return true;
	for (let start = 0; start + route.length <= filed.length; start++) {
		if (route.every((token, i) => filed[start + i] === token)) return true;
	}
	return false;
}
