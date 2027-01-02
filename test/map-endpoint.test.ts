import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RouteMapData } from '../src/lib/routing/path';
import { ROUTING, airport, cms, fresh, logged, refused, served, session } from './fixtures/cms';
import { CMS_ENV } from './fixtures/feed';
import { adr, crossingLine } from './fixtures/routes';
import { now } from './fixtures/watch';

describe('reading the CMS', () => {
	const env = CMS_ENV;
	const TOKEN = env.CMS_API_TOKEN;
	afterEach(() => {
		vi.useRealTimers();
		vi.restoreAllMocks();
	});

	describe('fixes', () => {
		// Invented positions on one parallel, east of the airport.
		const at = (fix: string, longitude: number, region = 'X1') => ({
			fix,
			region,
			kind: 'WAYPOINT',
			latitude: 37,
			longitude
		});
		const near = [at('SMPAA', -86), at('SMPAB', -85)];
		const far = [at('SMPFA', -62), at('SMPAB', -61, 'X2')];
		const LOOKUP = 'fixes?ids=';
		const namesIn = (name: string) =>
			decodeURIComponent(name.slice(LOOKUP.length)).split(',').sort();
		/**
		 * The reads served as `bodies` has them, but for the fixes, by name by `byName`, and the
		 * routes, of which there are none: only what a map draws is asked for.
		 */
		const answering =
			(
				byName: (names: string[]) => Response,
				more: Record<string, unknown> = {}
			): ((name: string) => Response) =>
			(name) => {
				if (name.startsWith(LOOKUP)) return byName(namesIn(name));
				if (name === 'adars') return Response.json({ adars: [] });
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

		it('logs each fresh read', async () => {
			const log = lines();
			vi.useFakeTimers({ toFake: ['Date'] });
			vi.setSystemTime(now);
			const { asked, fetcher } = cms(answering(holding));
			const { navigation } = await fresh();
			await navigation(fetcher, env);
			await navigation(fetcher, env);

			const reads = () => asked.filter(({ url }) => url.endsWith('/airways'));
			expect(reads()).toHaveLength(1);
			expect(log()).toEqual(['Navigation data read: 0 fixes, 0 airways, 0 procedures, 0 ms']);

			vi.setSystemTime(now.getTime() + 61 * 60 * 1000);
			await navigation(fetcher, env);
			expect(reads()).toHaveLength(2);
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
			const inside = [at('SMPFB', -70), at('SMPFC', -75)];
			const airway = [near[0], near[1], inside[0], far[0], at('SMPFD', -50)];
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
			await map('SMPAA SMPAB');

			expect(names(await map('SMPDP1 SMPAA SMPV1 SMPFA'))).toEqual([
				['KSMC', 'SMPFC', 'SMPAB', 'SMPAA', 'SMPAB', 'SMPFB', 'SMPFA']
			]);
			// Neither the airway nor the procedure by its own name, nor the airway past its exit.
			expect(lookups(asked)).toEqual([
				['SMPAA', 'SMPAB'],
				['SMPFA', 'SMPFB', 'SMPFC']
			]);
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
			expect(routes[0].points.map(({ name }) => name)).toEqual(['KSMC']);
			expect(routes[0].missed).toEqual(['SMPAA', 'SMPFA']);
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
			const { asked, fetcher } = cms(answering(() => Response.json({ fixes: [...near, ...far] })));
			const { navigation } = await fresh();
			const { lookUpFixes } = await import('../src/lib/server/routes-api');
			const index = await navigation(fetcher, env);
			await lookUpFixes(fetcher, env, index, ['SMPFA', 'SMPNO']);
			await lookUpFixes(fetcher, env, index, ['SMPFA', 'SMPNO']);
			await lookUpFixes(fetcher, env, index, ['SMPQQ']);

			expect(lookups(asked)).toEqual([['SMPFA', 'SMPNO'], ['SMPQQ']]);
			// Those held already aren't added twice.
			expect(index.named.get('SMPAA')).toEqual([near[0]]);
			expect(index.named.get('SMPAB')).toEqual([near[1], far[1]]);
			expect(index.exact.size).toBe(4);
		});

		describe('an hourly read while the fixes cannot be asked for', () => {
			const HOUR_ON = 61 * 60 * 1000;
			const down = () => new Response('', { status: 500 });
			/** Fixes answered by `state.byName`, the clock wound on by `later`. */
			function hourly() {
				logged();
				vi.useFakeTimers({ toFake: ['Date'] });
				vi.setSystemTime(now);
				const state = { byName: holding as (names: string[]) => Response };
				const { fetcher } = cms(answering((wanted) => state.byName(wanted)));
				const later = () => vi.setSystemTime(Date.now() + HOUR_ON);
				return { state, fetcher, later };
			}
			async function reader() {
				await fresh();
				return await import('../src/lib/server/routes-api');
			}

			it('holds what the last answer gave, and says which names it has nothing for', async () => {
				const { state, fetcher, later } = hourly();
				const { navigation, lookUpFixes } = await reader();
				await lookUpFixes(fetcher, env, await navigation(fetcher, env), ['SMPFA']);
				state.byName = down;
				// Two reads on, with nobody asking in between.
				later();
				await navigation(fetcher, env);
				later();
				const index = await navigation(fetcher, env);
				const failed = await lookUpFixes(fetcher, env, index, ['SMPFA', 'SMPQQ']);
				expect(failed).toEqual(new Set(['SMPQQ']));
				expect(index.named.get('SMPFA')).toEqual([far[0]]);
			});

			it("doesn't bring back a fix a later answer no longer has", async () => {
				const { state, fetcher, later } = hourly();
				const { navigation, lookUpFixes } = await reader();
				await lookUpFixes(fetcher, env, await navigation(fetcher, env), ['SMPFA']);
				state.byName = () => Response.json({ fixes: [] });
				later();
				await lookUpFixes(fetcher, env, await navigation(fetcher, env), ['SMPFA']);
				state.byName = down;
				later();
				const index = await navigation(fetcher, env);
				await lookUpFixes(fetcher, env, index, ['SMPFA']);
				expect(index.named.has('SMPFA')).toBe(false);
			});

			it('draws a fix only a map asked for', async () => {
				const { state, fetcher, later } = hourly();
				const map = await mapper(fetcher);
				const drawn = [['KSMC', 'SMPFA']];
				expect(names(await map('SMPFA'))).toEqual(drawn);
				state.byName = down;
				later();
				expect(names(await map('SMPFA'))).toEqual(drawn);
			});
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
				at('SMPGA', -70),
				at('SMPGB', -69),
				at('SMPGC', -68),
				at('SMPXX', -67),
				at('SMPVB', -66)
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
				// Not the other transition's fixes. With none of SMPAR1's held yet, its stand-in too.
				expect(lookups(asked)).toEqual([
					['SMPAA', 'SMPAB', 'SMPAR', 'SMPFA', 'SMPGA', 'SMPGB', 'SMPVB', 'SMPXX', 'SMPXX1']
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
				await map('SMPAB');
				await map('SMPAA SMPAB SMPAR1');
				expect(lookups(asked)).toEqual([['SMPAB'], ['SMPAA', 'SMPGB']]);
			});

			it("asks for no stand-in when a fix of the procedure's name is held", async () => {
				const { asked, fetcher } = cms(answering(all, more));
				const map = await mapper(fetcher);
				await map('SMPAB');
				await map('SMPAB4');
				expect(lookups(asked)).toEqual([['SMPAB'], ['SMPAB4']]);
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
				expect([...index.named.keys()]).toEqual([]);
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
		async function ask(query: string, fetcher: typeof fetch, who: object = session) {
			vi.resetModules();
			const { GET } = await import('../src/routes/routing/map/+server');
			const url = new URL(`https://tools.flyindycenter.com/routing/map?${query}`);
			return GET({ url, fetch: fetcher, locals: { session: who }, platform: { env } } as never);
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

		it("says whose each crossing line is, where two centers' ADRs and lines share ids", async () => {
			const adrs = ['ZXX', 'ZYY'].map((artcc) =>
				adr('SMPADR1', { artcc, airports: ['KSMC'], crossingLines: [crossingLine('SMPLN1')] })
			);
			const { fetcher } = cms((name) => (name === 'adrs' ? Response.json({ adrs }) : served(name)));
			const staff = { roles: ['training:admin'] };
			const response = await ask('from=KSMC&to=KSMD&route=SMPAA', fetcher, staff);
			const { lines } = (await response.json()) as RouteMapData;
			expect(lines.map((line) => [line.artcc, line.adr, line.id])).toEqual([
				['ZXX', 'SMPADR1', 'SMPLN1'],
				['ZYY', 'SMPADR1', 'SMPLN1']
			]);
		});

		it('says nothing can be drawn when the navigation read fails', async () => {
			logged();
			const { fetcher } = cms((name) =>
				name === 'airways' ? new Response('', { status: 500 }) : served(name)
			);
			const response = await ask('from=KSMC&to=KSMD&route=SMPAA', fetcher);
			expect(await response.json()).toMatchObject({ available: false });
		});

		it('draws the routes that name no fix while every fix lookup fails', async () => {
			logged();
			const airports = [airport, { ...airport, code: 'KSMD', longitude: -60 }];
			const { fetcher } = cms((name) => {
				if (name.startsWith('fixes?')) return new Response('', { status: 500 });
				return name === 'airports' ? Response.json({ airports }) : served(name);
			});
			const response = await ask('from=KSMC&to=KSMD&route=DCT&route=', fetcher);
			const { available, routes } = (await response.json()) as RouteMapData;
			expect(available).toBe(true);
			expect(routes.map(({ points }) => points.map(({ name }) => name))).toEqual([
				['KSMC', 'KSMD'],
				['KSMC', 'KSMD']
			]);
		});
	});
});
