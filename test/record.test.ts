// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toFlight } from '$lib/routing/flight';
import { hasFiled } from '$lib/server/choices';
import { database } from '$lib/server/db';
import { flights } from '$lib/server/db/schema';
import { recordDepartures } from '$lib/server/record';
import { SAMPLE_ADARS, SAMPLE_ADRS } from '$lib/server/sample-routes';
import { runScheduled } from '$lib/server/scheduled';
import { readRouting } from '$lib/server/watch';
import demoWorker from '../src/demo-worker';
import { flight, localD1 } from './local-d1';

// Invented flights, routes and controllers; real airport codes only. Routes are the sample ones:
// from KIND to KORD, ASSIGNED is given to a flight that filed anything ICT doesn't know.
const FILED = 'SMPXX SMPYY';
const ASSIGNED = 'SMPAA SMPAB SMPAR1';
const THIRD = 'SMPXX SMPWW';

const START = Date.parse('2026-12-27T14:00:00Z');
const minute = (count: number) => new Date(START + count * 60_000);

const plan = (extra: object = {}) => ({
	flight_rules: 'I',
	aircraft: 'B738/M-SDGIRW/LB1',
	aircraft_faa: 'B738/L',
	aircraft_short: 'B738',
	departure: 'KIND',
	arrival: 'KORD',
	altitude: '24000',
	route: FILED,
	remarks: 'PBN/D1 /V/',
	...extra
});
const pilot = (extra: object = {}, groundspeed = 0, callsign = 'SMP1') => ({
	callsign,
	groundspeed,
	flight_plan: plan(extra)
});
const prefile = (extra: object = {}, callsign = 'SMP1') => ({
	callsign,
	flight_plan: plan(extra)
});

/** An invented controller in vNAS's shape, working one position. */
const controller = (callsign: string, extra: object = {}) => ({
	artccId: 'ZID',
	isActive: true,
	isObserver: false,
	primaryPositionId: 'p1',
	vatsimData: { cid: '1000001', callsign },
	positions: [
		{
			positionId: 'p1',
			facilityId: callsign.endsWith('_CTR') ? 'ZID' : callsign.split('_')[0],
			defaultCallsign: callsign,
			isActive: true
		}
	],
	...extra
});

const FACILITIES = [
	{ facility: { id: 'ZID', parent: null } },
	{ facility: { id: 'IND', parent: { id: 'ZID' } } },
	{ facility: { id: 'SDF', parent: { id: 'ZID' } } }
];

type Sky = {
	pilots?: object[];
	prefiles?: object[];
	online?: object[];
	/** What each feed answers instead, when a test needs it to fail. */
	vatsim?: () => Response;
	vnas?: () => Response;
	/** What the CMS answers for an address, where it isn't the facilities. */
	cms?: (url: string) => Response | undefined;
	/** The job from a Worker that has read nothing yet, in place of this file's. */
	job?: typeof recordDepartures;
};

let env: App.Platform['env'];
let batch: ReturnType<typeof vi.spyOn>;
let runs = 0;
const error = vi.spyOn(console, 'error');

beforeEach(() => {
	env = { DB: localD1() };
	batch = vi.spyOn(env.DB, 'batch');
	error.mockImplementation(() => {});
});
afterEach(() => vi.resetAllMocks());

/** One scheduled run, this many minutes in, with these feeds. */
async function run(at: number, { pilots = [], prefiles = [], online = [], ...failing }: Sky) {
	const now = minute(at);
	const fetcher = (async (input: RequestInfo | URL) => {
		const url = String(input);
		if (url.includes('data.vatsim.net')) {
			return failing.vatsim?.() ?? Response.json({ pilots, prefiles });
		}
		if (url.includes('vnas.vatsim.net')) {
			const feed = { updatedAt: now.toISOString(), controllers: online };
			return failing.vnas?.() ?? Response.json(feed);
		}
		return failing.cms?.(url) ?? Response.json(FACILITIES);
	}) as typeof fetch;
	// Feeds are kept a while by key, so each run has its own.
	const feeds = { fetcher, feedKey: `run ${runs++}` };
	const job = failing.job ?? recordDepartures;
	await runScheduled(env, now, [{ name: 'departures', run: (env, now) => job(env, now, feeds) }]);
}

const rows = () => database(env.DB).select().from(flights);
async function only() {
	const all = await rows();
	expect(all).toHaveLength(1);
	return all[0];
}

describe('what is written', () => {
	it('makes a row for a new flight: its plan, and what the rules assigned', async () => {
		await run(0, { pilots: [pilot()] });

		expect(await only()).toMatchObject({
			universe: 'live',
			callsign: 'SMP1',
			departure: 'KIND',
			arrival: 'KORD',
			origin: 'feed',
			firstRoute: FILED,
			lastRoute: FILED,
			aircraft: 'B738/M-SDGIRW/LB1',
			aircraftFaa: 'B738/L',
			aircraftShort: 'B738',
			altitude: '24000',
			remarks: 'PBN/D1 /V/',
			settlementKind: 'issue',
			settlementReason: 'reroute',
			assignedRoute: ASSIGNED,
			assignedSource: 'adar',
			assignedId: 'SAMPLE-IND-ORD-1',
			assignedLabel: null,
			adrMatch: null,
			navDeparture: 'shown',
			navArrival: 'shown',
			navPointToPoint: 'shown',
			neededReroute: true,
			choiceKind: null,
			listedAt: null,
			departedAt: null,
			leftAt: null,
			missingSinceAt: null,
			firstSeenAt: minute(0),
			lastSeenAt: minute(0),
			lastConnectedAt: minute(0)
		});
		expect(error).not.toHaveBeenCalled();
	});

	it('records prefiles and connected flights, and those that need nothing', async () => {
		await run(0, {
			pilots: [pilot({ route: ASSIGNED }, 0, 'SMP1')],
			prefiles: [prefile({}, 'SMP2')]
		});

		const found = await rows();
		expect(
			found.map((r) => [r.callsign, r.settlementReason, r.neededReroute, r.lastConnectedAt])
		).toEqual([
			['SMP2', 'reroute', true, null],
			['SMP1', 'as-filed', false, minute(0)]
		]);
	});

	it.each([
		['VFR', { flight_rules: 'V' }, 0],
		['from outside Indy Center', { departure: 'KORD', arrival: 'KIND' }, 0],
		['first seen already airborne', {}, 300]
	])('makes no row for a flight %s', async (_, extra, groundspeed) => {
		await run(0, { pilots: [pilot(extra, groundspeed)] });
		expect(await rows()).toEqual([]);
	});

	it.each([
		// A filed CDR that needs coordination, though another route applies.
		['SMPFC SMPFD', {}, ['coordinate', 'SMPFC SMPFD', 'cdr', 'SMPINDO2', 'SMPINDO2', null]],
		// ADRs, by a transition fix and by a crossing line.
		[
			'SMPXX SMPGA SMPYY',
			{ arrival: 'KMEM' },
			['reroute', 'SMPDP7 SMPGA SMPYY', 'adr', 'SMPADR1', 'SMPADR1', 'fix']
		],
		[
			'SMPCC SMPCD SMPYY',
			{ arrival: 'KMEM' },
			['reroute', 'SMPGL SMPGM SMPCD SMPYY', 'adr', 'SMPADR9', 'SMPADR9 · line DL901', 'line']
		],
		// Nothing for the pair.
		[FILED, { arrival: 'KMEM' }, ['no-route', null, null, null, null, null]],
		// Filed the pair's only route, which the plan rules out: the rules assigned nothing.
		[
			'SMPDP6 SMPCE SMPCF',
			{ departure: 'KSDF', arrival: 'KMIA', remarks: 'PBN/B2C1' },
			['no-route', null, null, null, null, null]
		]
	])('keeps the route assigned to a flight that filed %s', async (route, extra, expected) => {
		await run(0, { pilots: [pilot({ ...extra, route })] });
		const row = await only();
		expect([
			row.settlementReason,
			row.assignedRoute,
			row.assignedSource,
			row.assignedId,
			row.assignedLabel,
			row.adrMatch
		]).toEqual(expected);
	});

	it('writes nothing for the same feed, but when it was last seen every five minutes', async () => {
		const sky = { pilots: [pilot()], prefiles: [prefile({}, 'SMP2')] };
		await run(0, sky);
		expect(batch).toHaveBeenCalledTimes(1);

		for (const at of [1, 2, 3, 4]) await run(at, sky);
		expect(batch).toHaveBeenCalledTimes(1);

		await run(5, sky);
		expect(batch).toHaveBeenCalledTimes(2);
		const seen = (await rows()).map((r) => [r.callsign, r.lastSeenAt, r.lastConnectedAt]);
		expect(seen).toEqual([
			['SMP1', minute(5), minute(5)],
			['SMP2', minute(5), null]
		]);
	});

	it('follows a pilot who refiles the assigned route, and still says it needed a reroute', async () => {
		await run(0, { pilots: [pilot()] });
		await run(1, { pilots: [pilot({ route: ASSIGNED })] });

		expect(await only()).toMatchObject({
			firstRoute: FILED,
			lastRoute: ASSIGNED,
			settlementKind: 'valid',
			settlementReason: 'as-filed',
			assignedRoute: ASSIGNED,
			neededReroute: true
		});
	});

	it('updates the assignment when another applies, for a plan with the same route', async () => {
		await run(0, { pilots: [pilot()] });
		await run(1, { pilots: [pilot({ remarks: 'PBN/B2C1' })] });

		expect(await only()).toMatchObject({
			lastRoute: FILED,
			assignedId: 'SAMPLE-IND-ORD-2',
			navArrival: 'ruled-out',
			remarks: 'PBN/B2C1'
		});
	});

	it('makes no row for a connected flight over 5 nmi from its departure airport', async () => {
		// The sample KIND is at 38.4 north: a tenth of a degree of latitude is 6 nmi.
		const parkedAt = (latitude: number) => ({ ...pilot(), latitude, longitude: -86.3 });
		await run(0, { pilots: [parkedAt(38.5)] });
		expect(await rows()).toEqual([]);
		await run(1, { pilots: [parkedAt(38.45)] });
		expect(await rows()).toHaveLength(1);
	});

	it('records a prefile, which has no position, beside a connected flight left out for its own', async () => {
		const far = { ...pilot({}, 0, 'SMP2'), latitude: 10, longitude: 10 };
		await run(0, { prefiles: [prefile()], pilots: [far] });
		expect((await rows()).map((row) => row.callsign).sort()).toEqual(['SMP1']);
	});

	it('keeps one row for a prefile that connects', async () => {
		await run(0, { prefiles: [prefile()] });
		await run(1, { pilots: [pilot()] });
		expect(await only()).toMatchObject({
			firstSeenAt: minute(0),
			lastConnectedAt: minute(1)
		});
	});

	it("leaves a sweatbox's flight of the same callsign alone", async () => {
		const sweatbox = flight({ universe: 'sweatbox1', callsign: 'SMP1', arrival: 'KORD' });
		await database(env.DB).insert(flights).values(sweatbox);

		await run(0, { pilots: [pilot({}, 300)] });
		await run(20, {});

		expect(await only()).toMatchObject({ ...sweatbox, departedAt: null, leftAt: null });
	});
});

describe('how it ended', () => {
	it.each([
		['amended', ASSIGNED],
		// As a pilot writes it: compared as the rules compare a filed route.
		['amended', 'SMPDP1 DCT SMPAA/N0450F240 SMPAB SMPAR1'],
		['as-filed', FILED],
		['as-filed', `KIND DCT ${FILED} KORD`],
		['other', THIRD]
	])('is %s for a flight that departs on %s', async (result, route) => {
		await run(0, { pilots: [pilot()] });
		await run(1, { pilots: [pilot({ route }, 51)] });

		expect(await only()).toMatchObject({
			result,
			departedAt: minute(1),
			departedRoute: route,
			firstRoute: FILED,
			lastRoute: route,
			assignedRoute: ASSIGNED,
			lastSeenAt: minute(1),
			lastConnectedAt: minute(1),
			leftAt: null
		});
	});

	it('is amended for a flight that departs on the route a controller assigned', async () => {
		await run(0, { pilots: [pilot()] });
		const chosen = { choiceKind: 'assigned', choiceRoute: THIRD, choiceSource: 'adar' } as const;
		await database(env.DB).update(flights).set(chosen);
		await run(1, { pilots: [pilot({ route: `KIND DCT ${THIRD}` }, 140)] });
		expect(await only()).toMatchObject({ result: 'amended', assignedRoute: ASSIGNED });
	});

	it('is amended though the flight is first seen moving well away from its airport', async () => {
		await run(0, { pilots: [pilot()] });
		const airborne = { ...pilot({ route: ASSIGNED }, 250), latitude: 39.4, longitude: -86.3 };
		await run(1, { pilots: [airborne] });
		expect(await only()).toMatchObject({ result: 'amended' });
	});

	it('is as-filed, not amended, for a flight that filed the assigned route and left on it', async () => {
		await run(0, { pilots: [pilot({ route: ASSIGNED })] });
		await run(1, { pilots: [pilot({ route: ASSIGNED }, 140)] });
		expect(await only()).toMatchObject({ result: 'as-filed', neededReroute: false });
	});

	it('is amended for an ADR, whose route goes on as the pilot filed it', async () => {
		await run(0, { pilots: [pilot({ arrival: 'KMEM', route: 'SMPXX SMPGA SMPYY' })] });
		// The start is the ADR's; the pilot changed what follows it.
		await run(1, { pilots: [pilot({ arrival: 'KMEM', route: 'SMPDP7 SMPGA SMPZZ' }, 140)] });
		expect(await only()).toMatchObject({ assignedId: 'SMPADR1', result: 'amended' });
	});

	// The page asks `hasFiled` whether a flight is on a route, to show it "Assigned". The record
	// compares the same way, but the two don't look for an ADR alike. These are today's answers.
	describe("where the page and the record differ on whether it's on the route", () => {
		const adars = [...SAMPLE_ADARS];
		const [adr] = SAMPLE_ADRS;
		const band = adr.upperAltitude;
		afterEach(() => {
			SAMPLE_ADARS.splice(0, SAMPLE_ADARS.length, ...adars);
			adr.upperAltitude = band;
		});

		/** Records the flight on the ground, so with the route the rules assign it then. */
		async function assigned(extra: object) {
			await run(0, { pilots: [pilot(extra)] });
			const { assignedId, assignedSource, assignedRoute } = await only();
			return { id: assignedId!, source: assignedSource!, text: assignedRoute!, label: null };
		}
		/** What the page would say of the same flight, asked about that route. */
		async function onThePage(extra: object, route: Awaited<ReturnType<typeof assigned>>) {
			const made = toFlight('SMP1', plan(extra));
			if ('problem' in made) throw new Error(made.problem);
			const fetcher = (async () => Response.json(FACILITIES)) as typeof fetch;
			return hasFiled(made.flight, route, await readRouting(fetcher, env));
		}
		const departs = async (extra: object) => {
			await run(1, { pilots: [pilot(extra, 140)] });
			return (await only()).result;
		};

		const toKmem = { arrival: 'KMEM', route: 'SMPXX SMPGA SMPYY' };
		/** The ADR's start, with what follows it changed. */
		const onTheAdr = { arrival: 'KMEM', route: 'SMPDP7 SMPGA SMPZZ' };

		it("for an ADR, at an altitude outside the ADR's band", async () => {
			adr.upperAltitude = 30000;
			const route = await assigned(toKmem);
			expect(route).toMatchObject({ source: 'adr', id: 'SMPADR1' });
			const higher = { ...onTheAdr, altitude: '31000' };
			expect(await onThePage(higher, route)).toBe(true);
			expect(await departs(higher)).toBe('other');
		});

		it('for an ADR, once another route fits, so the rules try no ADR', async () => {
			const [adar] = adars;
			SAMPLE_ADARS.push({
				...adar,
				id: 'TST-HIGH',
				arrivals: ['KMEM'],
				lowerAltitude: 30000,
				upperAltitude: 99900
			});
			const route = await assigned(toKmem);
			const higher = { ...onTheAdr, altitude: '31000' };
			expect(await onThePage(higher, route)).toBe(true);
			expect(await departs(higher)).toBe('other');
		});

		it('for a route whose text has changed since it was assigned, which the record knows by id', async () => {
			const route = await assigned({});
			expect(route).toMatchObject({ source: 'adar', text: ASSIGNED });
			const [adar] = adars;
			SAMPLE_ADARS[0] = { ...adar, routeString: '..SMPAA..SMPAF.SMPAR1.' };
			const changed = { route: 'SMPAA SMPAF SMPAR1' };
			expect(await onThePage(changed, route)).toBe(false);
			expect(await departs(changed)).toBe('amended');
		});
	});

	it('is other for a flight that departs on more than the CDR it had filed', async () => {
		await run(0, { pilots: [pilot()] });
		await run(1, { pilots: [pilot({ route: 'SMPFA SMPFB' })] });
		await run(2, { pilots: [pilot({ route: 'SMPFA SMPFB SMPWW' }, 140)] });
		expect(await only()).toMatchObject({ assignedId: 'SMPINDO1', result: 'other' });
	});

	it('leaves a departed flight alone, and gives the same flight a new row on the ground', async () => {
		await run(0, { pilots: [pilot()] });
		await run(1, { pilots: [pilot({}, 140)] });
		const departed = await only();

		await run(8, { pilots: [pilot({}, 300)] });
		expect(await only()).toEqual(departed);

		await run(9, { pilots: [pilot()] });
		expect(await rows()).toEqual([
			departed,
			expect.objectContaining({ firstSeenAt: minute(9), departedAt: null })
		]);
	});

	describe('who covered it', () => {
		/** Coverage of a flight out of KIND, with these controllers online. */
		async function coverage(sky: Sky) {
			await run(0, { pilots: [pilot()] });
			await run(1, { pilots: [pilot({}, 140)], ...sky });
			const row = await only();
			expect(row.departedAt).toEqual(minute(1));
			return [row.coverage, row.coverageCallsign];
		}
		const center = controller('IND_81_CTR');

		it('is the cab when one is online', async () => {
			const online = [center, controller('IND_APP'), controller('IND_GND')];
			expect(await coverage({ online })).toEqual(['cab', 'IND_GND']);
		});

		it('is the TRACON with no cab online', async () => {
			const online = [center, controller('IND_APP'), controller('SDF_TWR')];
			expect(await coverage({ online })).toEqual(['tracon', 'IND_APP']);
		});

		it('is the center when it is the only one online', async () => {
			expect(await coverage({ online: [center] })).toEqual(['center', 'IND_81_CTR']);
		});

		it("is center for another airport's tower that also holds a center position", async () => {
			const at = (positionId: string, facilityId: string, defaultCallsign: string) => ({
				positionId,
				facilityId,
				defaultCallsign,
				isActive: true
			});
			const positions = [at('p1', 'SDF', 'SDF_TWR'), at('p2', 'ZID', 'IND_81_CTR')];
			const online = [controller('SDF_TWR', { positions })];
			expect(await coverage({ online })).toEqual(['center', 'SDF_TWR']);
		});

		it('is none with nobody online', async () => {
			expect(await coverage({ online: [] })).toEqual(['none', null]);
		});

		it('is none with only an observer, or someone inactive', async () => {
			const online = [
				controller('IND_TWR', { isObserver: true }),
				controller('IND_GND', { isActive: false })
			];
			expect(await coverage({ online })).toEqual(['none', null]);
		});

		it.each([
			['fails', () => new Response('down', { status: 500 })],
			[
				'is stale',
				() => Response.json({ updatedAt: minute(-2).toISOString(), controllers: [center] })
			]
		])('is unknown, never none, when the vNAS feed %s', async (_, vnas) => {
			expect(await coverage({ vnas })).toEqual(['unknown', null]);
			expect(error).toHaveBeenCalledTimes(1);
		});
	});

	it('is left once a prefile has been gone ten minutes, and not before', async () => {
		await run(0, { prefiles: [prefile()] });
		await run(5, { prefiles: [prefile()] });
		for (let at = 6; at < 16; at++) await run(at, {});
		expect(await only()).toMatchObject({ result: null, leftAt: null });
		// The row, when it was last seen, and that it went missing: not one a minute.
		expect(batch).toHaveBeenCalledTimes(3);

		await run(16, {});
		expect(await only()).toMatchObject({
			result: 'left',
			leftAt: minute(5),
			departedAt: null,
			coverage: null
		});
	});

	it('starts the ten minutes again for a flight that came back', async () => {
		await run(0, { prefiles: [prefile()] });
		await run(1, {});
		await run(9, { pilots: [pilot()] });
		expect(await only()).toMatchObject({ missingSinceAt: null, lastSeenAt: minute(9) });
		await run(10, {});
		await run(19, {});
		expect(await only()).toMatchObject({ leftAt: null });
		await run(20, {});
		expect(await only()).toMatchObject({ result: 'left', leftAt: minute(9) });
	});

	it('counts a flight still in the feed as there, though it is no longer listed', async () => {
		await run(0, { pilots: [pilot()] });
		for (const at of [1, 11, 21]) await run(at, { pilots: [pilot({ flight_rules: 'V' })] });
		expect(await only()).toMatchObject({ leftAt: null, lastSeenAt: minute(21) });
	});
});

describe('a minute that is skipped', () => {
	it.each([
		['fails', () => new Response('down', { status: 503 })],
		['is in another shape', () => Response.json({})]
	])('writes nothing when the VATSIM feed %s, and logs it', async (_, vatsim) => {
		await run(0, { pilots: [pilot()] });
		const before = await rows();

		await run(20, { vatsim });

		expect(await rows()).toEqual(before);
		expect(batch).toHaveBeenCalledTimes(1);
		expect(error).toHaveBeenCalledTimes(1);
		expect(error.mock.calls[0].join(' ')).toMatch(/departures.*VATSIM/s);
	});

	it("writes nothing when the routes can't be read, and logs it", async () => {
		env.ROUTES_SOURCE = 'cms';
		env.CMS_API_TOKEN = 'smp-invented-token';
		// The stand-in answers the CMS's addresses with facilities: no ADAR list.
		await run(0, { pilots: [pilot()] });

		expect(await rows()).toEqual([]);
		const logged = error.mock.calls.flat().map(String).join(' ');
		expect(logged).toMatch(/Scheduled job failed: departures.*ADAR/s);
		expect(logged).not.toContain('smp-invented-token');
	});

	it.each(['adrs', 'cdrs', 'fixes'])(
		"is skipped when the CMS's %s can't be read, which the page goes on without",
		async (down) => {
			env.ROUTES_SOURCE = 'cms';
			env.CMS_API_TOKEN = 'smp-invented-token';
			const answers: Record<string, object> = {
				adars: { adars: [] },
				'aircraft-classes': [],
				cdrs: { file: { uploadedAt: null }, cdrs: [] },
				'nav-criteria': { criteria: [] },
				adrs: { adrs: [] },
				fixes: { fixes: [] },
				airports: { airports: [] },
				airways: { airways: [] },
				'departure-procedures': { procedures: [] },
				'arrival-procedures': { procedures: [] }
			};
			const cms = (failing?: string) => (url: string) => {
				const read = (url.split('/').pop() ?? '').split('?')[0];
				if (read === failing) return new Response('down', { status: 503 });
				return read in answers ? Response.json(answers[read]) : undefined;
			};
			// A Worker that holds no copy from an earlier read.
			vi.resetModules();
			const { recordDepartures: job } = await import('../src/lib/server/record');

			await run(0, { cms: cms(down), job });
			const logged = error.mock.calls.flat().map(String).join(' ');
			expect(logged).toMatch(/Scheduled job failed: departures.*could not be read/s);

			error.mockClear();
			vi.resetModules();
			const again = await import('../src/lib/server/record');
			await run(1, { cms: cms(), job: again.recordDepartures });
			expect(error).not.toHaveBeenCalled();
		}
	);
});

describe('the demo Worker, for trying the job by hand', () => {
	/** One run of its handler, this many minutes in: the cron names what the demo's flights do. */
	const demo = (at: number, cron: string) =>
		demoWorker.scheduled({ cron, scheduledTime: minute(at).getTime() }, env);
	const demoRow = async (callsign: string) =>
		(await rows()).find((row) => row.callsign === callsign);

	beforeEach(() => {
		// As in wrangler.jsonc: the demo uses the sample routes all the same.
		env.ROUTES_SOURCE = 'cms';
		vi.stubGlobal('fetch', async () => Response.json(FACILITIES));
	});
	afterEach(() => vi.unstubAllGlobals());

	it('records the demo flights once, then how two of them departed', async () => {
		await demo(0, 'ground');
		const count = (await rows()).length;
		expect(count).toBeGreaterThan(2);
		await demo(1, 'ground');
		expect(batch).toHaveBeenCalledTimes(1);

		await demo(2, 'moving');

		expect(await rows()).toHaveLength(count);
		const covered = { departedAt: minute(2), coverage: 'cab', coverageCallsign: 'IND_TWR' };
		expect(await demoRow('DEMO1')).toMatchObject({ ...covered, result: 'amended' });
		expect(await demoRow('DEMO7')).toMatchObject({ ...covered, result: 'as-filed' });
		expect(error).not.toHaveBeenCalled();
	});

	it('writes nothing when its feed fails', async () => {
		await demo(0, 'failing');

		expect(await rows()).toEqual([]);
		expect(error).toHaveBeenCalledTimes(1);
	});
});
