import type { AircraftClass, Cdr, Route } from '$lib/routing/types';

/*
 * Invented routes and CDRs, served when the app isn't reading the CMS. Every fix, procedure,
 * id, CDR code and class code here is made up (fixes start SMP, procedures end in a digit) and
 * none comes from real ADAR or FAA data: never fly them. The page says they're samples.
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

export const SAMPLE_ROUTES: Route[] = [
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
	}
];
