/**
 * How the watch list and the routing audit name a route, a flight's navigation, a map link and a
 * sweatbox.
 */
import type { NavBasis } from '$lib/server/watch';
import type { SettledRoute } from './settle';

/** Each universe's name on the page: none for the live network. */
export const SWEATBOXES = {
	live: null,
	sweatbox1: 'Sweatbox 1',
	sweatbox2: 'Sweatbox 2'
} as const;

const SOURCE: Record<SettledRoute['source'], string> = {
	event: 'Event',
	adar: 'ADAR',
	manual: 'Manual',
	rmt: 'RMT',
	cdr: 'CDR',
	adr: 'ADR'
};

/** A route as its chip names it, by source and id: "CDR SMPCDR01", "ADR SMP21 · line DL999". */
export function routeName({ source, id, label }: Pick<SettledRoute, 'source' | 'id' | 'label'>) {
	return `${SOURCE[source]} ${label ?? id}`;
}

/** The best navigation the plan allows, by phase where the two differ. */
export function navigationName({ departure, arrival, pointToPoint }: NavBasis): string {
	const spec = {
		shown: 'RNAV 1',
		// Neither shown nor ruled out: taken as RNAV 1, and marked (the user, 2026-12-26).
		unsure: 'RNAV 1',
		'ruled-out': pointToPoint === 'shown' ? 'Point-to-point' : 'Conventional'
	};
	if (spec[departure] === spec[arrival]) return spec[departure];
	return `${spec[departure]} on departure, ${spec[arrival]} on arrival`;
}

/** Whether RNAV 1 is assumed: the plan neither shows it nor rules it out. */
export const navigationAssumed = ({ departure, arrival }: NavBasis) =>
	departure === 'unsure' || arrival === 'unsure';

/** What an instructor can file a flight with, in the words its Navigation row will have. */
export const NAVIGATIONS = [
	'RNAV 1',
	'RNAV 1 (assumed)',
	'Point-to-point',
	'Conventional'
] as const;
export type Navigation = (typeof NAVIGATIONS)[number];

/** Where the whole of a route opens in SkyVector (the user, 2026-12-26). */
export const skyVectorUrl = (departure: string, route: string, arrival: string) =>
	`https://skyvector.com/?fpl=${encodeURIComponent(`${departure} ${route} ${arrival}`)}`;
