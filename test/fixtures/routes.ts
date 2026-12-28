/*
 * Builders for the tests of the routing rules. All invented: the airports are KSMA and KSMB, fixes
 * start SMP, and no value is copied from the CMS. Each takes what a test wants different; a
 * default a test's outcome turns on is said in that test.
 */
import { toFlight, type Flight, type VatsimFlightPlan } from '../../src/lib/routing/flight';
import type { Fix } from '../../src/lib/routing/path';
import type { Adar, Adr, AircraftClass, Cdr } from '../../src/lib/routing/types';

/** A filed IFR plan, KSMA to KSMB at FL350, of a B738 that shows RNAV 1. */
export function plan(overrides: Partial<VatsimFlightPlan> = {}): VatsimFlightPlan {
	return {
		flight_rules: 'I',
		aircraft: 'B738/M-SDGIRW/LB1',
		aircraft_faa: 'B738/L',
		aircraft_short: 'B738',
		departure: 'KSMA',
		arrival: 'KSMB',
		altitude: '35000',
		route: 'SMPXX SMPYY',
		remarks: 'PBN/D1 /V/',
		...overrides
	};
}

/** The flight of `plan()`, read as the app reads one from the feed; its airline is TST. */
export function flight(overrides: Partial<VatsimFlightPlan> = {}, callsign = 'TST1'): Flight {
	const made = toFlight(callsign, plan(overrides));
	if (!('flight' in made)) throw new Error(made.problem);
	return made.flight;
}

/** An ADAR route, KSMA to KSMB, for any altitude, aircraft and equipment; it gives `SMP<id>`. */
export function adar(id: string, overrides: Partial<Adar> = {}): Adar {
	return {
		id,
		source: 'adar',
		routeString: `..SMP${id}..`,
		departures: ['KSMA'],
		arrivals: ['KSMB'],
		lowerAltitude: 0,
		upperAltitude: 99900,
		aircraftClasses: [],
		navRequirements: [],
		order: 1,
		event: null,
		...overrides
	};
}

/** A CDR from KSMA to KSMB by `SMPFA SMPFB`, with no coordination and basic navigation. */
export function cdr(code: string, overrides: Partial<Cdr> = {}): Cdr {
	return {
		code,
		departure: 'KSMA',
		arrival: 'KSMB',
		departureFix: 'SMPFA',
		routeString: 'KSMA SMPFA SMPFB KSMB',
		coordinationRequired: false,
		navEquipment: 1,
		...overrides
	};
}

/** One of an ADR's transition fixes, named in its route string unless another kind is given. */
export function transitionFix(
	fix: string,
	kind: Adr['transitionFixes'][number]['kind'] = 'explicit'
): Adr['transitionFixes'][number] {
	return { fix, kind, index: null, procedure: null };
}

/** One of an ADR's crossing lines, for any flight from KSMA: north to south, 1.5 degrees east. */
export function crossingLine(
	id: string,
	overrides: Partial<Adr['crossingLines'][number]> = {}
): Adr['crossingLines'][number] {
	return {
		id,
		transitionFix: 'SMPYY',
		distance: 200,
		lowerAltitude: 0,
		upperAltitude: 99900,
		airports: ['KSMA'],
		aircraftClasses: [],
		applicability: 'direct-or-adapted',
		prefersLine: false,
		routeList: null,
		points: [
			{ latitude: 1, longitude: 1.5 },
			{ latitude: -1, longitude: 1.5 }
		],
		...overrides
	};
}

/** A conventional ADR from KSMA that gives `SMPD1 SMPYY`, by the fix SMPYY; its order is 10. */
export function adr(id: string, overrides: Partial<Adr> = {}): Adr {
	return {
		id,
		airports: ['KSMA'],
		lowerAltitude: 0,
		upperAltitude: 99900,
		aircraftClasses: [],
		navRequirements: [],
		order: 10,
		autoRouteLimit: null,
		routeString: '.SMPD1.SMPYY..',
		silentRouteString: null,
		clearanceText: null,
		procedure: null,
		contentCriteria: [],
		transitionFixes: [transitionFix('SMPYY')],
		crossingLines: [],
		...overrides
	};
}

/** An aircraft class that covers nothing until it is given types or carriers. */
export function aircraftClass(code: string, overrides: Partial<AircraftClass> = {}): AircraftClass {
	return { code, label: '', types: [], carriers: [], ...overrides };
}

/** A fix as navigation data names one inside an airway or procedure. */
export function fixRef(fix: string, region = 'X1'): Pick<Fix, 'fix' | 'region'> {
	return { fix, region };
}

/** A waypoint near ZID at a position, for navigation data. */
export function fixAt(fix: string, latitude: number, longitude: number, region = 'X1'): Fix {
	return { ...fixRef(fix, region), kind: 'WAYPOINT', latitude, longitude, inArea: true };
}
