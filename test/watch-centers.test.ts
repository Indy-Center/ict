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
		const state = { center: () => Response.json(ZYY) as Response };
		const asked: string[] = [];
		const departures = ['KYYA', 'KYYB', 'KYYD', 'Y1Y', 'KIND'];
		const pilots = departures.map((departure, i) =>
			pilot(`TST${i + 1}`, { departure, arrival: 'KMEM', route: 'SMPXX SMPHB SMPYY' })
		);
		const answers: Record<string, object> = {
			...EMPTY_NAV,
			adars: { adars: [] },
			adrs: { adrs: [servedAdr('SMPADR1', { airports: departures })] },
			cdrs: { file: { uploadedAt: null }, cdrs: [] },
			'nav-criteria': { criteria: [] },
			'arrival-procedures': { procedures: [] },
			airports: { airports }
		};
		const fetcher = fakeFetch({
			vatsim: () => Response.json({ pilots, prefiles: [] }),
			vnas: () => vnasFeed(online, new Date().toISOString()),
			center: (url) => {
				asked.push(url);
				return state.center();
			},
			cms: (url) => Response.json(answers[url.split('/').pop()!.split('?')[0]] ?? [])
		});
		vi.resetModules();
		const { watch } = await import('../src/lib/server/watch');
		const sees = async (callsign: string) => {
			const session = { activeSession: inZyy('1', callsign) } as never;
			const { scope, flights } = await watch(fetcher, CMS_ENV, session, new Date());
			return { scope, departures: flights.map((f) => f.departure) };
		};
		return { state, asked, sees };
	}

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
		const approach = await demoWatch(network, 'YYA_APP');
		expect(approach.scope).toMatchObject({
			level: 'tracon',
			airports: ['KYYA', 'KYYB', 'Y1Y'],
			staffed: ['KYYB']
		});
		expect(approach.valid.map((f) => f.callsign)).toEqual(['DEMO18']);
		const { valid, scope } = await demoWatch(network, 'ZYY_CTR');
		expect(scope).toMatchObject({ kind: 'all', staffed: ['KYYB'] });
		expect(valid.map((f) => f.callsign)).toEqual(['DEMO18', 'DEMO19']);
		expect((await demoWatch(network)).scope).toMatchObject({
			kind: 'pick',
			airports: ['KCMH', 'KIND', 'KLCK', 'KSDF']
		});
		expect(network).not.toHaveBeenCalled();
	});
});
