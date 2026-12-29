import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { demoWatch } from '../src/lib/server/demo';
import { controller } from './fixtures/feed';
import { feed, nothing, now, positions, vnasFeed } from './fixtures/watch';

describe('watch', () => {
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
					observer: false,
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
			expect(scope).toMatchObject({ observer: true });
		});

		it('never holds an instructor to observing', async () => {
			const seat = on('IND_APP', { isObserver: true, role: 'Instructor' });
			const { scope } = await seen({ sweatbox1: [seat, tower] });
			expect(scope).toMatchObject({ instructor: true, observer: false });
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

		describe("with a lesson's simulated controllers, which carry the member's CID", () => {
			const sim = (callsign: string) =>
				controller(CID, callsign, {
					vatsimData: {
						cid: CID,
						callsign,
						controllerInfo: 'Automated connection created by ATCTrainer'
					}
				});
			const sims = [sim('IND_GND'), sim('IND_TWR')];

			it.each(['Instructor', 'Controller'])('is on their own, the highest, as %s', async (role) => {
				const { scope } = await seen({ sweatbox1: [...sims, on('IND_APP', { role })] });
				expect(scope).toMatchObject({
					kind: 'session',
					universe: 'sweatbox1',
					instructor: role === 'Instructor',
					level: 'tracon',
					callsigns: ['IND_APP']
				});
			});

			it('counts them as staffed below, as anyone else there is', async () => {
				const { scope } = await seen({ sweatbox1: [...sims, on('IND_APP')] });
				expect(scope).toMatchObject({ staffed: ['KIND'] });
			});

			it('is on the highest position signed on with their CID, a simulated one too', async () => {
				const lesson = [...sims, sim('IND_83_CTR'), on('IND_APP', { role: 'Instructor' })];
				expect((await seen({ sweatbox1: lesson })).scope).toMatchObject({
					kind: 'all',
					universe: 'sweatbox1',
					instructor: true,
					staffed: ['KIND']
				});
			});

			it('is their own login between two of one level, whichever the feed lists first', async () => {
				const lesson = [
					sim('IND_E_APP'),
					on('IND_W_APP', { role: 'Instructor' }),
					sim('IND_F_APP')
				];
				expect((await seen({ sweatbox1: lesson })).scope).toMatchObject({
					instructor: true,
					callsigns: ['IND_W_APP']
				});
			});

			it('is on the highest simulated one, and no instructor, with no login of their own', async () => {
				expect((await seen({ sweatbox1: sims })).scope).toMatchObject({
					kind: 'session',
					instructor: false,
					observer: false,
					level: 'cab',
					airports: ['KIND']
				});
			});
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
});
