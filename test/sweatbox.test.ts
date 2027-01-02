import { beforeEach, describe, expect, it, vi } from 'vitest';
import { judge } from '../src/lib/routing/pbn';
import { database } from '../src/lib/server/db';
import { flights as flightRows, type NewFlight } from '../src/lib/server/db/schema';
import { controller, plan } from './fixtures/feed';
import { criterion } from './fixtures/routes';
import {
	ADR,
	CDR,
	COORDINATED_CDR,
	FILED,
	FLIGHT,
	GIVEN,
	START,
	confirmed,
	ground,
	member,
	routingServer,
	type Member
} from './fixtures/routing-server';
import { flight } from './local-d1';

describe('flights on a sweatbox', () => {
	const { env, sky, fetcher, sees, send, act, rows } = routingServer();

	type Sweatbox = keyof typeof sky.sweatboxes;
	/** Signs a member on to a sweatbox: they aren't on live, so only its feed has them. */
	const on = (universe: Sweatbox, cid: string, callsign: string, extra: object = {}): Member => {
		sky.sweatboxes[universe].push(controller(cid, callsign, extra));
		return { user: { cid }, roles: [], activeSession: null };
	};
	/** A flight an instructor filed there: the same plan as the pilot's on live. */
	const typed = (universe: Sweatbox, changes: Partial<NewFlight> = {}) => {
		const { aircraft, aircraft_faa, aircraft_short, altitude, remarks } = plan({ route: FILED });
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
	const nobodyFlying = () => void (sky.pilots = []);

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
		sky.pilots = [{ ...sky.pilots[0], callsign: 'LIVE1' }];
		await typed('sweatbox1', { callsign: 'BOX1' });
		await typed('sweatbox2', { callsign: 'BOX2' });
		for (const [callsign, kind] of [
			['IND_TWR', 'session'],
			['IND_APP', 'session'],
			['IND_83_CTR', 'all'],
			['IND_TMU', 'pick']
		]) {
			sky.sweatboxes = { sweatbox1: [], sweatbox2: [] };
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
		sky.pilots = [{ ...sky.pilots[0], callsign: 'LIVE1' }];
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
		env.DB = { prepare: down } as never;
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
			route: FILED
		};
		const NOT_INSTRUCTOR = {
			status: 403,
			data: { message: 'Only an instructor on a sweatbox can file flights.' }
		};
		const NOT_LISTED = { status: 403, data: { message: "That flight isn't on your list." } };
		const instructor = (universe: Sweatbox, cid: string, callsign: string) =>
			on(universe, cid, callsign, { role: 'Instructor' });
		/** Files what the form holds, but for these fields. */
		const fileAs = (who: Member, changes: Partial<typeof FORM> & Record<string, string> = {}) => {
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
			['RNAV 1', ['shown', 'shown', 'shown'], []],
			['RNAV 1 (assumed)', ['unsure', 'unsure', 'shown'], [{ facility: 'SMP', id: 'SMP-IN' }]],
			['General RNAV', ['ruled-out', 'ruled-out', 'shown'], []],
			['Conventional', ['ruled-out', 'ruled-out', 'ruled-out'], []]
		])('files %s as a plan that says so', async (navigation, states, assumed) => {
			const teacher = instructor('sweatbox1', '1000021', 'IND_TWR');
			// Remarks sent by anything but the form, which has none, are dropped.
			await fileAs(teacher, { navigation, remarks: 'PBN/D1 STUDENT TRAINING' });
			const [{ aircraft, aircraftFaa: aircraft_faa, remarks }] = await rows();
			// RNAV 1 on departure and on arrival, and any area navigation.
			const asked = ['rnav-departure', 'rnav-arrival', 'point-to-point'].map(criterion);
			const filed = { aircraft, aircraft_faa, remarks };
			expect(asked.map((criteria) => judge(filed, criteria).state)).toEqual(states);
			expect(remarks).not.toMatch(/STUDENT/);
			const { flights, valid } = await sees(teacher);
			expect([...flights, ...valid][0].assumedCriteria).toEqual(assumed);
		});

		it.each([
			['callsign', 'SMP12345678', 'Keep the callsign to 10 characters.'],
			['arrival', 'KORDX', 'Keep the arrival to 4 characters.'],
			['route', 'SMPAA '.repeat(200), 'Keep the route to 1000 characters.']
		])('refuses a %s that is too long', async (name, value, message) => {
			const teacher = instructor('sweatbox1', '1000021', 'IND_TWR');
			expect(await fileAs(teacher, { [name]: value })).toMatchObject({
				status: 400,
				data: { errors: { [name]: message } }
			});
			expect(await rows()).toEqual([]);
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
			expect(await fileAs(teacher, { callsign: 'box1', arrival: 'KSDF' })).toMatchObject(duplicate);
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
				sky.pilots = [{ callsign: 'BOX1', groundspeed: 0, flight_plan: plan({ route: FILED }) }];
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
