import type { Facility } from '$lib/routing/coverage';
import { navIndex, type NavData, type NavIndex } from '$lib/routing/path';
import { DEFAULT_NAV_CRITERIA, type NavCriteria } from '$lib/routing/pbn';
import type { Adar, Adr, AircraftClass, Cdr } from '$lib/routing/types';
import { cached } from './cache';
import {
	SAMPLE_NAV,
	SAMPLE_ADARS,
	SAMPLE_ADRS,
	SAMPLE_CDR_FILE,
	SAMPLE_CDRS,
	SAMPLE_CLASSES
} from './sample-routes';

const CMS = 'https://cms.flyindycenter.com/api';
/** Open to anyone: only `positions` is read from it. */
const PUBLIC = `${CMS}/public/v1`;
/** The routing data, served only to a caller carrying `CMS_API_TOKEN` (payload 0006). */
const ROUTING = `${CMS}/routing/v1`;

/** What of the Worker's environment says where the routing data comes from. */
export type CmsEnv = {
	/** `cms` reads the CMS; anything else serves the invented sample data. */
	ROUTES_SOURCE?: string;
	/** The bearer token for the CMS's routing reads. */
	CMS_API_TOKEN?: string;
};

const fromCms = (env: CmsEnv | undefined): env is CmsEnv & { ROUTES_SOURCE: 'cms' } =>
	env?.ROUTES_SOURCE === 'cms';

/** Kept five minutes on this side, whatever the CMS says of caching. */
const FIVE_MINUTES = 5 * 60 * 1000;
const adarCache = cached<Adar[]>(FIVE_MINUTES);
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
	/** The CMS's routes: ADAR's, and the RMT, manual and event routes served with them. */
	adars: Adar[];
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

async function getJson<T>(fetcher: typeof fetch, url: string, token?: string): Promise<T> {
	const res = await fetcher(url, token ? { headers: { Authorization: `Bearer ${token}` } } : {});
	if (res.status === 401) {
		// Named for what it is, and never with the token's text. Logged here, because a cache
		// holding a good copy serves it and says nothing of the failure.
		const refused = `CMS refused CMS_API_TOKEN (401) for ${url}`;
		console.error(refused);
		throw new Error(refused);
	}
	// A 500 means the CMS couldn't build the list; it never sends an old one.
	if (!res.ok) throw new Error(`CMS answered ${res.status} for ${url}`);
	return res.json() as Promise<T>;
}

/** Reads the CMS's routing data by name: `read<T>('adars')`. Throws when there's no token. */
function routingReader(fetcher: typeof fetch, env: CmsEnv) {
	const token = env.CMS_API_TOKEN;
	if (!token) throw new Error('CMS_API_TOKEN is not set, so the CMS routing data cannot be read');
	return <T>(name: string) => getJson<T>(fetcher, `${ROUTING}/${name}`, token);
}
type Reader = ReturnType<typeof routingReader>;

/**
 * For a read the watch list can do without: if it fails with no good copy cached, it's logged
 * and `fallback` stands in, so its outage doesn't empty the list.
 */
async function optional<T>(what: string, fallback: T, read: () => Promise<T>): Promise<T> {
	try {
		return await read();
	} catch (error) {
		console.error(`${what} unavailable`, error);
		return fallback;
	}
}

function cdrData(read: Reader): Promise<CdrData> {
	return optional<CdrData>('CDRs', { file: { uploadedAt: null }, cdrs: [] }, () =>
		cdrCache('all', async () => {
			const body = await read<CdrData>('cdrs');
			// An answer in another shape is a failed read too: it mustn't break the list.
			if (!Array.isArray(body.cdrs) || !body.file) throw new Error('CMS sent no CDR list');
			return body;
		})
	);
}

/** The served criteria, with the built-in copy of any the CMS doesn't serve (ict 0017). */
async function navCriteria(read: Reader): Promise<NavCriteria[]> {
	const served = await optional<NavCriteria[]>('Navigation criteria', [], () =>
		criteriaCache('all', async () => {
			const body = await read<{ criteria: NavCriteria[] }>('nav-criteria');
			if (!Array.isArray(body.criteria)) throw new Error('CMS sent no criteria list');
			return body.criteria;
		})
	);
	const names = new Set(served.map(({ criteria }) => criteria));
	return [...served, ...DEFAULT_NAV_CRITERIA.filter(({ criteria }) => !names.has(criteria))];
}

function adrData(read: Reader): Promise<Adr[]> {
	return optional<Adr[]>('ADRs', [], () =>
		adrCache('all', async () => {
			const body = await read<{ adrs: Adr[] }>('adrs');
			if (!Array.isArray(body.adrs)) throw new Error('CMS sent no ADR list');
			return body.adrs;
		})
	);
}

/**
 * ADARs, CDRs, ADRs, the navigation criteria and every aircraft class. ADARs and CDRs are those
 * for one airport pair, or with no pair all of them.
 *
 * `ROUTES_SOURCE=cms` reads the CMS; anything else serves the invented sample data. Reading the
 * CMS never falls back to it: with no token, or when the ADARs or the classes can't be read and no
 * earlier copy is held, this throws.
 */
export async function routeData(
	fetcher: typeof fetch,
	env: CmsEnv | undefined,
	departure?: string,
	arrival?: string
): Promise<RouteData> {
	const pair = (adar: Adar) =>
		departure === undefined ||
		arrival === undefined ||
		(adar.departures.includes(departure) && adar.arrivals.includes(arrival));

	const cdrPair = (cdr: Cdr) =>
		departure === undefined ||
		arrival === undefined ||
		(cdr.departure === departure && cdr.arrival === arrival);

	if (!fromCms(env)) {
		return {
			adars: SAMPLE_ADARS.filter(pair),
			classes: SAMPLE_CLASSES,
			cdrs: SAMPLE_CDRS.filter(cdrPair),
			cdrFile: SAMPLE_CDR_FILE,
			navCriteria: DEFAULT_NAV_CRITERIA,
			adrs: SAMPLE_ADRS,
			sample: true
		};
	}

	const read = routingReader(fetcher, env);
	const query = departure && arrival ? `?${new URLSearchParams({ departure, arrival })}` : '';
	const [adars, classes, coded, criteria, adrs] = await Promise.all([
		adarCache(query || 'all', async () => {
			const body = await read<{ adars: Adar[] }>(`adars${query}`);
			if (!Array.isArray(body.adars)) throw new Error('CMS sent no ADAR list');
			return body.adars;
		}),
		classCache('all', () => read<AircraftClass[]>('aircraft-classes')),
		cdrData(read),
		navCriteria(read),
		adrData(read)
	]);
	return {
		adars,
		classes,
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
			`${PUBLIC}/positions`
		);
		const tree = new Map<string, string | null>();
		for (const { facility } of positions) tree.set(facility.id, facility.parent?.id ?? null);
		return [...tree].map(([id, parent]) => ({ id, parent }));
	});
}

const HOUR = 60 * 60 * 1000;
const navCache = cached<NavIndex>(HOUR);
const NO_NAV: NavData = { fixes: [], airports: [], airways: [], procedures: [] };

/**
 * The fixes, airports, airways and departure procedures the route map draws from, indexed. They
 * change with the NASR cycle, so they're kept an hour. Sample data unless `ROUTES_SOURCE=cms`;
 * empty when the CMS can't be read, or has none yet. Airports alone failing leaves only them out,
 * until the hour is up.
 */
export function navigation(fetcher: typeof fetch, env: CmsEnv | undefined): Promise<NavIndex> {
	if (!fromCms(env)) return Promise.resolve(navIndex(SAMPLE_NAV));
	return optional('Navigation data', navIndex(NO_NAV), () =>
		navCache('all', async () => {
			const read = routingReader(fetcher, env);
			const [fixes, airports, airways, procedures] = await Promise.all([
				read<{ fixes: NavData['fixes'] }>('fixes'),
				// The map draws without airports, so their failure doesn't empty the rest.
				optional<{ airports: NavData['airports'] }>('Airports', { airports: [] }, async () => {
					const body = await read<{ airports: NavData['airports'] }>('airports');
					if (!Array.isArray(body.airports)) throw new Error('CMS sent no airport list');
					return body;
				}),
				read<{ airways: NavData['airways'] }>('airways'),
				read<{ procedures: NavData['procedures'] }>('departure-procedures')
			]);
			const nav: NavData = {
				fixes: fixes.fixes,
				airports: airports.airports,
				airways: airways.airways,
				procedures: procedures.procedures
			};
			if (!Object.values(nav).every(Array.isArray)) {
				throw new Error('CMS sent no navigation lists');
			}
			return navIndex(nav);
		})
	);
}
