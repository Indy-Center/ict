import { describe, expect, it } from 'vitest';
import { routeCandidates } from '../src/lib/routing/candidate';
import { cdrCandidates } from '../src/lib/routing/cdr';
import { toFlight, type VatsimFlightPlan } from '../src/lib/routing/flight';
import { DEFAULT_NAV_CRITERIA } from '../src/lib/routing/pbn';
import { routeTokens } from '../src/lib/routing/route-text';
import { settle } from '../src/lib/routing/settle';
import type { Cdr, Route } from '../src/lib/routing/types';

// All invented: fixes start SMP, CDR codes and route ids are made up.
function cdr(code: string, extra: Partial<Cdr> = {}): Cdr {
	return {
		code,
		departure: 'KIND',
		arrival: 'KORD',
		departureFix: 'SMPFA',
		routeString: 'KIND SMPFA SMPFB KORD',
		coordinationRequired: false,
		navEquipment: 1,
		...extra
	};
}

function flight(extra: Partial<VatsimFlightPlan> = {}) {
	const made = toFlight('TST1', {
		flight_rules: 'I',
		aircraft: 'B738/M-SDGIRW/LB1',
		aircraft_faa: 'B738/L',
		aircraft_short: 'B738',
		departure: 'KIND',
		arrival: 'KORD',
		altitude: '24000',
		route: 'SMPFA SMPFB',
		remarks: 'PBN/D1 /V/',
		...extra
	});
	if (!('flight' in made)) throw new Error(made.problem);
	return made.flight;
}

const filedPath = (route: string) => routeTokens(route, 'KIND', 'KORD');

describe('cdrCandidates', () => {
	it("takes only the flight's airport pair", () => {
		const all = [
			cdr('SMPAAAA1'),
			cdr('SMPBBBB1', { arrival: 'KMDW' }),
			cdr('SMPCCCC1', { departure: 'KCMH' })
		];
		expect(cdrCandidates(flight(), all).map((c) => c.id)).toEqual(['SMPAAAA1']);
	});

	it('turns a CDR into a route ICT accepts and never gives', () => {
		const [made] = cdrCandidates(flight(), [cdr('SMPAAAA1')]);
		expect(made).toMatchObject({
			id: 'SMPAAAA1',
			source: 'cdr',
			label: 'SMPAAAA1',
			assignable: false,
			needsCoordination: false,
			requirements: []
		});
		expect(made.amendTo([])).toBe('SMPFA SMPFB');
		const coordinated = cdr('SMPAAAA1', { coordinationRequired: true });
		expect(cdrCandidates(flight(), [coordinated])[0].needsCoordination).toBe(true);
	});

	it('is filed only by the whole path, token for token', () => {
		const [made] = cdrCandidates(flight(), [cdr('SMPAAAA1')]);
		expect(made.filedBy(filedPath('SMPFA SMPFB'))).toBe(true);
		expect(made.filedBy(filedPath('SMPXX SMPFA SMPFB'))).toBe(false);
		expect(made.filedBy(filedPath('SMPFA SMPFB SMPXX'))).toBe(false);
		expect(made.filedBy(filedPath('SMPFA SMPXX SMPFB'))).toBe(false);
		expect(made.filedBy(filedPath('SMPFA'))).toBe(false);
		expect(made.filedBy(filedPath(''))).toBe(false);
	});

	it('ignores DCT, speed and level groups and the end airports', () => {
		const [made] = cdrCandidates(flight(), [cdr('SMPAAAA1')]);
		expect(made.filedBy(filedPath('KIND N0450F350 SMPFA DCT SMPFB/N0440F370 KORD'))).toBe(true);
	});

	it('reads a SID and its transition written with a dot or a space', () => {
		const [made] = cdrCandidates(flight(), [
			cdr('SMPAAAA1', { routeString: 'KIND SMPDP1 SMPTR SMPFB KORD' })
		]);
		expect(made.filedBy(filedPath('SMPDP1.SMPTR SMPFB'))).toBe(true);
	});

	it('needs RNAV at both ends for equipment 2 or 3', () => {
		const requirements = (navEquipment: Cdr['navEquipment']) =>
			cdrCandidates(flight(), [cdr('SMPAAAA1', { navEquipment })])[0].requirements;
		expect(requirements(1)).toEqual([]);
		expect(requirements(2)).toEqual(['rnav-departure', 'rnav-arrival']);
		expect(requirements(3)).toEqual(['rnav-departure', 'rnav-arrival']);
		expect(requirements(null)).toEqual([]);
	});
});

describe('settling a flight with CDRs', () => {
	const route = (id: string, extra: Partial<Route> = {}): Route => ({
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
	});
	const now = new Date('2026-06-01T12:00:00Z');
	const outcome = (cdrs: Cdr[], extra: Partial<VatsimFlightPlan> = {}, routes = [route('A')]) => {
		const f = flight(extra);
		const candidates = [...routeCandidates(f, routes, [], now), ...cdrCandidates(f, cdrs)];
		return settle(f, candidates, DEFAULT_NAV_CRITERIA);
	};

	it('accepts a filed no-coordination CDR, with the route that applies as the way back', () => {
		expect(outcome([cdr('SMPAAAA1')])).toEqual({
			kind: 'valid',
			reason: 'accepted',
			filed: { id: 'SMPAAAA1', source: 'cdr', text: 'SMPFA SMPFB', label: 'SMPAAAA1' },
			route: { id: 'A', source: 'adar', text: 'SMPA', label: null }
		});
	});

	it('flags a filed coordination CDR', () => {
		expect(outcome([cdr('SMPAAAA1', { coordinationRequired: true })])).toMatchObject({
			kind: 'issue',
			issue: 'coordinate',
			filed: { id: 'SMPAAAA1' },
			route: { id: 'A' }
		});
	});

	it('accepts a filed RNAV CDR with G and no R', () => {
		const gps = { aircraft: 'B738/M-SDGW/LB1', remarks: '/V/' };
		expect(outcome([cdr('SMPAAAA1', { navEquipment: 2 })], gps)).toMatchObject({
			kind: 'valid',
			reason: 'accepted'
		});
	});

	it('reroutes a filed RNAV CDR the plan rules out, naming it', () => {
		const declined = { remarks: 'NAV/RNVD0 /V/' };
		expect(outcome([cdr('SMPAAAA1', { navEquipment: 3 })], declined)).toMatchObject({
			issue: 'reroute',
			route: { id: 'A' },
			note: 'Filed SMPAAAA1 needing RNAV 1, but the plan shows declined RNAV in NAV/RNV.'
		});
	});

	it('never gives a CDR', () => {
		expect(outcome([cdr('SMPAAAA1')], { route: 'SMPXX' }, [])).toMatchObject({
			kind: 'valid',
			reason: 'no-route'
		});
		expect(outcome([cdr('SMPAAAA1')], { route: 'SMPXX' })).toMatchObject({
			issue: 'reroute',
			route: { id: 'A' },
			askRoute: null
		});
	});

	it("takes a path that is also one of the CMS's routes as that route", () => {
		const same = route('A', { routeString: '..SMPFA..SMPFB..' });
		const coordinated = cdr('SMPAAAA1', { coordinationRequired: true });
		expect(outcome([coordinated], {}, [same])).toMatchObject({
			kind: 'valid',
			reason: 'as-filed',
			filed: { id: 'A', source: 'adar' }
		});
	});

	it('ranks no coordination first, then code', () => {
		const made = cdrCandidates(flight(), [
			cdr('SMPCCCC1', { coordinationRequired: true }),
			cdr('SMPDDDD1'),
			cdr('SMPBBBB1'),
			cdr('SMPAAAA1', { coordinationRequired: true })
		]);
		for (const [extra, expected] of [
			[made, 'SMPBBBB1'],
			[made.filter((c) => c.needsCoordination), 'SMPAAAA1']
		] as const) {
			expect(settle(flight(), [...extra], DEFAULT_NAV_CRITERIA)).toMatchObject({
				filed: { id: expected }
			});
		}
	});
});
