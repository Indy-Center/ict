/** Reading and comparing route text: what a pilot filed, and what a source publishes. */

import type { Candidate } from './candidate';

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
		.map(named)
		.filter(
			(token) =>
				token &&
				!isFiller(token) &&
				token !== departure &&
				token !== arrival &&
				!/^(IFR|VFR)$/.test(token)
		);
}

/**
 * A filed route as a controller reads it (the user, 2026-12-26): no DCT, and no ICAO speed and
 * level groups, alone (`N0450F350`) or after a fix (`SMPAA/N0450F370`). The rest is the pilot's.
 */
export function shownRoute(route: string): string {
	return route
		.toUpperCase()
		.split(/\s+/)
		.map((token) => (isFiller(token.slice(token.indexOf('/') + 1)) ? named(token) : token))
		.filter((token) => token && !isFiller(token))
		.join(' ');
}

/** Text with one space between its words: a form writes a line break its own way. */
export const spaced = (text: string) => text.split(/\s+/).filter(Boolean).join(' ');

/** A token without what follows a slash: `SMPAA/N0450F370` names `SMPAA`. */
const named = (token: string) => token.split('/')[0];

/** DCT, or a speed and level group: neither names a part of the path. */
const isFiller = (token: string) => token === 'DCT' || /^[NKM]\d{3,4}([FAMS]\d{3,4})?$/.test(token);

/** True when the two name the same parts in the same order, with nothing more in either. */
export function isSamePath(a: string[], b: string[]): boolean {
	return a.length === b.length && a.every((token, i) => token === b[i]);
}

/**
 * Whether a filed route is on a given one: a CDR only as the whole path, any other when the filed
 * route follows it. A route that names nothing is direct: only a flight that filed no fix is on it.
 */
export function isOnRoute(
	filed: string[],
	route: string[],
	source: Candidate['source'] | null
): boolean {
	const whole = source === 'cdr' || route.length === 0;
	return whole ? isSamePath(filed, route) : follows(filed, route);
}

/** True when the filed route runs through the route's parts in order, side by side. */
export function follows(filed: string[], route: string[]): boolean {
	if (route.length === 0) return true;
	for (let start = 0; start + route.length <= filed.length; start++) {
		if (route.every((token, i) => filed[start + i] === token)) return true;
	}
	return false;
}
