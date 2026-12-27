// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { database } from '$lib/server/db';
import { flights, type NewFlight } from '$lib/server/db/schema';
import { localD1 } from './local-d1';

const FIRST_SEEN = new Date('2026-12-27T14:00:00Z');

const flight = (changes: Partial<NewFlight> = {}): NewFlight => ({
	universe: 'live',
	callsign: 'DEMO1',
	departure: 'KIND',
	arrival: 'KCVG',
	origin: 'feed',
	firstRoute: 'SMPXX1 SMPAA',
	lastRoute: 'SMPXX1 SMPAA',
	aircraft: 'B738/M-SDGR/L',
	aircraftFaa: 'B738/L',
	aircraftShort: 'B738',
	altitude: 'FL240',
	remarks: 'PBN/D1',
	firstSeenAt: FIRST_SEEN,
	lastSeenAt: FIRST_SEEN,
	...changes
});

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
