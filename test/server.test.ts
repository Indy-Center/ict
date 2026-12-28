import type { Handle } from '@sveltejs/kit';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { canReturn } from '../src/lib/routing/overrides';
import { drawRoute, mapRoute, navIndex, type RouteMapData } from '../src/lib/routing/path';
import { DEFAULT_NAV_CRITERIA, type NavCriteria } from '../src/lib/routing/pbn';
import type { Adr } from '../src/lib/routing/types';
import { cached } from '../src/lib/server/cache';
import { database } from '../src/lib/server/db';
import { flights, flights as flightRows, type NewFlight } from '../src/lib/server/db/schema';
import { demoWatch } from '../src/lib/server/demo';
import { recordDepartures } from '../src/lib/server/record';
import { routeData } from '../src/lib/server/routes-api';
import { SAMPLE_ADRS, SAMPLE_NAV } from '../src/lib/server/sample-routes';
import { runScheduled } from '../src/lib/server/scheduled';
import { indexFeed } from '../src/lib/server/vatsim';
import { isLocked, signInUrl } from '../src/lib/server/gate';
import { watch } from '../src/lib/server/watch';
import { flight, localD1 } from './local-d1';

/** What the Worker's environment says when it reads the CMS, with an invented token. */
const CMS_ENV = { ROUTES_SOURCE: 'cms', CMS_API_TOKEN: 'smp-invented-token' };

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
		expect(data.adars.length).toBeGreaterThan(0);
		expect(data.adars.every((r) => r.departures.includes('KIND'))).toBe(true);
		expect(fetcher).not.toHaveBeenCalled();
	});

	it('asks the CMS for the pair when switched on', async () => {
		const fetcher = vi.fn(async (url: string) => {
			if (url.includes('/adars')) return Response.json({ release: {}, adars: [] });
			if (url.includes('/cdrs')) return Response.json({ file: { uploadedAt: null }, cdrs: [] });
			if (url.includes('/nav-criteria')) return Response.json({ release: {}, criteria: [] });
			if (url.includes('/adrs')) return Response.json({ release: {}, adrs: [] });
			return Response.json([]);
		});
		const data = await routeData(fetcher as never, CMS_ENV, 'KAAA', 'KBBB');
		expect(data).toEqual({
			adars: [],
			classes: [],
			cdrs: [],
			cdrFile: { uploadedAt: null },
			navCriteria: DEFAULT_NAV_CRITERIA,
			adrs: [],
			sample: false
		});
		expect(fetcher).toHaveBeenCalledWith(
			'https://cms.flyindycenter.com/api/routing/v1/adars?departure=KAAA&arrival=KBBB',
			{ headers: { Authorization: 'Bearer smp-invented-token' } }
		);
	});

	it('serves invented CDRs with the sample routes', async () => {
		const data = await routeData(vi.fn(), undefined);
		expect(data.cdrs.some((c) => c.coordinationRequired)).toBe(true);
		expect(data.cdrs.some((c) => !c.coordinationRequired)).toBe(true);
		expect(data.cdrFile.uploadedAt).toEqual(expect.any(String));
	});

	/** `routeData` with nothing cached yet, against a CMS that answers this. */
	async function freshRead(answer: (url: string) => Response) {
		vi.resetModules();
		const fresh = await import('../src/lib/server/routes-api');
		return fresh.routeData(
			(async (url: string) => {
				if (url.endsWith('/nav-criteria')) return criteriaAnswer(url);
				return url.endsWith('/adrs') ? adrAnswer() : answer(url);
			}) as typeof fetch,
			CMS_ENV
		);
	}
	/** What `freshRead`'s CMS says for the criteria: none uploaded, unless a test sets it. */
	let criteriaAnswer: (url: string) => Response;
	/** The same, for the ADRs. */
	let adrAnswer: () => Response;
	beforeEach(() => {
		criteriaAnswer = () => Response.json({ release: {}, criteria: [] });
		adrAnswer = () => Response.json({ release: {}, adrs: [] });
	});
	const served = { id: 'SMP-1' };
	const invented = { code: 'SMPAAAA1' };
	const record = { id: 'SMPADR9' };

	it("reads the CDRs and their file's date from the CMS", async () => {
		const file = { uploadedAt: '2026-06-01T00:00:00Z' };
		const data = await freshRead((url) => {
			if (url.endsWith('/adars')) return Response.json({ adars: [served] });
			if (url.endsWith('/cdrs')) return Response.json({ file, cdrs: [invented] });
			return Response.json([]);
		});
		expect(data.cdrs).toEqual([invented]);
		expect(data.cdrFile).toEqual(file);
	});

	it('carries on with no CDRs when that read fails, and logs it', async () => {
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		const other = criteriaNamed('smp-rule');
		criteriaAnswer = () => Response.json({ release: {}, criteria: [other] });
		adrAnswer = () => Response.json({ release: {}, adrs: [record] });
		const data = await freshRead((url) => {
			if (url.endsWith('/adars')) return Response.json({ adars: [served] });
			if (url.endsWith('/cdrs')) return new Response('down', { status: 500 });
			return Response.json([]);
		});
		expect(data.adars).toEqual([served]);
		expect(data.navCriteria).toEqual([other, ...DEFAULT_NAV_CRITERIA]);
		expect(data.adrs).toEqual([record]);
		expect(data.cdrs).toEqual([]);
		expect(data.cdrFile).toEqual({ uploadedAt: null });
		expect(error).toHaveBeenCalledOnce();
		error.mockRestore();
	});

	it("carries on with no CDRs when the answer isn't a CDR list", async () => {
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		const data = await freshRead((url) =>
			Response.json(url.endsWith('/adars') ? { adars: [served] } : [])
		);
		expect(data.adars).toEqual([served]);
		expect(data.cdrs).toEqual([]);
		error.mockRestore();
	});

	it('uses the served criteria as they are, with the default for a name not served', async () => {
		const departure = criteriaNamed('rnav-departure', { equipmentAnyOf: ['Z'] });
		const other = criteriaNamed('smp-rule', { surveillanceAnyOf: ['SMPSMP'] });
		criteriaAnswer = () => Response.json({ release: {}, criteria: [departure, other] });
		const data = await freshRead((url) =>
			Response.json(url.endsWith('/adars') ? { adars: [] } : [])
		);
		expect(data.navCriteria).toEqual([
			departure,
			other,
			...DEFAULT_NAV_CRITERIA.filter((c) => c.criteria !== 'rnav-departure')
		]);
	});

	it.each([
		['fails', () => new Response('down', { status: 500 })],
		["isn't a criteria list", () => Response.json([])]
	])('uses the default criteria when their read %s, and logs it', async (_, answer) => {
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		criteriaAnswer = answer;
		adrAnswer = () => Response.json({ release: {}, adrs: [record] });
		const data = await freshRead((url) => {
			if (url.endsWith('/adars')) return Response.json({ adars: [served] });
			if (url.endsWith('/cdrs'))
				return Response.json({ file: { uploadedAt: null }, cdrs: [invented] });
			return Response.json([]);
		});
		expect(data.navCriteria).toEqual(DEFAULT_NAV_CRITERIA);
		expect(data.adars).toEqual([served]);
		expect(data.cdrs).toEqual([invented]);
		expect(data.adrs).toEqual([record]);
		expect(error).toHaveBeenCalledOnce();
		error.mockRestore();
	});

	it('serves invented ADRs with the sample routes, for a pair no route serves', async () => {
		const { adrs, adars: routes } = await routeData(vi.fn(), undefined);
		expect(adrs.length).toBeGreaterThan(0);
		expect(adrs.every((adr) => adr.airports.includes('KIND'))).toBe(true);
		expect(routes.some((r) => r.departures.includes('KIND') && r.arrivals.includes('KMEM'))).toBe(
			false
		);
	});

	it('reads the ADRs from the CMS', async () => {
		adrAnswer = () => Response.json({ release: {}, adrs: [{ id: 'SMPADR9' }] });
		const data = await freshRead((url) =>
			Response.json(url.endsWith('/adars') ? { adars: [] } : [])
		);
		expect(data.adrs).toEqual([{ id: 'SMPADR9' }]);
	});

	it('drops the parked ADRs, whose altitudes are a band of 1,000 feet or less', async () => {
		const band = (id: string, lowerAltitude: number, upperAltitude: number) => ({
			id,
			lowerAltitude,
			upperAltitude
		});
		const served = [
			band('SMPPARK1', 0, 1),
			band('SMPPARK2', 0, 100),
			band('SMPPARK3', 5000, 6000),
			band('SMPREAL1', 5000, 6100),
			band('SMPREAL2', 0, 99900)
		];
		adrAnswer = () => Response.json({ release: {}, adrs: served });
		const data = await freshRead((url) =>
			Response.json(url.endsWith('/adars') ? { adars: [] } : [])
		);
		expect(data.adrs.map(({ id }) => id)).toEqual(['SMPREAL1', 'SMPREAL2']);
		// The sample routes hold one, and it isn't served either.
		const sample = await routeData(vi.fn(), undefined);
		expect(sample.adrs.map(({ id }) => id)).not.toContain('SMPADR7');
	});

	it.each([
		['fails', () => new Response('down', { status: 500 })],
		["isn't an ADR list", () => Response.json([])]
	])('carries on with no ADRs when their read %s, and logs it', async (_, answer) => {
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		adrAnswer = answer;
		const other = criteriaNamed('smp-rule');
		criteriaAnswer = () => Response.json({ release: {}, criteria: [other] });
		const data = await freshRead((url) => {
			if (url.endsWith('/adars')) return Response.json({ adars: [served] });
			if (url.endsWith('/cdrs'))
				return Response.json({ file: { uploadedAt: null }, cdrs: [invented] });
			return Response.json([]);
		});
		expect(data.adrs).toEqual([]);
		expect(data.adars).toEqual([served]);
		expect(data.cdrs).toEqual([invented]);
		expect(data.navCriteria).toEqual([other, ...DEFAULT_NAV_CRITERIA]);
		expect(error).toHaveBeenCalledOnce();
		error.mockRestore();
	});
});

/** An invented criteria in the CMS's shape, asking for nothing but what a test gives it. */
function criteriaNamed(criteria: string, extra: Partial<NavCriteria> = {}): NavCriteria {
	return {
		criteria,
		equipmentAnyOf: [],
		equipmentAllOf: [],
		surveillanceAnyOf: [],
		qualificationJoin: 'all',
		qualifications: [],
		...extra
	};
}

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
			{ callsign: 'TST5', flight_plan: plan({ altitude: '' }), groundspeed: 0 },
			{ callsign: 'TST7', flight_plan: plan({ flight_rules: 'V' }), groundspeed: 0 }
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

	/** The watch for one flight plan at KIND. */
	async function watchOne(key: string, extra: object) {
		const pilots = [{ callsign: 'TST1', flight_plan: plan(extra), groundspeed: 0 }];
		const one = (async (url: string) =>
			Response.json(url.includes('vatsim') ? { pilots, prefiles: [] } : positions)) as typeof fetch;
		const session = { activeSession: controller('1', 'IND_TMU') } as never;
		return watch(one, undefined, session, now, key);
	}
	/** What's listed as needing attention for one flight plan at KIND, null when it isn't. */
	const listed = async (key: string, extra: object) =>
		(await watchOne(key, extra)).flights[0] ?? null;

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
				navBasis: { departure: 'shown', arrival: 'shown', pointToPoint: 'shown' },
				// Everything else known for the pair, the route to go back to included.
				others: [
					{
						id: 'SAMPLE-IND-ORD-1',
						source: 'adar',
						text: 'SMPAA SMPAB SMPAR1',
						label: null,
						notes: [],
						needsCoordination: false
					},
					{
						id: 'SAMPLE-IND-ORD-2',
						source: 'adar',
						text: 'SMPAA SMPAC SMPAD SMPAC2',
						label: null,
						notes: [],
						needsCoordination: true
					},
					{
						id: 'SMPINDO2',
						source: 'cdr',
						text: 'SMPFC SMPFD',
						label: 'SMPINDO2',
						notes: [],
						needsCoordination: true
					}
				],
				adrTried: false,
				settlement: {
					kind: 'valid',
					reason: 'accepted',
					filed: { id: 'SMPINDO1', source: 'cdr', text: 'SMPFA SMPFB', label: 'SMPINDO1' },
					route: {
						id: 'SAMPLE-IND-ORD-1',
						source: 'adar',
						text: 'SMPAA SMPAB SMPAR1',
						label: null
					}
				}
			}
		]);
		const none = await watchOne('valid-none', { arrival: 'KMEM' });
		expect(none.flights).toEqual([]);
		expect(none.valid.map((f) => f.settlement)).toEqual([
			{ kind: 'valid', reason: 'no-route', filed: null, route: null }
		]);
	});

	it('carries how the flight was settled, and what its plan shows of RNAV 1', async () => {
		const gps = { aircraft: 'B738/M-SDGW/LB1', remarks: '/V/' };
		expect(await listed('unsure', { ...gps, route: 'SMPXX' })).toMatchObject({
			settlement: {
				// Neither shown nor ruled out, so the RNAV route, marked as assumed.
				route: { id: 'SAMPLE-IND-ORD-1', text: 'SMPAA SMPAB SMPAR1', assumed: true },
				note: null
			},
			navBasis: { departure: 'unsure', arrival: 'unsure' }
		});
		expect(await listed('phases', { remarks: 'PBN/D1 NAV/RNVD1A0' })).toMatchObject({
			settlement: { route: { id: 'SAMPLE-IND-ORD-2' }, note: expect.any(String) },
			navBasis: { departure: 'shown', arrival: 'ruled-out' }
		});
	});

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

	/** An invented ADR in the CMS's shape: from KIND, through one fix, at any altitude. */
	const servedAdr = (id: string, extra: Partial<Adr> = {}): Adr => ({
		id,
		airports: ['KIND'],
		lowerAltitude: 0,
		upperAltitude: 99900,
		aircraftClasses: [],
		navRequirements: [],
		order: 1,
		autoRouteLimit: null,
		routeString: '..SMPHA..SMPHB..',
		silentRouteString: null,
		clearanceText: null,
		procedure: null,
		contentCriteria: [],
		transitionFixes: [{ fix: 'SMPHB', kind: 'explicit', index: null, procedure: null }],
		crossingLines: [],
		...extra
	});
	/** Navigation reads that answer, with nothing in them. */
	const EMPTY_NAV: Record<string, object> = {
		fixes: { fixes: [] },
		airports: { airports: [] },
		airways: { airways: [] },
		'departure-procedures': { procedures: [] }
	};
	/**
	 * The watch from one position, against a CMS that serves these ADRs and no routes or CDRs.
	 * `nav` is what it answers for the navigation reads, by name: nothing in them unless given, and
	 * with `{}` they answer no lists, a failed read.
	 */
	async function watchAdrs(
		adrs: Adr[],
		plans: object[],
		callsign: string,
		others: object[] = [],
		nav: Record<string, object> = EMPTY_NAV,
		at = now
	) {
		const cms = adrCms(adrs, plans, others, nav);
		vi.resetModules();
		const fresh = await import('../src/lib/server/watch');
		const session = { activeSession: controller('1', callsign) } as never;
		const lists = await fresh.watch(cms, CMS_ENV, session, at, 'adrs');
		/** The same Worker's lists this much later. */
		const later = (ms: number) =>
			fresh.watch(cms, CMS_ENV, session, new Date(at.getTime() + ms), 'adrs');
		return { ...lists, later };
	}
	/** That CMS, and the feeds beside it. */
	function adrCms(
		adrs: Adr[],
		plans: object[],
		others: object[] = [],
		nav: Record<string, object> = EMPTY_NAV
	) {
		const pilots = plans.map((extra, i) => ({
			callsign: `TST${i + 1}`,
			flight_plan: plan({ arrival: 'KMEM', ...extra }),
			groundspeed: 0
		}));
		return (async (url: string) => {
			if (url.includes('vnas'))
				return Response.json({ updatedAt: now.toISOString(), controllers: others });
			if (url.includes('vatsim')) return Response.json({ pilots, prefiles: [] });
			if (url.endsWith('/nav-criteria')) return Response.json({ release: {}, criteria: [] });
			if (url.endsWith('/adrs')) return Response.json({ release: {}, adrs });
			if (url.endsWith('/adars')) return Response.json({ adars: [] });
			if (url.endsWith('/cdrs')) return Response.json({ file: { uploadedAt: null }, cdrs: [] });
			const [read, query] = (url.split('/').pop() ?? '').split('?');
			// Fixes asked for by name: none beyond those the hourly read gives.
			if (read === 'fixes' && query !== 'inArea=true') return Response.json({ fixes: [] });
			if (read in nav) return Response.json(nav[read]);
			return Response.json(url.endsWith('/positions') ? positions : []);
		}) as typeof fetch;
	}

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

	describe('the far fixes a flight names', () => {
		// Invented positions, east of the airport: two near fixes, and the rest outside the area.
		const at = (fix: string, longitude: number, latitude = 37) => ({
			fix,
			region: 'X1',
			kind: 'WAYPOINT',
			latitude,
			longitude,
			inArea: longitude < -84
		});
		const near = [at('SMPQX', -86), at('SMPQY', -85)];
		// SMPQN is far to the north: a route through it goes round the line.
		const far = [at('SMPQF', -70), at('SMPQG', -69), at('SMPQN', -80, 50)];
		const ref = (fix: string) => ({ fix, region: 'X1' });
		const nav = {
			fixes: { fixes: near },
			airports: { airports: [{ code: 'KIND', name: null, latitude: 37, longitude: -87 }] },
			airways: {
				airways: [
					{ id: 'T98', fixes: ['SMPQX', 'SMPQN', 'SMPQF'].map(ref) },
					// Both ends near, with a far fix between them.
					{ id: 'T97', fixes: ['SMPQX', 'SMPQN', 'SMPQY'].map(ref) }
				]
			},
			'departure-procedures': {
				procedures: [
					{ id: 'SMPQP1', rnav: true, commonRoute: [ref('SMPQX')], airports: [], transitions: [] }
				]
			},
			'arrival-procedures': { procedures: [] }
		};
		// Its line is past the near fixes, so only a leg to a far one crosses it.
		const adr = servedAdr('SMPADR50', {
			crossingLines: [
				{
					id: 'DL903',
					transitionFix: 'SMPHB',
					distance: 500,
					lowerAltitude: 0,
					upperAltitude: 99900,
					airports: ['KIND'],
					aircraftClasses: [],
					applicability: 'direct-or-adapted',
					prefersLine: false,
					routeList: null,
					points: [
						{ latitude: 38, longitude: -80 },
						{ latitude: 36, longitude: -80 }
					]
				}
			]
		});
		const FAR = { route: 'SMPQX SMPQF' };
		const NEAR = { route: 'SMPQX SMPQY' };
		const after = (seconds: number) => new Date(now.getTime() + seconds * 1000);

		type Lookup = (names: string[], init?: RequestInit) => Response | Promise<Response>;
		const holding: Lookup = (names) =>
			Response.json({ fixes: [...near, ...far].filter(({ fix }) => names.includes(fix)) });
		const down: Lookup = () => new Response('', { status: 500 });
		/** Never answers: it ends only when the caller gives up, as a real request does. */
		const never: Lookup = (_, init) =>
			new Promise((_, reject) => {
				const signal = init?.signal;
				signal?.addEventListener('abort', () => reject(signal.reason));
			});

		let log: ReturnType<typeof vi.spyOn>;
		beforeEach(() => {
			log = vi.spyOn(console, 'error').mockImplementation(() => {});
			vi.spyOn(console, 'log').mockImplementation(() => {});
		});
		afterEach(() => {
			vi.useRealTimers();
			vi.restoreAllMocks();
		});

		/** One Worker, just started, with these flights in the feed and this answer to lookups. */
		async function worker(plans: object[], first: Lookup) {
			const cms = adrCms([adr], plans, [], nav);
			const lookups: string[][] = [];
			const state = { answer: first };
			let sent = () => {};
			/** Settles once a lookup has been sent. */
			const lookupSent = new Promise<void>((resolve) => (sent = resolve));
			const fetcher = (async (url: string, init?: RequestInit) => {
				const asked = /\/fixes\?ids=(.*)$/.exec(url);
				if (!asked) return cms(url, init);
				const names = decodeURIComponent(asked[1]).split(',').sort();
				lookups.push(names);
				sent();
				return state.answer(names, init);
			}) as typeof fetch;

			vi.resetModules();
			const { watch } = await import('../src/lib/server/watch');
			const { recordDepartures } = await import('../src/lib/server/record');
			const { runScheduled } = await import('../src/lib/server/scheduled');
			const { GET } = await import('../src/routes/routing/map/+server');
			const session = { activeSession: controller('1', 'IND_TMU') } as never;
			const DB = localD1();
			return {
				lookups,
				lookupSent,
				answer: (next: Lookup) => void (state.answer = next),
				DB,
				/** With a database, the page reads the shared record's choices from it. */
				poll: async (time = now, record?: D1Database) => {
					const env = { ...CMS_ENV, DB: record };
					const { flights, valid } = await watch(fetcher, env, session, time, 'far');
					const named = (listed: { callsign: string }[]) => listed.map((f) => f.callsign);
					return { flights, valid, attention: named(flights), fine: named(valid) };
				},
				/** The same for traffic management on Sweatbox 1, whose flights are in `DB`. */
				pollSweatbox: async (time: Date) => {
					const seat = controller('1000001', 'IND_TMU');
					const there = (async (url: string, init?: RequestInit) =>
						url.includes('//sweatbox1.')
							? vnasFeed([seat], time.toISOString())
							: fetcher(url, init)) as typeof fetch;
					const member = { user: { cid: '1000001' }, activeSession: null } as never;
					const lists = await watch(there, { ...CMS_ENV, DB }, member, time, 'far');
					return [...lists.flights, ...lists.valid].map((f) => f.callsign);
				},
				/** Runs the job, and gives the callsigns recorded by then. */
				record: async (time = now) => {
					await runScheduled({ ...CMS_ENV, DB } as App.Platform['env'], time, [
						{ name: 'departures', run: (env, at) => recordDepartures(env, at, { fetcher }) }
					]);
					return (await database(DB).select().from(flights)).map((row) => row.callsign).sort();
				},
				openMap: async (...routes: string[]) => {
					const url = new URL('https://tools.flyindycenter.com/routing/map?from=KIND&to=KMEM');
					for (const route of routes) url.searchParams.append('route', route);
					const response = await GET({
						url,
						fetch: fetcher,
						locals: { session: { roles: [] } },
						platform: { env: CMS_ENV }
					} as never);
					return (await response.json()) as RouteMapData;
				}
			};
		}
		/**
		 * The clock a lookup's limit runs on, wound by hand. Node's own `AbortSignal.timeout` isn't one
		 * that fake timers reach, so it's made from a `setTimeout`, which is.
		 */
		function handClock() {
			vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
			vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
				const limit = new AbortController();
				setTimeout(() => limit.abort(new DOMException('Timed out', 'TimeoutError')), ms);
				return limit.signal;
			});
		}

		it('asks for those of every flight in one lookup', async () => {
			const { poll, lookups } = await worker([FAR, { route: 'SMPQX SMPQG' }], holding);
			await poll();
			expect(lookups).toEqual([['SMPQF', 'SMPQG', 'SMPQX']]);
		});

		it('finds an ADR by a line crossed on the leg to one, on the first poll', async () => {
			const { poll, record } = await worker([FAR], holding);
			const { flights: listed, fine } = await poll();
			expect(fine).toEqual([]);
			expect(listed).toMatchObject([
				{
					callsign: 'TST1',
					settlement: {
						issue: 'reroute',
						route: { label: 'SMPADR50 · line DL903', text: 'SMPHA SMPHB SMPQF' }
					}
				}
			]);
			expect(await record()).toEqual(['TST1']);
		});

		it('keeps a flight off both lists while the lookup fails, and asks again next poll', async () => {
			const { poll, record, answer, lookups } = await worker([FAR], down);
			expect(await poll()).toMatchObject({ attention: [], fine: [] });
			expect(await record()).toEqual([]);
			const text = log.mock.calls.flat().map(String).join('\n');
			expect(text).toContain('Fixes by name unavailable');
			expect(text).not.toMatch(new RegExp(`${CMS_ENV.CMS_API_TOKEN}|https:`));

			answer(holding);
			lookups.length = 0;
			expect(await poll(after(15))).toMatchObject({ attention: ['TST1'], fine: [] });
			expect(lookups).toHaveLength(1);
			expect(await record(after(15))).toEqual(['TST1']);
		});

		it.each(['poll', 'record'] as const)(
			'gives up on a lookup that never answers after five seconds, without the flight: %s',
			async (caller) => {
				const started = await worker([FAR], never);
				handClock();
				let returned = false;
				const result = started[caller]().finally(() => (returned = true));
				await started.lookupSent;
				await vi.advanceTimersByTimeAsync(4999);
				expect(returned).toBe(false);
				await vi.advanceTimersByTimeAsync(1);
				if (caller === 'poll') expect(await result).toMatchObject({ attention: [], fine: [] });
				else expect(await result).toEqual([]);
			}
		);

		it('holds back a flight whose names are all held for an unheld fix its airway passes', async () => {
			const { poll, record, lookups } = await worker([{ route: 'SMPQX T97 SMPQY' }], down);
			expect(await poll()).toMatchObject({ attention: [], fine: [] });
			expect(await record()).toEqual([]);
			expect(lookups[0]).toEqual(['SMPQN', 'SMPQX', 'SMPQY']);
			expect(await poll(after(60))).toMatchObject({ attention: [], fine: ['TST1'] });
		});

		it('lists a flight from the fixes held once it has been in the feed for a minute', async () => {
			const { poll, record, lookups } = await worker([FAR], down);
			await poll();
			expect(await poll(after(59))).toMatchObject({ attention: [], fine: [] });
			expect(await record(after(59))).toEqual([]);
			// The leg to the far fix is untested, so no line is crossed.
			const { attention, valid } = await poll(after(60));
			expect(attention).toEqual([]);
			expect(valid).toMatchObject([{ callsign: 'TST1', settlement: { reason: 'no-route' } }]);
			expect(await record(after(60))).toEqual(['TST1']);
			// It's still asked for each time.
			expect(lookups).toHaveLength(5);
		});

		it('counts the minute in each universe apart, for the same flight in both', async () => {
			const { poll, pollSweatbox, DB } = await worker([FAR], down);
			const typed = { callsign: 'TST1', arrival: 'KMEM', firstRoute: FAR.route };
			await database(DB)
				.insert(flights)
				.values(flight({ ...typed, lastRoute: FAR.route, universe: 'sweatbox1', origin: 'typed' }));
			await poll();
			expect(await pollSweatbox(after(30))).toEqual([]);
			expect(await poll(after(60))).toMatchObject({ fine: ['TST1'] });
			expect(await pollSweatbox(after(60))).toEqual([]);
			expect(await pollSweatbox(after(90))).toEqual(['TST1']);
		});

		it('sends no second lookup for the same flights', async () => {
			const { poll, record, lookups } = await worker([FAR, NEAR], holding);
			const first = await poll();
			expect(await poll(after(15))).toEqual(first);
			await record(after(20));
			expect(lookups).toHaveLength(1);
		});

		it("lists flights that name none while another's lookup fails", async () => {
			const { poll, record } = await worker([FAR, NEAR, { route: 'DCT' }], down);
			expect(await poll()).toMatchObject({ attention: [], fine: ['TST2', 'TST3'] });
			expect(await record()).toEqual(['TST2', 'TST3']);
		});

		/** TST1's open row, with a controller's choice to keep the route it filed. */
		const kept = () =>
			flight({
				callsign: 'TST1',
				arrival: 'KMEM',
				firstRoute: FAR.route,
				lastRoute: FAR.route,
				choiceKind: 'kept-filed',
				choiceAgainst: FAR.route,
				choiceAt: now
			});

		it("applies a controller's choice to what the far fix gave, but not in the record", async () => {
			const { poll, record, DB } = await worker([FAR], holding);
			await database(DB).insert(flights).values(kept());
			// Kept as filed only once the far fix made it a reroute.
			expect(await poll(now, DB)).toMatchObject({
				attention: [],
				valid: [
					{
						callsign: 'TST1',
						settlement: { reason: 'kept-filed', route: { id: 'SMPADR50' } },
						choice: { kind: 'kept-filed' }
					}
				]
			});
			await record();
			expect(await database(DB).select().from(flights)).toMatchObject([
				{ settlementReason: 'reroute', assignedId: 'SMPADR50', choiceKind: 'kept-filed' }
			]);
		});

		it('keeps a flight with a saved choice off both lists while the lookup fails', async () => {
			const { poll, answer, DB } = await worker([FAR], down);
			await database(DB).insert(flights).values(kept());
			expect(await poll(now, DB)).toMatchObject({ attention: [], fine: [] });
			answer(holding);
			expect(await poll(after(15), DB)).toMatchObject({ attention: [], fine: ['TST1'] });
		});

		it('gives a flight the same after a map is opened', async () => {
			// The list isn't told of SMPQN, between the procedure and the fix the airway is left at.
			const route = 'SMPQP1 T98 SMPQF';
			const { poll, openMap } = await worker([{ route }], holding);
			const before = await poll();
			expect(before.attention).toEqual(['TST1']);
			const { routes } = await openMap(route, 'SMPQX T98 SMPQF');
			expect(routes[0].points.map(({ name }) => name)).toContain('SMPQN');
			expect(await poll(after(15))).toEqual(before);
		});
	});

	describe('which points of a mapped route are in view', () => {
		// Invented positions on one parallel, where a degree of longitude is about 48 nmi.
		const at = (fix: string, longitude: number, inArea: boolean) => ({
			fix,
			region: 'X1',
			kind: 'WAYPOINT',
			latitude: 37,
			longitude,
			inArea
		});
		const airport = (code: string, latitude: number, longitude: number) => ({
			code,
			name: null,
			latitude,
			longitude
		});
		const nav = {
			fixes: {
				fixes: [
					at('SMPHX', -86, true),
					// Not on either route: it only puts KSDF near the area.
					at('SMPHZ', -82, true),
					at('SMPOA', -84.6, false),
					at('SMPOB', -83, false)
				]
			},
			airports: {
				airports: [
					// About 48 nmi from the nearest fix in the area: in view as the departure only.
					airport('KIND', 37, -87),
					// About 12 nmi from SMPHZ.
					airport('KSDF', 37.2, -82),
					airport('KMEM', 37, -70)
				]
			},
			airways: { airways: [] },
			'departure-procedures': { procedures: [] }
		};

		async function inView(to: string) {
			const fetch = adrCms([], [], [], nav);
			vi.resetModules();
			const { GET } = await import('../src/routes/routing/map/+server');
			const url = new URL(`https://tools.flyindycenter.com/routing/map?from=KIND&to=${to}`);
			url.searchParams.append('route', 'SMPHX SMPOA SMPOB');
			const locals = { session: { roles: [], activeSession: controller('1', 'IND_TMU') } };
			const response = await GET({ url, fetch, locals, platform: { env: CMS_ENV } } as never);
			const { routes } = (await response.json()) as RouteMapData;
			return routes[0].points.map((point) => [point.name, point.inView]);
		}

		it('has the departure, the fixes in the area and one point within 100 nmi past', async () => {
			expect(await inView('KMEM')).toEqual([
				['KIND', true],
				['SMPHX', true],
				// A far fix, about 67 nmi past the last point in view.
				['SMPOA', true],
				// Within 100 nmi of SMPOA, but only one point past counts.
				['SMPOB', false],
				['KMEM', false]
			]);
		});

		it('has an arrival airport near the area, and none past it', async () => {
			expect(await inView('KSDF')).toEqual([
				['KIND', true],
				['SMPHX', true],
				['SMPOA', false],
				['SMPOB', false],
				['KSDF', true]
			]);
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

	it('asks nothing to be coordinated for the route the flight would be given at another altitude', async () => {
		const adar = (
			id: string,
			routeString: string,
			lowerAltitude: number,
			upperAltitude: number
		) => ({
			id,
			source: 'adar',
			routeString,
			departures: ['KIND'],
			arrivals: ['KMEM'],
			lowerAltitude,
			upperAltitude,
			aircraftClasses: [],
			navRequirements: [],
			order: 1,
			event: null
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
			if (url.includes('vatsim')) return Response.json({ pilots, prefiles: [] });
			if (url.endsWith('/nav-criteria')) return Response.json({ release: {}, criteria: [] });
			if (url.endsWith('/adrs')) return Response.json({ release: {}, adrs: [] });
			if (url.endsWith('/adars')) return Response.json({ adars });
			if (url.endsWith('/cdrs')) return Response.json({ file: { uploadedAt: null }, cdrs: [] });
			const read = (url.split('/').pop() ?? '').split('?')[0];
			if (read in EMPTY_NAV) return Response.json(EMPTY_NAV[read]);
			return Response.json(url.endsWith('/positions') ? positions : []);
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

	it("doesn't list a pilot who filed the RNAV route when the plan leaves RNAV unsure", async () => {
		expect(
			await listed('word', { aircraft: 'B738/M-SDGW/LB1', aircraft_faa: 'B738/G', remarks: '/V/' })
		).toBeNull();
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
		const served = {
			id: 'SMP-EVENT',
			source: 'manual',
			routeString: '..SMPEA..',
			departures: ['KIND'],
			arrivals: ['KORD'],
			lowerAltitude: 0,
			upperAltitude: 99900,
			aircraftClasses: [],
			navRequirements: [],
			order: null,
			event
		};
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
			if (url.includes('vatsim')) return Response.json({ pilots, prefiles: [] });
			if (url.endsWith('/nav-criteria')) return Response.json({ release: {}, criteria: [] });
			if (url.endsWith('/adrs')) return Response.json({ release: {}, adrs: [] });
			if (url.endsWith('/adars')) return Response.json({ adars: [served] });
			if (url.endsWith('/cdrs')) return Response.json({ file: { uploadedAt: null }, cdrs: [cdr] });
			return Response.json(url.endsWith('/positions') ? positions : []);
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
		const route = (id: string, routeString: string, navRequirements: object[]) => ({
			id,
			source: 'manual',
			routeString,
			departures: ['KIND'],
			arrivals: ['KORD'],
			lowerAltitude: 0,
			upperAltitude: 99900,
			aircraftClasses: [],
			navRequirements,
			order: null,
			event: null
		});
		const routes = [
			route('SMP-RNAV', '..SMPRA..', [{ criteria: 'rnav-arrival', priority: 1 }]),
			route('SMP-PLAIN', '..SMPCA..', [])
		];
		const pilots = [{ callsign: 'TST1', flight_plan: plan(extra), groundspeed: 0 }];
		const cms = (async (url: string) => {
			if (url.includes('vatsim')) return Response.json({ pilots, prefiles: [] });
			if (url.endsWith('/nav-criteria')) return criteria();
			if (url.endsWith('/adrs')) return Response.json({ release: {}, adrs: [] });
			if (url.endsWith('/adars')) return Response.json({ adars: routes });
			if (url.endsWith('/cdrs')) return Response.json({ file: { uploadedAt: null }, cdrs: [] });
			return Response.json(url.endsWith('/positions') ? positions : []);
		}) as typeof fetch;
		vi.resetModules();
		const fresh = await import('../src/lib/server/watch');
		const session = { activeSession: controller('1', 'IND_TMU') } as never;
		return (await fresh.watch(cms, CMS_ENV, session, now, 'criteria')).flights[0] ?? null;
	}

	/** Level 2 and another letter, where the default asks for level 1 and `R`. */
	const servedArrival = () =>
		Response.json({
			release: {},
			criteria: [
				criteriaNamed('rnav-arrival', {
					equipmentAnyOf: ['Z'],
					qualifications: [{ navClass: 'RNV', phase: 'A', level: 2 }]
				})
			]
		});

	it('judges a flight by the served criteria, for the route and for the RNAV basis', async () => {
		const level2 = { route: 'SMPCA', aircraft: 'B738/M-SDZ/LB1', remarks: 'PBN/C2' };
		expect(await judgedBy(servedArrival, level2)).toMatchObject({
			settlement: { issue: 'reroute', route: { id: 'SMP-RNAV' } },
			// The departure isn't served, so the default's level 1 still decides it.
			navBasis: { departure: 'ruled-out', arrival: 'shown' }
		});
	});

	it('still lists flights by the default criteria when the criteria read fails', async () => {
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		const down = () => new Response('down', { status: 500 });
		expect(await judgedBy(down, { route: 'SMPXX' })).toMatchObject({
			settlement: { issue: 'reroute', route: { id: 'SMP-RNAV' } },
			navBasis: { departure: 'shown', arrival: 'shown' }
		});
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
			DEMO3: { route: true, assumed: true, note: false },
			DEMO4: { route: true, assumed: false, note: false },
			DEMO6: { route: true, assumed: false, note: true }
		});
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

	it('narrows to the airports a controller is working', async () => {
		const session = { activeSession: controller('1', 'CMH_TWR') } as never;
		const result = await watch(fetcher, undefined, session, now, 'tower');
		expect(result.scope).toEqual({
			kind: 'session',
			universe: 'live',
			instructor: false,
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

	const nothing = { flights: [], valid: [], cdrFile: { uploadedAt: null } };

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
				scope: { kind: 'unused', reason: 'ramp', callsign: 'IND_RMP' },
				...nothing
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
					...nothing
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

	describe('a leftover prefile', () => {
		const HOUR = 60 * 60 * 1000;
		const ago = (hours: number) => new Date(now.getTime() - hours * HOUR);
		// The feed's own form, to a ten-millionth of a second.
		const stamp = (at: Date) => at.toISOString().replace('Z', '0000Z');
		/** Filed for the route the flown flight had, three hours ago unless said. */
		const prefile = (extra: object = {}, updated: object = { last_updated: stamp(ago(3)) }) => ({
			callsign: 'SMP9',
			flight_plan: plan({ route: 'SMPXX', ...extra }),
			...updated
		});
		/** SMP9 as the record has it: last seen connected two hours ago, as it departed. */
		const flown = (extra: Parameters<typeof flight>[0] = {}) =>
			flight({
				callsign: 'SMP9',
				arrival: 'KORD',
				firstRoute: 'SMPXX',
				lastRoute: 'SMPXX',
				firstSeenAt: ago(3),
				lastSeenAt: ago(2),
				lastConnectedAt: ago(2),
				departedAt: ago(2),
				...extra
			});
		let reads = 0;

		/** Whether the page lists SMP9, and how many rows a run of the job adds for it. */
		async function outcome(entries: { pilots?: object[]; prefiles?: object[] }, row = flown()) {
			const DB = localD1();
			await database(DB).insert(flights).values(row);
			const sky = { pilots: [], prefiles: [], ...entries };
			const fetcher = (async (url: string) => {
				if (url.includes('data.vatsim.net')) return Response.json(sky);
				return url.includes('vnas') ? vnasFeed([]) : Response.json(positions);
			}) as typeof fetch;
			const feedKey = `leftover ${reads++}`;

			const session = { activeSession: controller('1', 'IND_TWR') } as never;
			const page = await watch(fetcher, { DB }, session, now, feedKey);
			await runScheduled({ DB }, now, [
				{ name: 'departures', run: (env, at) => recordDepartures(env, at, { fetcher, feedKey }) }
			]);
			const rows = await database(DB).select().from(flights);
			const listed = [...page.flights, ...page.valid].some((f) => f.callsign === 'SMP9');
			return { listed, newRows: rows.length - 1 };
		}
		const HELD_BACK = { listed: false, newRows: 0 };
		const LISTED = { listed: true, newRows: 1 };

		it('is held back: a held-back prefile makes no row, and is on neither list', async () => {
			expect(await outcome({ prefiles: [prefile()] })).toEqual(HELD_BACK);
		});

		it('is held back whatever route it has: one changed before connecting, then amended', async () => {
			const amended = flown({ firstRoute: 'SMPYY', lastRoute: 'SMPAA SMPAB SMPAR1' });
			expect(await outcome({ prefiles: [prefile()] }, amended)).toEqual(HELD_BACK);
		});

		it('is held back when the pilot connected and left without departing', async () => {
			const open = flown({ departedAt: null });
			expect(await outcome({ prefiles: [prefile()] }, open)).toEqual(HELD_BACK);
		});

		it('is a new plan, and listed, once filed or changed after the flight', async () => {
			const later = prefile({}, { last_updated: stamp(ago(1)) });
			expect(await outcome({ prefiles: [later] })).toEqual(LISTED);
		});

		it('is listed at once when the pilot connects again', async () => {
			const connected = { ...prefile(), groundspeed: 0 };
			expect(await outcome({ pilots: [connected], prefiles: [prefile()] })).toEqual(LISTED);
		});

		it('is held back for 24 hours after the flight was last connected, and no longer', async () => {
			const old = prefile({}, { last_updated: stamp(ago(30)) });
			const connected = (hours: number) =>
				flown({ firstSeenAt: ago(30), lastConnectedAt: ago(hours), departedAt: ago(hours) });
			expect(await outcome({ prefiles: [old] }, connected(23))).toEqual(HELD_BACK);
			expect(await outcome({ prefiles: [old] }, connected(25))).toEqual(LISTED);
		});

		it.each([
			['callsign', flown({ callsign: 'SMP8' })],
			['departure', flown({ departure: 'KCMH' })],
			['arrival', flown({ arrival: 'KCVG' })],
			['universe', flown({ universe: 'sweatbox1' })],
			['connection', flown({ lastConnectedAt: null, departedAt: null, leftAt: ago(2) })]
		])('is listed when no row has its %s', async (_, row) => {
			expect(await outcome({ prefiles: [prefile()] }, row)).toEqual(LISTED);
		});

		it.each([{}, { last_updated: null }, { last_updated: 'unknown' }])(
			"is listed when the feed doesn't say when it was updated: %o",
			async (updated) => {
				expect(await outcome({ prefiles: [prefile({}, updated)] })).toEqual(LISTED);
			}
		);

		it("is listed when the record can't be read, and the failure logged", async () => {
			const error = vi.spyOn(console, 'error').mockImplementation(() => {});
			const fetcher = (async (url: string) => {
				if (url.includes('data.vatsim.net'))
					return Response.json({ pilots: [], prefiles: [prefile()] });
				return url.includes('vnas') ? vnasFeed([]) : Response.json(positions);
			}) as typeof fetch;
			const DB = {
				prepare: () => {
					throw new Error('D1 is down');
				}
			} as unknown as D1Database;
			const session = { activeSession: controller('1', 'IND_TWR') } as never;
			const page = await watch(fetcher, { DB }, session, now, 'leftover unread');
			expect(callsigns(page)).toEqual(['SMP9']);
			expect(error).toHaveBeenCalledOnce();
			error.mockRestore();
		});
	});

	describe('the three universes', () => {
		const VATSIM = 'https://data.vatsim.net/v3/vatsim-data.json';
		const CONTROLLERS = {
			live: 'https://live.env.vnas.vatsim.net/data-feed/controllers.json',
			sweatbox1: 'https://sweatbox1.env.vnas.vatsim.net/data-feed/controllers.json',
			sweatbox2: 'https://sweatbox2.env.vnas.vatsim.net/data-feed/controllers.json'
		};
		type Universe = keyof typeof CONTROLLERS;
		const CID = '1000001';
		const on = (callsign: string, extra: object = {}) => controller(CID, callsign, extra);
		const tower = controller('1000002', 'IND_TWR');
		const otherTower = controller('1000003', 'CMH_TWR');

		/** The outside world, with these controllers in each universe, or this answer from its feed. */
		function world(controllers: Partial<Record<Universe, object[] | (() => Response)>>) {
			const asked: string[] = [];
			const fetcher = (async (url: string) => {
				asked.push(url);
				if (url === VATSIM) return Response.json(feed);
				for (const universe of Object.keys(CONTROLLERS) as Universe[]) {
					if (url !== CONTROLLERS[universe]) continue;
					const answer = controllers[universe] ?? [];
					return typeof answer === 'function' ? answer() : vnasFeed(answer);
				}
				if (url.includes('vatsim.net')) throw new Error(`Unexpected feed: ${url}`);
				return Response.json(positions);
			}) as typeof fetch;
			return { asked, fetcher };
		}

		/** What the member's page is sent, with nothing cached yet. */
		async function seen(
			controllers: Parameters<typeof world>[0],
			activeSession: object | null = null
		) {
			const { asked, fetcher } = world(controllers);
			vi.resetModules();
			const fresh = await import('../src/lib/server/watch');
			const session = { user: { cid: CID }, activeSession } as never;
			return { asked, ...(await fresh.watch(fetcher, undefined, session, now)) };
		}

		it('is live for a member with a live session, who is on a sweatbox too', async () => {
			const { scope, flights, asked } = await seen({ sweatbox1: [on('CMH_TWR')] }, on('IND_TWR'));
			expect(scope).toMatchObject({ universe: 'live', airports: ['KIND'] });
			expect(flights.map((f) => f.callsign)).toEqual(['TST2']);
			expect(asked).toContain(CONTROLLERS.live);
			expect(asked).not.toContain(CONTROLLERS.sweatbox1);
			expect(asked).not.toContain(CONTROLLERS.sweatbox2);
		});

		it.each(['sweatbox1', 'sweatbox2'] as const)(
			'is %s for a member on a position there and not on live',
			async (universe) => {
				const { scope } = await seen({ [universe]: [tower, on('CMH_TWR')] });
				expect(scope).toEqual({
					kind: 'session',
					universe,
					instructor: false,
					level: 'cab',
					callsigns: ['CMH_TWR'],
					airports: ['KCMH'],
					staffed: []
				});
			}
		);

		it('says the universe to a center and to traffic management too', async () => {
			const center = await seen({ sweatbox2: [on('IND_83_CTR')] });
			expect(center.scope).toMatchObject({ kind: 'all', universe: 'sweatbox2' });
			const tmu = await seen({ sweatbox2: [on('IND_TMU')] });
			expect(tmu.scope).toMatchObject({ kind: 'pick', universe: 'sweatbox2' });
		});

		it('is Sweatbox 1 for a member on both', async () => {
			const { scope } = await seen({ sweatbox1: [on('CMH_TWR')], sweatbox2: [on('IND_TWR')] });
			expect(scope).toMatchObject({ universe: 'sweatbox1', airports: ['KCMH'] });
		});

		it('is none for a member on neither sweatbox, and reads nothing more', async () => {
			const { asked, ...result } = await seen({ sweatbox1: [tower], sweatbox2: [otherTower] });
			expect(result).toEqual({ scope: { kind: 'offline' }, ...nothing });
			expect(asked).toEqual([CONTROLLERS.sweatbox1, CONTROLLERS.sweatbox2]);
		});

		describe('a sweatbox feed that is no use', () => {
			beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => {}));
			afterEach(() => vi.restoreAllMocks());
			const down = () => new Response('', { status: 500 });
			it('counts as not being on it when it answers 500', async () => {
				const neither = await seen({ sweatbox1: down, sweatbox2: down });
				expect(neither.scope).toEqual({ kind: 'offline' });
				const second = await seen({ sweatbox1: down, sweatbox2: [on('CMH_TWR')] });
				expect(second.scope).toMatchObject({ universe: 'sweatbox2' });
			});

			it('never fails the page', async () => {
				vi.resetModules();
				const { load } = await import('../src/routes/routing/+page.server');
				const page = await load({
					fetch: world({ sweatbox1: down, sweatbox2: down }).fetcher,
					platform: { env: {} },
					locals: { session: { user: { cid: CID }, roles: [], activeSession: null } },
					cookies: { get: () => undefined },
					depends: () => {},
					url: new URL('https://tools.flyindycenter.com/routing')
				} as never);
				expect(page).toMatchObject({ signedIn: true, watch: { scope: { kind: 'offline' } } });
			});
		});

		// vNAS writes a sweatbox's feed only when someone there signs on or off.
		it('still finds a member on a sweatbox whose feed was last written hours ago', async () => {
			const old = () => vnasFeed([on('IND_APP'), tower], '2026-06-01T08:00:00Z');
			const { scope } = await seen({ sweatbox1: old });
			// And who is staffed below them there.
			expect(scope).toMatchObject({ universe: 'sweatbox1', level: 'tracon', staffed: ['KIND'] });
		});

		it('has nothing for a ramp or a position outside Indy Center on a sweatbox', async () => {
			const ramp = await seen({ sweatbox1: [on('IND_RMP')] });
			expect(ramp.scope).toEqual({ kind: 'unused', reason: 'ramp', callsign: 'IND_RMP' });
			const outside = await seen({ sweatbox1: [on('ZZZ_APP', { artccId: 'ZZZ' })] });
			expect(outside.scope).toEqual({ kind: 'unused', reason: 'outside', callsign: 'ZZZ_APP' });
		});

		it('shows an observer on a sweatbox what the position they observe sees', async () => {
			const seat = on('IND_APP', { isObserver: true, isActive: false });
			seat.positions[0].isActive = false;
			const { scope } = await seen({ sweatbox1: [seat, tower] });
			expect(scope).toMatchObject({ level: 'tracon', airports: ['KIND'], staffed: ['KIND'] });
		});

		it("reads who is staffed below from the member's own universe", async () => {
			const center = on('IND_83_CTR');
			const staffed = async (activeSession: object | null) => {
				const controllers = {
					live: [otherTower],
					sweatbox1: [...(activeSession ? [] : [center]), tower],
					sweatbox2: [otherTower, tower]
				};
				return (await seen(controllers, activeSession)).scope;
			};
			expect(await staffed(null)).toMatchObject({ universe: 'sweatbox1', staffed: ['KIND'] });
			expect(await staffed(center)).toMatchObject({ universe: 'live', staffed: ['KCMH'] });
		});

		it("never sends a sweatbox member a flight from VATSIM's feed", async () => {
			for (const callsign of ['IND_TWR', 'IND_APP', 'IND_83_CTR', 'IND_TMU']) {
				const { asked, scope, flights, valid } = await seen({ sweatbox1: [on(callsign)] });
				expect(scope).toMatchObject({ universe: 'sweatbox1' });
				const sent = [...flights, ...valid].map((f) => f.callsign);
				for (const { callsign } of [...feed.pilots, ...feed.prefiles]) {
					expect(sent).not.toContain(callsign);
				}
				expect(asked).not.toContain(VATSIM);
			}
		});

		it('says whether the member is an instructor, on live and on a sweatbox', async () => {
			for (const role of ['Instructor', 'Controller', 'Student', 'Observer']) {
				const member = on('IND_83_CTR', { role });
				const expected = { kind: 'all', instructor: role === 'Instructor', staffed: ['KIND'] };
				expect((await seen({ live: [tower] }, member)).scope).toMatchObject(expected);
				expect((await seen({ sweatbox1: [member, tower] })).scope).toMatchObject(expected);
			}
		});

		it('lets the demo stand on a sweatbox, and be an instructor', async () => {
			const { fetcher } = world({});
			const onSweatbox = await demoWatch(fetcher, 'IND_CTR', 'sweatbox2', true);
			expect(onSweatbox).toMatchObject({
				scope: { kind: 'all', universe: 'sweatbox2', instructor: true, staffed: ['KIND'] },
				flights: [],
				valid: []
			});
			const live = await demoWatch(fetcher, 'IND_CTR', 'live', true);
			expect(live.scope).toMatchObject({ universe: 'live', instructor: true, staffed: ['KIND'] });
			expect(live.flights).not.toEqual([]);
			const asController = await demoWatch(fetcher, 'IND_CTR', 'sweatbox1');
			expect(asController.scope).toMatchObject({ universe: 'sweatbox1', instructor: false });
			expect((await demoWatch(fetcher, 'none')).scope).toEqual({ kind: 'offline' });
		});
	});

	describe('reading the CMS', () => {
		// An invented token and invented data, in the shapes the CMS serves.
		const env = CMS_ENV;
		const TOKEN = env.CMS_API_TOKEN;
		const ROUTING = 'https://cms.flyindycenter.com/api/routing/v1/';
		const adar = {
			id: 'SMP-1',
			source: 'manual',
			routeString: '..SMPCA..',
			departures: ['KIND'],
			arrivals: ['KORD'],
			lowerAltitude: 0,
			upperAltitude: 99900,
			aircraftClasses: [],
			navRequirements: [],
			order: 1,
			event: null
		};
		const airport = { code: 'KSMC', name: 'Sample City', latitude: 37, longitude: -87 };
		const bodies: Record<string, unknown> = {
			adars: { release: {}, adars: [adar] },
			'aircraft-classes': [],
			'nav-criteria': { release: {}, criteria: [] },
			adrs: { release: {}, adrs: [] },
			cdrs: { file: { uploadedAt: null }, cdrs: [] },
			'fixes?inArea=true': { fixes: [] },
			airways: { airways: [] },
			'departure-procedures': { procedures: [] },
			'arrival-procedures': { procedures: [] },
			airports: { airports: [airport] }
		};
		const pilots = [{ callsign: 'TST1', flight_plan: plan({ route: 'SMPXX' }), groundspeed: 0 }];
		const session = { roles: [], activeSession: controller('1', 'IND_TMU') } as never;

		/** A CMS that notes what it was asked, and answers the routing reads with `routing`. */
		function cms(routing: (name: string) => Response) {
			const asked: { url: string; authorization: string | null }[] = [];
			const fetcher = (async (url: string, init?: RequestInit) => {
				if (url.includes('vatsim')) return Response.json({ pilots, prefiles: [] });
				if (url.includes('vnas'))
					return Response.json({ updatedAt: now.toISOString(), controllers: [] });
				asked.push({ url, authorization: new Headers(init?.headers).get('authorization') });
				if (url.endsWith('/api/public/v1/positions')) return Response.json(positions);
				return url.startsWith(ROUTING)
					? routing(url.slice(ROUTING.length))
					: new Response('', { status: 404 });
			}) as typeof fetch;
			return { asked, fetcher };
		}
		const served = (name: string) => Response.json(bodies[name]);
		const refused = () => new Response('', { status: 401 });

		/** The watch list and the page's loader, with nothing cached yet. */
		async function fresh() {
			vi.resetModules();
			const { watch } = await import('../src/lib/server/watch');
			const { navigation } = await import('../src/lib/server/routes-api');
			const { load } = await import('../src/routes/routing/+page.server');
			const page = (fetcher: typeof fetch, env: object) =>
				load({
					fetch: fetcher,
					platform: { env },
					locals: { session },
					cookies: { get: () => undefined },
					depends: () => {},
					url: new URL('https://tools.flyindycenter.com/routing')
				} as never) as Promise<{ signedIn: boolean; sample: boolean; watch: unknown }>;
			return { watch, navigation, page };
		}
		/** Everything logged as an error, as text. */
		function logged() {
			const error = vi.spyOn(console, 'error').mockImplementation(() => {});
			return () =>
				error.mock.calls
					.flat()
					.map((part) => (part instanceof Error ? `${part.message} ${part.stack}` : String(part)))
					.join('\n');
		}
		afterEach(() => {
			vi.useRealTimers();
			vi.restoreAllMocks();
		});

		it('asks every routing read at the guarded path with the token, and positions without', async () => {
			const { asked, fetcher } = cms(served);
			const { watch, navigation } = await fresh();
			const { flights } = await watch(fetcher, env, session, now, 'reads');
			const index = await navigation(fetcher, env);

			expect(flights[0]?.settlement).toMatchObject({ issue: 'reroute', route: { id: 'SMP-1' } });
			expect(index.airports.get('KSMC')).toEqual(airport);
			const byUrl = (a: { url: string }, b: { url: string }) => (a.url < b.url ? -1 : 1);
			expect(asked.sort(byUrl)).toEqual(
				[
					{ url: 'https://cms.flyindycenter.com/api/public/v1/positions', authorization: null },
					...Object.keys(bodies).map((name) => ({
						url: ROUTING + name,
						authorization: `Bearer ${TOKEN}`
					}))
				].sort(byUrl)
			);
		});

		it('fails the load when the token is missing, with no sample routes, and says so in the log', async () => {
			const log = logged();
			const { asked, fetcher } = cms(served);
			const { watch, page } = await fresh();
			const noToken = { ROUTES_SOURCE: 'cms' };

			await expect(watch(fetcher, noToken, session, now, 'no-token')).rejects.toThrow(
				'CMS_API_TOKEN'
			);
			// What the page shows "We couldn't load the flights to watch" for.
			expect(await page(fetcher, noToken)).toEqual({
				signedIn: true,
				openAll: false,
				sample: false,
				watch: null,
				searchLink: '/routing/search'
			});
			expect(log()).toContain('CMS_API_TOKEN is not set');
			expect(asked.filter(({ url }) => url.startsWith(ROUTING))).toEqual([]);
		});

		it('fails the load when the token is refused and no copy is held, without logging the token', async () => {
			const log = logged();
			const { fetcher } = cms(refused);
			const { watch, page } = await fresh();

			await expect(watch(fetcher, env, session, now, 'refused')).rejects.toThrow('401');
			expect(await page(fetcher, env)).toMatchObject({ sample: false, watch: null });
			expect(log()).toContain('CMS refused CMS_API_TOKEN (401)');
			expect(log()).not.toContain(TOKEN);
		});

		it('draws without airports when only that read fails', async () => {
			const log = logged();
			const fix = {
				fix: 'SMPAA',
				region: 'X1',
				kind: 'WAYPOINT',
				latitude: 38,
				longitude: -86,
				inArea: true
			};
			const { fetcher } = cms((name) => {
				if (name === 'airports') return new Response('', { status: 500 });
				return name === 'fixes?inArea=true' ? Response.json({ fixes: [fix] }) : served(name);
			});
			const { navigation } = await fresh();
			const index = await navigation(fetcher, env);

			expect(index.named.get('SMPAA')).toEqual([fix]);
			expect(index.airports.size).toBe(0);
			expect(log()).toContain('Airports unavailable');
		});

		it('keeps the last good copy when the token is refused later, and logs the refusal', async () => {
			const log = logged();
			vi.useFakeTimers({ toFake: ['Date'] });
			vi.setSystemTime(now);
			let answer = served;
			const { fetcher } = cms((name) => answer(name));
			const { watch } = await fresh();
			const first = await watch(fetcher, env, session, now, 'copy');

			answer = refused;
			vi.setSystemTime(now.getTime() + 6 * 60 * 1000);
			const later = await watch(fetcher, env, session, new Date(), 'copy');

			expect(first.flights[0]?.settlement).toMatchObject({ route: { id: 'SMP-1' } });
			expect(later.flights).toEqual(first.flights);
			expect(log()).toContain('CMS refused CMS_API_TOKEN (401)');
			expect(log()).not.toContain(TOKEN);
		});

		describe('fixes', () => {
			// Invented positions on one parallel, east of the airport.
			const at = (fix: string, longitude: number, inArea: boolean, region = 'X1') => ({
				fix,
				region,
				kind: 'WAYPOINT',
				latitude: 37,
				longitude,
				inArea
			});
			const near = [at('SMPAA', -86, true), at('SMPAB', -85, true)];
			const far = [at('SMPFA', -62, false), at('SMPAB', -61, false, 'X2')];
			const LOOKUP = 'fixes?ids=';
			const namesIn = (name: string) =>
				decodeURIComponent(name.slice(LOOKUP.length)).split(',').sort();
			/** The reads served as `bodies` has them, but for the fixes, and those by name by `byName`. */
			const answering =
				(
					byName: (names: string[]) => Response,
					more: Record<string, unknown> = {}
				): ((name: string) => Response) =>
				(name) => {
					if (name.startsWith(LOOKUP)) return byName(namesIn(name));
					if (name === 'fixes?inArea=true') return Response.json({ fixes: near });
					return name in more ? Response.json(more[name]) : served(name);
				};
			const holding = (names: string[]) =>
				Response.json({ fixes: [...near, ...far].filter(({ fix }) => names.includes(fix)) });
			/** The names each lookup sent asked for. */
			const lookups = (asked: { url: string }[]) =>
				asked
					.map(({ url }) => url.slice(ROUTING.length))
					.filter((name) => name.startsWith(LOOKUP))
					.map(namesIn);

			/** `GET /routing/map` for these routes, with nothing cached at the first call. */
			async function mapper(fetcher: typeof fetch, platformEnv: object = env) {
				vi.resetModules();
				const { GET } = await import('../src/routes/routing/map/+server');
				return async (...routes: string[]) => {
					const url = new URL('https://tools.flyindycenter.com/routing/map?from=KSMC&to=KSMD');
					for (const route of routes) url.searchParams.append('route', route);
					const locals = { session };
					const platform = { env: platformEnv };
					const response = await GET({ url, fetch: fetcher, locals, platform } as never);
					return (await response.json()) as RouteMapData;
				};
			}
			const names = ({ routes }: RouteMapData) =>
				routes.map(({ points }) => points.map(({ name }) => name));
			/** Everything logged with `console.log`, a string for each line. */
			function lines() {
				const log = vi.spyOn(console, 'log').mockImplementation(() => {});
				return () => log.mock.calls.map((parts) => parts.join(' '));
			}

			it('reads those in the area, never all of them, and logs each fresh read', async () => {
				const log = lines();
				vi.useFakeTimers({ toFake: ['Date'] });
				vi.setSystemTime(now);
				const { asked, fetcher } = cms(answering(holding));
				const { navigation } = await fresh();
				await navigation(fetcher, env);
				await navigation(fetcher, env);

				const fixReads = () => asked.map(({ url }) => url).filter((url) => url.includes('/fixes'));
				expect(fixReads()).toEqual([`${ROUTING}fixes?inArea=true`]);
				expect(log()).toEqual([
					'Navigation data read: 2 fixes, 0 airways, 0 procedures, 1 airports, 0 ms'
				]);

				vi.setSystemTime(now.getTime() + 61 * 60 * 1000);
				await navigation(fetcher, env);
				expect(fixReads()).toHaveLength(2);
				expect(log()).toHaveLength(2);
				for (const line of log()) expect(line).not.toMatch(new RegExp(`${TOKEN}|http`));
			});

			it('asks by name for what a mapped route needs, once, and draws the leg to it', async () => {
				const log = lines();
				const { asked, fetcher } = cms(answering(holding));
				const map = await mapper(fetcher);
				const first = await map('SMPAA SMPFA', 'SMPAA SMPAB');

				expect(names(first)).toEqual([
					['KSMC', 'SMPAA', 'SMPFA'],
					['KSMC', 'SMPAA', 'SMPAB']
				]);
				expect(first.routes[0].points.map(({ inView }) => inView)).toEqual([true, true, false]);
				// Every route's names together, those already held too.
				expect(lookups(asked)).toEqual([['SMPAA', 'SMPAB', 'SMPFA']]);
				expect(log().slice(1)).toEqual([
					expect.stringMatching(/^Fixes by name: 3 names asked, 4 fixes came back, \d+ ms$/)
				]);
				for (const line of log()) expect(line).not.toMatch(new RegExp(`${TOKEN}|http`));

				expect(await map('SMPAA SMPFA', 'SMPAA SMPAB')).toEqual(first);
				expect(lookups(asked)).toHaveLength(1);
			});

			it('asks again once the hourly read is fresh', async () => {
				vi.useFakeTimers({ toFake: ['Date'] });
				vi.setSystemTime(now);
				const { asked, fetcher } = cms(answering(holding));
				const map = await mapper(fetcher);
				await map('SMPFA SMPNO');
				vi.setSystemTime(now.getTime() + 59 * 60 * 1000);
				await map('SMPFA SMPNO');
				expect(lookups(asked)).toEqual([['SMPFA', 'SMPNO']]);

				vi.setSystemTime(now.getTime() + 61 * 60 * 1000);
				expect(names(await map('SMPFA SMPNO'))).toEqual([['KSMC', 'SMPFA']]);
				expect(lookups(asked)).toHaveLength(2);
			});

			it('picks the far fix of a shared name when the point before it is far', async () => {
				const { asked, fetcher } = cms(answering(holding));
				const map = await mapper(fetcher);
				const { routes } = await map('SMPAB', 'SMPFA SMPAB');

				expect(lookups(asked)).toEqual([['SMPAB', 'SMPFA']]);
				expect(routes[0].points.at(-1)).toMatchObject({ name: 'SMPAB', longitude: -85 });
				expect(routes[1].points.at(-1)).toMatchObject({ name: 'SMPAB', longitude: -61 });
			});

			it("asks for an airway's and a procedure's fixes it doesn't hold, not those it does", async () => {
				const ref = ({ fix, region }: { fix: string; region: string }) => ({ fix, region });
				const inside = [at('SMPFB', -70, false), at('SMPFC', -75, false)];
				const airway = [near[0], near[1], inside[0], far[0], at('SMPFD', -50, false)];
				const more = {
					airways: { airways: [{ id: 'SMPV1', fixes: airway.map(ref) }] },
					'departure-procedures': {
						procedures: [
							{
								id: 'SMPDP1',
								rnav: true,
								commonRoute: [ref(inside[1]), ref(near[1])],
								airports: [],
								transitions: [{ id: 'SMPDP1.SMPAA', fixes: [ref(near[1]), ref(near[0])] }]
							}
						]
					}
				};
				const all = [...near, ...far, ...inside];
				const { asked, fetcher } = cms(
					answering(
						(wanted) => Response.json({ fixes: all.filter(({ fix }) => wanted.includes(fix)) }),
						more
					)
				);
				const map = await mapper(fetcher);

				expect(names(await map('SMPDP1 SMPAA SMPV1 SMPFA'))).toEqual([
					['KSMC', 'SMPFC', 'SMPAB', 'SMPAA', 'SMPAB', 'SMPFB', 'SMPFA']
				]);
				// Neither the airway nor the procedure by its own name, nor the airway past its exit.
				expect(lookups(asked)).toEqual([['SMPAA', 'SMPFA', 'SMPFB', 'SMPFC']]);
			});

			it('sends 150 names in two lookups of up to 100', async () => {
				const { asked, fetcher } = cms(answering(holding));
				const map = await mapper(fetcher);
				const wanted = Array.from({ length: 150 }, (_, i) => `SMQ${100 + i}`);
				await map(wanted.join(' '));

				expect(lookups(asked).map(({ length }) => length)).toEqual([100, 50]);
				expect(lookups(asked).flat().sort()).toEqual(wanted);
			});

			it('sends no lookup for a route that names nothing', async () => {
				const { asked, fetcher } = cms(answering(holding));
				const map = await mapper(fetcher);
				await map('DCT');
				expect(lookups(asked)).toEqual([]);
			});

			it.each([
				['a 500', () => new Response('', { status: 500 })],
				['a refused token', refused],
				['no list of fixes', () => Response.json({})]
			])('draws from what it holds after %s, and asks again next time', async (_, failure) => {
				const log = logged();
				let byName: (names: string[]) => Response = failure;
				const { asked, fetcher } = cms(answering((wanted) => byName(wanted)));
				const map = await mapper(fetcher);

				const { routes } = await map('SMPAA SMPFA');
				expect(routes[0].points.map(({ name }) => name)).toEqual(['KSMC', 'SMPAA']);
				expect(routes[0].missed).toEqual(['SMPFA']);
				expect(log()).toContain('Fixes by name unavailable');
				expect(log()).not.toMatch(new RegExp(`${TOKEN}|https:`));

				byName = holding;
				expect(names(await map('SMPAA SMPFA'))).toEqual([['KSMC', 'SMPAA', 'SMPFA']]);
				expect(lookups(asked)).toHaveLength(2);
			});

			it('keeps the names of the lookup that came back when another sent with it fails', async () => {
				logged();
				const wanted = Array.from({ length: 150 }, (_, i) => `SMQ${100 + i}`);
				const { asked, fetcher } = cms(
					answering((batch) =>
						batch.includes(wanted[0]) ? new Response('', { status: 500 }) : holding(batch)
					)
				);
				const map = await mapper(fetcher);
				await map(wanted.join(' '));
				await map(wanted.join(' '));
				expect(lookups(asked).map(({ length }) => length)).toEqual([100, 50, 100]);
			});

			it('takes an answer with fixes it did not ask for, and asks no second time', async () => {
				// What a CMS that doesn't know the option answers: every fix it holds.
				const { asked, fetcher } = cms(
					answering(() => Response.json({ fixes: [...near, ...far] }))
				);
				const { navigation } = await fresh();
				const { lookUpFixes } = await import('../src/lib/server/routes-api');
				const index = await navigation(fetcher, env);
				await lookUpFixes(fetcher, env, index, ['SMPFA', 'SMPNO']);
				await lookUpFixes(fetcher, env, index, ['SMPFA', 'SMPNO']);

				expect(lookups(asked)).toEqual([['SMPFA', 'SMPNO']]);
				// Those held already aren't added twice.
				expect(index.named.get('SMPAA')).toEqual([near[0]]);
				expect(index.named.get('SMPAB')).toEqual([near[1], far[1]]);
				expect(index.exact.size).toBe(4);
			});

			it('sends no lookup with the sample data, or while the navigation reads fail', async () => {
				logged();
				const sample = cms(answering(holding));
				const map = await mapper(sample.fetcher, {});
				await map('SMPAA SMPFA');
				expect(sample.asked).toEqual([]);

				const down = cms((name) =>
					name === 'airways' ? new Response('', { status: 500 }) : answering(holding)(name)
				);
				const without = await mapper(down.fetcher);
				expect(await without('SMPAA SMPFA')).toMatchObject({ available: false });
				expect(lookups(down.asked)).toEqual([]);
			});

			describe('arrivals on the map', () => {
				const ref = (fix: string) => ({ fix, region: 'X1' });
				const inside = [
					at('SMPGA', -70, false),
					at('SMPGB', -69, false),
					at('SMPGC', -68, false),
					at('SMPXX', -67, false),
					at('SMPVB', -66, false)
				];
				const more = {
					'arrival-procedures': {
						release: { version: null, date: null },
						procedures: [
							{
								id: 'SMPAR1',
								rnav: true,
								airports: ['KSMD'],
								commonRoute: ['SMPGB', 'SMPAB'].map(ref),
								transitions: [
									{ id: 'SMPAA', fixes: ['SMPAA', 'SMPGA', 'SMPGB'].map(ref) },
									{ id: 'SMPGC', fixes: ['SMPGC', 'SMPGB'].map(ref) }
								]
							},
							{ id: 'SMPVB2', rnav: false, airports: [], commonRoute: [], transitions: [] }
						]
					},
					airports: { airports: [airport, { ...airport, code: 'KSMD', longitude: -60 }] }
				};
				const all = (wanted: string[]) =>
					Response.json({
						fixes: [...near, ...far, ...inside].filter(({ fix }) => wanted.includes(fix))
					});

				it('gives each route in order, with its dashed legs and what it missed', async () => {
					const { fetcher } = cms(answering(all, more));
					const map = await mapper(fetcher);
					const { available, routes } = await map('SMPAA SMPAR1', 'SMPAA SMPXX1 SMPZZ');

					expect(available).toBe(true);
					expect(
						routes.map(({ points, missed }) => [
							points.map(({ name, dashed, inView }) => [name, dashed, inView]),
							missed
						])
					).toEqual([
						[
							[
								['KSMC', false, true],
								['SMPAA', false, true],
								['SMPGA', false, false],
								['SMPGB', false, false],
								['SMPAB', false, true],
								['KSMD', true, false]
							],
							[]
						],
						[
							[
								['KSMC', false, true],
								['SMPAA', false, true],
								['SMPXX', true, false],
								['KSMD', true, false]
							],
							['SMPZZ']
						]
					]);
				});

				it("asks for an arrival's fixes and a stand-in with the route's other names", async () => {
					const { asked, fetcher } = cms(answering(all, more));
					const map = await mapper(fetcher);
					await map('SMPAA SMPAR1', 'SMPFA SMPXX1', 'SMPVB2');
					// Neither the other transition's fixes, nor those held.
					expect(lookups(asked)).toEqual([
						['SMPAA', 'SMPFA', 'SMPGA', 'SMPGB', 'SMPVB', 'SMPXX', 'SMPXX1']
					]);
				});

				const passing = {
					...more,
					airways: {
						airways: [
							{ id: 'SMPV1', fixes: ['SMPAB', 'SMPAA', 'SMPNO'].map(ref) },
							{ id: 'SMPV2', fixes: ['SMPAB', 'SMPFA'].map(ref) }
						]
					},
					'departure-procedures': {
						procedures: [
							{
								id: 'SMPDP2',
								rnav: true,
								airports: [],
								commonRoute: ['SMPAA', 'SMPNO'].map(ref),
								transitions: []
							}
						]
					}
				};
				it.each([
					['a name nobody holds', 'SMPAA SMPZZ SMPAR1'],
					["an airway that can't be joined", 'SMPAA SMPV2 SMPAR1'],
					['an airway left at a fix nobody holds', 'SMPAB SMPV1 SMPNO SMPAR1'],
					['a departure procedure whose last fix nobody holds', 'SMPDP2 SMPAR1'],
					['a procedure drawn at the fix it is named for', 'SMPAA1 SMPAR1']
				])('asks for the whole of the transition drawn after %s', async (_, text) => {
					const { asked, fetcher } = cms(answering(all, passing));
					const map = await mapper(fetcher);
					const [drawn] = names(await map(text));
					// The transition starts at SMPAA, the last point placed before the arrival.
					expect(drawn.slice(drawn.indexOf('SMPAA'))).toEqual(
						text.startsWith('SMPAB')
							? ['SMPAA', 'SMPGA', 'SMPGB', 'KSMD']
							: ['SMPAA', 'SMPGA', 'SMPGB', 'SMPAB', 'KSMD']
					);
					expect(lookups(asked)).toHaveLength(1);
					expect(lookups(asked)[0]).not.toContain('SMPGC');
				});

				it('asks for no transition from before the last point that is held', async () => {
					const { asked, fetcher } = cms(answering(all, more));
					const map = await mapper(fetcher);
					await map('SMPAA SMPAB SMPAR1');
					expect(lookups(asked)).toEqual([['SMPAA', 'SMPAB', 'SMPGB']]);
				});

				it("asks for no stand-in when a fix of the procedure's name is held", async () => {
					const { asked, fetcher } = cms(answering(all, more));
					const map = await mapper(fetcher);
					await map('SMPAB4');
					expect(lookups(asked)).toEqual([['SMPAB4']]);
				});

				it.each([
					['fails', () => new Response('', { status: 500 })],
					['has no list', () => Response.json({})]
				])('holds and draws the rest when only the arrivals read %s', async (_, failure) => {
					const log = logged();
					const rest = {
						...more,
						airways: { airways: [{ id: 'SMPV3', fixes: ['SMPAA', 'SMPGA', 'SMPAB'].map(ref) }] },
						'departure-procedures': {
							procedures: [
								{
									id: 'SMPDP3',
									rnav: true,
									airports: [],
									commonRoute: [ref('SMPGC')],
									transitions: []
								}
							]
						}
					};
					const { fetcher } = cms((name) =>
						name === 'arrival-procedures' ? failure() : answering(all, rest)(name)
					);
					const { navigation } = await fresh();
					const index = await navigation(fetcher, env);
					expect([...index.named.keys()]).toEqual(['SMPAA', 'SMPAB']);
					expect([...index.airports.keys()]).toEqual(['KSMC', 'KSMD']);
					expect([...index.airways.keys()]).toEqual(['SMPV3']);
					expect([...index.procedures.keys()]).toEqual(['SMPDP3']);
					expect(index.arrivals.size).toBe(0);
					expect(log()).toContain('Arrival procedures unavailable');

					const map = await mapper(fetcher);
					const { available, routes } = await map('SMPDP3 SMPAA SMPV3 SMPAB SMPAR1');
					expect(available).toBe(true);
					expect(routes[0].points.map(({ name }) => name)).toEqual([
						'KSMC',
						'SMPGC',
						'SMPAA',
						'SMPGA',
						'SMPAB',
						'KSMD'
					]);
					expect(routes[0].missed).toEqual(['SMPAR1']);
				});

				it('names an arrival as not drawn while the CMS serves none', async () => {
					const { fetcher } = cms(answering(all));
					const map = await mapper(fetcher);
					const { routes } = await map('SMPAA SMPAR1');
					expect(routes[0]).toMatchObject({
						points: [{ name: 'KSMC' }, { name: 'SMPAA', dashed: false }],
						missed: ['SMPAR1']
					});
				});
			});
		});

		describe('GET /routing/map', () => {
			/** The endpoint's answer to this query, against this CMS. */
			async function ask(query: string, fetcher: typeof fetch) {
				vi.resetModules();
				const { GET } = await import('../src/routes/routing/map/+server');
				const url = new URL(`https://tools.flyindycenter.com/routing/map?${query}`);
				return GET({ url, fetch: fetcher, locals: { session }, platform: { env } } as never);
			}

			it.each([
				['no from', 'to=KSMD&route=SMPAA'],
				['no route', 'from=KSMC&to=KSMD'],
				['five routes', `from=KSMC&to=KSMD${'&route=SMPAA'.repeat(5)}`]
			])('refuses %s, and asks the CMS nothing', async (_, query) => {
				const { asked, fetcher } = cms(served);
				await expect(ask(query, fetcher)).rejects.toMatchObject({
					status: 400,
					body: { message: 'Give from, to and one to four routes' }
				});
				expect(asked).toEqual([]);
			});

			it('says nothing can be drawn when the navigation read gives nothing', async () => {
				const response = await ask('from=KSMC&to=KSMD&route=SMPAA', cms(served).fetcher);
				expect(await response.json()).toMatchObject({ available: false });
			});

			it('sends a signed-out visitor to sign in, as the rest of /routing does', async () => {
				// SvelteKit's own needs its server round it; this runs the hooks in the same order.
				vi.doMock('@sveltejs/kit/hooks', () => ({
					sequence:
						(...hooks: Handle[]): Handle =>
						({ event, resolve }) =>
							hooks.reduceRight<typeof resolve>(
								(next, hook) => (e) => hook({ event: e, resolve: next }),
								resolve
							)(event)
				}));
				vi.resetModules();
				const { handle } = await import('../src/hooks.server');
				const resolve = vi.fn();
				const url = new URL('https://tools.flyindycenter.com/routing/map?from=KSMC');
				const event = {
					url,
					request: new Request(url),
					cookies: { get: () => undefined },
					locals: {},
					platform: { env: { PUBLIC_IDENTITY_URL: 'https://auth.example' } }
				};
				const visit = async () => handle({ event, resolve } as never);
				await expect(visit()).rejects.toMatchObject({
					status: 303,
					location: signInUrl('https://auth.example', url)
				});
				expect(resolve).not.toHaveBeenCalled();
				vi.doUnmock('@sveltejs/kit/hooks');
			});
		});
	});
});

describe("controllers' choices, shared", () => {
	// Invented flights and controllers, against the sample routes: out of KIND to KORD, GIVEN is
	// given to a flight that filed anything ICT doesn't know.
	const FILED = 'SMPXX SMPGA SMPYY';
	const GIVEN = 'SMPAA SMPAB SMPAR1';
	/** An ADR, which fits FILED though an ADAR applies. */
	const ADR = { source: 'adr', id: 'SMPADR1', route: 'SMPDP7 SMPGA SMPYY' };
	/** CDRs, without and with coordination. */
	const CDR = { source: 'cdr', id: 'SMPINDO1', route: 'SMPFA SMPFB' };
	const COORDINATED_CDR = { source: 'cdr', id: 'SMPINDO2', route: 'SMPFC SMPFD' };
	/** Two ADRs alike but for the procedure, for a flight to KMEM. */
	const TIED = 'SMPXX SMPGF SMPYY';
	const ALTERNATIVE = { source: 'adr', id: 'SMPADR5', route: 'SMPDP9 SMPGE SMPGF SMPYY' };

	const FLIGHT = { callsign: 'TST1', departure: 'KIND', arrival: 'KORD' };
	const START = new Date('2026-12-27T14:02:00Z');
	const plan = (route: string, arrival = 'KORD') => ({
		flight_rules: 'I',
		aircraft: 'B738/M-SDGIRW/LB1',
		aircraft_faa: 'B738/L',
		aircraft_short: 'B738',
		departure: 'KIND',
		arrival,
		altitude: '24000',
		route,
		remarks: 'PBN/D1 /V/'
	});
	const facilities = [
		{ facility: { id: 'ZID', parent: null } },
		{ facility: { id: 'IND', parent: { id: 'ZID' } } },
		{ facility: { id: 'CMH', parent: { id: 'ZID' } } }
	];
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
	type Member = { user: { cid: string }; roles: string[]; activeSession: object | null } | null;
	const member = (cid: string, callsign: string, extra: object = {}): Member => ({
		user: { cid },
		roles: [],
		activeSession: controller(cid, callsign, extra)
	});
	const ground = member('1000001', 'IND_GND');
	const approach = member('1000002', 'IND_APP');
	const elsewhere = member('1000003', 'CMH_TWR');

	let env: { DB: D1Database };
	let page: typeof import('../src/routes/routing/+page.server');
	/** What VATSIM's feed has, and who vNAS says is on. */
	let pilots: { callsign: string; groundspeed: number; flight_plan: ReturnType<typeof plan> }[];
	let online: object[];
	/** Who vNAS says is on each sweatbox; `online` is the live network's. */
	let sweatboxes: { sweatbox1: object[]; sweatbox2: object[] };

	const fetcher = (async (url: string) => {
		if (url.includes('data.vatsim.net')) return Response.json({ pilots, prefiles: [] });
		if (url.includes('vnas.vatsim.net')) {
			const sweatbox = /\/\/(sweatbox[12])\./.exec(url)?.[1] as keyof typeof sweatboxes | undefined;
			const controllers = sweatbox ? sweatboxes[sweatbox] : online;
			return Response.json({ updatedAt: new Date().toISOString(), controllers });
		}
		return Response.json(facilities);
	}) as typeof fetch;
	/** The pilot files this. */
	const file = (route: string, arrival = 'KORD') => {
		pilots = [{ callsign: 'TST1', groundspeed: 0, flight_plan: plan(route, arrival) }];
	};

	beforeEach(async () => {
		// Only the clock: what is read is kept a while by it.
		vi.useFakeTimers({ toFake: ['Date'], now: START });
		vi.resetModules();
		page = await import('../src/routes/routing/+page.server');
		env = { DB: localD1() };
		online = [];
		sweatboxes = { sweatbox1: [], sweatbox2: [] };
		file(FILED);
	});
	afterEach(() => void vi.useRealTimers());

	const event = (session: Member, view?: string) => ({
		fetch: fetcher,
		platform: { env },
		locals: { session },
		cookies: { get: () => view },
		depends: () => {},
		url: new URL('https://tools.flyindycenter.com/routing')
	});
	/** What the browser says of the airports its page isn't listing, for those lists. */
	const view = (seat: string, hidden: string[] = []) => JSON.stringify({ seat, hidden });
	/** The member's lists, a poll later than whatever came before. */
	async function sees(who: Member, told?: string) {
		vi.setSystemTime(Date.now() + 20_000);
		const data = (await page.load(event(who, told) as never)) as {
			watch: Awaited<ReturnType<typeof watch>>;
		};
		return data.watch;
	}
	/** One action on the flight, as its row showed it. */
	async function act(
		name: string,
		who: Member,
		fields: Record<string, string> = {},
		showed = FILED
	) {
		const form = new FormData();
		const all = { ...FLIGHT, filedRoute: showed, ...fields };
		for (const [key, value] of Object.entries(all)) form.set(key, value);
		const request = { formData: async () => form };
		return page.actions[name]({ ...event(who), request } as never);
	}
	const rows = () => database(env.DB).select().from(flightRows);
	const confirmed = { confirmed: 'true' };

	it('keeps the filed route for everyone, with who said so, and never sends their CID', async () => {
		expect((await sees(approach)).flights[0].settlement.route?.text).toBe(GIVEN);
		vi.setSystemTime(START);
		expect(await act('keep', ground, confirmed)).toBeUndefined();

		for (const who of [ground, approach]) {
			const { flights, valid } = await sees(who);
			expect(flights).toEqual([]);
			expect(valid).toMatchObject([
				{
					callsign: 'TST1',
					settlement: { reason: 'kept-filed' },
					choice: { kind: 'kept-filed', position: 'IND_GND', at: START.toISOString() }
				}
			]);
			expect(JSON.stringify({ flights, valid })).not.toContain('1000001');
		}
		expect(await rows()).toMatchObject([
			{
				...FLIGHT,
				universe: 'live',
				firstRoute: FILED,
				assignedRoute: GIVEN,
				neededReroute: true,
				choiceKind: 'kept-filed',
				choiceAgainst: FILED,
				choiceCoordinated: true,
				choiceCid: '1000001',
				choicePosition: 'IND_GND',
				choiceAt: START
			}
		]);
	});

	it('marks a filed CDR coordinated, and undoes it', async () => {
		file(COORDINATED_CDR.route);
		expect((await sees(ground)).flights[0].settlement.issue).toBe('coordinate');
		expect(await act('coordinated', ground, {}, COORDINATED_CDR.route)).toBeUndefined();
		expect((await sees(approach)).valid[0]).toMatchObject({
			settlement: { reason: 'cdr-coordinated' },
			choice: { kind: 'coordinated', position: 'IND_GND' }
		});
		expect(await rows()).toMatchObject([{ choiceCoordinated: true }]);

		expect(await act('undo', approach, {}, COORDINATED_CDR.route)).toBeUndefined();
		const { flights } = await sees(ground);
		expect(flights[0].settlement.issue).toBe('coordinate');
		expect(flights[0]).not.toHaveProperty('choice');
		expect(await rows()).toMatchObject([{ choiceKind: null, choiceCid: null, choiceAt: null }]);
	});

	it('assigns a filed CDR the route that applies, unasked, and can still mark it coordinated', async () => {
		const filed = COORDINATED_CDR.route;
		file(filed);
		const applies = (await sees(ground)).flights[0].settlement.route!;
		const { source, id, text: route } = applies;
		// The rules' own route for the flight: nothing to confirm.
		expect(await act('assign', ground, { source, id, route }, filed)).toBeUndefined();
		expect((await sees(approach)).flights[0]).toMatchObject({
			settlement: { issue: 'reroute', route: { id } },
			choice: { kind: 'assigned' },
			cdrToCoordinate: true
		});
		expect(await act('coordinated', approach, {}, filed)).toBeUndefined();
		expect((await sees(ground)).valid[0].settlement.reason).toBe('cdr-coordinated');
	});

	it('tells a choice that stopped applying from one taken back, for the chime', async () => {
		const { SAMPLE_ADARS } = await import('../src/lib/server/sample-routes');
		const [adar] = SAMPLE_ADARS;
		const start = new Date(START.getTime() + 60_000).toISOString();
		const event = { name: 'An invented event', start, end: '2026-12-28T00:00:00Z' };
		SAMPLE_ADARS.push({ ...adar, id: 'TST-EVENT', source: 'manual', event });

		file(COORDINATED_CDR.route);
		// No row yet, so nothing to say of its choice.
		expect((await sees(ground)).flights[0]).not.toHaveProperty('choiceAt');
		vi.setSystemTime(START);
		await act('coordinated', ground, {}, COORDINATED_CDR.route);
		const choiceAt = START.toISOString();
		expect((await sees(approach)).valid[0]).toMatchObject({ choice: { at: choiceAt }, choiceAt });

		// The event's window opens, and no CDR is accepted in it: nobody acted.
		vi.setSystemTime(START.getTime() + 60_000);
		for (const who of [ground, approach]) {
			const [flight] = (await sees(who)).flights;
			expect(flight).toMatchObject({ settlement: { issue: 'reroute' }, choiceAt });
			expect(flight).not.toHaveProperty('choice');
			expect(JSON.stringify(flight)).not.toContain('1000001');
		}

		await act('undo', approach, {}, COORDINATED_CDR.route);
		expect((await sees(ground)).flights[0].choiceAt).toBeNull();
	});

	it('returns an accepted CDR to the route that applies', async () => {
		file(CDR.route);
		expect((await sees(ground)).valid[0].settlement.reason).toBe('accepted');
		expect(await act('return', ground, {}, CDR.route)).toBeUndefined();
		const { flights } = await sees(approach);
		expect(flights[0]).toMatchObject({
			returned: true,
			settlement: { issue: 'reroute', route: { text: GIVEN } },
			choice: { kind: 'returned', position: 'IND_GND' }
		});
		// The row gives it, so it isn't among the others.
		expect(flights[0].others.map(({ text }) => text)).not.toContain(GIVEN);
	});

	it('lets the last one saved win, and says whose it is', async () => {
		await act('keep', ground, confirmed);
		await act('assign', approach, CDR);
		expect((await sees(ground)).flights[0]).toMatchObject({
			settlement: { route: { id: CDR.id } },
			choice: { kind: 'assigned', position: 'IND_APP' }
		});
		expect(await rows()).toHaveLength(1);
	});

	it('keeps one row with the every-minute record, whichever comes first', async () => {
		const { recordDepartures } = await import('../src/lib/server/record');
		const record = () =>
			recordDepartures(env as never, new Date(), { fetcher, feedKey: `run ${Date.now()}` });
		await act('keep', ground, confirmed);
		await record();
		expect(await rows()).toMatchObject([{ choiceKind: 'kept-filed', listedAt: null }]);

		pilots = [{ ...pilots[0], callsign: 'TST2' }];
		vi.setSystemTime(Date.now() + 20_000);
		await record();
		await act('keep', ground, { callsign: 'TST2', ...confirmed });
		const found = (await rows()).filter(({ callsign }) => callsign === 'TST2');
		expect(found).toMatchObject([{ choiceKind: 'kept-filed' }]);
	});

	describe('another route assigned', () => {
		it('shows for everyone until it is filed, then is valid, and a third route is settled afresh', async () => {
			expect(await act('assign', ground, { ...ADR, ...confirmed })).toBeUndefined();
			for (const who of [ground, approach]) {
				const { flights, valid } = await sees(who);
				expect(valid).toEqual([]);
				expect(flights[0]).toMatchObject({
					settlement: { issue: 'reroute', route: { id: ADR.id, source: 'adr', text: ADR.route } },
					choice: { kind: 'assigned', position: 'IND_GND' }
				});
				// The one the rules give can be given back, and needs no coordination.
				expect(flights[0].others[0]).toMatchObject({ text: GIVEN, needsCoordination: false });
			}

			// As settle compares an ADR: the pilot may change what comes after its fix.
			for (const route of [ADR.route, 'SMPDP7 SMPGA SMPZZ']) {
				file(route);
				for (const who of [ground, approach]) {
					const { flights, valid } = await sees(who);
					expect(flights).toEqual([]);
					expect(valid[0]).toMatchObject({
						settlement: { reason: 'assigned', filed: { id: ADR.id } },
						choice: { position: 'IND_GND' }
					});
				}
			}

			file('SMPXX');
			const { flights } = await sees(approach);
			expect(flights[0]).toMatchObject({ settlement: { route: { text: GIVEN } } });
			expect(flights[0]).not.toHaveProperty('choice');
		});

		it('is not asked to be coordinated again once a coordination CDR is filed', async () => {
			await act('assign', ground, { ...COORDINATED_CDR, ...confirmed });
			file(COORDINATED_CDR.route);
			for (const who of [ground, approach]) {
				const { flights, valid } = await sees(who);
				expect(flights).toEqual([]);
				expect(valid).toMatchObject([
					{
						settlement: { reason: 'assigned', filed: { id: COORDINATED_CDR.id } },
						choice: { kind: 'assigned', position: 'IND_GND' }
					}
				]);
			}
			await act('undo', approach, {}, COORDINATED_CDR.route);
			expect((await sees(ground)).flights[0].settlement.issue).toBe('coordinate');
		});

		it('can be an alternative, which needs no coordination', async () => {
			file(TIED, 'KMEM');
			const [before] = (await sees(ground)).flights;
			expect(before.settlement.alternatives).toMatchObject([
				{ id: ALTERNATIVE.id, needsCoordination: false }
			]);
			const to = { arrival: 'KMEM', ...ALTERNATIVE };
			expect(await act('assign', ground, to, TIED)).toBeUndefined();
			for (const who of [ground, approach]) {
				const [flight] = (await sees(who)).flights;
				expect(flight.settlement.route?.text).toBe(ALTERNATIVE.route);
			}
			expect(await rows()).toMatchObject([{ choiceCoordinated: false }]);
			file(ALTERNATIVE.route, 'KMEM');
			for (const who of [ground, approach]) {
				const { flights, valid } = await sees(who);
				expect(flights).toEqual([]);
				expect(valid).toMatchObject([
					{
						settlement: { reason: 'assigned', filed: { id: ALTERNATIVE.id } },
						choice: { kind: 'assigned', position: 'IND_GND' }
					}
				]);
			}
		});

		it.each([
			['that filed its route', GIVEN, 'as-filed'],
			['kept as filed', FILED, 'kept-filed']
		])('moves a valid flight %s, and undo puts it back', async (_, filed, reason) => {
			file(filed);
			if (reason === 'kept-filed') await act('keep', ground, confirmed);
			expect((await sees(approach)).valid[0].settlement.reason).toBe(reason);
			await act('assign', approach, CDR, filed);
			for (const who of [ground, approach]) {
				expect((await sees(who)).flights[0].settlement.route?.id).toBe(CDR.id);
			}
			// Only where the rules were happy with the filed route does keeping it need no question.
			expect((await sees(ground)).flights[0].validAsFiled).toBe(
				reason === 'as-filed' ? true : undefined
			);
			await act('undo', ground, {}, filed);
			const { flights, valid } = await sees(approach);
			// Back to what the rules say: the choice before this one is gone.
			if (reason === 'as-filed') expect(valid[0].settlement.reason).toBe('as-filed');
			else expect(flights[0].settlement.route?.text).toBe(GIVEN);
		});

		it('says an altitude to request is still to do', async () => {
			const turboprop = { aircraft: 'DH8D/M-SDGR/L', aircraft_short: 'DH8D' };
			pilots[0].flight_plan = { ...plan(FILED), ...turboprop };
			const low = { source: 'rmt', id: 'SAMPLE-IND-ORD-3', route: 'SMPAE SMPAD' };
			await act('assign', ground, { ...low, ...confirmed });
			expect((await sees(ground)).flights[0].settlement).toMatchObject({
				route: { id: low.id },
				note: 'Update the requested altitude: 17,000 ft or below.'
			});
		});
	});

	describe('refusals', () => {
		const NOT_LISTED = { status: 403, data: { message: "That flight isn't on your list." } };
		const CHANGED = {
			status: 409,
			data: { message: "That flight's plan changed. Check the row again." }
		};
		const UNCONFIRMED = { status: 400, data: { message: 'Confirm the coordination first.' } };
		afterEach(async () => expect(await rows()).toEqual([]));

		it.each(['keep', 'coordinated', 'return', 'undo', 'assign'])(
			'refuses %s from a member whose list has not got the flight',
			async (name) => {
				expect(await act(name, elsewhere, { ...ADR, ...confirmed })).toMatchObject(NOT_LISTED);
			}
		);

		it.each(['keep', 'coordinated', 'return', 'undo', 'assign'])(
			'refuses %s from someone signed out',
			async (name) => {
				expect(await act(name, null, { ...ADR, ...confirmed })).toMatchObject(NOT_LISTED);
			}
		);

		it.each(['keep', 'coordinated', 'return', 'undo', 'assign'])(
			'refuses %s for a route that is no longer the one filed',
			async (name) => {
				const fields = { ...ADR, ...confirmed };
				expect(await act(name, ground, fields, 'SMPXX')).toMatchObject(CHANGED);
			}
		);

		it.each([
			['coordinated, on a reroute', 'coordinated', {}],
			['return, on a reroute', 'return', {}],
			['a route the row does not offer', 'assign', { ...ADR, id: 'SMPADR3' }],
			['a route whose text has changed', 'assign', { ...ADR, route: 'SMPDP7 SMPGA' }]
		])('refuses %s, as the flight is not as the row showed it', async (_, name, fields) => {
			expect(await act(name, ground, { ...fields, ...confirmed })).toMatchObject(CHANGED);
		});

		it('refuses to keep the filed route without the confirmation', async () => {
			expect(await act('keep', ground)).toMatchObject(UNCONFIRMED);
		});

		it.each([
			['an ADR in place of the ADAR', ADR],
			['a coordination CDR', COORDINATED_CDR]
		])('refuses %s without the confirmation', async (_, route) => {
			expect(await act('assign', ground, route)).toMatchObject(UNCONFIRMED);
		});
	});

	describe('universes', () => {
		it("never applies a sweatbox's choice to a live or other sweatbox's flight", async () => {
			const kept = {
				...flight({ ...FLIGHT, firstRoute: FILED, lastRoute: FILED }),
				choiceKind: 'kept-filed' as const,
				choiceAgainst: FILED,
				choicePosition: 'IND_TWR',
				choiceAt: START
			};
			await database(env.DB)
				.insert(flightRows)
				.values({ ...kept, universe: 'sweatbox1' });
			expect((await sees(ground)).flights.map((f) => f.callsign)).toEqual(['TST1']);

			// The one place flights are settled, given each universe's rows for the same flight.
			const { openFlights } = await import('../src/lib/server/choices');
			const { readRouting, settleDepartures } = await import('../src/lib/server/watch');
			const routing = await readRouting(fetcher, undefined);
			const reasons = async (universe: 'live' | 'sweatbox1' | 'sweatbox2') => {
				const entry = { callsign: 'TST1', plan: plan(FILED), groundspeed: 0 };
				const open = await openFlights(database(env.DB), universe);
				const lists = settleDepartures([entry], new Set(['KIND']), routing, START, new Set(), open);
				return lists.valid.map((f) => f.settlement.reason);
			};
			expect(await reasons('sweatbox1')).toEqual(['kept-filed']);
			expect(await reasons('live')).toEqual([]);
			expect(await reasons('sweatbox2')).toEqual([]);
		});
	});

	describe('flights on a sweatbox', () => {
		type Sweatbox = keyof typeof sweatboxes;
		/** Signs a member on to a sweatbox: they aren't on live, so only its feed has them. */
		const on = (universe: Sweatbox, cid: string, callsign: string, extra: object = {}): Member => {
			sweatboxes[universe].push(controller(cid, callsign, extra));
			return { user: { cid }, roles: [], activeSession: null };
		};
		/** A flight an instructor filed there: the same plan as the pilot's on live. */
		const typed = (universe: Sweatbox, changes: Partial<NewFlight> = {}) => {
			const { aircraft, aircraft_faa, aircraft_short, altitude, remarks } = plan(FILED);
			return database(env.DB)
				.insert(flightRows)
				.values(
					flight({
						...FLIGHT,
						universe,
						origin: 'typed',
						filedByCid: '1000009',
						firstRoute: FILED,
						lastRoute: FILED,
						aircraft,
						aircraftFaa: aircraft_faa,
						aircraftShort: aircraft_short,
						altitude,
						remarks,
						firstSeenAt: START,
						lastSeenAt: START,
						...changes
					})
				);
		};
		type Lists = Awaited<ReturnType<typeof sees>>;
		const callsigns = ({ flights, valid }: Lists) => [...flights, ...valid].map((f) => f.callsign);
		const nobodyFlying = () => void (pilots = []);

		it('settles one as the same plan on live, for everyone there who watches its airport', async () => {
			const live = await sees(ground);
			expect(live.flights[0].settlement).toMatchObject({
				issue: 'reroute',
				route: { text: GIVEN }
			});

			nobodyFlying();
			await typed('sweatbox1');
			for (const [cid, callsign] of [
				['1000011', 'IND_GND'],
				['1000012', 'IND_APP'],
				['1000013', 'IND_83_CTR']
			]) {
				const { scope, flights, valid } = await sees(on('sweatbox1', cid, callsign));
				expect(scope).toMatchObject({ universe: 'sweatbox1' });
				// It has a row already, with no choice on it.
				expect(flights).toEqual([{ ...live.flights[0], choiceAt: null }]);
				expect(valid).toEqual([]);
			}
		});

		it('is on no list on the other sweatbox, on live, or where its airport is not watched', async () => {
			nobodyFlying();
			await typed('sweatbox1');
			for (const who of [
				on('sweatbox2', '1000011', 'IND_GND'),
				ground,
				on('sweatbox1', '1000012', 'CMH_TWR')
			]) {
				expect(callsigns(await sees(who))).toEqual([]);
			}
			expect(callsigns(await sees(on('sweatbox1', '1000013', 'IND_GND')))).toEqual(['TST1']);
		});

		it("says the universe to every kind of position, with that universe's flights and no other's", async () => {
			pilots = [{ ...pilots[0], callsign: 'LIVE1' }];
			await typed('sweatbox1', { callsign: 'BOX1' });
			await typed('sweatbox2', { callsign: 'BOX2' });
			for (const [callsign, kind] of [
				['IND_TWR', 'session'],
				['IND_APP', 'session'],
				['IND_83_CTR', 'all'],
				['IND_TMU', 'pick']
			]) {
				sweatboxes = { sweatbox1: [], sweatbox2: [] };
				for (const [universe, who, its] of [
					['live', member('1000010', callsign), 'LIVE1'],
					['sweatbox1', on('sweatbox1', '1000011', callsign), 'BOX1'],
					['sweatbox2', on('sweatbox2', '1000012', callsign), 'BOX2']
				] as const) {
					const seen = await sees(who);
					expect(seen.scope).toMatchObject({ kind, universe });
					expect(callsigns(seen)).toEqual([its]);
				}
			}
		});

		it('is never recorded: the every-minute record writes live flights only', async () => {
			pilots = [{ ...pilots[0], callsign: 'LIVE1' }];
			await typed('sweatbox1');
			await typed('sweatbox2');
			const before = await rows();
			const { recordDepartures } = await import('../src/lib/server/record');
			for (const minutes of [1, 2, 13]) {
				const at = new Date(START.getTime() + minutes * 60_000);
				vi.setSystemTime(at);
				await recordDepartures(env as never, at, { fetcher });
			}
			const after = await rows();
			expect(after.filter(({ universe }) => universe !== 'live')).toEqual(before);
			expect(after.filter(({ universe }) => universe === 'live')).toMatchObject([
				{ callsign: 'LIVE1' }
			]);
		});

		it('is not marked as listed on a page, which only the audit of live flights reads', async () => {
			await typed('sweatbox1');
			await sees(on('sweatbox1', '1000011', 'IND_GND'));
			expect(await rows()).toMatchObject([{ listedAt: null, listedPosition: null }]);
		});

		it('is not listed once it has departed or is deleted', async () => {
			const who = on('sweatbox1', '1000011', 'IND_GND');
			await typed('sweatbox1', { departedAt: START });
			expect(callsigns(await sees(who))).toEqual([]);
			await typed('sweatbox1');
			expect(callsigns(await sees(who))).toEqual(['TST1']);
			await database(env.DB).delete(flightRows);
			expect(callsigns(await sees(who))).toEqual([]);
		});

		it('is never a leftover prefile, though the same flight was flown on live', async () => {
			const flown = { ...FLIGHT, firstRoute: FILED, lastRoute: FILED, lastConnectedAt: START };
			await database(env.DB)
				.insert(flightRows)
				.values(flight({ ...flown, departedAt: START }));
			await typed('sweatbox1');
			expect(callsigns(await sees(on('sweatbox1', '1000011', 'IND_GND')))).toEqual(['TST1']);
		});

		it("applies a choice to that sweatbox's flight only, not the same one elsewhere", async () => {
			await typed('sweatbox1');
			await typed('sweatbox2');
			const student = on('sweatbox1', '1000011', 'IND_GND');
			const colleague = on('sweatbox1', '1000012', 'IND_APP');
			const other = on('sweatbox2', '1000013', 'IND_GND');
			await sees(student);
			expect(await act('keep', student, confirmed)).toBeUndefined();

			for (const who of [student, colleague]) {
				const { flights, valid } = await sees(who);
				expect(flights).toEqual([]);
				expect(valid).toMatchObject([
					{
						...FLIGHT,
						settlement: { reason: 'kept-filed' },
						choice: { kind: 'kept-filed', position: 'IND_GND' }
					}
				]);
			}
			for (const who of [other, ground]) {
				const { flights, valid } = await sees(who);
				expect(valid).toEqual([]);
				expect(flights).toMatchObject([
					{ ...FLIGHT, filedRoute: FILED, settlement: { issue: 'reroute', route: { text: GIVEN } } }
				]);
				expect(flights[0]).not.toHaveProperty('choice');
			}
			// Kept on the flight's own row: none is made for it.
			expect((await rows()).map((row) => [row.universe, row.origin, row.choiceCid])).toEqual([
				['sweatbox1', 'typed', '1000011'],
				['sweatbox2', 'typed', null]
			]);
		});

		it.each([
			['keep', FILED, confirmed, 'kept-filed'],
			['coordinated', COORDINATED_CDR.route, {}, 'coordinated'],
			['return', CDR.route, {}, 'returned'],
			['assign', FILED, { ...ADR, ...confirmed }, 'assigned']
		])('takes %s, and undo', async (name, filed, fields, kind) => {
			await typed('sweatbox1', { firstRoute: filed, lastRoute: filed });
			const student = on('sweatbox1', '1000011', 'IND_GND');
			const before = await sees(student);
			expect(await act(name, student, fields, filed)).toBeUndefined();
			const { flights, valid } = await sees(student);
			expect([...flights, ...valid]).toMatchObject([{ choice: { kind, position: 'IND_GND' } }]);
			expect(await act('undo', student, {}, filed)).toBeUndefined();
			expect(await sees(student)).toEqual(before);
		});

		it('asks for the confirmation, and refuses one on another sweatbox, as on live', async () => {
			await typed('sweatbox1');
			nobodyFlying();
			const student = on('sweatbox1', '1000011', 'IND_GND');
			expect(await act('keep', student)).toMatchObject({ status: 400 });
			const other = on('sweatbox2', '1000012', 'IND_GND');
			expect(await act('keep', other, confirmed)).toMatchObject({ status: 403 });
			expect(await rows()).toMatchObject([{ choiceKind: null }]);
		});

		it('is not brought back by a choice saved as it departs', async () => {
			await typed('sweatbox1');
			const student = on('sweatbox1', '1000011', 'IND_GND');
			const prepare = env.DB.prepare.bind(env.DB);
			// It departs once the action has read it, and before the choice is written.
			const spy = vi.spyOn(env.DB, 'prepare').mockImplementation((sql) => {
				if (!/^select/i.test(sql)) void prepare('UPDATE flights SET departed_at = 1').run();
				return prepare(sql);
			});
			await act('keep', student, confirmed);
			spy.mockRestore();
			expect(callsigns(await sees(student))).toEqual([]);
			expect(await rows()).toHaveLength(1);
		});

		it("says the flights couldn't be loaded when the database fails, as when the feed does", async () => {
			const error = vi.spyOn(console, 'error').mockImplementation(() => {});
			const down = () => {
				throw new Error('down');
			};
			env = { DB: { prepare: down } as never };
			expect(await sees(on('sweatbox1', '1000011', 'IND_GND'))).toBeNull();
			error.mockRestore();
		});

		describe('filed, departed and deleted by an instructor', () => {
			const FORM = {
				callsign: 'BOX1',
				aircraftType: 'B738',
				departure: 'KIND',
				arrival: 'KORD',
				altitude: '24000',
				navigation: 'RNAV 1',
				route: FILED,
				remarks: ''
			};
			const NOT_INSTRUCTOR = {
				status: 403,
				data: { message: 'Only an instructor on a sweatbox can file flights.' }
			};
			const NOT_LISTED = { status: 403, data: { message: "That flight isn't on your list." } };
			const instructor = (universe: Sweatbox, cid: string, callsign: string) =>
				on(universe, cid, callsign, { role: 'Instructor' });
			const send = (name: string, who: Member, form: FormData) =>
				page.actions[name]({
					...event(who),
					request: { formData: async () => form }
				} as never);
			/** Files what the form holds, but for these fields. */
			const fileAs = (who: Member, changes: Partial<typeof FORM> = {}) => {
				const form = new FormData();
				for (const [key, value] of Object.entries({ ...FORM, ...changes })) form.set(key, value);
				return send('file', who, form);
			};
			/** Deletes these, each named by its callsign and airports. */
			const end = (name: 'delete' | 'amend', who: Member, ...named: string[]) => {
				const form = new FormData();
				for (const flight of named) form.append('flight', flight);
				return send(name, who, form);
			};
			const BOX1 = 'BOX1|KIND|KORD';

			beforeEach(nobodyFlying);

			it('files one for everyone there who watches its airport, and never sends who filed it', async () => {
				const teacher = instructor('sweatbox1', '1000021', 'IND_TWR');
				expect(
					await fileAs(teacher, {
						callsign: ' box1 ',
						aircraftType: 'b738',
						departure: 'kind',
						arrival: 'kord',
						route: 'SMPXX SMPGA\r\nSMPYY'
					})
				).toBeUndefined();
				expect(await rows()).toMatchObject([
					{
						universe: 'sweatbox1',
						callsign: 'BOX1',
						departure: 'KIND',
						arrival: 'KORD',
						aircraftShort: 'B738',
						altitude: '24000',
						firstRoute: FILED,
						lastRoute: FILED,
						origin: 'typed',
						filedByCid: '1000021',
						firstSeenAt: START,
						departedAt: null
					}
				]);
				const student = on('sweatbox1', '1000022', 'IND_GND');
				for (const who of [teacher, student]) {
					const lists = await sees(who);
					expect(lists.flights).toMatchObject([
						{ callsign: 'BOX1', altitude: 24000, settlement: { route: { text: GIVEN } } }
					]);
					expect(JSON.stringify(lists)).not.toMatch(/1000021|typed|filedBy/);
				}
				for (const who of [
					on('sweatbox1', '1000023', 'CMH_TWR'),
					instructor('sweatbox2', '1000024', 'IND_TWR'),
					ground
				]) {
					expect(callsigns(await sees(who))).toEqual([]);
				}
			});

			it.each([
				['24000', 24000],
				['240', 24000],
				['FL240', 24000],
				['fl240', 24000]
			])('takes an altitude of %s', async (altitude, feet) => {
				const teacher = instructor('sweatbox1', '1000021', 'IND_TWR');
				expect(await fileAs(teacher, { altitude })).toBeUndefined();
				expect((await sees(teacher)).flights[0].altitude).toBe(feet);
			});

			it.each([
				['RNAV 1', ['shown', 'shown', 'shown'], 'RNAV 1', false],
				['RNAV 1 (assumed)', ['unsure', 'unsure', 'shown'], 'RNAV 1', true],
				['Point-to-point', ['ruled-out', 'ruled-out', 'shown'], 'Point-to-point', false],
				['Conventional', ['ruled-out', 'ruled-out', 'ruled-out'], 'Conventional', false]
			])('files %s, which the row reads back', async (navigation, states, words, assumed) => {
				const { navigationAssumed, navigationName } = await import('../src/lib/routing/wording');
				const teacher = instructor('sweatbox1', '1000021', 'IND_TWR');
				await fileAs(teacher, { navigation, remarks: 'STUDENT TRAINING' });
				const { flights, valid } = await sees(teacher);
				const [{ navBasis }] = [...flights, ...valid];
				const [departure, arrival, pointToPoint] = states;
				expect(navBasis).toEqual({ departure, arrival, pointToPoint });
				expect(navigationName(navBasis)).toBe(words);
				expect(navigationAssumed(navBasis)).toBe(assumed);
				expect((await rows())[0].remarks).toMatch(/STUDENT TRAINING$/);
			});

			it.each([
				['Point-to-point', 'PBN/D1', ['shown', 'shown', 'shown']],
				['RNAV 1 (assumed)', 'pbn/a1d1 /V/', ['shown', 'shown', 'shown']],
				['RNAV 1', 'DOF/261227 PBN/A1C1', ['ruled-out', 'ruled-out', 'shown']],
				['RNAV 1', 'NAV/RNVD0', ['ruled-out', 'shown', 'shown']]
			])('lets remarks over %s say %s', async (navigation, remarks, states) => {
				const teacher = instructor('sweatbox1', '1000021', 'IND_TWR');
				await fileAs(teacher, { navigation, remarks });
				const { flights, valid } = await sees(teacher);
				const [departure, arrival, pointToPoint] = states;
				expect([...flights, ...valid]).toMatchObject([
					{ navBasis: { departure, arrival, pointToPoint } }
				]);
			});

			it.each([
				['callsign', 'Enter the callsign.'],
				['aircraftType', 'Enter the aircraft type.'],
				['departure', 'Enter the departure.'],
				['arrival', 'Enter the arrival.'],
				['altitude', 'Enter the altitude.'],
				['navigation', 'Enter the navigation.'],
				['route', 'Enter the route.']
			])('refuses an empty %s', async (field, message) => {
				const teacher = instructor('sweatbox1', '1000021', 'IND_TWR');
				const refused = await fileAs(teacher, { [field]: '  ' });
				expect(refused).toMatchObject({ status: 400 });
				expect(refused).toHaveProperty('data', { errors: { [field]: message } });
				expect(await rows()).toEqual([]);
			});

			it.each(['high', '24,000', '0', 'FL'])('refuses an altitude of %s', async (altitude) => {
				const teacher = instructor('sweatbox1', '1000021', 'IND_TWR');
				expect(await fileAs(teacher, { altitude })).toMatchObject({
					status: 400,
					data: { errors: { altitude: 'Enter an altitude in feet or as a flight level.' } }
				});
				expect(await rows()).toEqual([]);
			});

			it.each(['PA-28R', 'B7378', 'B/38', 'B 38', 'B'])(
				'refuses %s as an aircraft type: an ICAO code is 2 to 4 letters and digits',
				async (aircraftType) => {
					const teacher = instructor('sweatbox1', '1000021', 'IND_TWR');
					expect(await fileAs(teacher, { aircraftType })).toMatchObject({
						status: 400,
						data: { errors: { aircraftType: expect.stringMatching(/^Enter the ICAO type code/) } }
					});
					expect(await rows()).toEqual([]);
				}
			);

			it('takes a type in small letters, of two characters or four', async () => {
				const teacher = instructor('sweatbox1', '1000021', 'IND_TWR');
				expect(await fileAs(teacher, { aircraftType: 'c172' })).toBeUndefined();
				expect(await fileAs(teacher, { aircraftType: 'p8', callsign: 'SMP77' })).toBeUndefined();
				expect((await rows()).map((row) => row.aircraftShort).sort()).toEqual(['C172', 'P8']);
			});

			it('refuses a navigation that is not one of the four', async () => {
				const teacher = instructor('sweatbox1', '1000021', 'IND_TWR');
				for (const navigation of ['RNAV 2', 'toString']) {
					expect(await fileAs(teacher, { navigation })).toMatchObject({
						status: 400,
						data: { errors: { navigation: 'Enter the navigation.' } }
					});
				}
			});

			it('refuses a callsign already open on that sweatbox, whatever its airports, but not on the other', async () => {
				const teacher = instructor('sweatbox1', '1000021', 'IND_TWR');
				await fileAs(teacher);
				const duplicate = {
					status: 409,
					data: { errors: { callsign: 'BOX1 is already filed on Sweatbox 1.' } }
				};
				expect(await fileAs(teacher)).toMatchObject(duplicate);
				expect(await fileAs(teacher, { callsign: 'box1', arrival: 'KSDF' })).toMatchObject(
					duplicate
				);
				expect(await rows()).toHaveLength(1);

				expect(await fileAs(instructor('sweatbox2', '1000022', 'IND_TWR'))).toBeUndefined();
				// Nor once it has been deleted.
				await end('delete', teacher, BOX1);
				expect(await fileAs(teacher)).toBeUndefined();
				expect(await rows()).toHaveLength(2);
			});

			it('refuses the second of two filed at once', async () => {
				const teacher = instructor('sweatbox1', '1000021', 'IND_TWR');
				const answers = await Promise.all([fileAs(teacher), fileAs(teacher)]);
				expect(answers.filter((answer) => answer === undefined)).toHaveLength(1);
				expect(answers.find((answer) => answer !== undefined)).toMatchObject({ status: 409 });
				expect(await rows()).toHaveLength(1);
			});

			it('takes an arrival, a type and a route that mean nothing', async () => {
				const teacher = instructor('sweatbox1', '1000021', 'IND_TWR');
				const odd = { aircraftType: 'ZZZZ', arrival: 'XX', route: '?' };
				expect(await fileAs(teacher, odd)).toBeUndefined();
				expect(await rows()).toMatchObject([{ departure: 'KIND', arrival: 'XX' }]);
				expect(callsigns(await sees(teacher))).toEqual(['BOX1']);
			});

			it('reads three letters as an FAA code', async () => {
				const teacher = instructor('sweatbox1', '1000021', 'IND_TWR');
				expect(await fileAs(teacher, { departure: 'ind', arrival: 'ord' })).toBeUndefined();
				expect(await rows()).toMatchObject([{ departure: 'KIND', arrival: 'KORD' }]);
				expect(callsigns(await sees(teacher))).toEqual(['BOX1']);
			});

			// They could never see or delete it, and its callsign would be taken.
			it.each(['KZZZ', 'KCMH', 'ZZZ'])(
				'refuses a departure of %s, not on their lists',
				async (departure) => {
					const teacher = instructor('sweatbox1', '1000021', 'IND_TWR');
					const named = departure.length === 3 ? `K${departure}` : departure;
					expect(await fileAs(teacher, { departure })).toMatchObject({
						status: 400,
						data: { errors: { departure: `${named} isn't a departure airport on your lists.` } }
					});
					expect(await rows()).toEqual([]);
				}
			);

			describe('amended', () => {
				const TST1 = 'TST1|KIND|KORD';
				/** The flight as this member's lists have it. */
				const listed = async (who: Member) => {
					const { flights, valid } = await sees(who);
					return [...flights, ...valid][0];
				};

				it('puts the flight on the route it was to be given, for everyone there', async () => {
					await typed('sweatbox1');
					const teacher = instructor('sweatbox1', '1000021', 'IND_TWR');
					const student = on('sweatbox1', '1000022', 'IND_GND');
					expect(await listed(student)).toMatchObject({
						settlement: { issue: 'reroute', route: { text: GIVEN } }
					});
					expect(await end('amend', teacher, TST1)).toBeUndefined();
					for (const who of [teacher, student]) {
						expect(await listed(who)).toMatchObject({
							filedRoute: GIVEN,
							settlement: { kind: 'valid' }
						});
					}
					// What it first filed is kept.
					expect(await rows()).toMatchObject([{ firstRoute: FILED, lastRoute: GIVEN }]);
				});

				it('puts it on a route a student assigned, each time one is', async () => {
					await typed('sweatbox1');
					const teacher = instructor('sweatbox1', '1000021', 'IND_TWR');
					const student = on('sweatbox1', '1000022', 'IND_GND');
					let filed = FILED;
					for (const route of [ADR, CDR]) {
						// The second time, from "Valid".
						expect(await act('assign', student, { ...route, ...confirmed }, filed)).toBeUndefined();
						expect(await listed(student)).toMatchObject({
							settlement: { issue: 'reroute', route: { id: route.id } }
						});
						expect(await end('amend', teacher, TST1)).toBeUndefined();
						expect(await listed(student)).toMatchObject({
							filedRoute: route.route,
							settlement: { kind: 'valid', reason: 'assigned' }
						});
						filed = route.route;
					}
				});

				it('is refused for anyone but an instructor, and for a flight with no route to give', async () => {
					await typed('sweatbox1');
					const student = on('sweatbox1', '1000022', 'IND_GND');
					const teacher = instructor('sweatbox1', '1000021', 'IND_TWR');
					expect(await end('amend', student, TST1)).toMatchObject(NOT_INSTRUCTOR);
					expect(await end('amend', teacher, 'TST9|KIND|KORD')).toMatchObject(NOT_LISTED);
					expect(await end('amend', teacher, TST1)).toBeUndefined();
					// Now valid: there is nothing to amend it to.
					expect(await end('amend', teacher, TST1)).toMatchObject({
						status: 409,
						data: { message: 'TST1 has no route to amend to.' }
					});
					expect(await rows()).toMatchObject([{ lastRoute: GIVEN }]);
				});
			});

			it('deletes one from every list there', async () => {
				const teacher = instructor('sweatbox1', '1000021', 'IND_TWR');
				await typed('sweatbox1', { callsign: 'BOX1' });
				await typed('sweatbox1', { callsign: 'BOX2' });
				expect(await end('delete', teacher, BOX1)).toBeUndefined();
				for (const who of [teacher, on('sweatbox1', '1000022', 'IND_GND')]) {
					expect(callsigns(await sees(who))).toEqual(['BOX2']);
				}
				expect(await rows()).toMatchObject([{ callsign: 'BOX2' }]);
			});

			it('deletes one, on that sweatbox only', async () => {
				const teacher = instructor('sweatbox1', '1000021', 'IND_TWR');
				await typed('sweatbox1', { callsign: 'BOX1', departedAt: START });
				for (const universe of ['live', 'sweatbox1', 'sweatbox2'] as const) {
					await typed(universe as Sweatbox, { callsign: 'BOX1' });
				}
				expect(await end('delete', teacher, BOX1)).toBeUndefined();
				// The one that departed before isn't the flight on the list.
				expect((await rows()).map((row) => [row.universe, row.departedAt])).toEqual([
					['sweatbox1', START],
					['live', null],
					['sweatbox2', null]
				]);
			});

			it("lets an instructor act on another's flight they can see, and no one act on one they can't", async () => {
				const filer = instructor('sweatbox1', '1000021', 'IND_TWR');
				const cannot = instructor('sweatbox1', '1000022', 'CMH_TWR');
				const can = instructor('sweatbox1', '1000023', 'IND_APP');
				await fileAs(filer);
				expect(await end('delete', cannot, BOX1)).toMatchObject(NOT_LISTED);
				expect(await rows()).toHaveLength(1);
				// The tower is on, so the airport is staffed below: an instructor has it all the same.
				expect(await end('delete', can, BOX1)).toBeUndefined();
				expect(callsigns(await sees(filer))).toEqual([]);
			});

			it('answers as done for one another instructor already deleted', async () => {
				const teacher = instructor('sweatbox1', '1000021', 'IND_TWR');
				await typed('sweatbox1', { callsign: 'BOX3' });
				expect(await end('delete', teacher, BOX1, 'BOX2|KIND|KORD')).toBeUndefined();
				expect(await rows()).toMatchObject([{ callsign: 'BOX3' }]);
			});

			it("deletes all on the instructor's list, and nothing else", async () => {
				const teacher = instructor('sweatbox1', '1000021', 'IND_TWR');
				await typed('sweatbox1', { callsign: 'BOX1' });
				// In the valid list.
				await typed('sweatbox1', { callsign: 'BOX2', lastRoute: GIVEN });
				await typed('sweatbox1', { callsign: 'BOX3', departure: 'KCMH' });
				await typed('sweatbox2', { callsign: 'BOX1' });
				const { flights, valid } = await sees(teacher);
				expect([flights.length, valid.length]).toEqual([1, 1]);
				const all = [...flights, ...valid].map((f) => [f.callsign, f.departure, f.arrival]);
				// Filed after the instructor's page was read: they weren't asked about it.
				await typed('sweatbox1', { callsign: 'BOX4' });
				expect(
					await end('delete', teacher, ...all.map((flight) => flight.join('|')))
				).toBeUndefined();
				expect((await rows()).map((row) => [row.universe, row.callsign])).toEqual([
					['sweatbox1', 'BOX3'],
					['sweatbox2', 'BOX1'],
					['sweatbox1', 'BOX4']
				]);
			});

			it('deletes none when one of them is not on the list', async () => {
				const teacher = instructor('sweatbox1', '1000021', 'IND_TWR');
				await typed('sweatbox1', { callsign: 'BOX1' });
				await typed('sweatbox1', { callsign: 'BOX3', departure: 'KCMH' });
				expect(await end('delete', teacher, BOX1, 'BOX3|KCMH|KORD')).toMatchObject(NOT_LISTED);
				expect(await rows()).toHaveLength(2);
			});

			it.each(['file', 'delete'])(
				'refuses %s to anyone but an instructor on a sweatbox',
				async (name) => {
					await typed('sweatbox1', { callsign: 'BOX1' });
					await typed('live' as Sweatbox, { callsign: 'BOX1' });
					pilots = [{ callsign: 'BOX1', groundspeed: 0, flight_plan: plan(FILED) }];
					const before = await rows();
					for (const who of [
						on('sweatbox1', '1000031', 'IND_GND'),
						member('1000032', 'IND_GND', { role: 'Instructor' }),
						instructor('sweatbox1', '1000033', 'IND_RMP'),
						{ user: { cid: '1000034' }, roles: [], activeSession: null },
						null
					]) {
						const answer =
							name === 'file'
								? await fileAs(who, { callsign: 'BOX9' })
								: await end('delete', who, BOX1);
						expect(answer).toMatchObject(NOT_INSTRUCTOR);
					}
					expect(await rows()).toEqual(before);
				}
			);
		});
	});

	it('still lists the flights, with no choices, when the database fails', async () => {
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		await act('keep', ground, confirmed);
		env = {
			DB: {
				prepare: () => {
					throw new Error('down');
				}
			} as never
		};
		expect((await sees(ground)).flights.map((f) => f.callsign)).toEqual(['TST1']);
		expect(error).toHaveBeenCalled();
		error.mockRestore();
	});

	describe('on a list', () => {
		/** The flight's row, as the every-minute record leaves it. */
		const recorded = (extra: object = {}) =>
			database(env.DB)
				.insert(flightRows)
				.values(flight({ ...FLIGHT, firstRoute: FILED, lastRoute: FILED, ...extra }));
		/** Counts the statements that write. */
		function writes() {
			const prepare = vi.spyOn(env.DB, 'prepare');
			return () => prepare.mock.calls.filter(([sql]) => !/^select/i.test(sql)).length;
		}

		it('is written once, by the first page that lists the flight', async () => {
			await recorded();
			const written = writes();
			await sees(ground);
			const at = new Date();
			expect(await rows()).toMatchObject([{ listedAt: at, listedPosition: 'IND_GND' }]);
			expect(written()).toBe(1);

			await sees(ground);
			await sees(approach);
			expect(written()).toBe(1);
			expect(await rows()).toMatchObject([{ listedAt: at, listedPosition: 'IND_GND' }]);
		});

		it('counts a valid flight, and traffic management, with no position', async () => {
			file(GIVEN);
			await recorded();
			await sees(member('1000004', 'ZID_TMU'), view('pick'));
			expect(await rows()).toMatchObject([{ listedAt: new Date(), listedPosition: null }]);
		});

		it('does not count an airport traffic management turned off, or any before the browser says', async () => {
			await recorded();
			const tmu = member('1000004', 'ZID_TMU');
			await sees(tmu);
			await sees(tmu, view('pick', [FLIGHT.departure]));
			// One left from another position says nothing of these lists.
			await sees(tmu, view('all'));
			await sees(tmu, 'not json');
			expect(await rows()).toMatchObject([{ listedAt: null }]);
			await sees(tmu, view('pick', ['KZZZ']));
			expect(await rows()).toMatchObject([{ listedAt: new Date(), listedPosition: null }]);
		});

		it('does not count one staffed below, unless the page is showing those', async () => {
			online = [controller('1000005', 'IND_TWR')];
			await recorded();
			await sees(approach);
			await sees(approach, view('session', [FLIGHT.departure]));
			const teacher = member('1000002', 'IND_APP', { role: 'Instructor' });
			await sees(teacher);
			await sees(teacher, view('session:instructor', [FLIGHT.departure]));
			expect(await rows()).toMatchObject([{ listedAt: null }]);
			await sees(approach, view('session'));
			expect(await rows()).toMatchObject([{ listedPosition: 'IND_APP' }]);
		});

		it('writes nothing for a flight that is not theirs, or by an action', async () => {
			await recorded();
			await sees(elsewhere);
			await act('keep', ground, confirmed);
			expect(await rows()).toMatchObject([{ choiceKind: 'kept-filed', listedAt: null }]);
		});

		it('marks more flights than one query has room for', async () => {
			pilots = Array.from({ length: 95 }, (_, i) => ({ ...pilots[0], callsign: `TST${i}` }));
			for (const { callsign } of pilots) await recorded({ callsign });
			await sees(ground);
			expect((await rows()).filter(({ listedAt }) => listedAt === null)).toEqual([]);
		});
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
