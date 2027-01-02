import { describe, expect, it } from 'vitest';
import { cdrsByPair } from '../src/lib/routing/cdr';
import type { Flight } from '../src/lib/routing/flight';
import { otherRoutes } from '../src/lib/routing/others';
import { DEFAULT_NAV_CRITERIA } from '../src/lib/routing/pbn';
import { needsCoordination, type Settlement } from '../src/lib/routing/settle';
import { settleFlight } from '../src/lib/routing/settle-flight';
import type { Adar, Adr, Cdr } from '../src/lib/routing/types';
import { adar, adr, aircraftClass, cdr as aCdr, classed, flight, needs } from './fixtures/routes';

// Invented airports, fixes, routes and classes.
const now = new Date('2026-01-01T00:00:00Z');
const RNAV = { aircraft: 'B738/M-SDE2E3FGIRWXY/LB1', remarks: 'PBN/A1B1C1D1' };
const GPS_ONLY = { aircraft: 'B738/M-SDGW/LB1', aircraft_faa: '', remarks: '' };
const NO_RNAV = {
	aircraft: 'C172/L-SDF/C',
	aircraft_faa: '',
	aircraft_short: 'C172',
	remarks: ''
};

/** A route by its text, which is what these tests tell routes apart by. */
const route = (id: string, routeString: string, extra: Partial<Adar> = {}) =>
	adar(id, { routeString, ...extra });

/** A CDR by what it has between the airports. */
const cdr = (code: string, between: string, extra: Partial<Cdr> = {}) =>
	aCdr(code, { departureFix: null, routeString: `KSMA ${between} KSMB`, ...extra });

const classes = [
	aircraftClass('JET', { label: 'Jets', aircraftTypes: ['B738'] }),
	aircraftClass('PROP', { label: 'Props', aircraftTypes: ['C172'] })
];

function others(
	of: Flight,
	known: { adars?: Adar[]; cdrs?: Cdr[]; adrs?: Adr[] },
	shown: string[] = []
) {
	const { cdrs = [], ...rest } = known;
	const all = {
		adars: [],
		cdrsByPair: cdrsByPair(cdrs),
		adrs: [],
		classes,
		navCriteria: DEFAULT_NAV_CRITERIA,
		...rest
	};
	// Settled as the watch list settles a flight.
	const { ruled, candidates } = settleFlight(of, all, now);
	return otherRoutes(of, all, now, shown, (candidate) =>
		needsCoordination(ruled, candidate, candidates)
	);
}

describe('the other routes for a flight', () => {
	it('lists every route and CDR for the airports and every ADR that fits, best first', () => {
		const byYY = { routeString: '.SMPD1.SMPYY..' };
		const found = others(flight({ route: 'SMPXX SMPYY' }), {
			adars: [route('A1', '..SMPAA..SMPAB.'), route('A2', '..SMPBA.', { arrivals: ['KSMC'] })],
			cdrs: [cdr('SMPSMAB1', 'SMPCA SMPCB'), cdr('SMPSMAC1', 'SMPCC', { arrival: 'KSMC' })],
			adrs: [adr('ADR1', byYY), adr('ADR2', { ...byYY, airports: ['KSMC'] })]
		});
		expect(found).toEqual([
			{
				artcc: 'ZYY',
				id: 'A1',
				source: 'adar',
				label: null,
				text: 'SMPAA SMPAB',
				notes: [],
				needsCoordination: false
			},
			{
				artcc: null,
				id: 'SMPSMAB1',
				source: 'cdr',
				label: 'SMPSMAB1',
				text: 'SMPCA SMPCB',
				notes: [],
				needsCoordination: false
			},
			{
				artcc: 'ZYY',
				id: 'ADR1',
				source: 'adr',
				label: 'ADR1',
				text: 'SMPD1 SMPYY',
				// Never a note: the row has a badge for it.
				notes: [],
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
		const filed = flight({ route: 'SMPXX SMPYY' });
		expect(others(filed, { adars: routes }, ['SMPAA']).map(({ id }) => id)).toEqual(['A3']);
	});

	it('keeps a route for another altitude, saying which to request', () => {
		const routes = [route('LOW', '..SMPAA.', { lowerAltitude: 0, upperAltitude: 23000 })];
		const at350 = flight({ altitude: '35000' });
		expect(others(at350, { adars: routes })[0].notes).toEqual([
			'Update the requested altitude: FL230 or below.'
		]);
		expect(others(flight({ altitude: '23000' }), { adars: routes })[0].notes).toEqual([]);
		const high = [route('HIGH', '..SMPAA.', { lowerAltitude: 36000 })];
		expect(others(at350, { adars: high })[0].notes).toEqual([
			'Update the requested altitude: FL360 or above.'
		]);
	});

	describe('whether giving it needs coordination', () => {
		const event = { name: 'Invented', start: '2025-12-31T23:00:00Z', end: '2026-01-01T02:00:00Z' };
		const given = route('A1', '..SMPAA.');
		const adrs = [
			adr('ADR1', { order: 1 }),
			adr('ADR2', { order: 2, routeString: '.SMPD2.SMPYY..' })
		];

		/** Each route's flag, by id. */
		function flags(known: Parameters<typeof others>[1]) {
			const found = others(flight(), known);
			return Object.fromEntries(found.map((o) => [o.id, o.needsCoordination]));
		}

		it('is no for the route given and one tied with it, and yes for a lower one', () => {
			const adars = [given, route('A2', '..SMPAB.'), route('A3', '..SMPAC.', { order: 2 })];
			expect(flags({ adars })).toEqual({ A1: false, A2: false, A3: true });
		});

		it("is yes for a lower route of another center's with the id of the one given", () => {
			const found = (known: Parameters<typeof others>[1]) =>
				others(flight(), known).map((o) => [o.artcc, o.id, o.text, o.needsCoordination]);
			const adars = [
				route('A1', '..SMPAA.', { artcc: 'ZXX' }),
				route('A1', '..SMPAB.', { artcc: 'ZYY', order: 2 })
			];
			expect(found({ adars })).toEqual([
				['ZXX', 'A1', 'SMPAA', false],
				['ZYY', 'A1', 'SMPAB', true]
			]);
			const departures = [
				adr('ADR1', { artcc: 'ZXX', order: 1 }),
				adr('ADR1', { artcc: 'ZYY', order: 2, routeString: '.SMPD2.SMPYY..' })
			];
			expect(found({ adrs: departures })).toEqual([
				['ZXX', 'ADR1', 'SMPD1 SMPYY', false],
				['ZYY', 'ADR1', 'SMPD2 SMPYY', true]
			]);
		});

		it('is yes for the conventional route when the RNAV one is given', () => {
			const rnav = route('A2', '..SMPAB.', {
				ierrCriteria: [needs('rnav-departure')]
			});
			expect(flags({ adars: [given, rnav] })).toEqual({ A1: true, A2: false });
		});

		it("is a CDR's own flag with no event route", () => {
			const cdrs = [cdr('CDR1', 'SMPCA'), cdr('CDR2', 'SMPCB', { coordinationRequired: true })];
			expect(flags({ adars: [given], cdrs })).toEqual({ A1: false, CDR1: false, CDR2: true });
		});

		it('is yes for everything but the event routes in their window', () => {
			const adars = [
				given,
				route('E1', '..SMPEA.', { event }),
				route('E2', '..SMPEB.', { event }),
				route('E3', '..SMPEC.', { event, order: 2 })
			];
			const found = flags({ adars, cdrs: [cdr('CDR1', 'SMPCA')], adrs });
			// The ADAR route is still offered, behind the event's.
			expect(found).toEqual({
				E1: false,
				E2: false,
				E3: true,
				A1: true,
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
		const routes = [route('P', '..SMPAA.', { classCriteria: classed('PROP') })];
		expect(others(flight({ aircraft_short: 'B738' }), { adars: routes })).toEqual([]);
	});

	describe('by what the plan shows', () => {
		const routes = [
			route('RNAV', '.SMPD1.SMPAA.', { ierrCriteria: [needs('rnav-departure')] }),
			route('CONV', '..SMPBA.')
		];

		it('offers an RNAV aircraft the conventional routes too', () => {
			expect(others(flight(RNAV), { adars: routes }).map(({ id, notes }) => [id, notes])).toEqual([
				['RNAV', []],
				['CONV', []]
			]);
		});

		it('leaves out an RNAV route the plan rules out', () => {
			const conventional = flight(NO_RNAV);
			expect(others(conventional, { adars: routes }).map(({ id }) => id)).toEqual(['CONV']);
		});

		it('keeps an RNAV route the plan leaves unsure, marked as assumed', () => {
			const unsure = flight(GPS_ONLY);
			expect(others(unsure, { adars: routes }).map(({ id, assumed }) => [id, assumed])).toEqual([
				['RNAV', true],
				['CONV', undefined]
			]);
		});
	});

	describe('a silent record', () => {
		const silent = { routeString: null, silentRouteString: '..SMPSA..' };
		const texts = (known: Parameters<typeof others>[1]) =>
			others(flight(), known).map(({ id, text }) => [id, text]);

		it('is never offered with no clearance text, an ADAR or an ADR', () => {
			expect(texts({ adars: [adar('SILENT', silent)] })).toEqual([]);
			expect(texts({ adrs: [adr('SILENT', silent)] })).toEqual([]);
		});

		it('is offered with clearance text, by its route without DIRECT, empty for DIRECT alone', () => {
			const given = (id: string, clearanceSupportAlphas: string) =>
				[id, { ...silent, clearanceSupportAlphas }] as const;
			const fixes = given('FIXES', 'SMPTA SMPTB DIRECT');
			const direct = given('NONE', 'DIRECT');
			expect(texts({ adars: [adar(...fixes), adar(...direct)] })).toEqual([
				['FIXES', 'SMPTA SMPTB'],
				['NONE', '']
			]);
			expect(texts({ adrs: [adr(...fixes), adr(...direct)] })).toEqual([
				['FIXES', 'SMPTA SMPTB'],
				['NONE', '']
			]);
		});
	});
});
