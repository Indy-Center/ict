/** Which flight is which: the one place a flight is told from another. */

/**
 * A flight within its universe is its callsign and airports: a pilot who files for somewhere else
 * is another flight. It has one open row at most.
 */
export type FlightId = { callsign: string; departure: string; arrival: string };

/** A flight as one string: the open rows' key, and what a form names a flight by. */
export const rowKey = ({ callsign, departure, arrival }: FlightId) =>
	[callsign, departure, arrival].join('|');

/** An airport as a plan writes it, as a row keeps it. */
export const airportCode = (written: string) => written.trim().toUpperCase();

/** An airport as a person types it: three letters are an FAA code, so "IND" is KIND. */
export function icaoAirport(typed: string): string {
	const code = airportCode(typed);
	return /^[A-Z]{3}$/.test(code) ? `K${code}` : code;
}

/** The flight a filed plan is of, its airports as rows keep them. */
export const flightId = (
	callsign: string,
	plan: { departure: string; arrival: string }
): FlightId => ({
	callsign,
	departure: airportCode(plan.departure),
	arrival: airportCode(plan.arrival)
});
