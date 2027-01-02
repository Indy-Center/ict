import { afterEach, describe, expect, it, vi } from 'vitest';
import { database } from '../src/lib/server/db';
import { flights as flightRows } from '../src/lib/server/db/schema';
import { controller, pilot, plan } from './fixtures/feed';
import {
	ADR,
	CDR,
	COORDINATED_CDR,
	FILED,
	FLIGHT,
	GIVEN,
	START,
	approach,
	confirmed,
	elsewhere,
	ground,
	member,
	routingServer
} from './fixtures/routing-server';
import { flight } from './local-d1';

describe("controllers' choices, shared", () => {
	/** Two ADRs alike but for the procedure, for a flight to KMEM. */
	const TIED = 'SMPXX SMPGF SMPYY';
	const ALTERNATIVE = {
		artcc: 'ZID',
		source: 'adr',
		id: 'SMPADR5',
		route: 'SMPDP9 SMPGE SMPGF SMPYY'
	};

	const { env, sky, fetcher, file, view, sees, act, rows } = routingServer();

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
				center: 'ZID',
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
		const fields = { artcc: applies.artcc ?? '', source, id, route };
		// The rules' own route for the flight: nothing to confirm.
		expect(await act('assign', ground, fields, filed)).toBeUndefined();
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

		sky.pilots = [{ ...sky.pilots[0], callsign: 'TST2' }];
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

		it('names the criteria assumed for the route assigned, not for the one the rules give', async () => {
			const gps = (route: string) => {
				const flight_plan = plan({ route, aircraft: 'B738/M-SDGW/LB1', remarks: '/V/' });
				sky.pilots = [{ ...sky.pilots[0], flight_plan }];
			};
			const assumed = async () => {
				const { flights, valid } = await sees(ground);
				return [...flights, ...valid].map((f) => f.assumedCriteria.map(({ id }) => id));
			};
			gps(FILED);
			expect(await assumed()).toEqual([['SMP-IN']]);
			await act('assign', ground, { ...ADR, ...confirmed });
			expect(await assumed()).toEqual([['SMP-OUT']]);
			gps(ADR.route);
			expect(await assumed()).toEqual([['SMP-OUT']]);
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

		it('can be one with no fix in it, recorded as DIRECT, and amended once it departs direct', async () => {
			const { SAMPLE_ADARS } = await import('../src/lib/server/sample-routes');
			const direct = {
				id: 'TST-DIRECT',
				routeString: null,
				silentRouteString: '..KORD..',
				clearanceSupportAlphas: 'DIRECT',
				classCriteria: [],
				ierrCriteria: [],
				order: 9
			};
			SAMPLE_ADARS.push({ ...SAMPLE_ADARS[0], ...direct });
			const named = { artcc: 'ZID', source: 'adar', id: direct.id, route: '' };
			expect(await act('assign', ground, { ...named, ...confirmed })).toBeUndefined();
			const [given] = (await sees(approach)).flights;
			expect(given.settlement.route).toMatchObject({ id: direct.id, text: '' });
			// The row gives it, so it isn't among the others.
			expect(given.others.map(({ id }) => id)).not.toContain(direct.id);
			expect(await rows()).toMatchObject([{ choiceRoute: 'DIRECT', assignedRoute: GIVEN }]);

			file('DCT');
			expect((await sees(approach)).valid[0].settlement).toMatchObject({
				reason: 'assigned',
				filed: { id: direct.id }
			});

			const { recordDepartures } = await import('../src/lib/server/record');
			sky.pilots = [pilot('TST1', { route: 'DCT' }, 140)];
			vi.setSystemTime(Date.now() + 20_000);
			await recordDepartures(env as never, new Date(), { fetcher, feedKey: 'departs direct' });
			expect(await rows()).toMatchObject([{ departedRoute: 'DCT', result: 'amended' }]);
		});

		it('says an altitude to request is still to do', async () => {
			const turboprop = { aircraft: 'DH8D/M-SDGR/L', aircraft_short: 'DH8D' };
			sky.pilots[0].flight_plan = { ...plan({ route: FILED }), ...turboprop };
			const named = { artcc: 'ZID', source: 'rmt', id: 'SAMPLE-IND-ORD-3' };
			const low = { ...named, route: 'SMPAE SMPAD' };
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
		const OBSERVING = {
			status: 403,
			data: { message: "You're observing this position, so you can't change its flights." }
		};
		const observer = member('1000006', 'IND_GND', { isObserver: true, isActive: false });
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
			'refuses %s from a member observing the position, whose list has the flight',
			async (name) => {
				expect((await sees(observer)).flights).toHaveLength(1);
				expect(await act(name, observer, { ...ADR, ...confirmed })).toMatchObject(OBSERVING);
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
			["another center's route of the same id", 'assign', { ...ADR, artcc: 'ZYY' }],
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
				const entry = { callsign: 'TST1', plan: plan({ route: FILED }), groundspeed: 0 };
				const open = await openFlights(database(env.DB), universe);
				const lists = settleDepartures([entry], new Set(['KIND']), routing, START, new Set(), open);
				return lists.valid.map((f) => f.settlement.reason);
			};
			expect(await reasons('sweatbox1')).toEqual(['kept-filed']);
			expect(await reasons('live')).toEqual([]);
			expect(await reasons('sweatbox2')).toEqual([]);
		});
	});

	it('still lists the flights, with no choices, when the database fails', async () => {
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		await act('keep', ground, confirmed);
		env.DB = {
			prepare: () => {
				throw new Error('down');
			}
		} as never;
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

		it("is not written by an observer's page", async () => {
			await recorded();
			await sees(member('1000006', 'IND_GND', { isObserver: true, isActive: false }));
			expect(await rows()).toMatchObject([{ listedAt: null }]);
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
			sky.online = [controller('1000005', 'IND_TWR')];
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
			sky.pilots = Array.from({ length: 95 }, (_, i) => ({
				...sky.pilots[0],
				callsign: `TST${i}`
			}));
			for (const { callsign } of sky.pilots) await recorded({ callsign });
			await sees(ground);
			expect((await rows()).filter(({ listedAt }) => listedAt === null)).toEqual([]);
		});
	});
});
