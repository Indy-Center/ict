// What the tests of the watch lists share: invented flights at real ZID airports, against the
// sample routes (KIND to KORD), and a CMS that serves invented ADRs.
import { vi } from 'vitest';
import { DEFAULT_NAV_CRITERIA } from '$lib/routing/pbn';
import type { Adr } from '$lib/routing/types';
import { watch } from '$lib/server/watch';
import {
	CMS_ENV,
	controller,
	fakeFetch,
	isCenterRecord,
	pilot,
	prefile,
	servedAirport,
	ZID
} from './feed';

/** The sample RNAV route for the pair: a flight that files it is valid. */
const RNAV = 'SMPAA SMPAB SMPAR1';

/** VATSIM's feed: one departure to reroute, two that are valid, and four that are on no list. */
export const feed = {
	pilots: [
		pilot('TST1', { route: RNAV }),
		pilot('TST2', { route: 'SMPXX' }),
		pilot('TST3', { route: 'SMPXX' }, 300),
		pilot('TST4', { departure: 'EGLL', route: 'SMPXX' }),
		pilot('TST5', { route: RNAV, altitude: '' }),
		pilot('TST7', { route: RNAV, flight_rules: 'V' })
	],
	prefiles: [prefile('TST6', { route: RNAV, altitude: '25000' })]
};
export const now = new Date('2026-06-01T12:00:00Z');
/** These flights for any address of VATSIM's, vNAS's controllers included, and its record of ZID. */
const flying = (flights: object) =>
	(async (url: string) => {
		if (!url.includes('vatsim')) throw new Error(`Unexpected read: ${url}`);
		return Response.json(isCenterRecord(url) ? ZID : flights);
	}) as typeof fetch;
/** That feed, and nothing of the CMS's: for the sample routes. */
export const fetcher = flying(feed);

/** The watch for one flight plan at KIND. */
export async function watchOne(key: string, extra: object) {
	const one = flying({ pilots: [pilot('TST1', extra)], prefiles: [] });
	const session = { activeSession: controller('1', 'IND_TMU') } as never;
	return watch(one, undefined, session, now, key);
}
/** What's listed as needing attention for one flight plan at KIND, null when it isn't. */
export const listed = async (key: string, extra: object) =>
	(await watchOne(key, extra)).flights[0] ?? null;

/** An invented ADR in the CMS's shape: from KIND, through one fix, at any altitude. */
export const servedAdr = (id: string, extra: Partial<Adr> = {}): Adr => ({
	artcc: 'ZID',
	id,
	airports: ['KIND'],
	lowerAltitude: 0,
	upperAltitude: 99900,
	classCriteria: [],
	ierrCriteria: [],
	order: 1,
	autoRouteLimit: null,
	routeString: '..SMPHA..SMPHB..',
	silentRouteString: null,
	clearanceSupportAlphas: null,
	procedure: null,
	contentCriteria: [],
	transitionFixes: [{ fix: 'SMPHB', kind: 'explicit', index: null, procedure: null }],
	crossingLines: [],
	...extra
});
/** The airports read, with the two most flights here depart from. */
export const AIRPORTS = { airports: [servedAirport('IND'), servedAirport('CMH')] };
/** Navigation reads that answer, with nothing in them but those airports. */
export const EMPTY_NAV: Record<string, object> = {
	fixes: { fixes: [] },
	airports: AIRPORTS,
	airways: { airways: [] },
	'departure-procedures': { procedures: [] }
};
/**
 * The watch from one position, against a CMS that serves these ADRs and no routes or CDRs.
 * `nav` is what it answers for the navigation reads, by name: `EMPTY_NAV` unless given, and one
 * left out answers no list, a failed read. `center` is vNAS's record of the member's center.
 */
export async function watchAdrs(
	adrs: Adr[],
	plans: object[],
	callsign: string,
	others: object[] = [],
	nav: Record<string, object> = EMPTY_NAV,
	center: object = ZID
) {
	const cms = adrCms(adrs, plans, others, nav, center);
	vi.resetModules();
	const fresh = await import('$lib/server/watch');
	const session = { activeSession: controller('1', callsign) } as never;
	const lists = await fresh.watch(cms, CMS_ENV, session, now, 'adrs');
	/** The same Worker's lists this much later. */
	const later = (ms: number) =>
		fresh.watch(cms, CMS_ENV, session, new Date(now.getTime() + ms), 'adrs');
	return { ...lists, later };
}
/** That CMS, and the feeds beside it: a flight to KMEM for each plan, and these controllers on. */
export function adrCms(
	adrs: Adr[],
	plans: object[],
	others: object[] = [],
	nav: Record<string, object> = EMPTY_NAV,
	center: object = ZID
) {
	const pilots = plans.map((extra, i) => pilot(`TST${i + 1}`, { arrival: 'KMEM', ...extra }));
	return fakeFetch({
		vatsim: () => Response.json({ pilots, prefiles: [] }),
		vnas: () => vnasFeed(others),
		center: () => Response.json(center),
		cms: (url) => {
			if (url.endsWith('/nav-criteria')) return Response.json({ criteria: DEFAULT_NAV_CRITERIA });
			if (url.endsWith('/aircraft-classes')) return Response.json({ classes: [] });
			if (url.endsWith('/adrs')) return Response.json({ release: {}, adrs });
			if (url.endsWith('/adars')) return Response.json({ adars: [] });
			if (url.endsWith('/cdrs')) return Response.json({ file: { uploadedAt: null }, cdrs: [] });
			const [read, query] = (url.split('/').pop() ?? '').split('?');
			// Fixes are asked for by name: those of `nav.fixes` that are asked for.
			const held = (nav.fixes as { fixes?: { fix: string }[] } | undefined)?.fixes;
			if (read === 'fixes' && held) {
				const names = decodeURIComponent(query.slice('ids='.length)).split(',');
				return Response.json({ fixes: held.filter(({ fix }) => names.includes(fix)) });
			}
			if (read in nav) return Response.json(nav[read]);
			return Response.json([]);
		}
	});
}

/** vNAS's controller feed with these controllers on, written just now unless said. */
export const vnasFeed = (controllers: object[], updatedAt = now.toISOString()) =>
	Response.json({ updatedAt, controllers });
/** What's listed unless the member asks to see the airports staffed below. */
export const callsigns = ({ scope, flights }: Awaited<ReturnType<typeof watch>>) =>
	flights
		.filter((f) => !('staffed' in scope) || !scope.staffed.includes(f.departure))
		.map((f) => f.callsign);

/** The lists of a member who is sent no flights. */
export const nothing = { flights: [], valid: [], cdrFile: { uploadedAt: null } };
