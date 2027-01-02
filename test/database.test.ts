// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { openFlights } from '$lib/server/choices';
import { database } from '$lib/server/db';
import { flights } from '$lib/server/db/schema';
import { recordDepartures } from '$lib/server/record';
import { sweatboxFeed } from '$lib/server/sweatbox';
import { fakeFetch } from './fixtures/feed';
import { flight, localD1 } from './local-d1';

const FIRST_SEEN = new Date('2026-12-27T14:00:00Z');

describe('the flights table', () => {
	it('is made by the migrations on an empty database, and keeps a flight', async () => {
		const db = database(localD1());
		await db.insert(flights).values(flight());

		const [row] = await db.select().from(flights);
		expect(row).toMatchObject({
			callsign: 'DEMO1',
			altitude: 'FL240',
			firstSeenAt: FIRST_SEEN,
			neededReroute: false,
			choiceKind: null,
			departedAt: null
		});
	});

	it('refuses a second open row for the same flight', async () => {
		const db = database(localD1());
		await db.insert(flights).values(flight());

		await expect(db.insert(flights).values(flight())).rejects.toThrow();
		expect(await db.select().from(flights)).toHaveLength(1);
	});

	it.each([{ departedAt: FIRST_SEEN }, { leftAt: FIRST_SEEN }])(
		'takes a new row for a flight whose last one closed: %o',
		async (closed) => {
			const db = database(localD1());
			await db.insert(flights).values(flight(closed));
			await db.insert(flights).values(flight());

			expect(await db.select().from(flights)).toHaveLength(2);
		}
	);

	it('keeps the same flight in each universe', async () => {
		const db = database(localD1());
		for (const universe of ['live', 'sweatbox1', 'sweatbox2'] as const) {
			await db.insert(flights).values(flight({ universe }));
		}

		expect(await db.select().from(flights)).toHaveLength(3);
	});
});

/** A feed with nobody on it, for the job: what VATSIM, vNAS and the CMS answer. */
const nobody = fakeFetch({
	vatsim: () => Response.json({ pilots: [], prefiles: [] }),
	vnas: () => Response.json({ updatedAt: FIRST_SEEN.toISOString(), controllers: [] }),
	cms: () => Response.json([])
});

describe('reading the open rows', () => {
	// SQLite reads every row the universe has kept when it picks another index.
	it.each<[string, (d1: D1Database) => Promise<unknown>]>([
		['for a page', (d1) => openFlights(database(d1), 'live')],
		['for a sweatbox', (d1) => sweatboxFeed(d1, 'sweatbox1')],
		[
			'for the record',
			(d1) => recordDepartures({ DB: d1 } as App.Platform['env'], FIRST_SEEN, { fetcher: nobody })
		]
	])('reads only those %s', async (_, read) => {
		const d1 = localD1();
		const prepare = vi.spyOn(d1, 'prepare');
		await read(d1);
		const queries = prepare.mock.calls
			.map(([query]) => query)
			.filter((query) => query.includes('"departed_at" is null'));

		expect(queries).toHaveLength(1);
		const { results } = await d1.prepare(`EXPLAIN QUERY PLAN ${queries[0]}`).all();
		expect(results.map((step) => (step as { detail: string }).detail)).toContain(
			'SEARCH flights USING INDEX flights_open (universe=?)'
		);
	});
});
