/*
 * Builders for the tests of the routing rules. All invented: the airports are KSMA and KSMB, fixes
 * start SMP, and no value is copied from the CMS. Each takes what a test wants different; a
 * default a test's outcome turns on is said in that test.
 */
import { toFlight, type Flight, type VatsimFlightPlan } from '../../src/lib/routing/flight';
import type { Fix } from '../../src/lib/routing/path';
import type { NavCriteria } from '../../src/lib/routing/pbn';
import type {
	Adar,
	Adr,
	AircraftClass,
	Cdr,
	ClassCriterion,
	IerrCriterion
} from '../../src/lib/routing/types';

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

/** A record's list naming these of `aircraftClass`'s, all included. */
export const classed = (...ids: string[]): ClassCriterion[] =>
	ids.map((id) => ({ facility: 'ZYY', id, isExcluded: false }));

/** The same, all excluded. */
export const excluding = (...ids: string[]): ClassCriterion[] =>
	classed(...ids).map((named) => ({ ...named, isExcluded: true }));

/** A criteria of ZYY's: RNAV 1 in a phase or, with none, any area navigation. */
const navCriteria = (
	id: string,
	icaoCommNavList: string[],
	routeNavPhase?: string
): NavCriteria => ({
	facility: 'ZYY',
	id,
	defined: true,
	group: null,
	icaoCommNavList,
	corequisiteIcaoCommNavList: [],
	icaoSurvList: null,
	navQualification: routeNavPhase
		? {
				conjunction: 'AND',
				data: [{ routeNavMethod: '', routeNavClass: 'RNV', routeNavPhase, routeNavLevel: 1 }]
			}
		: null,
	advancedNavCapabilityList: []
});

/** The criteria the records here name. */
export const NAV_CRITERIA: NavCriteria[] = [
	navCriteria('rnav-departure', ['R'], 'D'),
	navCriteria('rnav-arrival', ['R'], 'A'),
	navCriteria('point-to-point', ['G', 'I', 'R', 'X'])
];

/** A record's need of one of `NAV_CRITERIA`. */
export const needs = (id: string, routePriority: number | null = 1): IerrCriterion => ({
	facility: 'ZYY',
	id,
	routePriority
});

/** That criteria itself, as a candidate carries it. */
export function criterion(id: string): NavCriteria {
	const found = NAV_CRITERIA.find((known) => known.id === id);
	if (!found) throw new Error(`No criteria ${id}`);
	return found;
}

/** An ADAR route, KSMA to KSMB, for any altitude, aircraft and equipment; it gives `SMP<id>`. */
export function adar(id: string, overrides: Partial<Adar> = {}): Adar {
	return {
		artcc: 'ZYY',
		id,
		source: 'adar',
		routeString: `..SMP${id}..`,
		silentRouteString: null,
		clearanceSupportAlphas: null,
		departures: ['KSMA'],
		arrivals: ['KSMB'],
		lowerAltitude: 0,
		upperAltitude: 99900,
		autoRouteLimit: null,
		classCriteria: [],
		ierrCriteria: [],
		departureContentCriteria: [],
		destinationContentCriteria: [],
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
		classCriteria: [],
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
		artcc: 'ZYY',
		id,
		airports: ['KSMA'],
		lowerAltitude: 0,
		upperAltitude: 99900,
		classCriteria: [],
		ierrCriteria: [],
		order: 10,
		autoRouteLimit: null,
		routeString: '.SMPD1.SMPYY..',
		silentRouteString: null,
		clearanceSupportAlphas: null,
		procedure: null,
		contentCriteria: [],
		transitionFixes: [transitionFix('SMPYY')],
		crossingLines: [],
		...overrides
	};
}

/** An aircraft class with no filter until it is given types or carriers. */
export function aircraftClass(id: string, overrides: Partial<AircraftClass> = {}): AircraftClass {
	return {
		facility: 'ZYY',
		id,
		label: '',
		defined: true,
		aircraftTypes: null,
		carrierIds: null,
		engineTypes: null,
		performance: null,
		...overrides
	};
}

/** A fix as navigation data names one inside an airway or procedure. */
export function fixRef(fix: string, region = 'X1'): Pick<Fix, 'fix' | 'region'> {
	return { fix, region };
}

/** A waypoint at a position, for navigation data. */
export function fixAt(fix: string, latitude: number, longitude: number, region = 'X1'): Fix {
	return { ...fixRef(fix, region), kind: 'WAYPOINT', latitude, longitude };
}
