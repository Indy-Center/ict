import type { Facility } from '$lib/routing/coverage';
import type { AircraftClass, Cdr, Route } from '$lib/routing/types';
import { cached } from './cache';
import { SAMPLE_CDR_FILE, SAMPLE_CDRS, SAMPLE_CLASSES, SAMPLE_ROUTES } from './sample-routes';

const CMS = 'https://cms.flyindycenter.com/api/public/v1';

/** The CMS caches five minutes; so does this side, as the tech docs' CMS API page says. */
const FIVE_MINUTES = 5 * 60 * 1000;
const routeCache = cached<Route[]>(FIVE_MINUTES);
const classCache = cached<AircraftClass[]>(FIVE_MINUTES);
const facilityCache = cached<Facility[]>(FIVE_MINUTES);
const cdrCache = cached<CdrData>(FIVE_MINUTES);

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

/**
 * Routes, CDRs and every aircraft class: for one airport pair, or with no pair all of them.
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
			sample: true
		};
	}

	const query = departure && arrival ? `?${new URLSearchParams({ departure, arrival })}` : '';
	const [routes, all, coded] = await Promise.all([
		routeCache(query || 'all', async () => {
			const body = await getJson<{ routes: Route[] }>(fetcher, `${CMS}/routes${query}`);
			return body.routes;
		}),
		classes(fetcher),
		cdrData(fetcher)
	]);
	return {
		routes,
		classes: all,
		cdrs: coded.cdrs.filter(cdrPair),
		cdrFile: coded.file,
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
