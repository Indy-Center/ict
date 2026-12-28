import { asc } from 'drizzle-orm';
import { parseAltitude } from '$lib/routing/flight';
import { icaoAirport, type FlightId } from '$lib/routing/identity';
import type { Universe } from '$lib/routing/listed';
import { spaced } from '$lib/routing/route-text';
import { NAVIGATIONS, type Navigation } from '$lib/routing/wording';
import { database } from './db';
import { flights, type FlightRow } from './db/schema';
import { openIn, openRowOf } from './open-rows';
import type { FeedIndex } from './vatsim';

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
		.where(openIn(universe))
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
};

/** The most characters the form takes in a field: `SweatboxFlights.svelte` stops typing there. */
const LONGEST = { callsign: 10, departure: 4, arrival: 4, altitude: 7, route: 1000 } as const;

/** The form's fields that must be filled, as a refusal names them. */
const REQUIRED = {
	callsign: 'callsign',
	aircraftType: 'aircraft type',
	departure: 'departure',
	arrival: 'arrival',
	altitude: 'altitude',
	navigation: 'navigation',
	route: 'route'
};

/**
 * The flight an instructor's form names, checked; or what to say beside each field that won't do.
 * `field` gives a field as typed, trimmed. `watched` are the departure airports on their lists.
 */
export function readTypedFlight(
	field: (name: string) => string,
	watched: ReadonlySet<string>
): { typed: TypedFlight } | { errors: Record<string, string> } {
	const navigation = NAVIGATIONS.find((name) => name === field('navigation'));

	const errors: Record<string, string> = {};
	for (const [name, words] of Object.entries(REQUIRED)) {
		if (!field(name)) errors[name] = `Enter the ${words}.`;
	}
	if (!navigation) errors.navigation = `Enter the ${REQUIRED.navigation}.`;
	for (const [name, most] of Object.entries(LONGEST)) {
		if (field(name).length > most) {
			errors[name] = `Keep the ${REQUIRED[name as keyof typeof LONGEST]} to ${most} characters.`;
		}
	}
	if (field('altitude') && parseAltitude(field('altitude')) === null) {
		errors.altitude = 'Enter an altitude in feet or as a flight level.';
	}
	// An ICAO type code and nothing else (the user, 2026-12-28): two to four letters and digits.
	// A hyphen in it ran into the plan's equipment, so "PA-28R" read as carrying RNAV's `R`.
	const aircraftType = field('aircraftType').toUpperCase();
	if (aircraftType && !/^[A-Z0-9]{2,4}$/.test(aircraftType)) {
		errors.aircraftType = 'Enter the ICAO type code: up to 4 letters and digits, such as B738.';
	}
	// As typed when their lists watch that: a field with no ICAO code is watched by its FAA one.
	const asTyped = field('departure').toUpperCase();
	const departure = watched.has(asTyped) ? asTyped : icaoAirport(asTyped);
	// One filed from anywhere else is on no list of theirs: they could never see or delete it,
	// and its callsign would be taken until the clean-up (the user, 2026-12-27).
	if (departure && !watched.has(departure)) {
		errors.departure = `${departure} isn't a departure airport on your lists.`;
	}
	if (!navigation || Object.keys(errors).length > 0) return { errors };

	return {
		typed: {
			callsign: field('callsign').toUpperCase(),
			aircraftType,
			departure,
			arrival: icaoAirport(field('arrival')),
			altitude: field('altitude'),
			navigation,
			route: spaced(field('route'))
		}
	};
}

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
	const { callsign, departure, arrival, altitude, aircraftType, route } = typed;
	// The plan's remarks are the filled PBN/ alone: the form has no Remarks (the user, 2026-12-28).
	const { equipment, suffix, pbn } = FILED_AS[typed.navigation];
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
			remarks: pbn,
			firstSeenAt: now,
			lastSeenAt: now
		})
		.onConflictDoNothing()
		.returning({ id: flights.id });
	return saved.length > 0;
}

/**
 * Puts a sweatbox flight on this route, as a pilot's plan reads once it is amended: nothing else
 * ever changes what one filed. The first route it had is kept.
 */
export async function amendFlight(
	d1: D1Database,
	universe: Sweatbox,
	flight: FlightId,
	route: string
): Promise<void> {
	await database(d1).update(flights).set({ lastRoute: route }).where(openRowOf(universe, flight));
}

/** Deletes these flights' open rows, all at once. One that has none by now is passed over. */
export async function deleteFlights(
	d1: D1Database,
	universe: Sweatbox,
	named: FlightId[]
): Promise<void> {
	const db = database(d1);
	const [first, ...rest] = named.map((flight) =>
		db.delete(flights).where(openRowOf(universe, flight))
	);
	if (first) await db.batch([first, ...rest]);
}
