import type { Facility } from '$lib/routing/coverage';
import { navIndex, type NavData, type NavIndex } from '$lib/routing/path';
import { DEFAULT_NAV_CRITERIA, type NavCriteria } from '$lib/routing/pbn';
import type { Adr, AircraftClass, Cdr, Route } from '$lib/routing/types';
import { cached } from './cache';
import {
	SAMPLE_NAV,
	SAMPLE_ADRS,
	SAMPLE_CDR_FILE,
	SAMPLE_CDRS,
	SAMPLE_CLASSES,
	SAMPLE_ROUTES
} from './sample-routes';

const CMS = 'https://cms.flyindycenter.com/api/public/v1';

/** The CMS caches five minutes; so does this side, as the tech docs' CMS API page says. */
const FIVE_MINUTES = 5 * 60 * 1000;
const routeCache = cached<Route[]>(FIVE_MINUTES);
const classCache = cached<AircraftClass[]>(FIVE_MINUTES);
const facilityCache = cached<Facility[]>(FIVE_MINUTES);
const cdrCache = cached<CdrData>(FIVE_MINUTES);
const criteriaCache = cached<NavCriteria[]>(FIVE_MINUTES);
const adrCache = cached<Adr[]>(FIVE_MINUTES);

type CdrData = {
	/** When the FAA's file was last uploaded to the CMS; null before that, or when unread. */
	file: { uploadedAt: string | null };
	cdrs: Cdr[];
};

export type RouteData = {
	routes: Route[];
	classes: AircraftClass[];
	cdrs: Cdr[];
	cdrFile: CdrData['file'];
	/** What each criteria a route names asks of a flight plan (ict 0017). */
	navCriteria: NavCriteria[];
	/** Every ADR, whatever the pair asked for: they have no arrival. */
	adrs: Adr[];
	/** True while the routes are invented, because the app isn't reading the CMS. */
	sample: boolean;
};

async function getJson<T>(fetcher: typeof fetch, url: string): Promise<T> {
	const res = await fetcher(url);
	// A 500 means the CMS couldn't build the list; it never sends an old one.
	if (!res.ok) throw new Error(`CMS answered ${res.status} for ${url}`);
	return res.json() as Promise<T>;
}

function classes(fetcher: typeof fetch) {
	return classCache('all', () => getJson<AircraftClass[]>(fetcher, `${CMS}/aircraft-classes`));
}

/**
 * For a read the watch list can do without: if it fails with no good copy cached, it's logged
 * and `fallback` stands in, so its outage doesn't empty the list.
 */
async function optional<T>(what: string, fallback: T, read: Promise<T>): Promise<T> {
	try {
		return await read;
	} catch (error) {
		console.error(`${what} unavailable`, error);
		return fallback;
	}
}

function cdrData(fetcher: typeof fetch): Promise<CdrData> {
	return optional<CdrData>(
		'CDRs',
		{ file: { uploadedAt: null }, cdrs: [] },
		cdrCache('all', async () => {
			const body = await getJson<CdrData>(fetcher, `${CMS}/cdrs`);
			// An answer in another shape is a failed read too: it mustn't break the list.
			if (!Array.isArray(body.cdrs) || !body.file) throw new Error('CMS sent no CDR list');
			return body;
		})
	);
}

/** The served criteria, with the built-in copy of any the CMS doesn't serve (ict 0017). */
async function navCriteria(fetcher: typeof fetch): Promise<NavCriteria[]> {
	const served = await optional<NavCriteria[]>(
		'Navigation criteria',
		[],
		criteriaCache('all', async () => {
			const body = await getJson<{ criteria: NavCriteria[] }>(fetcher, `${CMS}/nav-criteria`);
			if (!Array.isArray(body.criteria)) throw new Error('CMS sent no criteria list');
			return body.criteria;
		})
	);
	const names = new Set(served.map(({ criteria }) => criteria));
	return [...served, ...DEFAULT_NAV_CRITERIA.filter(({ criteria }) => !names.has(criteria))];
}

function adrData(fetcher: typeof fetch): Promise<Adr[]> {
	return optional<Adr[]>(
		'ADRs',
		[],
		adrCache('all', async () => {
			const body = await getJson<{ adrs: Adr[] }>(fetcher, `${CMS}/adrs`);
			if (!Array.isArray(body.adrs)) throw new Error('CMS sent no ADR list');
			return body.adrs;
		})
	);
}

/**
 * Routes, CDRs, ADRs, the navigation criteria and every aircraft class. Routes and CDRs are those for
 * one airport pair, or with no pair all of them.
 * `ROUTES_SOURCE=cms` reads the CMS; anything else serves the invented sample data.
 */
export async function routeData(
	fetcher: typeof fetch,
	source: string | undefined,
	departure?: string,
	arrival?: string
): Promise<RouteData> {
	const pair = (route: Route) =>
		departure === undefined ||
		arrival === undefined ||
		(route.departures.includes(departure) && route.arrivals.includes(arrival));

	const cdrPair = (cdr: Cdr) =>
		departure === undefined ||
		arrival === undefined ||
		(cdr.departure === departure && cdr.arrival === arrival);

	if (source !== 'cms') {
		return {
			routes: SAMPLE_ROUTES.filter(pair),
			classes: SAMPLE_CLASSES,
			cdrs: SAMPLE_CDRS.filter(cdrPair),
			cdrFile: SAMPLE_CDR_FILE,
			navCriteria: DEFAULT_NAV_CRITERIA,
			adrs: SAMPLE_ADRS,
			sample: true
		};
	}

	const query = departure && arrival ? `?${new URLSearchParams({ departure, arrival })}` : '';
	const [routes, all, coded, criteria, adrs] = await Promise.all([
		routeCache(query || 'all', async () => {
			const body = await getJson<{ routes: Route[] }>(fetcher, `${CMS}/routes${query}`);
			return body.routes;
		}),
		classes(fetcher),
		cdrData(fetcher),
		navCriteria(fetcher),
		adrData(fetcher)
	]);
	return {
		routes,
		classes: all,
		cdrs: coded.cdrs.filter(cdrPair),
		cdrFile: coded.file,
		navCriteria: criteria,
		adrs,
		sample: false
	};
}

/** vNAS's facility tree, from the CMS's positions (public, live whatever ROUTES_SOURCE says). */
export function facilities(fetcher: typeof fetch): Promise<Facility[]> {
	return facilityCache('all', async () => {
		const positions = await getJson<{ facility: { id: string; parent: { id: string } | null } }[]>(
			fetcher,
			`${CMS}/positions`
		);
		const tree = new Map<string, string | null>();
		for (const { facility } of positions) tree.set(facility.id, facility.parent?.id ?? null);
		return [...tree].map(([id, parent]) => ({ id, parent }));
	});
}

const HOUR = 60 * 60 * 1000;
const navCache = cached<NavIndex>(HOUR);
const NO_NAV: NavData = { fixes: [], airways: [], procedures: [] };

/**
 * The fixes, airways and departure procedures the route map draws from, indexed. They change with
 * the NASR cycle, so they're kept an hour. Sample data unless `ROUTES_SOURCE=cms`; empty when the
 * CMS can't be read, or has none yet.
 */
export function navigation(fetcher: typeof fetch, source: string | undefined): Promise<NavIndex> {
	if (source !== 'cms') return Promise.resolve(navIndex(SAMPLE_NAV));
	return optional(
		'Navigation data',
		navIndex(NO_NAV),
		navCache('all', async () => {
			const [fixes, airways, procedures] = await Promise.all([
				getJson<{ fixes: NavData['fixes'] }>(fetcher, `${CMS}/fixes`),
				getJson<{ airways: NavData['airways'] }>(fetcher, `${CMS}/airways`),
				getJson<{ procedures: NavData['procedures'] }>(fetcher, `${CMS}/departure-procedures`)
			]);
			if (![fixes.fixes, airways.airways, procedures.procedures].every(Array.isArray)) {
				throw new Error('CMS sent no navigation lists');
			}
			return navIndex({
				fixes: fixes.fixes,
				airways: airways.airways,
				procedures: procedures.procedures
			});
		})
	);
}
