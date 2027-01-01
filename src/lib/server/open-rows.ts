import { and, eq, isNull } from 'drizzle-orm';
import type { FlightId } from '$lib/routing/identity';
import type { Universe } from '$lib/routing/listed';
import { flights } from './db/schema';

/*
 * Which rows of `flights` are open, for a query's `where`: the one place it's said. A row is open
 * from when its flight is first seen until it departs or goes.
 */

export const isOpen = () => and(isNull(flights.departedAt), isNull(flights.leftAt));

/** A universe's open rows. */
export const openIn = (universe: Universe) => and(eq(flights.universe, universe), isOpen());

/** A flight's open row: it has one at most. */
export const openRowOf = (universe: Universe, { callsign, departure, arrival }: FlightId) =>
	and(
		eq(flights.universe, universe),
		eq(flights.callsign, callsign),
		eq(flights.departure, departure),
		eq(flights.arrival, arrival),
		isOpen()
	);
