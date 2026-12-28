import { describe, expect, it, vi } from 'vitest';
import type { RouteMapData } from '../src/lib/routing/path';
import type { Adr } from '../src/lib/routing/types';
import { SAMPLE_ADRS } from '../src/lib/server/sample-routes';
import { CMS_ENV, controller, plan } from './fixtures/feed';
import {
	EMPTY_NAV,
	adrCms,
	now,
	positions,
	servedAdr,
	watchAdrs,
	watchOne
} from './fixtures/watch';

describe('watch', () => {
	it('tries the ADRs for a flight no route fits, and says so', async () => {
		const given = await watchOne('adr-given', { arrival: 'KMEM', route: 'SMPXX SMPGF SMPYY' });
		expect(given.flights[0]).toMatchObject({
			adrTried: true,
			settlement: {
				issue: 'reroute',
				filed: null,
				route: { id: 'SMPADR4', source: 'adr', text: 'SMPDP8 SMPGE SMPGF SMPYY' },
				alternatives: [{ id: 'SMPADR5', text: 'SMPDP9 SMPGE SMPGF SMPYY' }]
			}
		});
		const silent = await watchOne('adr-silent', { arrival: 'KMEM', route: 'SMPXX SMPGH SMPYY' });
		expect(silent.valid[0]).toMatchObject({
			adrTried: true,
			settlement: { reason: 'accepted', filed: { id: 'SMPADR6', source: 'adr' }, route: null }
		});
		const unmatched = await watchOne('adr-unmatched', { arrival: 'KMEM', route: 'SMPXX SMPYY' });
		expect(unmatched.valid[0]).toMatchObject({
			adrTried: true,
			settlement: { reason: 'no-route', filed: null }
		});
	});

	describe('a transition fix inside a filed airway', () => {
		const ref = (fix: string) => ({ fix, region: 'X1' });
		const nav = {
			fixes: { fixes: [] },
			airports: { airports: [] },
			airways: { airways: [{ id: 'T99', fixes: ['SMPHX', 'SMPHB', 'SMPHZ'].map(ref) }] },
			'departure-procedures': { procedures: [] }
		};
		// The second is for a higher altitude than the flight's, so it's only among the other routes.
		const adrs = [
			servedAdr('SMPADR30'),
			servedAdr('SMPADR31', { routeString: '..SMPHC..SMPHB..', lowerAltitude: 30000 })
		];
		const plans = [{ route: 'SMPHX T99 SMPHZ SMPYY' }];

		it('is found, for the route to give and for the other routes', async () => {
			const { flights } = await watchAdrs(adrs, plans, 'IND_TMU', [], nav);
			expect(flights[0]).toMatchObject({
				adrTried: true,
				settlement: {
					issue: 'reroute',
					route: { id: 'SMPADR30', text: 'SMPHA SMPHB T99 SMPHZ SMPYY' }
				},
				others: [{ id: 'SMPADR31', text: 'SMPHC SMPHB T99 SMPHZ SMPYY' }]
			});
		});

		it("isn't found while the navigation reads are empty: ADRs match as before", async () => {
			const { flights, valid } = await watchAdrs(adrs, plans, 'IND_TMU', [], EMPTY_NAV);
			expect(flights).toEqual([]);
			expect(valid[0]).toMatchObject({ adrTried: true, settlement: { reason: 'no-route' } });
		});

		it('is waited for a minute while the navigation reads fail, then ADRs match as before', async () => {
			vi.spyOn(console, 'error').mockImplementation(() => {});
			const first = await watchAdrs(adrs, plans, 'IND_TMU', [], {});
			expect([first.flights, first.valid]).toEqual([[], []]);
			const soon = await first.later(59_000);
			expect([soon.flights, soon.valid]).toEqual([[], []]);
			const { flights, valid } = await first.later(60_000);
			expect(flights).toEqual([]);
			expect(valid[0]).toMatchObject({ adrTried: true, settlement: { reason: 'no-route' } });
			vi.restoreAllMocks();
		});
	});

	describe('a crossing line the filed route crosses', () => {
		// Invented positions: the airport, then two fixes a degree apart to its east.
		const at = (fix: string, latitude: number, longitude: number) => ({
			fix,
			region: 'X1',
			kind: 'WAYPOINT',
			latitude,
			longitude,
			inArea: true
		});
		const nav = {
			fixes: { fixes: [at('SMPHX', 37, -86), at('SMPHZ', 37, -85)] },
			airports: { airports: [{ code: 'KIND', name: null, latitude: 37, longitude: -87 }] },
			airways: { airways: [] },
			'departure-procedures': { procedures: [] }
		};
		/** North to south across the route, at this longitude. */
		const line = (id: string, longitude: number): Adr['crossingLines'][number] => ({
			id,
			transitionFix: 'SMPHB',
			distance: 200,
			lowerAltitude: 0,
			upperAltitude: 99900,
			airports: ['KIND'],
			aircraftClasses: [],
			applicability: 'direct-or-adapted',
			prefersLine: false,
			routeList: null,
			points: [
				{ latitude: 38, longitude },
				{ latitude: 36, longitude }
			]
		});
		const adrs = [
			servedAdr('SMPADR40', { crossingLines: [line('DL901', -85.5), line('DL902', -80)] })
		];
		const plans = [{ route: 'SMPHX SMPHZ SMPYY' }];

		it('gives the ADR by the line, named with it', async () => {
			const { flights } = await watchAdrs(adrs, plans, 'IND_TMU', [], nav);
			expect(flights[0]).toMatchObject({
				adrTried: true,
				settlement: {
					issue: 'reroute',
					route: {
						id: 'SMPADR40',
						label: 'SMPADR40 · line DL901',
						text: 'SMPHA SMPHB SMPHZ SMPYY'
					}
				}
			});
		});

		it("answers the map where the filed route crosses each of the departure's lines", async () => {
			const fetch = adrCms(adrs, plans, [], nav);
			vi.resetModules();
			const { GET } = await import('../src/routes/routing/map/+server');
			const url = new URL('https://tools.flyindycenter.com/routing/map?from=KIND&to=KMEM');
			url.searchParams.append('route', 'SMPHX SMPHZ SMPYY');
			url.searchParams.append('route', 'SMPHA SMPHB SMPHZ SMPYY');
			const as = async (roles: string[]) => {
				const locals = { session: { roles } };
				const response = await GET({ url, fetch, platform: { env: CMS_ENV }, locals } as never);
				return (await response.json()) as RouteMapData;
			};
			// Staff's only: anyone else is sent no lines, and so has no switch for them.
			const member = await as(['training:mentor']);
			expect(member.lines).toEqual([]);
			expect(member.routes).toHaveLength(2);
			const { lines } = await as(['training:admin']);

			expect(lines.map(({ id, adr }) => [id, adr])).toEqual([
				['DL901', 'SMPADR40'],
				['DL902', 'SMPADR40']
			]);
			// On the leg between the two fixes, which runs a little north of the 37th parallel.
			expect(lines[0].crossing?.longitude).toBeCloseTo(-85.5, 6);
			expect(lines[0].crossing?.latitude).toBeCloseTo(37, 2);
			expect(lines[1].crossing).toBeNull();
		});
	});

	it('tells ADRs the plan rules out, every one, from none that matched', async () => {
		const rnav = { navRequirements: [{ criteria: 'rnav-departure', priority: 1 }] };
		const silent = { routeString: null, silentRouteString: '..SMPHA..SMPHB..' };
		const declined = { remarks: 'NAV/RNVD0 /V/' };
		const { valid } = await watchAdrs(
			[servedAdr('SMPADR20', rnav), servedAdr('SMPADR21', { ...rnav, ...silent, order: 0 })],
			[
				{ ...declined, route: 'SMPXX SMPHB SMPYY' },
				{ ...declined, route: 'SMPXX SMPYY' },
				{ route: 'SMPXX SMPHB SMPYY' }
			],
			'IND_TMU'
		);
		expect(valid.map((f) => [f.callsign, f.settlement.reason, f.adrTried, f.adrsRuledOut])).toEqual(
			[
				['TST1', 'no-route', true, true],
				['TST2', 'no-route', true, undefined],
				['TST3', 'accepted', true, undefined]
			]
		);
	});

	describe('airports only ADRs name', () => {
		// KTYQ is untowered beside KIND; KBMG shares no list with a towered airport.
		const adrs = [
			servedAdr('SMPADR20', { airports: ['KIND', 'KTYQ'] }),
			servedAdr('SMPADR21', { airports: ['KBMG'] })
		];
		const plans = ['KIND', 'KTYQ', 'KBMG', 'KCMH'].map((departure) => ({
			departure,
			route: 'SMPXX SMPHB SMPYY'
		}));
		const seen = async (callsign: string, others?: object[]) => {
			const { scope, flights } = await watchAdrs(adrs, plans, callsign, others);
			return { scope, departures: flights.map((f) => f.departure) };
		};

		it('are watched by center', async () => {
			expect(await seen('IND_83_CTR')).toEqual({
				scope: { kind: 'all', universe: 'live', instructor: false, staffed: [] },
				departures: ['KIND', 'KTYQ', 'KBMG']
			});
		});

		it('are among those traffic management picks from', async () => {
			expect(await seen('IND_TMU')).toEqual({
				scope: {
					kind: 'pick',
					universe: 'live',
					instructor: false,
					airports: ['KBMG', 'KCMH', 'KIND', 'KTYQ']
				},
				departures: ['KIND', 'KTYQ', 'KBMG']
			});
		});

		it('are watched by the approach whose airports share an ADR with them', async () => {
			expect(await seen('IND_APP')).toMatchObject({
				scope: { airports: ['KIND', 'KTYQ'] },
				departures: ['KIND', 'KTYQ']
			});
			expect(await seen('CMH_APP')).toMatchObject({ scope: { airports: ['KCMH'] } });
			expect(await seen('IND_TWR')).toMatchObject({ scope: { airports: ['KIND'] } });
		});

		it('are taken from center by that approach', async () => {
			const { scope } = await seen('IND_83_CTR', [controller('2', 'IND_APP')]);
			expect(scope).toMatchObject({ kind: 'all', staffed: ['KIND', 'KTYQ'] });
		});
	});

	it("doesn't try the ADRs when a route fits, though the flight filed one", async () => {
		const { flights } = await watchOne('adr-not-tried', { route: 'SMPDP7 SMPGA SMPYY' });
		expect(flights[0]).toMatchObject({
			adrTried: false,
			settlement: { issue: 'reroute', filed: null, route: { id: 'SAMPLE-IND-ORD-1' } }
		});
	});

	it("hasn't tried the ADRs when none names the departure airport", async () => {
		const { valid } = await watchOne('adr-elsewhere', {
			departure: 'KCMH',
			arrival: 'KMEM',
			route: 'SMPXX SMPGF'
		});
		expect(valid[0]).toMatchObject({ adrTried: false, settlement: { reason: 'no-route' } });
	});

	it('settles a flight on a filed CDR by the CDR, though an ADR fits it', async () => {
		const cdr = {
			code: 'SMPINME1',
			departure: 'KIND',
			arrival: 'KMEM',
			routeString: 'KIND SMPXX SMPGF SMPYY KMEM',
			coordinationRequired: false,
			navEquipment: 1
		};
		const filed = plan({ arrival: 'KMEM', route: 'SMPXX SMPGF SMPYY' });
		const pilots = [{ callsign: 'TST1', flight_plan: filed, groundspeed: 0 }];
		const cms = (async (url: string) => {
			if (url.includes('vatsim')) return Response.json({ pilots, prefiles: [] });
			if (url.endsWith('/nav-criteria')) return Response.json({ release: {}, criteria: [] });
			if (url.endsWith('/adrs')) return Response.json({ release: {}, adrs: SAMPLE_ADRS });
			if (url.endsWith('/adars')) return Response.json({ adars: [] });
			if (url.endsWith('/cdrs')) return Response.json({ file: { uploadedAt: null }, cdrs: [cdr] });
			const read = (url.split('/').pop() ?? '').split('?')[0];
			if (read in EMPTY_NAV) return Response.json(EMPTY_NAV[read]);
			return Response.json(url.endsWith('/positions') ? positions : []);
		}) as typeof fetch;
		vi.resetModules();
		const fresh = await import('../src/lib/server/watch');
		const session = { activeSession: controller('1', 'IND_TMU') } as never;
		const { flights, valid } = await fresh.watch(cms, CMS_ENV, session, now, 'adr-cdr');
		expect(flights).toEqual([]);
		expect(valid[0]).toMatchObject({
			adrTried: true,
			settlement: {
				reason: 'accepted',
				filed: { id: 'SMPINME1', source: 'cdr' },
				// Behind the CDR, the ADR is the route that applies.
				route: { id: 'SMPADR4', source: 'adr' }
			}
		});
	});
});
