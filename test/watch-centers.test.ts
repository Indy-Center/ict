import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { demoWatch } from '../src/lib/server/demo';
import {
	CMS_ENV,
	centerRecord,
	controller,
	fakeFetch,
	pilot,
	servedAirport,
	tower,
	tracon
} from './fixtures/feed';
import { adar } from './fixtures/routes';
import { EMPTY_NAV, servedAdr, vnasFeed } from './fixtures/watch';

// ZYY is an invented center, with invented airports: a TRACON, YYA, with a tower and an untowered
// field under it, and a tower of its own, YYD.
describe("a member's own center", () => {
	const ZYY = centerRecord('ZYY', tracon('YYA', [['YYA'], ['Y1Y']], tower('YYB')), tower('YYD'));
	const airports = [
		...['YYA', 'YYB', 'YYD'].map((faa) => servedAirport(faa, { artcc: 'ZYY' })),
		servedAirport('Y1Y', { code: 'Y1Y', icao: null, artcc: 'ZYY' }),
		servedAirport('IND')
	];
	const inZyy = (cid: string, callsign: string) => {
		const seat = controller(cid, callsign, { artccId: 'ZYY' });
		if (/_(CTR|TMU)$/.test(callsign)) seat.positions[0].facilityId = 'ZYY';
		return seat;
	};
	const START = new Date('2026-06-01T12:00:00Z');
	const RECORD = 'https://data-api.vnas.vatsim.net/api/artccs/ZYY';

	beforeEach(() => {
		vi.useFakeTimers({ toFake: ['Date'], now: START });
		vi.spyOn(console, 'log').mockImplementation(() => {});
	});
	afterEach(() => {
		vi.useRealTimers();
		vi.restoreAllMocks();
	});

	/** A Worker just started, with these controllers online and a flight at each airport. */
	async function worker(online: object[] = []) {
		const state = {
			center: () => Response.json(ZYY) as Response,
			airports: () => Response.json({ airports }) as Response,
			/** Where the one ADR served, and the one ADAR, can be used from, and whose each is. */
			adr: { artcc: 'ZYY', from: ['KYYA', 'KYYB', 'KYYD', 'Y1Y', 'KIND'] },
			adar: { artcc: 'ZYY', from: [] as string[] }
		};
		const asked: string[] = [];
		const departures = ['KYYA', 'KYYB', 'KYYD', 'Y1Y', 'KIND'];
		const pilots = departures.map((departure, i) =>
			pilot(`TST${i + 1}`, { departure, arrival: 'KMEM', route: 'SMPXX SMPHB SMPYY' })
		);
		const answers = (): Record<string, object> => ({
			...EMPTY_NAV,
			adars: { adars: state.adar.from.length ? [servedAdar(state.adar)] : [] },
			adrs: {
				adrs: [servedAdr('SMPADR1', { artcc: state.adr.artcc, airports: state.adr.from })]
			},
			cdrs: { file: { uploadedAt: null }, cdrs: [] },
			'aircraft-classes': { classes: [] },
			'nav-criteria': { criteria: [] },
			'arrival-procedures': { procedures: [] }
		});
		const fetcher = fakeFetch({
			vatsim: () => Response.json({ pilots, prefiles: [] }),
			vnas: () => vnasFeed(online, new Date().toISOString()),
			center: (url) => {
				asked.push(url);
				return state.center();
			},
			cms: (url) => {
				const read = url.split('/').pop()!.split('?')[0];
				return read === 'airports' ? state.airports() : Response.json(answers()[read] ?? []);
			}
		});
		vi.resetModules();
		const { watch } = await import('../src/lib/server/watch');
		const { load } = await import('../src/routes/routing/+page.server');
		const sees = async (callsign: string) => {
			const session = { activeSession: inZyy('1', callsign) } as never;
			const { scope, flights, valid } = await watch(fetcher, CMS_ENV, session, new Date());
			return { scope, departures: [...flights, ...valid].map((f) => f.departure).sort() };
		};
		/** What `/routing` loads for them. */
		const opens = (callsign: string) =>
			load({
				fetch: fetcher,
				platform: { env: CMS_ENV },
				locals: { session: { user: { cid: '1' }, roles: [], activeSession: inZyy('1', callsign) } },
				cookies: { get: () => undefined },
				depends: () => {},
				url: new URL('https://tools.flyindycenter.com/routing')
			} as never);
		return { state, asked, sees, opens };
	}

	const servedAdar = ({ artcc, from }: { artcc: string; from: string[] }) =>
		adar('SMP1', {
			artcc,
			routeString: '..SMPAA..SMPAB..',
			departures: from,
			arrivals: ['KORD']
		});
	/** Another center's record, naming all of ZYY's airports. */
	const ANOTHERS = { artcc: 'ZID', from: ['KYYA', 'KYYB', 'KYYD', 'Y1Y', 'KIND'] };
	/** The airports read with another owning center for these, by code. */
	const owned = (by: Record<string, string | null>) => () =>
		Response.json({
			airports: airports.map((a) => (a.code in by ? { ...a, artcc: by[a.code] } : a))
		});

	it('is where its airports come from, for every level', async () => {
		const { sees, asked } = await worker();
		expect(await sees('YYA_APP')).toMatchObject({
			scope: { kind: 'session', level: 'tracon', airports: ['KYYA', 'KYYB', 'Y1Y'] },
			departures: ['KYYA', 'KYYB', 'Y1Y']
		});
		expect(await sees('YYD_TWR')).toMatchObject({
			scope: { kind: 'session', level: 'cab', airports: ['KYYD'] },
			departures: ['KYYD']
		});
		// Not KIND's, though the route served departs it too.
		const all = ['KYYA', 'KYYB', 'KYYD', 'Y1Y'];
		expect(await sees('ZYY_12_CTR')).toMatchObject({ scope: { kind: 'all' }, departures: all });
		expect(await sees('ZYY_TMU')).toMatchObject({ scope: { kind: 'pick', airports: all } });
		// One read, kept.
		expect(asked).toEqual([RECORD]);
	});

	it('is the only one whose controllers count as staffing', async () => {
		// The second says it is at YYD, for another center.
		const { sees } = await worker([inZyy('2', 'YYB_TWR'), controller('3', 'YYD_TWR')]);
		expect((await sees('ZYY_12_CTR')).scope).toMatchObject({ staffed: ['KYYB'] });
	});

	it("serves the copy kept when vNAS's record fails after an hour", async () => {
		const { sees, state, asked } = await worker();
		const first = await sees('YYA_APP');
		state.center = () => new Response('', { status: 503 });
		vi.setSystemTime(START.getTime() + 59 * 60 * 1000);
		await sees('YYA_APP');
		expect(asked).toHaveLength(1);
		vi.setSystemTime(START.getTime() + 61 * 60 * 1000);
		expect(await sees('YYA_APP')).toEqual(first);
		expect(asked).toHaveLength(2);
	});

	it("has no routes loaded while no record is its own, though another center's name its airports", async () => {
		const { sees, state } = await worker();
		state.adr = ANOTHERS;
		state.adar = ANOTHERS;
		for (const callsign of ['YYA_APP', 'YYD_TWR', 'ZYY_12_CTR', 'ZYY_TMU']) {
			expect(await sees(callsign)).toEqual({
				scope: { kind: 'unloaded', centers: ['ZYY'] },
				departures: []
			});
		}
	});

	it.each([
		['ADR', { adr: { artcc: 'ZYY', from: ['KYYD'] }, adar: ANOTHERS }],
		['ADAR', { adr: ANOTHERS, adar: { artcc: 'ZYY', from: ['KYYD'] } }]
	])('has them loaded by one %s of its own, for all of its airports', async (_, served) => {
		const { sees, state } = await worker();
		Object.assign(state, served);
		const { scope, departures } = await sees('YYA_APP');
		expect(scope).toMatchObject({ kind: 'session', airports: ['KYYA', 'KYYB', 'Y1Y'] });
		expect(scope).not.toHaveProperty('unloaded');
		expect(departures).toEqual(['KYYA', 'KYYB', 'Y1Y']);
	});

	it("leaves out an airport of a center with none loaded, and names that airport's center", async () => {
		// The approach is on: what center leaves to it is only what center watches.
		const { sees, state } = await worker([inZyy('2', 'YYA_APP')]);
		// The one ADR served names them all, and is ZYY's.
		state.airports = owned({ KYYB: 'ZXX', Y1Y: 'ZWW' });
		const unloaded = ['ZWW', 'ZXX'];
		expect(await sees('YYA_APP')).toMatchObject({
			scope: { kind: 'session', airports: ['KYYA'], unloaded },
			departures: ['KYYA']
		});
		expect(await sees('ZYY_12_CTR')).toMatchObject({
			scope: { kind: 'all', staffed: ['KYYA'], unloaded },
			departures: ['KYYA', 'KYYD']
		});
		expect(await sees('ZYY_TMU')).toMatchObject({
			scope: { kind: 'pick', airports: ['KYYA', 'KYYD'], unloaded },
			departures: ['KYYA', 'KYYD']
		});
		expect((await sees('YYB_TWR')).scope).toEqual({ kind: 'unloaded', centers: ['ZXX'] });
	});

	it('names every center of their airports when none has any loaded', async () => {
		const { sees, state } = await worker();
		state.airports = owned({ KYYA: 'ZYY', KYYB: 'ZXX', Y1Y: null });
		state.adr = ANOTHERS;
		expect((await sees('YYA_APP')).scope).toEqual({ kind: 'unloaded', centers: ['ZXX', 'ZYY'] });
	});

	it("doesn't watch an airport with no owning center, though a route served departs it", async () => {
		const { sees, state } = await worker();
		// The read doesn't hold YYD at all: vNAS's own identifier is what is left of it.
		const held = airports.filter(({ code }) => code !== 'KYYD');
		state.airports = () =>
			Response.json({ airports: held.map((a) => (a.code === 'Y1Y' ? { ...a, artcc: null } : a)) });
		state.adr.from = ['KYYA', 'Y1Y', 'YYD'];
		const { scope, departures } = await sees('YYA_APP');
		expect(scope).toMatchObject({ airports: ['KYYA', 'KYYB'] });
		expect(scope).not.toHaveProperty('unloaded');
		expect(departures).toEqual(['KYYA', 'KYYB']);
		// Nothing says whose it is, so the member's own center is named.
		expect((await sees('YYD_TWR')).scope).toEqual({ kind: 'unloaded', centers: ['ZYY'] });
	});

	it('serves the airports kept when the read fails after an hour', async () => {
		const { sees, state } = await worker();
		const first = await sees('YYA_APP');
		const failing = vi.fn(() => new Response('', { status: 503 }));
		state.airports = failing;
		vi.setSystemTime(START.getTime() + 61 * 60 * 1000);
		expect(await sees('YYA_APP')).toEqual(first);
		expect(failing).toHaveBeenCalled();
	});

	it.each(['center', 'airports'] as const)(
		'gives the page with no flights, and no redirect, when the %s read fails with nothing kept',
		async (read) => {
			const { opens, state } = await worker();
			const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
			const answering = state[read];
			state[read] = () => new Response('', { status: 503 });
			expect(await opens('YYA_APP')).toMatchObject({ signedIn: true, watch: null });
			expect(logged).toHaveBeenCalledWith('Watch unavailable', expect.any(Error));
			// It comes back by itself.
			state[read] = answering;
			expect(await opens('YYA_APP')).toMatchObject({ watch: { scope: { kind: 'session' } } });
		}
	);

	it.each([
		['fails', () => new Response('', { status: 503 }), 'vNAS answered 503 for its record of ZYY'],
		['holds no facilities', () => Response.json({}), 'vNAS sent no facilities for ZYY']
	])("can't be read when vNAS's record %s with nothing kept", async (_, center, message) => {
		const { sees, state } = await worker();
		state.center = center;
		await expect(sees('YYA_APP')).rejects.toThrow(message);
	});

	it('can be stood in by the demo, which asks nothing of the network', async () => {
		const network = vi.fn();
		const listed = ({ flights, valid }: Awaited<ReturnType<typeof demoWatch>>) => [
			flights.map((f) => f.callsign),
			valid.map((f) => f.callsign)
		];
		// Its center has routes loaded.
		const approach = await demoWatch(network, 'YYA_APP');
		expect(approach.scope).toMatchObject({
			level: 'tracon',
			airports: ['KYYA', 'KYYB', 'Y1Y'],
			staffed: ['KYYB']
		});
		expect(approach.scope).not.toHaveProperty('unloaded');
		expect(listed(approach)).toEqual([['DEMO18'], []]);
		// A TRACON with an airport of a third center, which has none.
		const both = await demoWatch(network, 'YYC_APP');
		expect(both.scope).toMatchObject({ airports: ['KYYC'], unloaded: ['ZXX'] });
		expect(listed(both)).toEqual([[], ['DEMO20']]);
		const center = await demoWatch(network, 'ZYY_CTR');
		expect(center.scope).toMatchObject({ kind: 'all', staffed: ['KYYB'], unloaded: ['ZXX'] });
		expect(listed(center)).toEqual([['DEMO18'], ['DEMO19', 'DEMO20']]);
		for (const callsign of ['ZXX_CTR', 'ZXX_TMU', 'XXA_APP', 'XXA_TWR']) {
			const { scope } = await demoWatch(network, callsign);
			expect(scope).toEqual({ kind: 'unloaded', centers: ['ZXX'] });
		}
		await expect(demoWatch(network, 'YYA_APP', 'live', false, false, true)).rejects.toThrow(
			'vNAS answered 503 for its record of ZYY'
		);
		expect((await demoWatch(network)).scope).toMatchObject({
			kind: 'pick',
			airports: ['KCMH', 'KIND', 'KLCK', 'KSDF']
		});
		expect(network).not.toHaveBeenCalled();
	});
});
