import type { Handle } from '@sveltejs/kit';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RouteMapData } from '../src/lib/routing/path';
import { signInUrl } from '../src/lib/server/gate';
import { ROUTING, airport, cms, fresh, logged, refused, served, session } from './fixtures/cms';
import { CMS_ENV, controller } from './fixtures/feed';
import { adrCms, now } from './fixtures/watch';

describe('reading the CMS', () => {
	const env = CMS_ENV;
	const TOKEN = env.CMS_API_TOKEN;
	afterEach(() => {
		vi.useRealTimers();
		vi.restoreAllMocks();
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
			const { asked, fetcher } = cms(answering(() => Response.json({ fixes: [...near, ...far] })));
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
