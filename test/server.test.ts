import { describe, expect, it, vi } from 'vitest';
import { cached } from '../src/lib/server/cache';
import { demoWatch } from '../src/lib/server/demo';
import { routeData } from '../src/lib/server/routes-api';
import { indexFeed } from '../src/lib/server/vatsim';
import { isLocked, signInUrl } from '../src/lib/server/gate';
import { watch } from '../src/lib/server/watch';

describe('cached', () => {
	it('keeps a value for its time, then refreshes', async () => {
		let clock = 0;
		const get = cached<number>(1000, () => clock);
		const load = vi.fn().mockResolvedValueOnce(1).mockResolvedValueOnce(2);
		expect(await get('k', load)).toBe(1);
		expect(await get('k', load)).toBe(1);
		clock = 1000;
		expect(await get('k', load)).toBe(2);
	});

	it('serves the last good value when a refresh fails', async () => {
		let clock = 0;
		const get = cached<number>(1000, () => clock);
		await get('k', async () => 1);
		clock = 5000;
		expect(await get('k', () => Promise.reject(new Error('down')))).toBe(1);
	});

	it('fails when there is nothing to fall back on', async () => {
		const get = cached<number>(1000);
		await expect(get('k', () => Promise.reject(new Error('down')))).rejects.toThrow('down');
	});
});

describe('indexFeed', () => {
	it('prefers a connected pilot over a prefile, and keeps pilots who have not filed', () => {
		const plan = (arrival: string) => ({ arrival }) as never;
		const flights = indexFeed({
			prefiles: [
				{ callsign: 'tst1', flight_plan: plan('KMDW') },
				{ callsign: 'TST3', flight_plan: plan('KORD') }
			],
			pilots: [
				{ callsign: 'TST1', flight_plan: plan('KORD'), groundspeed: 0 },
				{ callsign: 'TST2', flight_plan: null, groundspeed: 250 }
			]
		});
		expect(flights.get('TST1')).toEqual({
			callsign: 'TST1',
			plan: { arrival: 'KORD' },
			groundspeed: 0
		});
		expect(flights.get('TST2')?.plan).toBeNull();
		expect(flights.get('TST3')?.groundspeed).toBeNull();
	});
});
describe('routeData', () => {
	it('serves only the sample routes for the pair until the CMS is switched on', async () => {
		const fetcher = vi.fn();
		const data = await routeData(fetcher, undefined, 'KIND', 'KORD');
		expect(data.sample).toBe(true);
		expect(data.routes.length).toBeGreaterThan(0);
		expect(data.routes.every((r) => r.departures.includes('KIND'))).toBe(true);
		expect(fetcher).not.toHaveBeenCalled();
	});

	it('asks the CMS for the pair when switched on', async () => {
		const fetcher = vi.fn(async (url: string) =>
			Response.json(url.includes('/routes') ? { release: {}, routes: [] } : [])
		);
		const data = await routeData(fetcher as never, 'cms', 'KAAA', 'KBBB');
		expect(data).toEqual({ routes: [], classes: [], sample: false });
		expect(fetcher).toHaveBeenCalledWith(
			'https://cms.flyindycenter.com/api/public/v1/routes?departure=KAAA&arrival=KBBB'
		);
	});
});

describe('watch', () => {
	// Invented flights at real ZID airports, against the sample routes (KIND to KORD).
	const plan = (extra: object) => ({
		flight_rules: 'I',
		aircraft: 'B738/M-SDGIRW/LB1',
		aircraft_faa: 'B738/L',
		aircraft_short: 'B738',
		departure: 'KIND',
		arrival: 'KORD',
		altitude: '24000',
		route: 'SMPAA SMPAB SMPAR1',
		remarks: 'PBN/D1 /V/',
		...extra
	});
	const feed = {
		pilots: [
			{ callsign: 'TST1', flight_plan: plan({}), groundspeed: 0 },
			{ callsign: 'TST2', flight_plan: plan({ route: 'SMPXX' }), groundspeed: 0 },
			{ callsign: 'TST3', flight_plan: plan({ route: 'SMPXX' }), groundspeed: 300 },
			{
				callsign: 'TST4',
				flight_plan: plan({ departure: 'EGLL', route: 'SMPXX' }),
				groundspeed: 0
			},
			{ callsign: 'TST5', flight_plan: plan({ altitude: '' }), groundspeed: 0 }
		],
		prefiles: [{ callsign: 'TST6', flight_plan: plan({ altitude: '25000' }) }]
	};
	const now = new Date('2026-06-01T12:00:00Z');
	/** An invented controller in vNAS's shape, working one position. */
	const controller = (cid: string, callsign: string, extra: object = {}) => ({
		artccId: 'ZID',
		isActive: true,
		isObserver: false,
		primaryPositionId: 'p1',
		vatsimData: { cid, callsign },
		positions: [
			{
				positionId: 'p1',
				facilityId: /_(CTR|TMU)$/.test(callsign) ? 'ZID' : callsign.split('_')[0],
				defaultCallsign: callsign,
				isActive: true
			}
		],
		...extra
	});
	const positions = [
		{ facility: { id: 'ZID', parent: null } },
		{ facility: { id: 'IND', parent: { id: 'ZID' } } },
		{ facility: { id: 'CMH', parent: { id: 'ZID' } } }
	];
	const fetcher = (async (url: string) =>
		Response.json(url.includes('vatsim') ? feed : positions)) as typeof fetch;

	it('lists only ZID departures on the ground that need something, with what they need', async () => {
		const session = { activeSession: controller('1', 'IND_TMU') } as never;
		const result = await watch(fetcher, undefined, session, now, 'all');
		expect(result.scope).toMatchObject({ kind: 'pick' });
		expect(result.flights.map((f) => [f.callsign, f.status, f.settlement.issue])).toEqual([
			['TST2', 'ground', 'reroute']
		]);
	});

	/** What's listed for one flight plan at KIND, null when it isn't. */
	async function listed(key: string, extra: object) {
		const pilots = [{ callsign: 'TST1', flight_plan: plan(extra), groundspeed: 0 }];
		const one = (async (url: string) =>
			Response.json(url.includes('vatsim') ? { pilots, prefiles: [] } : positions)) as typeof fetch;
		const session = { activeSession: controller('1', 'IND_TMU') } as never;
		return (await watch(one, undefined, session, now, key)).flights[0] ?? null;
	}

	it('carries how the flight was settled, and what its plan shows of RNAV 1', async () => {
		const gps = { aircraft: 'B738/M-SDGW/LB1', remarks: '/V/' };
		expect(await listed('unsure', { ...gps, route: 'SMPXX' })).toMatchObject({
			settlement: {
				route: { id: 'SAMPLE-IND-ORD-2', text: 'SMPAA SMPAC SMPAD SMPAC2' },
				askRoute: { id: 'SAMPLE-IND-ORD-1', text: 'SMPAA SMPAB SMPAR1' },
				note: null
			},
			navBasis: { departure: 'unsure', arrival: 'unsure' }
		});
		expect(await listed('phases', { remarks: 'NAV/RNVD1A0' })).toMatchObject({
			settlement: { route: { id: 'SAMPLE-IND-ORD-2' }, askRoute: null, note: expect.any(String) },
			navBasis: { departure: 'shown', arrival: 'ruled-out' }
		});
	});

	it("doesn't list a pilot who filed the RNAV route when the plan leaves RNAV unsure", async () => {
		expect(
			await listed('word', { aircraft: 'B738/M-SDGW/LB1', aircraft_faa: 'B738/G', remarks: '/V/' })
		).toBeNull();
	});

	it('shows every kind of row in the demo', async () => {
		const { flights } = await demoWatch(fetcher);
		const rows = flights.map(({ callsign, settlement: { route, askRoute, note } }) => [
			callsign,
			{ route: !!route, ask: !!askRoute, note: !!note }
		]);
		expect(Object.fromEntries(rows)).toEqual({
			DEMO1: { route: true, ask: false, note: false },
			DEMO2: { route: true, ask: true, note: false },
			DEMO3: { route: false, ask: true, note: false },
			DEMO4: { route: true, ask: false, note: false },
			DEMO6: { route: true, ask: false, note: true }
		});
	});

	it('narrows to the airports a controller is working', async () => {
		const session = { activeSession: controller('1', 'CMH_TWR') } as never;
		const result = await watch(fetcher, undefined, session, now, 'tower');
		expect(result.scope).toEqual({
			kind: 'session',
			level: 'cab',
			callsigns: ['CMH_TWR'],
			airports: ['KCMH'],
			staffed: []
		});
		expect(result.flights).toEqual([]);
	});

	/** What someone on this position watches, with vNAS answering so. */
	async function watchedBy(callsign: string, key: string, vnas: () => Response) {
		const withVnas = (async (url: string) =>
			url.includes('vnas') ? vnas() : fetcher(url)) as typeof fetch;
		const session = { activeSession: controller('1', callsign) } as never;
		return watch(withVnas, undefined, session, now, key);
	}
	const vnasFeed = (controllers: object[], updatedAt = now.toISOString()) =>
		Response.json({ updatedAt, controllers });
	/** What's listed unless the member asks to see the airports staffed below. */
	const callsigns = ({ scope, flights }: Awaited<ReturnType<typeof watch>>) =>
		flights
			.filter((f) => !('staffed' in scope) || !scope.staffed.includes(f.departure))
			.map((f) => f.callsign);

	it('leaves an airport to the level staffed below', async () => {
		const tower = () => vnasFeed([controller('2', 'IND_TWR')]);
		const approach = await watchedBy('IND_APP', 'below-app', tower);
		expect(callsigns(approach)).toEqual([]);
		expect(approach.scope).toMatchObject({ kind: 'session', level: 'tracon', staffed: ['KIND'] });
		// Sent all the same, for a member who asks to see what's staffed below.
		expect(approach.flights.map((f) => f.callsign)).toEqual(['TST2']);
		expect(callsigns(await watchedBy('IND_83_CTR', 'below-ctr', tower))).toEqual([]);
		expect(callsigns(await watchedBy('IND_GND', 'below-gnd', tower))).toEqual(['TST2']);
	});

	it("has nothing for a member who isn't on a position, and asks no feed for it", async () => {
		const asked = vi.fn();
		for (const session of [null, { activeSession: null }]) {
			expect(await watch(asked, undefined, session as never, now, 'offline')).toEqual({
				scope: { kind: 'offline' },
				flights: []
			});
		}
		expect(asked).not.toHaveBeenCalled();
	});

	it('has nothing for a ramp, and asks no feed for it', async () => {
		const asked = vi.fn();
		for (const extra of [{}, { isObserver: true, isActive: false }]) {
			const session = { activeSession: controller('1', 'IND_RMP', extra) } as never;
			expect(await watch(asked, undefined, session, now, 'ramp')).toEqual({
				scope: { kind: 'unused', reason: 'ramp', callsign: 'IND_RMP' },
				flights: []
			});
		}
		expect(asked).not.toHaveBeenCalled();
	});

	it('has nothing for a position outside Indy Center, controlled or observed', async () => {
		const asked = vi.fn();
		for (const callsign of ['ZZZ_CTR', 'ZZZ_APP', 'ZZZ_TWR']) {
			for (const extra of [{}, { isObserver: true, isActive: false }]) {
				const activeSession = controller('1', callsign, { artccId: 'ZZZ', ...extra });
				activeSession.positions[0].facilityId = 'ZZZ';
				expect(await watch(asked, undefined, { activeSession } as never, now, 'outside')).toEqual({
					scope: { kind: 'unused', reason: 'outside', callsign },
					flights: []
				});
			}
		}
		expect(asked).not.toHaveBeenCalled();
	});

	it('lets traffic management pick, whoever is online', async () => {
		const activeSession = controller('1', 'IND_TMU');
		const result = await watch(fetcher, undefined, { activeSession } as never, now, 'tmu');
		expect(result.scope.kind).toBe('pick');
		expect(callsigns(result)).toEqual(['TST2']);
	});

	it('shows an observer what the position they observe sees', async () => {
		// As vNAS has them: neither they nor their position active, and an _OBS callsign.
		const observing = (position: string) => {
			const seat = controller('1', position, { isObserver: true, isActive: false });
			seat.positions[0].isActive = false;
			seat.vatsimData.callsign = '1_OBS';
			return seat;
		};
		const withVnas = (async (url: string) =>
			url.includes('vnas')
				? vnasFeed([controller('2', 'IND_TWR'), controller('3', 'IND_APP')])
				: fetcher(url)) as typeof fetch;
		const see = async (position: string) =>
			(
				await watch(
					withVnas,
					undefined,
					{ activeSession: observing(position) } as never,
					now,
					'obs'
				)
			).scope;
		expect(await see('IND_APP')).toMatchObject({
			kind: 'session',
			level: 'tracon',
			staffed: ['KIND']
		});
		expect(await see('CMH_TWR')).toMatchObject({ kind: 'session', airports: ['KCMH'] });
		expect(await see('IND_83_CTR')).toMatchObject({ kind: 'all' });
	});

	it("ignores the member's own entry, observers, inactive controllers and other centers", async () => {
		const others = () =>
			vnasFeed([
				controller('1', 'IND_TWR'),
				controller('2', 'IND_TWR', { isObserver: true }),
				controller('3', 'IND_TWR', { isActive: false }),
				controller('4', 'IND_TWR', { artccId: 'ZZZ' })
			]);
		expect(callsigns(await watchedBy('IND_APP', 'ignored', others))).toEqual(['TST2']);
	});

	it('keeps every airport when vNAS is down or its feed is old', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const down = () => new Response('', { status: 503 });
		const old = () => vnasFeed([controller('2', 'IND_TWR')], '2026-06-01T11:50:00Z');
		expect(callsigns(await watchedBy('IND_APP', 'down', down))).toEqual(['TST2']);
		expect(callsigns(await watchedBy('IND_APP', 'old', old))).toEqual(['TST2']);
		vi.restoreAllMocks();
	});
});

describe('sign-in gate', () => {
	const at = (path: string) => new URL(path, 'https://tools.flyindycenter.com');

	it('locks routing and nothing else', () => {
		expect(
			['/routing', '/routing/', '/routing/x', '/routing?a=1'].map((p) => isLocked(at(p)))
		).toEqual([true, true, true, true]);
		expect(['/', '/routings', '/charts'].map((p) => isLocked(at(p)))).toEqual([
			false,
			false,
			false
		]);
	});

	it('comes back to the page after signing in', () => {
		expect(signInUrl('https://auth.example', at('/routing?a=1'))).toBe(
			'https://auth.example/login?return_url=https%3A%2F%2Ftools.flyindycenter.com%2Frouting%3Fa%3D1'
		);
	});
});
