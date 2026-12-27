import { and, eq, gte, sql } from 'drizzle-orm';
import { database } from './db';
import { flights } from './db/schema';
import type { FeedFlight } from './vatsim';

/** Nothing is held back once the flight was last seen connected longer ago than this. */
const HELD_FOR = 24 * 60 * 60 * 1000;

const NONE: ReadonlySet<string> = new Set();
const at = (airport: string) => airport.trim().toUpperCase();

/**
 * The callsigns, among these live flights at these airports, of the prefiles left over from a
 * flight already flown (ict 0015): the shared record saw the same callsign, airports and route
 * connected in the last 24 hours, and the prefile hasn't been updated since. Its route is the one
 * the flight had first or last: a plan amended before departure can leave the first one behind.
 *
 * Only a prefile is ever one, and only when the feed says when it was updated. Throws when the
 * record can't be read.
 */
export async function leftoverPrefiles(
	d1: D1Database,
	entries: Iterable<FeedFlight>,
	airports: Set<string>,
	now: Date
): Promise<ReadonlySet<string>> {
	const prefiles = [...entries].flatMap(({ callsign, plan, groundspeed, lastUpdated }) => {
		if (!plan || groundspeed !== null || !airports.has(at(plan.departure))) return [];
		const updated = Date.parse(lastUpdated ?? '');
		return Number.isNaN(updated) ? [] : [{ callsign, plan, updated }];
	});
	if (prefiles.length === 0) return NONE;

	// One parameter for all the callsigns: D1 binds 100 at most.
	const callsigns = JSON.stringify(prefiles.map(({ callsign }) => callsign));
	const flown = await database(d1)
		.select({
			callsign: flights.callsign,
			departure: flights.departure,
			arrival: flights.arrival,
			firstRoute: flights.firstRoute,
			lastRoute: flights.lastRoute,
			lastConnectedAt: flights.lastConnectedAt
		})
		.from(flights)
		.where(
			and(
				eq(flights.universe, 'live'),
				sql`${flights.callsign} in (select value from json_each(${callsigns}))`,
				gte(flights.lastConnectedAt, new Date(now.getTime() - HELD_FOR))
			)
		);

	const leftover = prefiles.filter(({ callsign, plan, updated }) =>
		flown.some(
			(row) =>
				row.callsign === callsign &&
				row.departure === at(plan.departure) &&
				row.arrival === at(plan.arrival) &&
				[row.firstRoute, row.lastRoute].includes(plan.route.trim()) &&
				row.lastConnectedAt !== null &&
				updated < row.lastConnectedAt.getTime()
		)
	);
	return new Set(leftover.map(({ callsign }) => callsign));
}
