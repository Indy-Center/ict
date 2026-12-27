import { describe, expect, it } from 'vitest';
import { adrCandidates } from '../src/lib/routing/adr';
import { routeCandidates } from '../src/lib/routing/candidate';
import { cdrCandidates } from '../src/lib/routing/cdr';
import type { Flight } from '../src/lib/routing/flight';
import { otherRoutes } from '../src/lib/routing/others';
import { DEFAULT_NAV_CRITERIA } from '../src/lib/routing/pbn';
import { needsCoordination, settle, type Settlement } from '../src/lib/routing/settle';
import type { Adar, Adr, AircraftClass, Cdr } from '../src/lib/routing/types';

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

function route(id: string, routeString: string, extra: Partial<Adar> = {}): Adar {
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
	known: { adars?: Adar[]; cdrs?: Cdr[]; adrs?: Adr[] },
	shown: string[] = []
) {
	const all = { adars: [], cdrs: [], adrs: [], classes: [jets, props], ...known };
	// Settled from what the watch list settles a flight from.
	const routes = routeCandidates(of, all.adars, all.classes, now);
	const candidates = [
		...routes,
		...(routes.some(({ source }) => source === 'event') ? [] : cdrCandidates(of, all.cdrs)),
		...(routes.length === 0 ? adrCandidates(of, all.adrs, all.classes) : [])
	];
	const settlement = settle(of, candidates, DEFAULT_NAV_CRITERIA);
	return otherRoutes(of, all, DEFAULT_NAV_CRITERIA, now, shown, (candidate) =>
		needsCoordination(settlement, candidate, candidates)
	);
}
const COORDINATE = 'Coordinate with traffic management.';

describe('the other routes for a flight', () => {
	it('lists every route and CDR for the airports and every ADR that fits, best first', () => {
		const found = others(flight(), {
			adars: [route('A1', '..SMPAA..SMPAB.'), route('A2', '..SMPBA.', { arrivals: ['KSMC'] })],
			cdrs: [cdr('SMPSMAB1', 'SMPCA SMPCB'), cdr('SMPSMAC1', 'SMPCC', { arrival: 'KSMC' })],
			adrs: [adr('ADR1'), adr('ADR2', { airports: ['KSMC'] })]
		});
		expect(found).toEqual([
			{
				id: 'A1',
				source: 'adar',
				label: null,
				text: 'SMPAA SMPAB',
				notes: [],
				needsCoordination: false
			},
			{
				id: 'SMPSMAB1',
				source: 'cdr',
				label: 'SMPSMAB1',
				text: 'SMPCA SMPCB',
				notes: [],
				needsCoordination: false
			},
			{
				id: 'ADR1',
				source: 'adr',
				label: 'ADR1',
				text: 'SMPD1 SMPYY',
				notes: [COORDINATE],
				needsCoordination: true
			}
		]);
	});

	it('leaves out the filed route and the routes the row gives already', () => {
		const routes = [
			route('A1', '..SMPXX..SMPYY.'),
			route('A2', '..SMPAA.'),
			route('A3', '..SMPBB.')
		];
		expect(others(flight(), { adars: routes }, ['SMPAA']).map(({ id }) => id)).toEqual(['A3']);
	});

	it('keeps a route for another altitude, saying which to request', () => {
		const routes = [route('LOW', '..SMPAA.', { lowerAltitude: 0, upperAltitude: 23000 })];
		expect(others(flight(), { adars: routes })[0].notes).toEqual([
			'Update the requested altitude: FL230 or below.',
			// Not the route given: none is, at this altitude.
			COORDINATE
		]);
		expect(others(flight({ altitude: 23000 }), { adars: routes })[0].notes).toEqual([]);
		const high = [route('HIGH', '..SMPAA.', { lowerAltitude: 36000 })];
		expect(others(flight(), { adars: high })[0].notes).toEqual([
			'Update the requested altitude: FL360 or above.',
			COORDINATE
		]);
	});

	describe('whether giving it needs coordination', () => {
		const event = { name: 'Invented', start: '2025-12-31T23:00:00Z', end: '2026-01-01T02:00:00Z' };
		const given = route('A1', '..SMPAA.');
		const adrs = [adr('ADR1'), adr('ADR2', { order: 2, routeString: '.SMPD2.SMPYY..' })];

		/** Each route's flag, by id, once its note is seen to say the same. */
		function flags(known: Parameters<typeof others>[1]) {
			const found = others(flight(), known);
			for (const { notes, needsCoordination } of found) {
				expect(notes.includes(COORDINATE)).toBe(needsCoordination);
			}
			return Object.fromEntries(found.map((o) => [o.id, o.needsCoordination]));
		}

		it('is no for the route given and one tied with it, and yes for a lower one', () => {
			const adars = [given, route('A2', '..SMPAB.'), route('A3', '..SMPAC.', { order: 2 })];
			expect(flags({ adars })).toEqual({ A1: false, A2: false, A3: true });
		});

		it('is yes for the conventional route when the RNAV one is given', () => {
			const rnav = route('A2', '..SMPAB.', {
				navRequirements: [{ criteria: 'rnav-departure', priority: 1 }]
			});
			expect(flags({ adars: [given, rnav] })).toEqual({ A1: true, A2: false });
		});

		it("is a CDR's own flag with no event route", () => {
			const cdrs = [cdr('CDR1', 'SMPCA'), cdr('CDR2', 'SMPCB', { coordinationRequired: true })];
			expect(flags({ adars: [given], cdrs })).toEqual({ A1: false, CDR1: false, CDR2: true });
		});

		it('is yes for everything but the event routes in their window', () => {
			const adars = [
				route('E1', '..SMPEA.', { event }),
				route('E2', '..SMPEB.', { event }),
				route('E3', '..SMPEC.', { event, order: 2 })
			];
			const found = flags({ adars, cdrs: [cdr('CDR1', 'SMPCA')], adrs });
			expect(found).toEqual({
				E1: false,
				E2: false,
				E3: true,
				CDR1: true,
				ADR1: true,
				ADR2: true
			});
		});

		it('is no for a CDR once the event is over', () => {
			const over = { ...event, end: '2025-12-31T23:30:00Z' };
			const adars = [given, route('E1', '..SMPEA.', { event: over })];
			expect(flags({ adars, cdrs: [cdr('CDR1', 'SMPCA')] })).toEqual({ A1: false, CDR1: false });
		});

		it('is yes for an ADR when an ADAR applies, and no for the one that fits when none does', () => {
			expect(flags({ adars: [given], adrs })).toEqual({ A1: false, ADR1: true, ADR2: true });
			expect(flags({ adrs })).toEqual({ ADR1: false, ADR2: true });
		});

		it('is yes for keeping the filed route only on a flight that needs a reroute', () => {
			const settled = (extra: object) =>
				needsCoordination({ filed: null, route: null, ...extra } as Settlement, 'filed', []);
			expect(settled({ kind: 'issue', issue: 'reroute' })).toBe(true);
			expect(settled({ kind: 'issue', issue: 'coordinate' })).toBe(false);
			expect(settled({ kind: 'valid', reason: 'as-filed' })).toBe(false);
		});
	});

	it('leaves out a route for another aircraft class', () => {
		const routes = [route('P', '..SMPAA.', { aircraftClasses: ['PROP'] })];
		expect(others(flight(), { adars: routes })).toEqual([]);
	});

	describe('by what the plan shows', () => {
		const routes = [
			route('RNAV', '.SMPD1.SMPAA.', { navRequirements: rnavDeparture }),
			route('CONV', '..SMPBA.')
		];

		it('offers an RNAV aircraft the conventional routes too', () => {
			expect(others(flight(), { adars: routes }).map(({ id, notes }) => [id, notes])).toEqual([
				['RNAV', []],
				['CONV', [COORDINATE]]
			]);
		});

		it('leaves out an RNAV route the plan rules out', () => {
			const conventional = flight({ aircraft: NO_RNAV, remarks: '', aircraftType: 'C172' });
			expect(others(conventional, { adars: routes }).map(({ id }) => id)).toEqual(['CONV']);
		});

		it('keeps an RNAV route the plan leaves unsure, marked as assumed', () => {
			const unsure = flight({ aircraft: GPS_ONLY, remarks: '' });
			expect(others(unsure, { adars: routes }).map(({ id, assumed }) => [id, assumed])).toEqual([
				['RNAV', true],
				['CONV', undefined]
			]);
		});
	});

	it('never offers a silent ADR', () => {
		const adrs = [adr('SILENT', { routeString: null, silentRouteString: '.SMPD1.SMPYY..' })];
		expect(others(flight(), { adrs })).toEqual([]);
	});
});
