import { describe, expect, it, vi } from 'vitest';
import { readFilters, searchRoutes, type Filters } from '../src/lib/routing/search';
import {
	adar,
	adr,
	aircraftClass,
	cdr,
	classed,
	excluding,
	needs,
	transitionFix
} from './fixtures/routes';

// Invented airports, fixes, routes and classes.
const classes = [
	aircraftClass('JETS', { label: 'Jets', aircraftTypes: ['B738'] }),
	aircraftClass('PROPS', { label: 'Props', aircraftTypes: ['C172'] })
];

const lists = {
	classes,
	adars: [
		adar('A1', {
			routeString: '..SMPAA..SMPAB.SMPST1.',
			lowerAltitude: 24000,
			upperAltitude: 99900,
			classCriteria: classed('JETS'),
			ierrCriteria: [needs('SMPQ 7', null), needs('SMPN', 2)]
		}),
		adar('A2', {
			routeString: '..SMPAA.V900.SMPAC..',
			lowerAltitude: 0,
			upperAltitude: 17000,
			classCriteria: classed('PROPS')
		}),
		adar('R1', { routeString: '..SMPRA..SMPRB..', source: 'rmt', arrivals: ['KSMC', 'KSMD'] }),
		adar('E1', {
			routeString: '..SMPEA..SMPEB..',
			source: 'manual',
			order: null,
			event: { name: 'Sample Night', start: '2026-06-01T23:00:00Z', end: '2026-06-02T03:00:00Z' }
		})
	],
	cdrs: [
		cdr('SMASMB1A', { routeString: 'KSMA SMPCA J900 SMPCB KSMB' }),
		cdr('SMASMB2B', {
			routeString: 'KSMA SMPCC Q900 SMPCD KSMB',
			coordinationRequired: true,
			navEquipment: 3
		})
	],
	adrs: [
		adr('D1', { routeString: '.SMPDP1.SMPTF..', transitionFixes: [transitionFix('SMPTF')] }),
		adr('D2', {
			airports: ['KSMZ'],
			routeString: null,
			silentRouteString: '.SMPDP2.SMPSF..',
			transitionFixes: [],
			ierrCriteria: [needs('SMPN', null)]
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
			artcc: 'ZYY',
			route: 'SMPAA SMPAB SMPST1',
			altitudes: { lower: 24000, upper: 99900 },
			classes: classed('JETS'),
			// As adapted, in the record's order.
			criteria: ['SMPQ 7', 'SMPN'],
			navEquipment: null
		});
		expect(byId.A2.criteria).toEqual([]);
		expect(byId.E1).toMatchObject({
			source: 'event',
			notes: ['Sample Night: 2026-06-01 23:00Z to 2026-06-02 03:00Z']
		});
		// A CDR without its airports, and with no altitudes or classes of its own.
		expect(byId.SMASMB2B).toMatchObject({
			source: 'cdr',
			artcc: null,
			label: 'SMASMB2B',
			route: 'SMPCC Q900 SMPCD',
			altitudes: null,
			// The FAA's number, and none of the criteria ICT judges one by.
			criteria: [],
			navEquipment: 3,
			notes: ['Needs coordination']
		});
		expect(byId.D1).toMatchObject({
			source: 'adr',
			artcc: 'ZYY',
			arrivals: [],
			route: 'SMPDP1 SMPTF',
			notes: ['Transition fix SMPTF']
		});
		expect(byId.D2).toMatchObject({
			route: 'SMPDP2 SMPSF',
			criteria: ['SMPN'],
			navEquipment: null,
			notes: ['Silent']
		});
	});

	it.each([
		['its clearance text without DIRECT', 'SMPSA SMPSB DIRECT', 'SMPSA SMPSB', []],
		['the word DIRECT when that is all its text says', 'DIRECT', 'DIRECT', []],
		['its silent route, as Silent, with no text', null, 'SMPSF', ['Silent']]
	])('lists a silent ADAR or ADR by %s', (_, clearanceSupportAlphas, route, notes) => {
		const silent = {
			routeString: null,
			silentRouteString: '..SMPSF..',
			clearanceSupportAlphas,
			transitionFixes: []
		};
		const held = { classes, adars: [adar('S1', silent)], cdrs: [], adrs: [adr('S2', silent)] };
		expect(searchRoutes(held, {})).toMatchObject([
			{ source: 'adar', id: 'S1', route, notes },
			{ source: 'adr', id: 'S2', route, notes }
		]);
	});

	it('finds by departure, and by arrival without leaving out an ADR, which has none', () => {
		expect(ids({ departure: 'KSMZ' })).toEqual(['D2']);
		expect(ids({ arrival: 'KSMD' })).toEqual(['R1', 'D1', 'D2']);
		expect(ids({ departure: 'KSMA', arrival: 'KSMD' })).toEqual(['R1', 'D1']);
	});

	it('converts only the CDRs of the airports searched for', () => {
		const read: string[] = [];
		// A CDR's route text is read only to convert it.
		const watched = (code: string, departure: string, arrival: string) => {
			const made = cdr(code, { departure, arrival });
			const { routeString } = made;
			return Object.defineProperty(made, 'routeString', {
				get: () => (read.push(code), routeString)
			});
		};
		const held = {
			...lists,
			cdrs: [
				watched('SMPAB1', 'KSMA', 'KSMB'),
				watched('SMPAC1', 'KSMA', 'KSMC'),
				watched('SMPDB1', 'KSMD', 'KSMB')
			]
		};
		const converted = (filters: Filters) => {
			read.length = 0;
			searchRoutes(held, filters);
			return [...new Set(read)];
		};
		expect(converted({ departure: 'KSMA' })).toEqual(['SMPAB1', 'SMPAC1']);
		expect(converted({ arrival: 'KSMB' })).toEqual(['SMPAB1', 'SMPDB1']);
		expect(converted({ departure: 'KSMA', arrival: 'KSMB' })).toEqual(['SMPAB1']);
		expect(converted({})).toEqual(['SMPAB1', 'SMPAC1', 'SMPDB1']);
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

	it('leaves out a route whose classes do not take the aircraft, or whose altitudes do not hold it', () => {
		expect(ids({ aircraft: 'C172', source: 'adar' })).toEqual(['A2']);
		// A type in no class fits only a route for any aircraft.
		expect(ids({ aircraft: 'ZZZZ', source: 'adar' })).toEqual([]);
		expect(ids({ altitude: 'FL350', source: 'adar' })).toEqual(['A1']);
		expect(ids({ altitude: '8000', source: 'adar' })).toEqual(['A2']);
		// A CDR says neither, so neither leaves it out.
		expect(ids({ aircraft: 'C172', altitude: '8000', source: 'cdr' })).toHaveLength(2);
	});

	it('leaves out a route that excludes the type, and keeps one whose classes say nothing of it', () => {
		const held = {
			...lists,
			adars: [
				adar('X1', { classCriteria: excluding('PROPS') }),
				adar('X2', { classCriteria: classed('UNHEARD') })
			]
		};
		const found = (aircraft: string) =>
			searchRoutes(held, { aircraft, source: 'adar' }).map(({ id }) => id);
		expect(found('C172')).toEqual(['X2']);
		expect(found('B738')).toEqual(['X1', 'X2']);
	});

	it('reads its filters from the address, an FAA code as its airport, and drops what means nothing', () => {
		const params = new URLSearchParams({
			departure: ' sma ',
			arrival: 'ksmb',
			text: ' smpaa ',
			source: 'nonsense',
			// A filter there was, which an old link may still carry.
			navigation: 'rnav',
			aircraft: 'b738',
			altitude: 'high'
		});
		expect(readFilters(params)).toEqual({
			departure: 'KSMA',
			arrival: 'KSMB',
			text: 'smpaa',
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
