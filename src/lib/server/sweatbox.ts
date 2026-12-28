import { and, asc, eq, isNull } from 'drizzle-orm';
import type { Navigation } from '$lib/routing/wording';
import { database } from './db';
import { flights, type FlightRow } from './db/schema';
import type { FeedIndex } from './vatsim';
import type { Universe } from './vnas';

type Sweatbox = Exclude<Universe, 'live'>;

/**
 * A sweatbox's flights: its open rows, in the shape VATSIM's feed gives the live network's, so all
 * that follows is the same code. Each is IFR, connected and parked. None without a database; throws
 * when it can't be read, as the feed does.
 */
export async function sweatboxFeed(
	d1: D1Database | undefined,
	universe: Sweatbox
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

/** What an instructor types, each field already checked. */
export type TypedFlight = Pick<FlightRow, 'callsign' | 'departure' | 'arrival' | 'altitude'> & {
	aircraftType: string;
	navigation: Navigation;
	route: string;
	remarks: string;
};

/** The equipment, FAA suffix and PBN/ codes `judge` reads as each navigation. */
const FILED_AS: Record<Navigation, { equipment: string; suffix: string; pbn: string }> = {
	'RNAV 1': { equipment: 'SDGIRW', suffix: 'L', pbn: 'PBN/A1B1C1D1' },
	// R with no PBN/: the plan doesn't say.
	'RNAV 1 (assumed)': { equipment: 'SDGIRW', suffix: 'L', pbn: '' },
	// Area navigation, and codes that stop at RNAV 2.
	'Point-to-point': { equipment: 'SDGIRW', suffix: 'L', pbn: 'PBN/A1B1C1' },
	Conventional: { equipment: 'SDF', suffix: 'A', pbn: '' }
};

/**
 * Files a flight on a sweatbox, for `cid`. False, with nothing saved, when the same flight was
 * filed there in the meantime.
 */
export async function fileFlight(
	d1: D1Database,
	universe: Sweatbox,
	typed: TypedFlight,
	cid: string,
	now: Date
): Promise<boolean> {
	const { callsign, departure, arrival, altitude, aircraftType, route, remarks } = typed;
	const { equipment, suffix, pbn } = FILED_AS[typed.navigation];
	// Only a plan's first PBN/ is read, so the instructor's own takes the place of the filled one.
	const filled = /(^|\s)PBN\/\S/i.test(remarks) ? '' : pbn;
	const saved = await database(d1)
		.insert(flights)
		.values({
			universe,
			callsign,
			departure,
			arrival,
			origin: 'typed',
			filedByCid: cid,
			firstRoute: route,
			lastRoute: route,
			aircraft: `${aircraftType}-${equipment}/LB1`,
			aircraftFaa: `${aircraftType}/${suffix}`,
			aircraftShort: aircraftType,
			altitude,
			remarks: [filled, remarks].filter(Boolean).join(' '),
			firstSeenAt: now,
			lastSeenAt: now
		})
		.onConflictDoNothing()
		.returning({ id: flights.id });
	return saved.length > 0;
}

type Named = Pick<FlightRow, 'callsign' | 'departure' | 'arrival'>;

/**
 * Puts a sweatbox flight on this route, as a pilot's plan reads once it is amended: nothing else
 * ever changes what one filed. The first route it had is kept.
 */
export async function amendFlight(
	d1: D1Database,
	universe: Sweatbox,
	{ callsign, departure, arrival }: Named,
	route: string
): Promise<void> {
	await database(d1)
		.update(flights)
		.set({ lastRoute: route })
		.where(
			and(
				eq(flights.universe, universe),
				eq(flights.callsign, callsign),
				eq(flights.departure, departure),
				eq(flights.arrival, arrival),
				isNull(flights.departedAt),
				isNull(flights.leftAt)
			)
		);
}

/** Deletes these flights' open rows, all at once. One that has none by now is passed over. */
export async function deleteFlights(
	d1: D1Database,
	universe: Sweatbox,
	named: Named[]
): Promise<void> {
	const db = database(d1);
	const [first, ...rest] = named.map(({ callsign, departure, arrival }) =>
		db
			.delete(flights)
			.where(
				and(
					eq(flights.universe, universe),
					eq(flights.callsign, callsign),
					eq(flights.departure, departure),
					eq(flights.arrival, arrival),
					isNull(flights.departedAt),
					isNull(flights.leftAt)
				)
			)
	);
	if (first) await db.batch([first, ...rest]);
}
