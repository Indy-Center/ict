import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RouteMapData } from '../src/lib/routing/path';
import { database } from '../src/lib/server/db';
import { flights } from '../src/lib/server/db/schema';
import { CMS_ENV, controller, servedAirport } from './fixtures/feed';
import { adar as adarFor } from './fixtures/routes';
import { adrCms, now, servedAdr, vnasFeed } from './fixtures/watch';
import { flight, localD1 } from './local-d1';

describe('watch', () => {
	describe('the far fixes a flight names', () => {
		// Invented positions, east of the airport: two near fixes an ADAR names, and the far rest.
		const at = (fix: string, longitude: number, latitude = 37) => ({
			fix,
			region: 'X1',
			kind: 'WAYPOINT',
			latitude,
			longitude
		});
		const near = [at('SMPQX', -86), at('SMPQY', -85)];
		// For an airport no flight here leaves: its fixes are asked for as the navigation data is read.
		const adar = { routeString: '..SMPQX..SMPQY..', departures: ['KSMX'] };
		// SMPQN is far to the north: a route through it goes round the line.
		const far = [at('SMPQF', -70), at('SMPQG', -69), at('SMPQN', -80, 50)];
		const ref = (fix: string) => ({ fix, region: 'X1' });
		const nav = {
			airports: { airports: [servedAirport('IND')] },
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
					classCriteria: [],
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
		// Near ones no route names, on the same two positions.
		const unnamed = [at('SMPQK', -86), at('SMPQL', -85)];
		const holding: Lookup = (names) =>
			Response.json({
				fixes: [...near, ...unnamed, ...far].filter(({ fix }) => names.includes(fix))
			});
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
		async function worker(
			plans: object[],
			first: Lookup,
			{ adrs = [adr], adars = [] as object[] } = {}
		) {
			const cms = adrCms(adrs, plans, [], nav);
			const lookups: string[][] = [];
			const state: { answer: Lookup; every?: Lookup } = { answer: first };
			let sent = () => {};
			/** Settles once a lookup has been sent. */
			const lookupSent = new Promise<void>((resolve) => (sent = resolve));
			const fetcher = (async (url: string, init?: RequestInit) => {
				if (url.endsWith('/adars')) return Response.json({ adars: [adar, ...adars] });
				const asked = /\/fixes\?ids=(.*)$/.exec(url);
				if (!asked) return cms(url, init);
				const names = decodeURIComponent(asked[1]).split(',').sort();
				if (state.every) return state.every(names, init);
				// Until then the navigation data's own lookup, of what the routes name, is answered.
				if (names.includes('SMPHA')) return holding(names);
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
				/** Every lookup from now on, the navigation data's own included. */
				answerEvery: (next: Lookup) => void (state.every = next),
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
			// SMPQX is held already: an ADAR names it.
			expect(lookups).toEqual([['SMPQF', 'SMPQG']]);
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
			expect(lookups[0]).toEqual(['SMPQN']);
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

		it.each([
			['one the routes name', 'SMPQY', -85.5],
			['one only a flight named', 'SMPQF', -80]
		])(
			'keeps a fix through an hourly read that cannot ask for it again: %s',
			async (_, fix, crossed) => {
				vi.useFakeTimers({ toFake: ['Date'] });
				vi.setSystemTime(now);
				const line = { ...adr.crossingLines[0] };
				line.points = [
					{ latitude: 38, longitude: crossed },
					{ latitude: 36, longitude: crossed }
				];
				const { poll, record, answerEvery, DB } = await worker(
					[{ route: `SMPQX ${fix}` }],
					holding,
					{ adrs: [{ ...adr, crossingLines: [line] }] }
				);
				const text = `SMPHA SMPHB ${fix}`;
				const rerouted = {
					attention: ['TST1'],
					flights: [{ settlement: { issue: 'reroute', route: { text } } }]
				};
				const row = [{ settlementReason: 'reroute', assignedRoute: text }];
				expect(await poll()).toMatchObject(rerouted);
				await record();
				expect(await database(DB).select().from(flights)).toMatchObject(row);

				answerEvery(down);
				for (const minutes of [61, 122]) {
					const later = after(minutes * 60);
					vi.setSystemTime(later);
					expect(await poll(later)).toMatchObject(rerouted);
					await record(later);
					expect(await database(DB).select().from(flights)).toMatchObject(row);
				}
			}
		);

		// An ADAR that fits KIND to KMEM, so ADRs aren't tried: they're only among the other routes.
		const fitting = adarFor('SMPFIT', {
			departures: ['KIND'],
			arrivals: ['KMEM'],
			routeString: '..SMPQX..SMPQY..'
		});
		const between = {
			...adr,
			crossingLines: [
				{
					...adr.crossingLines[0],
					points: [
						{ latitude: 38, longitude: -85.5 },
						{ latitude: 36, longitude: -85.5 }
					]
				}
			]
		};

		it('offers an ADR by its line to a flight an ADAR fits', async () => {
			const { poll } = await worker([{ route: 'SMPQK SMPQL' }], holding, {
				adrs: [between],
				adars: [fitting]
			});
			const { flights: listed } = await poll();
			expect(listed).toMatchObject([
				{
					settlement: { route: { id: 'SMPFIT' } },
					others: [{ label: 'SMPADR50 · line DL903', text: 'SMPHA SMPHB SMPQL' }]
				}
			]);
		});

		it("holds back no flight ADRs aren't tried for while its lookup fails", async () => {
			const { poll, lookups } = await worker([{ route: 'SMPQK SMPQL' }], down, {
				adrs: [between],
				adars: [fitting]
			});
			expect(await poll()).toMatchObject({ attention: ['TST1'] });
			expect(lookups).toEqual([['SMPQK', 'SMPQL']]);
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
});
