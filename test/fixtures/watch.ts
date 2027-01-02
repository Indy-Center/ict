// What the tests of the watch lists share: invented flights at real ZID airports, against the
// sample routes (KIND to KORD), and a CMS that serves invented ADRs.
import { vi } from 'vitest';
import type { Adr } from '$lib/routing/types';
import { watch } from '$lib/server/watch';
import { CMS_ENV, controller, facilities, fakeFetch, pilot, prefile } from './feed';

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
export const positions = facilities('IND', 'CMH');
/** That feed for any address of VATSIM's, vNAS's included, and the facilities for any other. */
export const fetcher = (async (url: string) =>
	Response.json(url.includes('vatsim') ? feed : positions)) as typeof fetch;

/** The watch for one flight plan at KIND. */
export async function watchOne(key: string, extra: object) {
	const pilots = [pilot('TST1', extra)];
	const one = (async (url: string) =>
		Response.json(url.includes('vatsim') ? { pilots, prefiles: [] } : positions)) as typeof fetch;
	const session = { activeSession: controller('1', 'IND_TMU') } as never;
	return watch(one, undefined, session, now, key);
}
/** What's listed as needing attention for one flight plan at KIND, null when it isn't. */
export const listed = async (key: string, extra: object) =>
	(await watchOne(key, extra)).flights[0] ?? null;

/** An invented ADR in the CMS's shape: from KIND, through one fix, at any altitude. */
export const servedAdr = (id: string, extra: Partial<Adr> = {}): Adr => ({
	id,
	airports: ['KIND'],
	lowerAltitude: 0,
	upperAltitude: 99900,
	aircraftClasses: [],
	navRequirements: [],
	order: 1,
	autoRouteLimit: null,
	routeString: '..SMPHA..SMPHB..',
	silentRouteString: null,
	clearanceText: null,
	procedure: null,
	contentCriteria: [],
	transitionFixes: [{ fix: 'SMPHB', kind: 'explicit', index: null, procedure: null }],
	crossingLines: [],
	...extra
});
/** Navigation reads that answer, with nothing in them. */
export const EMPTY_NAV: Record<string, object> = {
	fixes: { fixes: [] },
	airports: { airports: [] },
	airways: { airways: [] },
	'departure-procedures': { procedures: [] }
};
/**
 * The watch from one position, against a CMS that serves these ADRs and no routes or CDRs.
 * `nav` is what it answers for the navigation reads, by name: nothing in them unless given, and
 * with `{}` they answer no lists, a failed read.
 */
export async function watchAdrs(
	adrs: Adr[],
	plans: object[],
	callsign: string,
	others: object[] = [],
	nav: Record<string, object> = EMPTY_NAV,
	at = now
) {
	const cms = adrCms(adrs, plans, others, nav);
	vi.resetModules();
	const fresh = await import('$lib/server/watch');
	const session = { activeSession: controller('1', callsign) } as never;
	const lists = await fresh.watch(cms, CMS_ENV, session, at, 'adrs');
	/** The same Worker's lists this much later. */
	const later = (ms: number) =>
		fresh.watch(cms, CMS_ENV, session, new Date(at.getTime() + ms), 'adrs');
	return { ...lists, later };
}
/** That CMS, and the feeds beside it: a flight to KMEM for each plan, and these controllers on. */
export function adrCms(
	adrs: Adr[],
	plans: object[],
	others: object[] = [],
	nav: Record<string, object> = EMPTY_NAV
) {
	const pilots = plans.map((extra, i) => pilot(`TST${i + 1}`, { arrival: 'KMEM', ...extra }));
	return fakeFetch({
		vatsim: () => Response.json({ pilots, prefiles: [] }),
		vnas: () => vnasFeed(others),
		cms: (url) => {
			if (url.endsWith('/nav-criteria')) return Response.json({ release: {}, criteria: [] });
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
			return Response.json(url.endsWith('/positions') ? positions : []);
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
