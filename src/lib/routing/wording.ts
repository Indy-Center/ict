/**
 * How the watch list and the routing audit name a route, a map link and a sweatbox, and the
 * navigation an instructor files.
 */
import type { SettledRoute } from './settle';

/** Each universe's name on the page: none for the live network. */
export const SWEATBOXES = {
	live: null,
	sweatbox1: 'Sweatbox 1',
	sweatbox2: 'Sweatbox 2'
} as const;

/** An event route is named for who issues it, traffic management (the user, 2026-12-28). */
const SOURCE: Record<SettledRoute['source'], string> = {
	event: 'TMU',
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

/** Centers in a sentence: "ZAA", "ZAA and ZBB", "ZAA, ZBB and ZCC". */
export const centerNames = (centers: string[]) =>
	[centers.slice(0, -1).join(', '), ...centers.slice(-1)].filter(Boolean).join(' and ');

/**
 * What an instructor can file a flight with: what its plan says it can do, in the FAA's words where
 * it has them. "General RNAV" is "the ability to fly direct from one navaid or waypoint to another"
 * (FAA En Route Automation Flight Planning Interface Guide 3.2, 4.2.3). "Conventional" is ICT's own.
 */
export const NAVIGATIONS = ['RNAV 1', 'RNAV 1 (assumed)', 'General RNAV', 'Conventional'] as const;
export type Navigation = (typeof NAVIGATIONS)[number];

/**
 * The badge on a flight a controller assigned a route to, in either list (the user, 2026-12-28:
 * it was "Assigned", and only on a valid flight): the route its chip names is a controller's pick,
 * not the rules'.
 */
export const MANUALLY_ASSIGNED = 'Manually assigned';

/**
 * The context `/routing` tells its rows by that the member is observing: a function, true while
 * they are. `Choice.svelte` reads it, and is the only one that needs to.
 */
export const OBSERVING = 'routing:observing';

/**
 * For a `CopyButton` at the right end of a row (the user, 2026-12-27): "Copied" shows to the
 * button's left, so the button stays where it was pressed. Centerline's puts the message on the
 * right and has no option for it; this turns its two parts round and moves the message's gap to
 * the other side. A deviation from Centerline the user approved, to go once it has the option.
 */
export const COPIED_ON_LEFT =
	'flex-row-reverse [&>[role=status]>span]:ms-0 [&>[role=status]>span]:me-2';

/**
 * A new-tab link's name for a screen reader, as its `aria-label`. Not hidden text inside the link:
 * that would be copied with a route selected from the page.
 */
export const NEW_TAB = (text: string) => `${text} (opens in a new tab)`;

/** The word for a route with no fix in it: shown to the controller, never given to copy (ict 0034). */
export const DIRECT = 'DIRECT';

/** A route to give as the page shows it and the record stores it, one with no fix in it included. */
export const routeWords = (text: string) => text || DIRECT;

/** The route those words are of: empty for DIRECT, the word being ICT's and not a place. */
export const routeOfWords = (words: string) => (words === DIRECT ? '' : words);

/** Where the whole of a route opens in SkyVector (the user, 2026-12-26). */
export function skyVectorUrl(departure: string, route: string, arrival: string): string {
	const parts = [departure, routeOfWords(route), arrival].filter(Boolean);
	return `https://skyvector.com/?fpl=${encodeURIComponent(parts.join(' '))}`;
}
