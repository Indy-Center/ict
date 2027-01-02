import type { NavData } from '$lib/routing/path';
import type { NavCriteria } from '$lib/routing/pbn';
import type {
	Adar,
	Adr,
	AircraftClass,
	Cdr,
	ClassCriterion,
	IerrCriterion
} from '$lib/routing/types';
import type { ServedAirport } from './routes-api';

/*
 * Invented routes, CDRs and ADRs, served when the app isn't reading the CMS. Every fix,
 * procedure, id, CDR code and class here is made up (fixes start SMP, procedures end in a
 * digit) and none comes from real ADAR, ADR or FAA data: never fly them. The page says they're
 * samples.
 */

/** A class of the sample center's, as a route names it: included unless it says excluded. */
const classed = (id: string, isExcluded = false): ClassCriterion => ({
	facility: 'ZID',
	id,
	isExcluded
});

/** One of `SAMPLE_NAV_CRITERIA`, as a sample route names it. */
const needs = (id: string, routePriority = 1): IerrCriterion => ({
	facility: 'SMP',
	id,
	routePriority
});

/** A criteria of SMP's, an invented facility: these letters and, with a phase, RNAV 1 in it. */
const sampleCriteria = (
	id: string,
	icaoCommNavList: string[],
	routeNavPhase?: 'D' | 'A'
): NavCriteria => ({
	facility: 'SMP',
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

export const SAMPLE_NAV_CRITERIA: NavCriteria[] = [
	sampleCriteria('SMP-OUT', ['R'], 'D'),
	sampleCriteria('SMP-IN', ['R'], 'A'),
	sampleCriteria('SMP-AREA', ['G', 'I', 'R', 'X'])
];

export const SAMPLE_CDR_FILE = { uploadedAt: '2026-01-01T00:00:00Z' };

export const SAMPLE_CDRS: Cdr[] = [
	{
		code: 'SMPINDO1',
		departure: 'KIND',
		arrival: 'KORD',
		departureFix: 'SMPFA',
		routeString: 'KIND SMPFA SMPFB KORD',
		coordinationRequired: false,
		navEquipment: 1
	},
	{
		code: 'SMPINDO2',
		departure: 'KIND',
		arrival: 'KORD',
		departureFix: 'SMPFC',
		routeString: 'KIND SMPFC SMPFD KORD',
		coordinationRequired: true,
		navEquipment: 1
	},
	{
		// Filed, it has no route to go back to: no route serves this pair.
		code: 'SMPINMC2',
		departure: 'KIND',
		arrival: 'KMCO',
		departureFix: 'SMPFI',
		routeString: 'KIND SMPFI SMPFJ KMCO',
		coordinationRequired: false,
		navEquipment: 1
	},
	{
		// No route serves this pair, so there's nothing to amend to instead.
		code: 'SMPINMC1',
		departure: 'KIND',
		arrival: 'KMCO',
		departureFix: 'SMPFE',
		routeString: 'KIND SMPFE SMPFF KMCO',
		coordinationRequired: true,
		navEquipment: 1
	},
	{
		code: 'SMPCMJF1',
		departure: 'KCMH',
		arrival: 'KJFK',
		departureFix: 'SMPFG',
		routeString: 'KCMH SMPFG SMPFH KJFK',
		coordinationRequired: false,
		navEquipment: 2
	}
];

/** From KIND, at any altitude, for any aircraft and through one fix, but for what's given. */
function sampleAdr(
	id: string,
	order: number,
	fix: string,
	extra: Partial<Adr>,
	kind: Adr['transitionFixes'][number]['kind'] = 'explicit'
): Adr {
	return {
		artcc: 'ZID',
		id,
		airports: ['KIND'],
		lowerAltitude: 0,
		upperAltitude: 99900,
		classCriteria: [],
		ierrCriteria: [],
		order,
		autoRouteLimit: null,
		routeString: null,
		silentRouteString: null,
		clearanceSupportAlphas: null,
		procedure: null,
		contentCriteria: [],
		transitionFixes: [{ fix, kind, index: null, procedure: null }],
		crossingLines: [],
		...extra
	};
}

/** Tried for a pair no sample route serves, such as KIND to KMEM. */
export const SAMPLE_ADRS: Adr[] = [
	// One fix, by an RNAV procedure and by conventional fixes.
	sampleAdr('SMPADR1', 1, 'SMPGA', {
		routeString: '.SMPDP7.SMPGA..',
		procedure: 'SMPDP7',
		ierrCriteria: [needs('SMP-OUT')]
	}),
	sampleAdr('SMPADR2', 2, 'SMPGA', { routeString: '..SMPGB..SMPGA..' }),
	// The transition fix goes after the route string.
	sampleAdr('SMPADR3', 3, 'SMPGD', { routeString: '..SMPGC..' }, 'append'),
	// Alike but for the procedure, as for two runway configurations.
	sampleAdr('SMPADR4', 4, 'SMPGF', {
		routeString: '.SMPDP8.SMPGE..SMPGF..',
		procedure: 'SMPDP8'
	}),
	sampleAdr('SMPADR5', 4, 'SMPGF', {
		routeString: '.SMPDP9.SMPGE..SMPGF..',
		procedure: 'SMPDP9'
	}),
	// Silent: ERAM's own track, through a fix-radial-distance point.
	sampleAdr('SMPADR6', 5, 'SMPGH', { silentRouteString: '..SMPGH045012..SMPGH..' }),
	// Parked: no flight's altitude is in the band.
	sampleAdr('SMPADR7', 6, 'SMPGI', { routeString: '..SMPGJ..SMPGI..', upperAltitude: 1 }),
	// Alone on its fix and RNAV only: a plan without RNAV 1 rules out every match.
	sampleAdr('SMPADR8', 7, 'SMPGK', {
		routeString: '.SMPDP4.SMPGK..',
		procedure: 'SMPDP4',
		ierrCriteria: [needs('SMP-OUT')]
	}),
	// Matched by its crossing line: no sample flight files its fix, and one crosses the line.
	sampleAdr('SMPADR9', 8, 'SMPGM', {
		routeString: '..SMPGL..SMPGM..',
		crossingLines: [
			{
				id: 'DL901',
				transitionFix: 'SMPGM',
				distance: 150,
				lowerAltitude: 0,
				upperAltitude: 99900,
				airports: ['KIND'],
				classCriteria: [],
				applicability: 'direct-or-adapted',
				prefersLine: false,
				routeList: null,
				// Across the leg from SMPCC to SMPCD in the sample navigation data.
				points: [
					{ latitude: 37.5, longitude: -85.4 },
					{ latitude: 37.2, longitude: -84.5 }
				]
			}
		]
	})
];

/** A class of the sample center's, with these filters alone. */
const sampleClass = (id: string, label: string, filters: Partial<AircraftClass>) => ({
	facility: 'ZID',
	id,
	label,
	defined: true,
	aircraftTypes: null,
	carrierIds: null,
	engineTypes: null,
	performance: null,
	...filters
});

export const SAMPLE_CLASSES: AircraftClass[] = [
	sampleClass('SMPJET', 'Jets (sample)', {
		aircraftTypes: ['A320', 'A321', 'B737', 'B738', 'B739', 'CRJ9', 'E175']
	}),
	sampleClass('SMPPROP', 'Props (sample)', { aircraftTypes: ['C172', 'BE58', 'DH8D'] }),
	sampleClass('SMPAIR', '', { carrierIds: ['DAL', 'SWA'] }),
	// Named by a route and defined nowhere, so the route can't be evaluated.
	sampleClass('SMPLOST', '', { defined: false })
];

/** At any altitude, for any aircraft and equipment, first in order, but for what's given. */
function sampleAdar(
	id: string,
	routeString: string | null,
	departures: string[],
	arrivals: string[],
	extra: Partial<Adar> = {}
): Adar {
	return {
		artcc: 'ZID',
		id,
		source: 'adar',
		routeString,
		silentRouteString: null,
		clearanceSupportAlphas: null,
		departures,
		arrivals,
		lowerAltitude: 0,
		upperAltitude: 99900,
		autoRouteLimit: null,
		classCriteria: [],
		ierrCriteria: [],
		departureContentCriteria: [],
		destinationContentCriteria: [],
		order: 1,
		event: null,
		...extra
	};
}

const CHICAGO = ['KORD', 'KMDW'];
const COLUMBUS = ['KCMH', 'KLCK'];

export const SAMPLE_ADARS: Adar[] = [
	sampleAdar('SAMPLE-IND-ORD-1', '..SMPAA..SMPAB.SMPAR1.', ['KIND'], CHICAGO, {
		classCriteria: [classed('SMPJET')],
		ierrCriteria: [needs('SMP-IN')]
	}),
	sampleAdar('SAMPLE-IND-ORD-2', '..SMPAA..SMPAC..SMPAD.SMPAC2.', ['KIND'], CHICAGO, {
		order: 2
	}),
	sampleAdar('SAMPLE-IND-ORD-3', '..SMPAE..SMPAD..', ['KIND'], ['KORD'], {
		source: 'rmt',
		upperAltitude: 17000,
		classCriteria: [classed('SMPPROP')]
	}),
	// For any aircraft but a prop, which is given SAMPLE-IND-ORD-2 instead.
	sampleAdar('SAMPLE-IND-MDW-1', '..SMPAA..SMPAD..', ['KIND'], ['KMDW'], {
		classCriteria: [classed('SMPPROP', true)]
	}),
	sampleAdar('SAMPLE-CMH-JFK-1', '.SMPDP3.SMPBA..SMPBB..SMPBC.SMPBR4.', COLUMBUS, ['KJFK'], {
		ierrCriteria: [needs('SMP-OUT'), needs('SMP-IN')]
	}),
	sampleAdar('SAMPLE-CMH-JFK-2', '..SMPBD..SMPBE..SMPBC..', COLUMBUS, ['KJFK'], {
		classCriteria: [classed('SMPAIR')],
		order: 2
	}),
	sampleAdar('SAMPLE-CMH-JFK-3', '..SMPBF..SMPBG..SMPBC..', COLUMBUS, ['KJFK'], { order: 3 }),
	sampleAdar('SAMPLE-CMH-JFK-EVENT', '..SMPBH..SMPBC..', ['KCMH'], ['KJFK'], {
		source: 'manual',
		order: null,
		// Over, so it's listed and never picked: shows that event times are checked.
		event: { name: 'Sample event', start: '2026-01-10T18:00:00Z', end: '2026-01-10T23:00:00Z' }
	}),
	sampleAdar('SAMPLE-SDF-ATL-HIGH', '..SMPCA.SMPCB..SMPCR5.', ['KSDF'], ['KATL'], {
		lowerAltitude: 24000,
		ierrCriteria: [needs('SMP-AREA', 2)]
	}),
	sampleAdar('SAMPLE-SDF-ATL-LOW', '..SMPCC..SMPCD..', ['KSDF'], ['KATL'], {
		upperAltitude: 23000
	}),
	// The pair's only route, and it needs RNAV 1. It names two criteria: a plan with G and no R shows
	// the first and leaves the second to be assumed.
	sampleAdar('SAMPLE-SDF-MIA-1', '.SMPDP6.SMPCE..SMPCF..', ['KSDF'], ['KMIA'], {
		ierrCriteria: [needs('SMP-AREA', 2), needs('SMP-OUT')]
	}),
	// One no flight is ever given, for a class that isn't defined, and the route every flight of the
	// pair is settled from instead.
	sampleAdar('SAMPLE-SDF-ORD-1', '..SMPCE..SMPAD..', ['KSDF'], ['KORD'], {
		classCriteria: [classed('SMPLOST')]
	}),
	sampleAdar('SAMPLE-SDF-ORD-3', '..SMPCC..SMPAD..', ['KSDF'], ['KORD'], { order: 3 }),
	// Silent, each its pair's only route: with clearance text to give, with DIRECT alone, and with
	// none, so never given.
	sampleAdar('SAMPLE-CMH-IND-1', null, ['KCMH'], ['KIND'], {
		silentRouteString: '..SMPHC..KIND..',
		clearanceSupportAlphas: 'SMPHA SMPHB SMPHC DIRECT'
	}),
	sampleAdar('SAMPLE-SDF-IND-1', null, ['KSDF'], ['KIND'], {
		silentRouteString: '..KIND..',
		clearanceSupportAlphas: 'DIRECT'
	}),
	sampleAdar('SAMPLE-SDF-CMH-1', null, ['KSDF'], ['KCMH'], {
		silentRouteString: '..SMPHD..'
	}),
	// Two silent ones behind an ordinary one, so both are other routes a flight could be given.
	sampleAdar('SAMPLE-CMH-SDF-1', '..SMPHA..SMPHC..', ['KCMH'], ['KSDF']),
	sampleAdar('SAMPLE-CMH-SDF-2', null, ['KCMH'], ['KSDF'], {
		silentRouteString: '..SMPHB..',
		clearanceSupportAlphas: 'SMPHB DIRECT',
		order: 2
	}),
	sampleAdar('SAMPLE-CMH-SDF-3', null, ['KCMH'], ['KSDF'], {
		silentRouteString: '..KSDF..',
		clearanceSupportAlphas: 'DIRECT',
		order: 3
	}),
	// The second center's only one, which makes it one with routes loaded. It names an airport of the
	// third's too, which still has none.
	sampleAdar('SAMPLE-YYA-ORD-1', '..SMPAE..SMPAD..', ['KYYA', 'KXXA'], ['KORD'], { artcc: 'ZYY' })
];

/**
 * Invented positions for the route map: places for some of the sample fixes, one departure
 * procedure and one arrival. The latitudes and longitudes are made up, like the fixes.
 */
const place = (fix: string, latitude: number, longitude: number) => ({
	fix,
	region: 'X1',
	kind: 'WAYPOINT',
	latitude,
	longitude
});
const ref = (fix: string) => ({ fix, region: 'X1' });

/**
 * Real codes, as the sample routes use, at made-up positions and under made-up names. An owning
 * center is given only to those departures are watched at.
 */
const airport = (
	code: string,
	letter: string,
	latitude: number,
	longitude: number,
	artcc: string | null = null
): ServedAirport => ({
	code,
	faa: code.slice(1),
	icao: code,
	name: `Sample Field ${letter}`,
	latitude,
	longitude,
	artcc
});
export const SAMPLE_AIRPORTS: ServedAirport[] = [
	airport('KIND', 'A', 38.4, -86.3, 'ZID'),
	airport('KORD', 'B', 39.6, -84.4),
	airport('KMDW', 'C', 39.4, -84.2),
	airport('KMCO', 'D', 35.4, -84.1),
	airport('KCMH', 'E', 40.1, -83.4, 'ZID'),
	airport('KLCK', 'F', 39.9, -83.3, 'ZID'),
	airport('KJFK', 'G', 40.9, -78.2),
	airport('KSDF', 'H', 38.3, -85.6, 'ZID'),
	airport('KATL', 'I', 35.9, -84.9),
	airport('KMIA', 'J', 35.2, -84.3),
	// The demo's second center, ZYY (`demo.ts`): it and its airports are all made up.
	airport('KYYA', 'K', 43.2, -90.1, 'ZYY'),
	airport('KYYB', 'L', 43.6, -90.4, 'ZYY'),
	airport('KYYC', 'O', 43.9, -89.6, 'ZYY'),
	airport('PYYD', 'M', 44.1, -91.2, 'ZYY'),
	// No ICAO code.
	{ ...airport('KY1Y', 'N', 43.1, -90.8, 'ZYY'), code: 'Y1Y', icao: null },
	// Its third, ZXX, made up too: no sample route is its own, so it has none loaded.
	airport('KXXA', 'P', 44.3, -88.9, 'ZXX')
];

export const SAMPLE_NAV: NavData = {
	fixes: [
		place('SMPXX', 38.6, -85.2),
		place('SMPYY', 37.2, -84.1),
		// Far from every sample airport, so a route through it leaves the map's view.
		place('SMPWW', 44, -97),
		// The KIND to KORD routes and CDRs, each its own way, so one picked on the map looks different.
		place('SMPAA', 38.8, -85.9),
		place('SMPAB', 39.3, -85.3),
		place('SMPAC', 38.7, -85.2),
		place('SMPAD', 39.2, -84.7),
		// The arrival's own, on the way to KORD.
		place('SMPAG', 39.6, -85),
		place('SMPAH', 40, -85.4),
		place('SMPAR', 39.4, -84.7),
		// What SMPDP7 and the others of that name the data lacks are named for.
		place('SMPDP', 37.9, -86),
		place('SMPFA', 39.1, -86.2),
		place('SMPFB', 39.6, -85.4),
		place('SMPFC', 38.3, -85.4),
		place('SMPFD', 38.8, -84.4),
		place('SMPDA', 38.1, -85.9),
		place('SMPDB', 37.7, -85.8),
		place('SMPCE', 36.9, -85.3),
		place('SMPCF', 36.1, -84.6),
		place('SMPCC', 37.9, -85.1),
		place('SMPCD', 36.8, -84.7),
		place('SMPGL', 37.9, -85.7),
		place('SMPGM', 37.3, -85.2),
		place('SMPBF', 40.3, -82.2),
		place('SMPBG', 40.6, -80.9),
		place('SMPBC', 40.8, -79.4),
		// The KCMH to KIND and KCMH to KSDF routes'.
		place('SMPHA', 39.8, -84.1),
		place('SMPHB', 39.3, -84.9),
		place('SMPHC', 38.8, -85.7)
	],
	airports: SAMPLE_AIRPORTS,
	airways: [],
	procedures: [
		{
			id: 'SMPDP6',
			rnav: true,
			commonRoute: [ref('SMPDA'), ref('SMPDB')],
			airports: [],
			transitions: []
		}
	],
	arrivals: [
		{
			id: 'SMPAR1',
			rnav: true,
			airports: ['KORD', 'KMDW'],
			commonRoute: [ref('SMPAG'), ref('SMPAR')],
			transitions: [
				{ id: 'SMPAB', fixes: [ref('SMPAB'), ref('SMPAG')] },
				{ id: 'SMPAH', fixes: [ref('SMPAH'), ref('SMPAG')] }
			]
		}
	]
};
