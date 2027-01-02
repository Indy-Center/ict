import type { Facility } from '$lib/routing/coverage';
import {
	addFixes,
	namesToLookUp,
	navIndex,
	type ArrivalProcedure,
	type NavData,
	type NavIndex
} from '$lib/routing/path';
import { isParked } from '$lib/routing/adr';
import { cdrsByPair, type CdrsByPair } from '$lib/routing/cdr';
import { DEFAULT_NAV_CRITERIA, type NavCriteria } from '$lib/routing/pbn';
import { routeTokens } from '$lib/routing/route-text';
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
const cdrCache = cached<HeldCdrs>(FIVE_MINUTES);
const criteriaCache = cached<NavCriteria[]>(FIVE_MINUTES);
const adrCache = cached<Adr[]>(FIVE_MINUTES);

type CdrData = {
	/** When the FAA's file was last uploaded to the CMS; null before that, or when unread. */
	file: { uploadedAt: string | null };
	cdrs: Cdr[];
};

/** The CDRs as held: with the index a flight's are looked up in, built when they're read. */
type HeldCdrs = CdrData & { byPair: CdrsByPair };

const indexed = (data: CdrData): HeldCdrs => ({ ...data, byPair: cdrsByPair(data.cdrs) });

export type RouteData = {
	/** The CMS's routes: ADAR's, and the RMT, manual and event routes served with them. */
	adars: Adar[];
	classes: AircraftClass[];
	cdrs: Cdr[];
	/** `cdrs` again, by departure and arrival. */
	cdrsByPair: CdrsByPair;
	cdrFile: CdrData['file'];
	/** What each criteria a route names asks of a flight plan (ict 0017). */
	navCriteria: NavCriteria[];
	/** Every ADR ERAM applies: the parked ones are dropped as they're read. */
	adrs: Adr[];
	/** True while the routes are invented, because the app isn't reading the CMS. */
	sample: boolean;
	/** True when the CDRs or the ADRs couldn't be read, and an empty list stands in for them. */
	partial?: boolean;
};

/** `what` is how a failure names the read: its URL, unless that is too long to log. */
async function getJson<T>(
	fetcher: typeof fetch,
	url: string,
	token?: string,
	what = url,
	signal?: AbortSignal
): Promise<T> {
	const res = await fetcher(url, {
		...(token ? { headers: { Authorization: `Bearer ${token}` } } : {}),
		...(signal ? { signal } : {})
	});
	if (res.status === 401) {
		// Named for what it is, and never with the token's text. Logged here, because a cache
		// holding a good copy serves it and says nothing of the failure.
		const refused = `CMS refused CMS_API_TOKEN (401) for ${what}`;
		console.error(refused);
		throw new Error(refused);
	}
	// A 500 means the CMS couldn't build the list; it never sends an old one.
	if (!res.ok) throw new Error(`CMS answered ${res.status} for ${what}`);
	return res.json() as Promise<T>;
}

/** Reads the CMS's routing data by name: `read<T>('adars')`. Throws when there's no token. */
function routingReader(fetcher: typeof fetch, env: CmsEnv) {
	const token = env.CMS_API_TOKEN;
	if (!token) throw new Error('CMS_API_TOKEN is not set, so the CMS routing data cannot be read');
	return <T>(name: string, what?: string, signal?: AbortSignal) =>
		getJson<T>(fetcher, `${ROUTING}/${name}`, token, what, signal);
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

/** What stands in for a read that failed, each told from an answer by being this very object. */
const NO_CDRS = indexed({ file: { uploadedAt: null }, cdrs: [] });
const NO_ADRS: Adr[] = [];

const SAMPLE_CDR_DATA = indexed({ file: SAMPLE_CDR_FILE, cdrs: SAMPLE_CDRS });

function cdrData(read: Reader): Promise<HeldCdrs> {
	return optional<HeldCdrs>('CDRs', NO_CDRS, () =>
		cdrCache('all', async () => {
			const body = await read<CdrData>('cdrs');
			// An answer in another shape is a failed read too: it mustn't break the list.
			if (!Array.isArray(body.cdrs) || !body.file) throw new Error('CMS sent no CDR list');
			return indexed(body);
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
	return optional<Adr[]>('ADRs', NO_ADRS, () =>
		adrCache('all', async () => {
			const body = await read<{ adrs: Adr[] }>('adrs');
			if (!Array.isArray(body.adrs)) throw new Error('CMS sent no ADR list');
			// The only place parked records are dropped, so nothing after this sees one.
			return body.adrs.filter((adr) => !isParked(adr));
		})
	);
}

/**
 * ADARs, CDRs, ADRs, the navigation criteria and every aircraft class: all of each.
 *
 * `ROUTES_SOURCE=cms` reads the CMS; anything else serves the invented sample data. Reading the
 * CMS never falls back to it: with no token, or when the ADARs or the classes can't be read and no
 * earlier copy is held, this throws.
 */
export async function routeData(
	fetcher: typeof fetch,
	env: CmsEnv | undefined
): Promise<RouteData> {
	if (!fromCms(env)) {
		return {
			adars: SAMPLE_ADARS,
			classes: SAMPLE_CLASSES,
			cdrs: SAMPLE_CDR_DATA.cdrs,
			cdrsByPair: SAMPLE_CDR_DATA.byPair,
			cdrFile: SAMPLE_CDR_DATA.file,
			navCriteria: DEFAULT_NAV_CRITERIA,
			adrs: SAMPLE_ADRS.filter((adr) => !isParked(adr)),
			sample: true
		};
	}

	const read = routingReader(fetcher, env);
	const [adars, classes, coded, criteria, adrs] = await Promise.all([
		adarCache('all', async () => {
			const body = await read<{ adars: Adar[] }>('adars');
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
		cdrs: coded.cdrs,
		cdrsByPair: coded.byPair,
		cdrFile: coded.file,
		navCriteria: criteria,
		adrs,
		sample: false,
		...(coded === NO_CDRS || adrs === NO_ADRS ? { partial: true } : {})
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
/** What stands in when the navigation data can't be read. Nothing is ever added to it. */
const NO_INDEX = navIndex(NO_NAV);

/** Whether this is the stand-in for navigation data that couldn't be read. */
export const isUnread = (index: NavIndex) => index === NO_INDEX;

/** The names already asked of the CMS for each index read from it (`lookUpFixes`). */
const askedFor = new WeakMap<NavIndex, Set<string>>();

/**
 * The fix names the ADARs and ADRs name, and those their airways and procedures pass. CDRs are
 * left out: their fixes are asked for when a flight or a map needs them.
 */
function routeFixNames({ adars, adrs }: RouteData, index: NavIndex): string[] {
	const texts = [
		...adars.map((adar) => adar.routeString),
		...adrs.flatMap((adr) => [
			adr.routeString ?? '',
			...adr.transitionFixes.map(({ fix }) => fix),
			// A line's points are positions with no names: its fix and its listed routes are named.
			...adr.crossingLines.flatMap(({ transitionFix, routeList }) => [
				transitionFix,
				...(routeList?.routes.map(({ id }) => id) ?? [])
			])
		])
	];
	return texts.flatMap((text) => namesToLookUp(routeTokens(text), index));
}

/**
 * The fixes, airports, airways, departure procedures and arrivals the route map draws from,
 * indexed. They change with the NASR cycle, so they're kept an hour. No list of fixes is read:
 * those the routes name are asked for as the rest is read, and `lookUpFixes` adds others (ict
 * 0027). `routes` gives those routes; a caller that reads them anyway passes its own read. Sample
 * data unless `ROUTES_SOURCE=cms`; empty when the CMS can't be read, or has none yet. Airports or
 * arrivals alone failing leaves only them out, until the hour is up.
 */
export function navigation(
	fetcher: typeof fetch,
	env: CmsEnv | undefined,
	routes: () => Promise<RouteData> = () => routeData(fetcher, env)
): Promise<NavIndex> {
	if (!fromCms(env)) return Promise.resolve(navIndex(SAMPLE_NAV));
	return optional('Navigation data', NO_INDEX, () =>
		navCache('all', async () => {
			const started = Date.now();
			const read = routingReader(fetcher, env);
			const [airports, airways, procedures, arrivals] = await Promise.all([
				// The map draws without airports, so their failure doesn't empty the rest.
				optional<{ airports: NavData['airports'] }>('Airports', { airports: [] }, async () => {
					const body = await read<{ airports: NavData['airports'] }>('airports');
					if (!Array.isArray(body.airports)) throw new Error('CMS sent no airport list');
					return body;
				}),
				read<{ airways: NavData['airways'] }>('airways'),
				read<{ procedures: NavData['procedures'] }>('departure-procedures'),
				// Nor does the arrivals' failure: a filed one is then named as not drawn.
				optional<ArrivalProcedure[]>('Arrival procedures', [], async () => {
					const body = await read<{ procedures: ArrivalProcedure[] }>('arrival-procedures');
					if (!Array.isArray(body.procedures)) throw new Error('CMS sent no arrival list');
					return body.procedures;
				})
			]);
			const nav: NavData = {
				fixes: [],
				airports: airports.airports,
				airways: airways.airways,
				procedures: procedures.procedures,
				arrivals
			};
			if (!Object.values(nav).every(Array.isArray)) {
				throw new Error('CMS sent no navigation lists');
			}
			const index = navIndex(nav);
			askedFor.set(index, new Set());
			// Without the routes, each fix is asked for when a flight or a map needs it.
			const data = await optional<RouteData | null>('Routes', null, routes);
			if (data) await lookUpFixes(fetcher, env, index, routeFixNames(data, index));
			console.log(
				`Navigation data read: ${index.exact.size} fixes, ${nav.airways.length} airways, ` +
					`${nav.procedures.length} procedures, ${nav.airports.length} airports, ` +
					`${Date.now() - started} ms`
			);
			return index;
		})
	);
}

/** The map's own copy of each index the watch list matches from (`mapNavigation`). */
const mapCopies = new WeakMap<NavIndex, NavIndex>();

/**
 * `navigation()` for the route map, whose lookups add to a copy: opening a map never changes what
 * the watch list matches from.
 */
export async function mapNavigation(
	fetcher: typeof fetch,
	env: CmsEnv | undefined,
	routes?: () => Promise<RouteData>
): Promise<NavIndex> {
	const index = await navigation(fetcher, env, routes);
	const asked = askedFor.get(index);
	if (!asked) return index;
	let copy = mapCopies.get(index);
	if (!copy) {
		copy = { ...index, named: new Map(index.named), exact: new Map(index.exact) };
		askedFor.set(copy, new Set(asked));
		mapCopies.set(index, copy);
	}
	return copy;
}

/** How many names one lookup asks for: they go in its URL. */
const LOOKUP_NAMES = 100;
/** A lookup not answered in this long has failed: a page is waiting on it. */
const LOOKUP_LIMIT = 5 * 1000;

/**
 * Asks the CMS for the fixes of these names and adds them to `index`, from `navigation()` or
 * `mapNavigation()`, so a route can be drawn and matched (ict 0027). Each
 * name is asked once for an index, whether or not a fix has it. A lookup that fails, or takes over
 * five seconds, is logged and leaves the index as it was, its names to be asked again: they are
 * what this returns. Nothing is asked for the sample data, or for the empty index that stands in
 * when the CMS can't be read.
 */
export async function lookUpFixes(
	fetcher: typeof fetch,
	env: CmsEnv | undefined,
	index: NavIndex,
	names: string[]
): Promise<ReadonlySet<string>> {
	const asked = askedFor.get(index);
	if (!fromCms(env) || !asked) return new Set();
	const wanted = [...new Set(names)].filter((name) => name && !asked.has(name));
	const batches: string[][] = [];
	for (let at = 0; at < wanted.length; at += LOOKUP_NAMES) {
		batches.push(wanted.slice(at, at + LOOKUP_NAMES));
	}
	const failed = await Promise.all(
		batches.map((batch) =>
			optional<string[]>('Fixes by name', batch, async () => {
				const started = Date.now();
				const ids = batch.map(encodeURIComponent).join(',');
				const read = routingReader(fetcher, env);
				const { fixes } = await read<{ fixes: NavData['fixes'] }>(
					`fixes?ids=${ids}`,
					'fixes by name',
					AbortSignal.timeout(LOOKUP_LIMIT)
				);
				if (!Array.isArray(fixes)) throw new Error('CMS sent no fix list');
				addFixes(index, fixes);
				for (const name of batch) asked.add(name);
				console.log(
					`Fixes by name: ${batch.length} names asked, ${fixes.length} fixes came back, ` +
						`${Date.now() - started} ms`
				);
				return [];
			})
		)
	);
	return new Set(failed.flat());
}
