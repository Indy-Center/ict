import { describe, expect, it, vi } from 'vitest';
import { cached } from '../src/lib/server/cache';
import { routeData } from '../src/lib/server/routes-api';
import { indexFeed } from '../src/lib/server/vatsim';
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
	const positions = [
		{ facility: { id: 'ZID', parent: null } },
		{ facility: { id: 'IND', parent: { id: 'ZID' } } },
		{ facility: { id: 'CMH', parent: { id: 'ZID' } } }
	];
	const fetcher = (async (url: string) =>
		Response.json(url.includes('vatsim') ? feed : positions)) as typeof fetch;

	it('lists only ZID departures on the ground that need something, with what they need', async () => {
		const result = await watch(fetcher, undefined, null, new Date('2026-06-01T12:00:00Z'));
		expect(result.scope).toEqual({ kind: 'all' });
		expect(result.flights.map((f) => [f.callsign, f.status, f.issues.map((i) => i.kind)])).toEqual([
			['TST2', 'ground', ['reroute']],
			['TST6', 'prefile', ['altitude']]
		]);
	});

	it('narrows to the airports a controller is working', async () => {
		const session = {
			activeSession: {
				isObserver: false,
				primaryPositionId: 'p1',
				positions: [
					{
						positionId: 'p1',
						facilityId: 'CMH',
						positionType: 'Twr',
						callsign: 'CMH_TWR',
						isActive: true
					}
				]
			}
		} as never;
		const result = await watch(fetcher, undefined, session, new Date('2026-06-01T12:00:00Z'));
		expect(result.scope).toEqual({ kind: 'session', callsigns: ['CMH_TWR'], airports: ['KCMH'] });
		expect(result.flights).toEqual([]);
	});
});
