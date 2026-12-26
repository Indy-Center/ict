import { describe, expect, it } from 'vitest';
import type { Flight } from '../src/lib/routing/flight';
import { otherRoutes } from '../src/lib/routing/others';
import { DEFAULT_NAV_CRITERIA } from '../src/lib/routing/pbn';
import type { Adr, AircraftClass, Cdr, Route } from '../src/lib/routing/types';

// Invented airports, fixes, routes and classes.
const now = new Date('2026-01-01T00:00:00Z');
const RNAV = 'B738/M-SDE2E3FGIRWXY/LB1';
const GPS_ONLY = 'B738/M-SDGW/LB1';
const NO_RNAV = 'C172/L-SDF/C';

function flight(extra: Partial<Flight> & { aircraft?: string; remarks?: string } = {}): Flight {
	const { aircraft = RNAV, remarks = 'PBN/A1B1C1D1', ...rest } = extra;
	return {
		callsign: 'TST1',
		departure: 'KSMA',
		arrival: 'KSMB',
		altitude: 35000,
		aircraftType: 'B738',
		airline: 'TST',
		filedRoute: 'SMPXX SMPYY',
		plan: { aircraft, aircraft_faa: '', remarks },
		...rest
	};
}

function route(id: string, routeString: string, extra: Partial<Route> = {}): Route {
	return {
		id,
		source: 'adar',
		routeString,
		departures: ['KSMA'],
		arrivals: ['KSMB'],
		lowerAltitude: 0,
		upperAltitude: 99900,
		aircraftClasses: [],
		navRequirements: [],
		order: 1,
		event: null,
		...extra
	};
}

function cdr(code: string, between: string, extra: Partial<Cdr> = {}): Cdr {
	return {
		code,
		departure: 'KSMA',
		arrival: 'KSMB',
		departureFix: null,
		routeString: `KSMA ${between} KSMB`,
		coordinationRequired: false,
		navEquipment: 1,
		...extra
	};
}

function adr(id: string, extra: Partial<Adr> = {}): Adr {
	return {
		id,
		airports: ['KSMA'],
		lowerAltitude: 0,
		upperAltitude: 99900,
		aircraftClasses: [],
		navRequirements: [],
		order: 1,
		autoRouteLimit: null,
		routeString: '.SMPD1.SMPYY..',
		silentRouteString: null,
		clearanceText: null,
		procedure: null,
		contentCriteria: [],
		transitionFixes: [{ fix: 'SMPYY', kind: 'explicit', index: null, procedure: null }],
		crossingLines: [],
		...extra
	};
}

const rnavDeparture = [{ criteria: 'rnav-departure', priority: 1 }];
const jets: AircraftClass = { code: 'JET', label: 'Jets', types: ['B738'], carriers: [] };
const props: AircraftClass = { code: 'PROP', label: 'Props', types: ['C172'], carriers: [] };

function others(
	of: Flight,
	known: { routes?: Route[]; cdrs?: Cdr[]; adrs?: Adr[] },
	shown: string[] = []
) {
	const all = { routes: [], cdrs: [], adrs: [], classes: [jets, props], ...known };
	return otherRoutes(of, all, DEFAULT_NAV_CRITERIA, now, shown);
}

describe('the other routes for a flight', () => {
	it('lists every route and CDR for the airports and every ADR that fits, best first', () => {
		const found = others(flight(), {
			routes: [route('A1', '..SMPAA..SMPAB.'), route('A2', '..SMPBA.', { arrivals: ['KSMC'] })],
			cdrs: [cdr('SMPSMAB1', 'SMPCA SMPCB'), cdr('SMPSMAC1', 'SMPCC', { arrival: 'KSMC' })],
			adrs: [adr('ADR1'), adr('ADR2', { airports: ['KSMC'] })]
		});
		expect(found).toEqual([
			{ id: 'A1', source: 'adar', label: null, text: 'SMPAA SMPAB', notes: [] },
			{ id: 'SMPSMAB1', source: 'cdr', label: 'SMPSMAB1', text: 'SMPCA SMPCB', notes: [] },
			{ id: 'ADR1', source: 'adr', label: 'ADR1', text: 'SMPD1 SMPYY', notes: [] }
		]);
	});

	it('leaves out the filed route and the routes the row gives already', () => {
		const routes = [
			route('A1', '..SMPXX..SMPYY.'),
			route('A2', '..SMPAA.'),
			route('A3', '..SMPBB.')
		];
		expect(others(flight(), { routes }, ['SMPAA']).map(({ id }) => id)).toEqual(['A3']);
	});

	it('keeps a route for another altitude, saying which to request', () => {
		const routes = [route('LOW', '..SMPAA.', { lowerAltitude: 0, upperAltitude: 23000 })];
		expect(others(flight(), { routes })[0].notes).toEqual([
			'Update the requested altitude: FL230 or below.'
		]);
		expect(others(flight({ altitude: 23000 }), { routes })[0].notes).toEqual([]);
		const high = [route('HIGH', '..SMPAA.', { lowerAltitude: 36000 })];
		expect(others(flight(), { routes: high })[0].notes).toEqual([
			'Update the requested altitude: FL360 or above.'
		]);
	});

	it('says a CDR needs coordination', () => {
		const cdrs = [cdr('SMPSMAB1', 'SMPCA', { coordinationRequired: true })];
		expect(others(flight(), { cdrs })[0].notes).toEqual(['Coordinate with traffic management.']);
	});

	it('leaves out a route for another aircraft class', () => {
		const routes = [route('P', '..SMPAA.', { aircraftClasses: ['PROP'] })];
		expect(others(flight(), { routes })).toEqual([]);
	});

	describe('by what the plan shows', () => {
		const routes = [
			route('RNAV', '.SMPD1.SMPAA.', { navRequirements: rnavDeparture }),
			route('CONV', '..SMPBA.')
		];

		it('offers an RNAV aircraft the conventional routes too', () => {
			expect(others(flight(), { routes }).map(({ id, notes }) => [id, notes])).toEqual([
				['RNAV', []],
				['CONV', []]
			]);
		});

		it('leaves out an RNAV route the plan rules out', () => {
			const conventional = flight({ aircraft: NO_RNAV, remarks: '', aircraftType: 'C172' });
			expect(others(conventional, { routes }).map(({ id }) => id)).toEqual(['CONV']);
		});

		it('keeps an RNAV route the plan leaves unsure, to give once the pilot confirms', () => {
			const unsure = flight({ aircraft: GPS_ONLY, remarks: '' });
			expect(others(unsure, { routes }).map(({ id, notes }) => [id, notes])).toEqual([
				['RNAV', ['Only if the pilot confirms RNAV 1.']],
				['CONV', []]
			]);
		});
	});

	it('never offers a silent ADR', () => {
		const adrs = [adr('SILENT', { routeString: null, silentRouteString: '.SMPD1.SMPYY..' })];
		expect(others(flight(), { adrs })).toEqual([]);
	});
});
