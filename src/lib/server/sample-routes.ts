import type { NavData } from '$lib/routing/path';
import type { Adar, Adr, AircraftClass, Cdr } from '$lib/routing/types';
import type { ServedAirport } from './routes-api';

/*
 * Invented routes, CDRs and ADRs, served when the app isn't reading the CMS. Every fix,
 * procedure, id, CDR code and class code here is made up (fixes start SMP, procedures end in a
 * digit) and none comes from real ADAR, ADR or FAA data: never fly them. The page says they're
 * samples.
 */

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
		id,
		airports: ['KIND'],
		lowerAltitude: 0,
		upperAltitude: 99900,
		aircraftClasses: [],
		navRequirements: [],
		order,
		autoRouteLimit: null,
		routeString: null,
		silentRouteString: null,
		clearanceText: null,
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
		navRequirements: [{ criteria: 'rnav-departure', priority: 1 }]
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
		navRequirements: [{ criteria: 'rnav-departure', priority: 1 }]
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
				aircraftClasses: [],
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

export const SAMPLE_CLASSES: AircraftClass[] = [
	{
		code: 'SMPJET',
		label: 'Jets (sample)',
		types: ['A320', 'A321', 'B737', 'B738', 'B739', 'CRJ9', 'E175'],
		carriers: []
	},
	{ code: 'SMPPROP', label: 'Props (sample)', types: ['C172', 'BE58', 'DH8D'], carriers: [] },
	{ code: 'SMPAIR', label: '', types: [], carriers: ['DAL', 'SWA'] }
];

const always = { lowerAltitude: 0, upperAltitude: 99900 };

export const SAMPLE_ADARS: Adar[] = [
	{
		id: 'SAMPLE-IND-ORD-1',
		source: 'adar',
		routeString: '..SMPAA..SMPAB.SMPAR1.',
		departures: ['KIND'],
		arrivals: ['KORD', 'KMDW'],
		...always,
		aircraftClasses: ['SMPJET'],
		navRequirements: [{ criteria: 'rnav-arrival', priority: 1 }],
		order: 1,
		event: null
	},
	{
		id: 'SAMPLE-IND-ORD-2',
		source: 'adar',
		routeString: '..SMPAA..SMPAC..SMPAD.SMPAC2.',
		departures: ['KIND'],
		arrivals: ['KORD', 'KMDW'],
		...always,
		aircraftClasses: [],
		navRequirements: [],
		order: 2,
		event: null
	},
	{
		id: 'SAMPLE-IND-ORD-3',
		source: 'rmt',
		routeString: '..SMPAE..SMPAD..',
		departures: ['KIND'],
		arrivals: ['KORD'],
		lowerAltitude: 0,
		upperAltitude: 17000,
		aircraftClasses: ['SMPPROP'],
		navRequirements: [],
		order: 1,
		event: null
	},
	{
		id: 'SAMPLE-CMH-JFK-1',
		source: 'adar',
		routeString: '.SMPDP3.SMPBA..SMPBB..SMPBC.SMPBR4.',
		departures: ['KCMH', 'KLCK'],
		arrivals: ['KJFK'],
		...always,
		aircraftClasses: [],
		navRequirements: [
			{ criteria: 'rnav-departure', priority: 1 },
			{ criteria: 'rnav-arrival', priority: 1 }
		],
		order: 1,
		event: null
	},
	{
		id: 'SAMPLE-CMH-JFK-2',
		source: 'adar',
		routeString: '..SMPBD..SMPBE..SMPBC..',
		departures: ['KCMH', 'KLCK'],
		arrivals: ['KJFK'],
		...always,
		aircraftClasses: ['SMPAIR'],
		navRequirements: [],
		order: 2,
		event: null
	},
	{
		id: 'SAMPLE-CMH-JFK-3',
		source: 'adar',
		routeString: '..SMPBF..SMPBG..SMPBC..',
		departures: ['KCMH', 'KLCK'],
		arrivals: ['KJFK'],
		...always,
		aircraftClasses: [],
		navRequirements: [],
		order: 3,
		event: null
	},
	{
		id: 'SAMPLE-CMH-JFK-EVENT',
		source: 'manual',
		routeString: '..SMPBH..SMPBC..',
		departures: ['KCMH'],
		arrivals: ['KJFK'],
		...always,
		aircraftClasses: [],
		navRequirements: [],
		order: null,
		// Over, so it's listed and never picked: shows that event times are checked.
		event: { name: 'Sample event', start: '2026-01-10T18:00:00Z', end: '2026-01-10T23:00:00Z' }
	},
	{
		id: 'SAMPLE-SDF-ATL-HIGH',
		source: 'adar',
		routeString: '..SMPCA.SMPCB..SMPCR5.',
		departures: ['KSDF'],
		arrivals: ['KATL'],
		lowerAltitude: 24000,
		upperAltitude: 99900,
		aircraftClasses: [],
		navRequirements: [{ criteria: 'point-to-point', priority: 2 }],
		order: 1,
		event: null
	},
	{
		id: 'SAMPLE-SDF-ATL-LOW',
		source: 'adar',
		routeString: '..SMPCC..SMPCD..',
		departures: ['KSDF'],
		arrivals: ['KATL'],
		lowerAltitude: 0,
		upperAltitude: 23000,
		aircraftClasses: [],
		navRequirements: [],
		order: 1,
		event: null
	},
	{
		// The pair's only route, and it needs RNAV 1.
		id: 'SAMPLE-SDF-MIA-1',
		source: 'adar',
		routeString: '.SMPDP6.SMPCE..SMPCF..',
		departures: ['KSDF'],
		arrivals: ['KMIA'],
		...always,
		aircraftClasses: [],
		navRequirements: [{ criteria: 'rnav-departure', priority: 1 }],
		order: 1,
		event: null
	},
	{
		// The only one from the second center, which makes it one with routes loaded.
		id: 'SAMPLE-YYA-ORD-1',
		source: 'adar',
		routeString: '..SMPAE..SMPAD..',
		departures: ['KYYA'],
		arrivals: ['KORD'],
		...always,
		aircraftClasses: [],
		navRequirements: [],
		order: 1,
		event: null
	}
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
	longitude,
	inArea: true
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
	// Its third, ZXX, made up too: no sample route departs it, so it has none loaded.
	airport('KXXA', 'P', 44.3, -88.9, 'ZXX')
];

export const SAMPLE_NAV: NavData = {
	fixes: [
		place('SMPXX', 38.6, -85.2),
		place('SMPYY', 37.2, -84.1),
		// Far outside the area, so a route through it leaves the map's view.
		{ ...place('SMPWW', 44, -97), inArea: false },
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
		place('SMPBC', 40.8, -79.4)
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
