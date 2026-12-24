import type { NavFlightPlan } from './pbn';

/** The parts of a VATSIM feed `flight_plan` the lookup reads. */
export type VatsimFlightPlan = NavFlightPlan & {
	flight_rules: string;
	aircraft_short: string;
	departure: string;
	arrival: string;
	altitude: string;
	route: string;
};

/** A filed IFR flight, as the lookup matches it against routes. */
export type Flight = {
	callsign: string;
	departure: string;
	arrival: string;
	/** Requested altitude in feet. */
	altitude: number;
	/** ICAO type, such as `B738`. */
	aircraftType: string;
	/** ICAO airline designator from the callsign, or null for a registration like `N123AB`. */
	airline: string | null;
	/** The route as filed, for comparison. */
	filedRoute: string;
	plan: NavFlightPlan;
};

/** Why a flight plan can't be looked up. */
export type FlightProblem = 'vfr' | 'no-altitude' | 'no-airports';

/** `DAL123` gives `DAL`; `N123AB` gives null. */
export function airlineOf(callsign: string): string | null {
	return /^([A-Z]{3})\d/.exec(callsign.toUpperCase())?.[1] ?? null;
}

/**
 * Feet from the feed's altitude, which pilots fill in: `35000`, `FL350` or `350` (hundreds of
 * feet) all give 35000. Null when there's no number.
 */
export function parseAltitude(value: string | null | undefined): number | null {
	const text = (value ?? '').trim().toUpperCase();
	const match = /^(FL|A)?(\d+)$/.exec(text);
	if (!match) return null;
	const number = Number(match[2]);
	if (number === 0) return null;
	return match[1] || number < 1000 ? number * 100 : number;
}

/** `FL350` at and above 18,000 feet, `11,000 ft` below. */
export function formatAltitude(feet: number): string {
	return feet >= 18000
		? `FL${String(Math.round(feet / 100)).padStart(3, '0')}`
		: `${feet.toLocaleString('en-US')} ft`;
}

/** The type alone: `B738/M-SDG/C` or `H/B77W/L` give `B738` and `B77W`. */
function typeOf(plan: VatsimFlightPlan): string {
	if (plan.aircraft_short) return plan.aircraft_short.toUpperCase();
	const parts = plan.aircraft.toUpperCase().split(/[/-]/);
	return (parts[0].length === 1 ? parts[1] : parts[0]) ?? '';
}

export function toFlight(
	callsign: string,
	plan: VatsimFlightPlan
): { flight: Flight } | { problem: FlightProblem } {
	if (plan.flight_rules.toUpperCase() === 'V') return { problem: 'vfr' };
	const departure = plan.departure.trim().toUpperCase();
	const arrival = plan.arrival.trim().toUpperCase();
	if (!departure || !arrival) return { problem: 'no-airports' };
	const altitude = parseAltitude(plan.altitude);
	if (altitude === null) return { problem: 'no-altitude' };
	return {
		flight: {
			callsign: callsign.toUpperCase(),
			departure,
			arrival,
			altitude,
			aircraftType: typeOf(plan),
			airline: airlineOf(callsign),
			filedRoute: plan.route.trim(),
			plan
		}
	};
}
