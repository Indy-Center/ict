// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { openFlights } from '$lib/server/choices';
import { database } from '$lib/server/db';
import { flights } from '$lib/server/db/schema';
import { recordDepartures } from '$lib/server/record';
import { sweatboxFeed } from '$lib/server/sweatbox';
import { fakeFetch } from './fixtures/feed';
import { flight, localD1, migrateFrom } from './local-d1';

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

	it('gives every flight recorded before it had a center ZID, and changes nothing else', async () => {
		const d1 = localD1({ before: '0004' });
		const columns =
			'universe, callsign, departure, arrival, origin, first_route, last_route, aircraft, aircraft_faa, aircraft_short, altitude, remarks, departed_at, first_seen_at, last_seen_at';
		const add = (universe: string, callsign: string, departedAt: number | null) =>
			d1
				.prepare(
					`INSERT INTO flights (${columns}) VALUES (?, ?, 'KIND', 'KCVG', 'feed', '', '', '', '', '', '', '', ?, 1, 2)`
				)
				.bind(universe, callsign, departedAt)
				.run();
		await add('live', 'DEMO1', null);
		await add('live', 'DEMO2', 2);
		await add('sweatbox1', 'DEMO3', null);
		const { results: before } = await d1.prepare('SELECT * FROM flights').all();
		expect(before[0]).not.toHaveProperty('center');

		await migrateFrom(d1, '0004');

		const { results: after } = await d1.prepare('SELECT * FROM flights').all();
		// The migrations after it run too: what they add is empty.
		expect(after).toEqual(
			before.map((row) => ({ ...row, center: 'ZID', assigned_criteria: null }))
		);
		// One made after it has the center it is given, or none.
		await database(d1)
			.insert(flights)
			.values(flight({ callsign: 'DEMO4' }));
		const [made] = (await database(d1).select().from(flights)).slice(-1);
		expect(made).toMatchObject({ callsign: 'DEMO4', center: null });
	});

	it('adds the assigned criteria empty, and changes nothing else of a flight recorded before', async () => {
		const d1 = localD1({ before: '0005' });
		await d1
			.prepare(
				`INSERT INTO flights (universe, callsign, departure, arrival, center, origin, first_route, last_route, aircraft, aircraft_faa, aircraft_short, altitude, remarks, nav_departure, nav_arrival, nav_point_to_point, first_seen_at, last_seen_at) VALUES ('live', 'DEMO1', 'KIND', 'KCVG', 'ZID', 'feed', '', '', '', '', '', '', '', 'unsure', 'ruled-out', 'shown', 1, 2)`
			)
			.run();
		const { results: before } = await d1.prepare('SELECT * FROM flights').all();
		expect(before).toHaveLength(1);
		expect(before[0]).not.toHaveProperty('assigned_criteria');

		await migrateFrom(d1, '0005');

		const { results: after } = await d1.prepare('SELECT * FROM flights').all();
		expect(after).toEqual(before.map((row) => ({ ...row, assigned_criteria: null })));
		const [row] = await database(d1).select().from(flights);
		expect(row).toMatchObject({ navDeparture: 'unsure', assignedCriteria: null });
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
