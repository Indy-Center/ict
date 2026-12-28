import { describe, expect, it, vi } from 'vitest';
import { readFilters, searchRoutes, type Filters } from '../src/lib/routing/search';
import type { Adar, Adr, AircraftClass, Cdr } from '../src/lib/routing/types';

// Invented airports, fixes, routes and classes.
function route(id: string, routeString: string, extra: Partial<Adar> = {}): Adar {
	return {
		id,
		source: 'adar',
		routeString,
		departures: ['KSMA'],
		arrivals: ['KSMB'],
		lowerAltitude: 0,
		upperAltitude: 99900,
		aircraftClasses: [],
		navRequirements: [],
		order: 1,
		event: null,
		...extra
	};
}

function adr(id: string, extra: Partial<Adr> = {}): Adr {
	return {
		id,
		airports: ['KSMA'],
		lowerAltitude: 0,
		upperAltitude: 99900,
		aircraftClasses: [],
		navRequirements: [],
		order: 1,
		autoRouteLimit: null,
		routeString: '.SMPDP1.SMPTF..',
		silentRouteString: null,
		clearanceText: null,
		procedure: null,
		contentCriteria: [],
		transitionFixes: [{ fix: 'SMPTF', kind: 'explicit', index: 0, procedure: null }],
		crossingLines: [],
		...extra
	};
}

const cdr = (code: string, extra: Partial<Cdr> = {}): Cdr => ({
	code,
	departure: 'KSMA',
	arrival: 'KSMB',
	departureFix: 'SMPCA',
	routeString: 'KSMA SMPCA J900 SMPCB KSMB',
	coordinationRequired: false,
	navEquipment: 1,
	...extra
});

const classes: AircraftClass[] = [
	{ code: 'JETS', label: 'Jets', types: ['B738'], carriers: [] },
	{ code: 'PROPS', label: 'Props', types: ['C172'], carriers: [] }
];

const lists = {
	classes,
	adars: [
		route('A1', '..SMPAA..SMPAB.SMPST1.', {
			lowerAltitude: 24000,
			aircraftClasses: ['JETS'],
			navRequirements: [{ criteria: 'rnav-arrival', priority: null }]
		}),
		route('A2', '..SMPAA.V900.SMPAC..', { upperAltitude: 17000, aircraftClasses: ['PROPS'] }),
		route('R1', '..SMPRA..SMPRB..', { source: 'rmt', arrivals: ['KSMC', 'KSMD'] }),
		route('E1', '..SMPEA..SMPEB..', {
			source: 'manual',
			order: null,
			event: { name: 'Sample Night', start: '2026-06-01T23:00:00Z', end: '2026-06-02T03:00:00Z' }
		})
	],
	cdrs: [
		cdr('SMASMB1A'),
		cdr('SMASMB2B', {
			routeString: 'KSMA SMPCC Q900 SMPCD KSMB',
			coordinationRequired: true,
			navEquipment: 3
		})
	],
	adrs: [
		adr('D1'),
		adr('D2', {
			airports: ['KSMZ'],
			routeString: null,
			silentRouteString: '.SMPDP2.SMPSF..',
			transitionFixes: [],
			navRequirements: [{ criteria: 'point-to-point', priority: null }]
		})
	]
};

const ids = (filters: Filters) => searchRoutes(lists, filters).map(({ id }) => id);

describe('route search', () => {
	it('lists every route of every source with nothing asked, in the order sources are preferred', () => {
		expect(ids({})).toEqual(['E1', 'A1', 'A2', 'R1', 'SMASMB1A', 'SMASMB2B', 'D1', 'D2']);
	});

	it('gives each route as a controller types it, with what its source says of it', () => {
		const found = searchRoutes(lists, {});
		const byId = Object.fromEntries(found.map((one) => [one.id, one]));
		expect(byId.A1).toMatchObject({
			source: 'adar',
			route: 'SMPAA SMPAB SMPST1',
			altitudes: { lower: 24000, upper: 99900 },
			classes: ['JETS'],
			navigation: 'rnav'
		});
		expect(byId.E1).toMatchObject({
			source: 'event',
			notes: ['Sample Night: 2026-06-01 23:00Z to 2026-06-02 03:00Z']
		});
		// A CDR without its airports, and with no altitudes or classes of its own.
		expect(byId.SMASMB2B).toMatchObject({
			source: 'cdr',
			label: 'SMASMB2B',
			route: 'SMPCC Q900 SMPCD',
			altitudes: null,
			navigation: 'rnav',
			notes: ['Needs coordination']
		});
		expect(byId.D1).toMatchObject({
			source: 'adr',
			arrivals: [],
			route: 'SMPDP1 SMPTF',
			notes: ['Transition fix SMPTF']
		});
		expect(byId.D2).toMatchObject({
			route: 'SMPDP2 SMPSF',
			navigation: 'point-to-point',
			notes: ['Silent']
		});
	});

	it('finds by departure, and by arrival without leaving out an ADR, which has none', () => {
		expect(ids({ departure: 'KSMZ' })).toEqual(['D2']);
		expect(ids({ arrival: 'KSMD' })).toEqual(['R1', 'D1', 'D2']);
		expect(ids({ departure: 'KSMA', arrival: 'KSMD' })).toEqual(['R1', 'D1']);
	});

	it('finds by words in the route, its id or its notes, all of which must be there', () => {
		expect(ids({ text: 'smpaa' })).toEqual(['A1', 'A2']);
		expect(ids({ text: 'SMPAA V900' })).toEqual(['A2']);
		expect(ids({ text: 'smasmb2' })).toEqual(['SMASMB2B']);
		expect(ids({ text: 'sample night' })).toEqual(['E1']);
		expect(ids({ text: 'SMPAA NOSUCH' })).toEqual([]);
	});

	it('finds by source, an event route being an event whatever the CMS files it under', () => {
		expect(ids({ source: 'event' })).toEqual(['E1']);
		expect(ids({ source: 'manual' })).toEqual([]);
		expect(ids({ source: 'cdr' })).toEqual(['SMASMB1A', 'SMASMB2B']);
	});

	it('finds by navigation', () => {
		expect(ids({ navigation: 'rnav' })).toEqual(['A1', 'SMASMB2B']);
		expect(ids({ navigation: 'point-to-point' })).toEqual(['D2']);
	});

	it('leaves out a route whose classes do not take the aircraft, or whose altitudes do not hold it', () => {
		expect(ids({ aircraft: 'C172', source: 'adar' })).toEqual(['A2']);
		// A type in no class fits only a route for any aircraft.
		expect(ids({ aircraft: 'ZZZZ', source: 'adar' })).toEqual([]);
		expect(ids({ altitude: 'FL350', source: 'adar' })).toEqual(['A1']);
		expect(ids({ altitude: '8000', source: 'adar' })).toEqual(['A2']);
		// A CDR says neither, so neither leaves it out.
		expect(ids({ aircraft: 'C172', altitude: '8000', source: 'cdr' })).toHaveLength(2);
	});

	it('reads its filters from the address, an FAA code as its airport, and drops what means nothing', () => {
		const params = new URLSearchParams({
			departure: ' sma ',
			arrival: 'ksmb',
			text: ' smpaa ',
			source: 'nonsense',
			navigation: 'rnav',
			aircraft: 'b738',
			altitude: 'high'
		});
		expect(readFilters(params)).toEqual({
			departure: 'KSMA',
			arrival: 'KSMB',
			text: 'smpaa',
			navigation: 'rnav',
			aircraft: 'B738'
		});
		expect(readFilters(new URLSearchParams())).toEqual({});
	});
});

describe('GET /routing/search', () => {
	async function load(query: string, env?: object) {
		vi.resetModules();
		const { load } = await import('../src/routes/routing/search/+page.server');
		const url = new URL(`https://tools.flyindycenter.com/routing/search${query}`);
		const fetcher = vi.fn(async () => new Response('no', { status: 500 }));
		const event = { url, fetch: fetcher, platform: env ? { env } : undefined };
		return (await load(event as never)) as Exclude<Awaited<ReturnType<typeof load>>, void>;
	}

	it('searches the sample routes when it is not reading the CMS, and says so', async () => {
		const all = await load('');
		expect(all).toMatchObject({ sample: true, failed: false, page: 1, filters: {} });
		expect(all.total).toBeGreaterThan(0);
		expect(all.routes.length).toBe(Math.min(all.total, 50));
		const none = await load('?text=NOSUCHFIXANYWHERE');
		expect(none).toMatchObject({ total: 0, routes: [], pageCount: 1 });
		// A page past the last is the last.
		expect((await load('?page=999')).page).toBe(all.pageCount);
	});

	it('says the routes could not be read, and never falls back to the sample routes', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const failed = await load('', { ROUTES_SOURCE: 'cms', CMS_API_TOKEN: 'invented' });
		expect(failed).toMatchObject({ failed: true, sample: false, total: 0, routes: [] });
	});
});
