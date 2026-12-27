import { and, asc, eq, isNull } from 'drizzle-orm';
import { database } from './db';
import { flights } from './db/schema';
import type { FeedIndex } from './vatsim';
import type { Universe } from './vnas';

/**
 * A sweatbox's flights: its open rows, in the shape VATSIM's feed gives the live network's, so all
 * that follows is the same code. Each is IFR, connected and parked. None without a database; throws
 * when it can't be read, as the feed does.
 */
export async function sweatboxFeed(
	d1: D1Database | undefined,
	universe: Exclude<Universe, 'live'>
): Promise<FeedIndex> {
	if (!d1) return new Map();
	const rows = await database(d1)
		.select()
		.from(flights)
		.where(and(eq(flights.universe, universe), isNull(flights.departedAt), isNull(flights.leftAt)))
		// Should two have one callsign, the one filed last is the flight, as a pilot has one plan.
		.orderBy(asc(flights.id));
	return new Map(
		rows.map((row) => {
			const plan = {
				flight_rules: 'I',
				aircraft: row.aircraft,
				aircraft_faa: row.aircraftFaa,
				aircraft_short: row.aircraftShort,
				departure: row.departure,
				arrival: row.arrival,
				altitude: row.altitude,
				route: row.lastRoute,
				remarks: row.remarks
			};
			return [row.callsign, { callsign: row.callsign, plan, groundspeed: 0 }];
		})
	);
}
