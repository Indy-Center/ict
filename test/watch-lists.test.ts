import { describe, expect, it, vi } from 'vitest';
import { canReturn } from '../src/lib/routing/overrides';
import { drawRoute, mapRoute, navIndex } from '../src/lib/routing/path';
import type { IerrCriterion } from '../src/lib/routing/types';
import { demoWatch } from '../src/lib/server/demo';
import { SAMPLE_NAV } from '../src/lib/server/sample-routes';
import { watch } from '../src/lib/server/watch';
import { criteriaNamed } from './fixtures/cms';
import { CMS_ENV, controller, isCenterRecord, plan, ZID } from './fixtures/feed';
import { adar as anAdar } from './fixtures/routes';
import {
	AIRPORTS,
	EMPTY_NAV,
	callsigns,
	fetcher,
	listed,
	nothing,
	now,
	vnasFeed,
	watchOne
} from './fixtures/watch';

describe('watch', () => {
	it('lists only ZID departures on the ground that need something, with what they need', async () => {
		const session = { activeSession: controller('1', 'IND_TMU') } as never;
		const result = await watch(fetcher, undefined, session, now, 'all');
		expect(result.scope).toMatchObject({ kind: 'pick' });
		expect(result.flights.map((f) => [f.callsign, f.status, f.settlement.issue])).toEqual([
			['TST2', 'ground', 'reroute']
		]);
	});

	it('puts every other IFR departure on the ground in the valid list, by callsign', async () => {
		const session = { activeSession: controller('1', 'IND_TMU') } as never;
		const result = await watch(fetcher, undefined, session, now, 'all');
		// Neither list has the moving flight, the one from elsewhere, the one with no altitude or
		// the VFR one.
		expect(result.valid.map((f) => [f.callsign, f.status, f.settlement.reason])).toEqual([
			['TST1', 'ground', 'as-filed'],
			['TST6', 'prefile', 'as-filed']
		]);
		expect(result.cdrFile).toEqual({ uploadedAt: '2026-01-01T00:00:00Z' });
	});

	it('says why each valid flight is fine, with what it filed and the route that applies', async () => {
		const accepted = await watchOne('valid-cdr', { route: 'SMPFA SMPFB' });
		expect(accepted.flights).toEqual([]);
		expect(accepted.valid).toEqual([
			{
				callsign: 'TST1',
				departure: 'KIND',
				arrival: 'KORD',
				aircraftType: 'B738',
				altitude: 24000,
				filedRoute: 'SMPFA SMPFB',
				status: 'ground',
				assumedCriteria: [],
				// Everything else known for the pair, the route to go back to included.
				others: [
					{
						artcc: 'ZID',
						id: 'SAMPLE-IND-ORD-1',
						source: 'adar',
						text: 'SMPAA SMPAB SMPAR1',
						label: null,
						notes: [],
						needsCoordination: false
					},
					{
						artcc: 'ZID',
						id: 'SAMPLE-IND-ORD-2',
						source: 'adar',
						text: 'SMPAA SMPAC SMPAD SMPAC2',
						label: null,
						notes: [],
						needsCoordination: true
					},
					{
						artcc: null,
						id: 'SMPINDO2',
						source: 'cdr',
						text: 'SMPFC SMPFD',
						label: 'SMPINDO2',
						notes: [],
						needsCoordination: true
					}
				],
				adrTried: false,
				unchecked: [],
				settlement: {
					kind: 'valid',
					reason: 'accepted',
					filed: {
						artcc: null,
						id: 'SMPINDO1',
						source: 'cdr',
						text: 'SMPFA SMPFB',
						label: 'SMPINDO1'
					},
					route: {
						artcc: 'ZID',
						id: 'SAMPLE-IND-ORD-1',
						source: 'adar',
						text: 'SMPAA SMPAB SMPAR1',
						label: null
					}
				}
			}
		]);
		const none = await watchOne('valid-none', { arrival: 'KMEM', route: 'SMPAA SMPAB SMPAR1' });
		expect(none.flights).toEqual([]);
		expect(none.valid.map((f) => f.settlement)).toEqual([
			{ kind: 'valid', reason: 'no-route', filed: null, route: null }
		]);
	});

	it('carries how the flight was settled, and the criteria assumed of its plan', async () => {
		const gps = { aircraft: 'B738/M-SDGW/LB1', remarks: '/V/' };
		expect(await listed('unsure', { ...gps, route: 'SMPXX' })).toMatchObject({
			settlement: {
				// Neither shown nor ruled out, so the RNAV route, marked as assumed.
				route: { id: 'SAMPLE-IND-ORD-1', text: 'SMPAA SMPAB SMPAR1', assumed: true },
				note: null
			},
			assumedCriteria: [{ facility: 'SMP', id: 'SMP-IN' }]
		});
		const declined = { route: 'SMPAA SMPAB SMPAR1', remarks: 'PBN/D1 NAV/RNVD1A0' };
		expect(await listed('phases', declined)).toMatchObject({
			settlement: { route: { id: 'SAMPLE-IND-ORD-2' }, note: expect.any(String) },
			assumedCriteria: []
		});
	});

	it('names of a route with two criteria only the one assumed, and none when both are shown', async () => {
		const toMiami = { departure: 'KSDF', arrival: 'KMIA', route: 'SMPXX' };
		const gps = { aircraft: 'B738/M-SDGW/LB1', remarks: '/V/' };
		const assumed = async (key: string, extra: object) =>
			(await listed(key, { ...toMiami, ...extra }))?.assumedCriteria;
		expect(await assumed('one-assumed', gps)).toEqual([{ facility: 'SMP', id: 'SMP-OUT' }]);
		expect(await assumed('none-assumed', {})).toEqual([]);
		// The same of a valid flight, on the route it filed; and none where no route applies.
		const named = async (key: string, extra: object) =>
			(await watchOne(key, { ...gps, ...extra })).valid.map((f) => f.assumedCriteria);
		const filed = { ...toMiami, route: 'SMPDP6 SMPCE SMPCF' };
		expect(await named('assumed-filed', filed)).toEqual([[{ facility: 'SMP', id: 'SMP-OUT' }]]);
		expect(await named('assumed-none', { arrival: 'KMEM' })).toEqual([[]]);
	});

	it('asks nothing to be coordinated for the route the flight would be given at another altitude', async () => {
		const adar = (id: string, routeString: string, lowerAltitude: number, upperAltitude: number) =>
			anAdar(id, {
				artcc: 'ZID',
				routeString,
				departures: ['KIND'],
				arrivals: ['KMEM'],
				lowerAltitude,
				upperAltitude
			});
		const adars = [
			adar('SMPHIGH', '..SMPHA..SMPHB..', 18000, 60000),
			adar('SMPLOW1', '..SMPLA..SMPLB..', 0, 17000),
			// Behind SMPLOW1 at its own altitudes, so giving it is still coordinated.
			{ ...adar('SMPLOW2', '..SMPLC..SMPLD..', 0, 17000), order: 2 }
		];
		const filed = plan({ arrival: 'KMEM', route: 'SMPXX SMPYY', altitude: '24000' });
		const pilots = [{ callsign: 'TST1', flight_plan: filed, groundspeed: 0 }];
		const cms = (async (url: string) => {
			if (isCenterRecord(url)) return Response.json(ZID);
			if (url.includes('vatsim')) return Response.json({ pilots, prefiles: [] });
			if (url.endsWith('/airports')) return Response.json(AIRPORTS);
			if (url.endsWith('/nav-criteria')) return Response.json({ release: {}, criteria: [] });
			if (url.endsWith('/adrs')) return Response.json({ release: {}, adrs: [] });
			if (url.endsWith('/adars')) return Response.json({ adars });
			if (url.endsWith('/cdrs')) return Response.json({ file: { uploadedAt: null }, cdrs: [] });
			const read = (url.split('/').pop() ?? '').split('?')[0];
			if (read in EMPTY_NAV) return Response.json(EMPTY_NAV[read]);
			return Response.json({ classes: [] });
		}) as typeof fetch;
		vi.resetModules();
		const fresh = await import('../src/lib/server/watch');
		const session = { activeSession: controller('1', 'IND_TMU') } as never;
		const { flights } = await fresh.watch(cms, CMS_ENV, session, now, 'other-altitude');
		expect(flights[0].settlement.route?.id).toBe('SMPHIGH');
		expect(
			flights[0].others.map((route) => [route.id, route.notes, route.needsCoordination])
		).toEqual([
			['SMPLOW1', ['Update the requested altitude: 17,000 ft or below.'], false],
			['SMPLOW2', ['Update the requested altitude: 17,000 ft or below.'], true]
		]);
	});

	it("doesn't list a pilot who filed the RNAV route when the plan leaves RNAV unsure", async () => {
		const gps = { aircraft: 'B738/M-SDGW/LB1', aircraft_faa: 'B738/G', remarks: '/V/' };
		expect(await listed('word', { ...gps, route: 'SMPAA SMPAB SMPAR1' })).toBeNull();
	});

	it('lists a flight on a coordination CDR, and not one on a no-coordination CDR', async () => {
		expect(await listed('cdr-coordinate', { route: 'SMPFC SMPFD' })).toMatchObject({
			settlement: {
				issue: 'coordinate',
				filed: { source: 'cdr', label: 'SMPINDO2' },
				route: { id: 'SAMPLE-IND-ORD-1' }
			}
		});
		expect(await listed('cdr-accepted', { route: 'SMPFA SMPFB' })).toBeNull();
	});

	it('recognises no CDR while an event route that fits is in its window', async () => {
		const event = { name: 'Invented', start: '2026-06-01T10:00:00Z', end: '2026-06-01T14:00:00Z' };
		const served = anAdar('SMP-EVENT', {
			artcc: 'ZID',
			source: 'manual',
			routeString: '..SMPEA..',
			departures: ['KIND'],
			arrivals: ['KORD'],
			order: null,
			event
		});
		const cdr = {
			code: 'SMPINDO9',
			departure: 'KIND',
			arrival: 'KORD',
			routeString: 'KIND SMPFA KORD',
			coordinationRequired: false,
			navEquipment: 1
		};
		const pilots = [{ callsign: 'TST1', flight_plan: plan({ route: 'SMPFA' }), groundspeed: 0 }];
		const cms = (async (url: string) => {
			if (isCenterRecord(url)) return Response.json(ZID);
			if (url.includes('vatsim')) return Response.json({ pilots, prefiles: [] });
			if (url.endsWith('/airports')) return Response.json(AIRPORTS);
			if (url.endsWith('/nav-criteria')) return Response.json({ release: {}, criteria: [] });
			if (url.endsWith('/adrs')) return Response.json({ release: {}, adrs: [] });
			if (url.endsWith('/adars')) return Response.json({ adars: [served] });
			if (url.endsWith('/cdrs')) return Response.json({ file: { uploadedAt: null }, cdrs: [cdr] });
			return Response.json({ classes: [] });
		}) as typeof fetch;
		vi.resetModules();
		const fresh = await import('../src/lib/server/watch');
		const session = { activeSession: controller('1', 'IND_TMU') } as never;
		const { flights } = await fresh.watch(cms, CMS_ENV, session, now, 'event');
		expect(flights[0]?.settlement).toMatchObject({
			issue: 'reroute',
			filed: null,
			route: { id: 'SMP-EVENT' }
		});
	});

	/** One flight's listing against a CMS with one RNAV arrival route and these criteria. */
	async function judgedBy(criteria: () => Response, extra: object) {
		const route = (id: string, routeString: string, ierrCriteria: IerrCriterion[]) =>
			anAdar(id, {
				artcc: 'ZID',
				source: 'manual',
				routeString,
				departures: ['KIND'],
				arrivals: ['KORD'],
				ierrCriteria,
				order: null
			});
		const routes = [
			route('SMP-RNAV', '..SMPRA..', [{ facility: 'ZYY', id: 'SMP-DOWN', routePriority: 1 }]),
			route('SMP-PLAIN', '..SMPCA..', [])
		];
		const pilots = [{ callsign: 'TST1', flight_plan: plan(extra), groundspeed: 0 }];
		const cms = (async (url: string) => {
			if (isCenterRecord(url)) return Response.json(ZID);
			if (url.includes('vatsim')) return Response.json({ pilots, prefiles: [] });
			if (url.endsWith('/airports')) return Response.json(AIRPORTS);
			if (url.endsWith('/nav-criteria')) return criteria();
			if (url.endsWith('/adrs')) return Response.json({ release: {}, adrs: [] });
			if (url.endsWith('/adars')) return Response.json({ adars: routes });
			if (url.endsWith('/cdrs')) return Response.json({ file: { uploadedAt: null }, cdrs: [] });
			return Response.json({ classes: [] });
		}) as typeof fetch;
		vi.resetModules();
		const fresh = await import('../src/lib/server/watch');
		const session = { activeSession: controller('1', 'IND_TMU') } as never;
		return (await fresh.watch(cms, CMS_ENV, session, now, 'criteria')).flights[0] ?? null;
	}

	/** Level 2, and a letter of its own. */
	const servedArrival = () =>
		Response.json({
			release: {},
			criteria: [
				criteriaNamed('SMP-DOWN', {
					icaoCommNavList: ['Z'],
					navQualification: {
						conjunction: 'AND',
						data: [
							{ routeNavMethod: '', routeNavClass: 'RNV', routeNavPhase: 'A', routeNavLevel: 2 }
						]
					}
				})
			]
		});

	it('judges a route by the served criteria, and names the one assumed as served', async () => {
		const level2 = { route: 'SMPCA', aircraft: 'B738/M-SDZ/LB1', remarks: 'PBN/C2' };
		expect(await judgedBy(servedArrival, level2)).toMatchObject({
			settlement: { issue: 'reroute', route: { id: 'SMP-RNAV' } },
			assumedCriteria: []
		});
		expect(await judgedBy(servedArrival, { ...level2, remarks: '' })).toMatchObject({
			settlement: { route: { id: 'SMP-RNAV', assumed: true } },
			assumedCriteria: [{ facility: 'ZYY', id: 'SMP-DOWN' }]
		});
	});

	it('lists nothing when the criteria read fails with no copy held, and reroutes nobody', async () => {
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		const down = () => new Response('down', { status: 500 });
		// The RNAV route, filed: without its criteria it would be moved to the plain one.
		await expect(judgedBy(down, { route: 'SMPRA' })).rejects.toThrow('CMS answered 500');
		error.mockRestore();
	});

	it('shows every kind of row in the demo', async () => {
		const { flights, valid } = await demoWatch(fetcher);
		// The CDR rows with a way back to the ADAR route, and without.
		expect(valid.filter((f) => canReturn(f.settlement)).map((f) => f.callsign)).toEqual(['DEMO8']);
		expect(valid.map((f) => [f.callsign, f.status, f.settlement.reason])).toEqual([
			['DEMO11', 'ground', 'accepted'],
			['DEMO14', 'ground', 'accepted'],
			['DEMO15', 'ground', 'no-route'],
			['DEMO16', 'ground', 'no-route'],
			['DEMO24', 'ground', 'as-filed'],
			['DEMO26', 'ground', 'as-filed'],
			['DEMO28', 'ground', 'accepted'],
			['DEMO5', 'prefile', 'no-route'],
			['DEMO7', 'ground', 'as-filed'],
			['DEMO8', 'ground', 'accepted']
		]);
		const coordinate = flights.filter((f) => f.settlement.issue === 'coordinate');
		expect(coordinate.map((f) => [f.callsign, f.settlement.route !== null])).toEqual([
			['DEMO10', false],
			['DEMO9', true]
		]);
		const rows = flights.map(({ callsign, settlement: { route, note } }) => [
			callsign,
			{ route: !!route, assumed: !!route?.assumed, note: !!note }
		]);
		expect(Object.fromEntries(rows)).toEqual({
			DEMO1: { route: true, assumed: false, note: false },
			DEMO10: { route: false, assumed: false, note: false },
			DEMO12: { route: true, assumed: false, note: false },
			DEMO13: { route: true, assumed: false, note: false },
			DEMO17: { route: true, assumed: false, note: false },
			DEMO9: { route: true, assumed: false, note: false },
			DEMO2: { route: true, assumed: true, note: false },
			DEMO22: { route: true, assumed: false, note: false },
			DEMO23: { route: true, assumed: false, note: false },
			DEMO25: { route: true, assumed: false, note: false },
			DEMO27: { route: true, assumed: false, note: false },
			DEMO29: { route: true, assumed: false, note: false },
			DEMO3: { route: true, assumed: true, note: false },
			DEMO4: { route: true, assumed: false, note: false },
			DEMO6: { route: true, assumed: false, note: true }
		});
		// Of DEMO3's two criteria one is assumed; DEMO1's are all shown.
		const assuming = [...flights, ...valid]
			.filter((f) => f.assumedCriteria.length > 0)
			.map((f) => [f.callsign, f.assumedCriteria.map(({ id }) => id)]);
		expect(assuming).toEqual([
			['DEMO2', ['SMP-IN']],
			['DEMO3', ['SMP-OUT']],
			['DEMO7', ['SMP-IN']]
		]);
		// The ADRs: one to give, a pair to pick from, one by its crossing line, a silent one, and
		// none that matched.
		const onAdr = flights.filter((f) => f.settlement.route?.source === 'adr');
		expect(
			onAdr.map(({ callsign, settlement: { route, alternatives = [] } }) => [
				callsign,
				route?.label,
				...alternatives.map(({ id }) => id)
			])
		).toEqual([
			['DEMO12', 'SMPADR1'],
			['DEMO13', 'SMPADR4', 'SMPADR5'],
			['DEMO17', 'SMPADR9 · line DL901']
		]);
		const byLine = flights.find((f) => f.callsign === 'DEMO17');
		expect(byLine?.settlement.route?.text).toBe('SMPGL SMPGM SMPCD SMPYY');
		// The sample navigation data places all of it, for the demo's map.
		const drawn = drawRoute('SMPGL SMPGM SMPCD SMPYY', 'KIND', 'KMEM', navIndex(SAMPLE_NAV));
		expect(drawn.missed).toEqual([]);
		// Routes to pick on the map, one flight with a route to give and one without, all drawn
		// differently, the arrival at the end of one by the fix it is named for.
		const toPick = [...flights, ...valid]
			.filter(({ callsign }) => callsign === 'DEMO1' || callsign === 'DEMO7')
			.map(({ callsign, others }) => [callsign, others.map(({ label, id }) => label ?? id)]);
		expect(toPick).toEqual([
			['DEMO1', ['SAMPLE-IND-ORD-2', 'SMPINDO1', 'SMPINDO2']],
			['DEMO7', ['SAMPLE-IND-ORD-2', 'SMPINDO1', 'SMPINDO2']]
		]);
		const missed = flights
			.find(({ callsign }) => callsign === 'DEMO1')!
			.others.map(({ text }) => drawRoute(text, 'KIND', 'KORD', navIndex(SAMPLE_NAV)).missed);
		expect(missed).toEqual([[], [], []]);
		// What the demo's maps show of arrivals: one drawn from its fixes, and a departure procedure
		// shown at the fix it is named for. A point with a dashed leg into it is marked `~`.
		const mapped = (text: string, to: string) =>
			mapRoute(text, 'KIND', to, navIndex(SAMPLE_NAV)).points.map(({ name, dashed }) =>
				dashed ? `~${name}` : name
			);
		const demo = (callsign: string) =>
			[...flights, ...valid].find((flight) => flight.callsign === callsign)!;
		expect(mapped(demo('DEMO7').filedRoute, 'KORD')).toEqual([
			'KIND',
			'SMPAA',
			'SMPAB',
			'SMPAG',
			'SMPAR',
			'~KORD'
		]);
		expect(mapped(demo('DEMO12').settlement.route!.text, 'KMEM')).toEqual([
			'KIND',
			'~SMPDP',
			'~SMPYY'
		]);
		const silent = valid.filter((f) => f.settlement.filed?.source === 'adr');
		expect(silent.map((f) => [f.callsign, f.settlement.filed?.id])).toEqual([
			['DEMO14', 'SMPADR6']
		]);
		const unmatched = valid.filter((f) => f.settlement.reason === 'no-route' && f.adrTried);
		expect(unmatched.map((f) => [f.callsign, f.adrsRuledOut === true])).toEqual([
			['DEMO15', false],
			['DEMO16', true]
		]);
	});

	it("shows in the demo the records a flight wasn't checked against, and a class left out", async () => {
		const { flights, valid } = await demoWatch(fetcher);
		const lists = { attention: flights, valid };
		const withAny = Object.entries(lists).flatMap(([list, all]) =>
			all.filter((f) => f.unchecked.length).map((f) => [list, f.callsign, f.unchecked])
		);
		const unchecked = [
			{
				source: 'adar',
				id: 'SAMPLE-SDF-ORD-1',
				label: null,
				reason: "class ZID SMPLOST isn't defined"
			}
		];
		expect(withAny).toEqual([
			['attention', 'DEMO23', unchecked],
			['valid', 'DEMO24', unchecked]
		]);
		const given = (callsign: string) =>
			flights.find((f) => f.callsign === callsign)?.settlement.route?.id;
		expect(given('DEMO23')).toBe('SAMPLE-SDF-ORD-3');
		// A prop, which SAMPLE-IND-MDW-1 excludes.
		expect(given('DEMO22')).toBe('SAMPLE-IND-ORD-2');
	});

	it('shows in the demo what a silent route with clearance text gives, and one without', async () => {
		const { flights, valid } = await demoWatch(fetcher);
		const settled = (callsign: string) =>
			[...flights, ...valid].find((f) => f.callsign === callsign)?.settlement;
		expect(settled('DEMO25')).toMatchObject({
			issue: 'reroute',
			route: { id: 'SAMPLE-CMH-IND-1', text: 'SMPHA SMPHB SMPHC' }
		});
		expect(settled('DEMO26')).toMatchObject({
			reason: 'as-filed',
			filed: { id: 'SAMPLE-SDF-IND-1' }
		});
		expect(settled('DEMO27')).toMatchObject({
			issue: 'reroute',
			route: { id: 'SAMPLE-SDF-IND-1', text: '' }
		});
		expect(settled('DEMO28')).toMatchObject({
			reason: 'accepted',
			filed: { id: 'SAMPLE-SDF-CMH-1' },
			route: null
		});
		// Both kinds of text under "More routes", and not the silent route with none.
		const offering = flights.find((f) => f.callsign === 'DEMO29');
		expect(offering?.settlement.route?.id).toBe('SAMPLE-CMH-SDF-1');
		expect(offering?.others.map(({ id, text }) => [id, text])).toEqual([
			['SAMPLE-CMH-SDF-2', 'SMPHB'],
			['SAMPLE-CMH-SDF-3', '']
		]);
	});

	it('narrows to the airports a controller is working', async () => {
		const session = { activeSession: controller('1', 'CMH_TWR') } as never;
		const result = await watch(fetcher, undefined, session, now, 'tower');
		expect(result.scope).toEqual({
			kind: 'session',
			universe: 'live',
			instructor: false,
			observer: false,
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
			url.includes('controllers.json') ? vnas() : fetcher(url)) as typeof fetch;
		const session = { activeSession: controller('1', callsign) } as never;
		return watch(withVnas, undefined, session, now, key);
	}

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

	it('has nothing without a session, and asks no feed for it', async () => {
		const asked = vi.fn();
		expect(await watch(asked, undefined, null, now, 'offline')).toEqual({
			scope: { kind: 'offline' },
			...nothing
		});
		expect(asked).not.toHaveBeenCalled();
	});

	it('has nothing for a ramp, and asks no feed for it', async () => {
		const asked = vi.fn();
		for (const extra of [{}, { isObserver: true, isActive: false }]) {
			const session = { activeSession: controller('1', 'IND_RMP', extra) } as never;
			expect(await watch(asked, undefined, session, now, 'ramp')).toEqual({
				scope: { kind: 'unused', callsign: 'IND_RMP' },
				...nothing
			});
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
			url.includes('controllers.json')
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
			staffed: ['KIND'],
			observer: true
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
