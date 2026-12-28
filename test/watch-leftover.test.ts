import { describe, expect, it, vi } from 'vitest';
import { database } from '../src/lib/server/db';
import { flights } from '../src/lib/server/db/schema';
import { recordDepartures } from '../src/lib/server/record';
import { runScheduled } from '../src/lib/server/scheduled';
import { watch } from '../src/lib/server/watch';
import { controller, plan } from './fixtures/feed';
import { callsigns, now, positions, vnasFeed } from './fixtures/watch';
import { flight, localD1 } from './local-d1';

describe('watch', () => {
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
});
