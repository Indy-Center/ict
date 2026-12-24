import { describe, expect, it } from 'vitest';
import {
	airlineOf,
	parseAltitude,
	toFlight,
	type VatsimFlightPlan
} from '../src/lib/routing/flight';
import { formatRoute, pickRoute } from '../src/lib/routing/pick';
import type { AircraftClass, Route } from '../src/lib/routing/types';

// All invented: fixes start SMP, ids are made up.
const now = new Date('2026-06-01T12:00:00Z');

function route(id: string, extra: Partial<Route> = {}): Route {
	return {
		id,
		source: 'adar',
		routeString: `..SMP${id}..`,
		departures: ['KIND'],
		arrivals: ['KORD'],
		lowerAltitude: 0,
		upperAltitude: 99900,
		aircraftClasses: [],
		navRequirements: [],
		order: 1,
		event: null,
		...extra
	};
}

const classes: AircraftClass[] = [
	{ code: 'JET', label: 'Jets', types: ['B738'], carriers: [] },
	{ code: 'AIR', label: '', types: [], carriers: ['SMP'] }
];

function plan(extra: Partial<VatsimFlightPlan> = {}): VatsimFlightPlan {
	return {
		flight_rules: 'I',
		aircraft: 'B738/M-SDGIRW/LB1',
		aircraft_faa: 'B738/L',
		aircraft_short: 'B738',
		departure: 'KIND',
		arrival: 'KORD',
		altitude: '35000',
		route: 'SMPXX SMPYY',
		remarks: 'PBN/A1C1D1 /V/',
		...extra
	};
}

function flight(callsign = 'TST123', extra: Partial<VatsimFlightPlan> = {}) {
	const made = toFlight(callsign, plan(extra));
	if (!('flight' in made)) throw new Error(made.problem);
	return made.flight;
}

const pick = (routes: Route[], f = flight()) => pickRoute(f, routes, classes, now);
const picked = (routes: Route[], f = flight()) => {
	const result = pick(routes, f);
	return result.route?.id ?? result;
};

describe('reading the flight', () => {
	it('takes the airline from a callsign with digits after three letters', () => {
		expect(airlineOf('SMP123')).toBe('SMP');
		expect(airlineOf('N123AB')).toBeNull();
	});

	it('reads altitude as feet, flight level or hundreds', () => {
		expect(parseAltitude('35000')).toBe(35000);
		expect(parseAltitude('FL350')).toBe(35000);
		expect(parseAltitude('350')).toBe(35000);
		expect(parseAltitude('')).toBeNull();
		expect(parseAltitude('VFR')).toBeNull();
	});

	it('skips VFR and plans with no altitude', () => {
		expect(toFlight('TST1', plan({ flight_rules: 'V' }))).toEqual({ problem: 'vfr' });
		expect(toFlight('TST1', plan({ altitude: '0' }))).toEqual({ problem: 'no-altitude' });
		expect(toFlight('TST1', plan({ arrival: '' }))).toEqual({ problem: 'no-airports' });
	});
});

describe('pickRoute', () => {
	it('ends in exactly one route: the lowest order', () => {
		expect(picked([route('B', { order: 2 }), route('A', { order: 1 })])).toBe('A');
	});

	it('breaks a tie on order with the lowest id', () => {
		expect(picked([route('B'), route('A')])).toBe('A');
	});

	it('needs the departure and the arrival', () => {
		expect(pick([route('A', { arrivals: ['KMDW'] })])).toEqual({ route: null, reason: 'airports' });
	});

	it('treats the altitude limits as inclusive', () => {
		expect(picked([route('A', { lowerAltitude: 35000, upperAltitude: 35000 })])).toBe('A');
		expect(pick([route('A', { upperAltitude: 34000 })])).toEqual({
			route: null,
			reason: 'altitude'
		});
	});

	it('matches a class on the aircraft type or the airline', () => {
		const jets = route('A', { aircraftClasses: ['JET'] });
		const airline = route('A', { aircraftClasses: ['AIR'] });
		expect(picked([jets])).toBe('A');
		expect(picked([airline], flight('SMP1', { aircraft_short: 'C172' }))).toBe('A');
		expect(pick([airline])).toEqual({ route: null, reason: 'aircraft' });
	});

	it("doesn't fit a class code it doesn't know", () => {
		expect(pick([route('A', { aircraftClasses: ['NONE'] })])).toEqual({
			route: null,
			reason: 'aircraft'
		});
	});

	it('drops a route whose RNAV the flight plan rules out', () => {
		const rnav = route('A', { navRequirements: [{ criteria: 'rnav-arrival', priority: 1 }] });
		const noRnav = flight('TST1', { remarks: 'PBN/C1 /V/' });
		expect(pick([rnav], noRnav)).toEqual({ route: null, reason: 'navigation' });
		expect(picked([rnav, route('B', { order: 5 })], noRnav)).toBe('B');
	});

	it('flags a route the controller should confirm RNAV for', () => {
		const rnav = route('A', { navRequirements: [{ criteria: 'rnav-arrival', priority: 1 }] });
		const gps = flight('TST1', { aircraft: 'B738/M-SDGW/LB1', remarks: '/V/' });
		expect(pick([rnav], gps)).toMatchObject({ route: { id: 'A' }, eligibility: 'ask' });
		expect(pick([rnav])).toMatchObject({ route: { id: 'A' }, eligibility: 'yes' });
	});

	it('prefers an event route in its window, and ignores one outside it', () => {
		const on = { name: 'On', start: '2026-06-01T10:00:00Z', end: '2026-06-01T14:00:00Z' };
		const over = { name: 'Over', start: '2026-05-01T10:00:00Z', end: '2026-05-01T14:00:00Z' };
		const plain = route('A', { order: 1 });
		expect(picked([plain, route('E', { order: null, event: on })])).toBe('E');
		expect(picked([plain, route('E', { order: null, event: over })])).toBe('A');
		expect(pick([route('E', { order: null, event: over })])).toEqual({
			route: null,
			reason: 'event'
		});
	});

	it('puts ADAR and manual routes ahead of RMT, whatever the order', () => {
		expect(picked([route('R', { source: 'rmt', order: 1 }), route('A', { order: 9 })])).toBe('A');
		expect(
			picked([route('R', { source: 'rmt', order: 1 }), route('M', { source: 'manual', order: 9 })])
		).toBe('M');
	});
});

describe('formatRoute', () => {
	it('turns the dotted form into what a controller types', () => {
		expect(formatRoute('..SMPAA..SMPAB.SMPAR1.')).toBe('SMPAA SMPAB SMPAR1');
		expect(formatRoute('.SMPDP3.SMPBA..SMPBB.')).toBe('SMPDP3 SMPBA SMPBB');
	});
});
