import { describe, expect, it } from 'vitest';
import { routeCandidates } from '../src/lib/routing/candidate';
import { cdrCandidates as fromPairs, cdrsByPair } from '../src/lib/routing/cdr';
import type { Flight, VatsimFlightPlan } from '../src/lib/routing/flight';
import { routeTokens } from '../src/lib/routing/route-text';
import { settle } from '../src/lib/routing/settle';
import type { Cdr } from '../src/lib/routing/types';
import { adar as route, cdr, flight as aFlight } from './fixtures/routes';

// All invented: fixes start SMP, CDR codes and route ids are made up.
/** This file's flight: filed on the route of the fixture's CDR, `SMPFA SMPFB`. */
const flight = (extra: Partial<VatsimFlightPlan> = {}) =>
	aFlight({ route: 'SMPFA SMPFB', ...extra });

const filedPath = (route: string) => routeTokens(route, 'KSMA', 'KSMB');

/** The candidates from a list of CDRs, indexed as the CMS read indexes it. */
const cdrCandidates = (of: Flight, cdrs: Cdr[]) => fromPairs(of, cdrsByPair(cdrs));

describe('cdrCandidates', () => {
	it('has none for a pair no CDR serves', () => {
		const held = cdrsByPair([cdr('SMPAAAA1', { departure: 'KSMB', arrival: 'KSMA' })]);
		expect(fromPairs(flight(), held)).toEqual([]);
	});

	it('answers each flight from one index, and leaves the index as it was', () => {
		const held = cdrsByPair([
			cdr('SMPCCCC1'),
			cdr('SMPBBBB1', { arrival: 'KSMC' }),
			cdr('SMPAAAA1')
		]);
		const ids = (of: Flight) => fromPairs(of, held).map((c) => c.id);
		expect(ids(flight())).toEqual(['SMPAAAA1', 'SMPCCCC1']);
		expect(ids(flight({ arrival: 'KSMC' }))).toEqual(['SMPBBBB1']);
		expect([...held.values()].flat().map((c) => c.code)).toEqual([
			'SMPCCCC1',
			'SMPAAAA1',
			'SMPBBBB1'
		]);
	});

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
		expect(made.filedBy(filedPath('KSMA N0450F350 SMPFA DCT SMPFB/N0440F370 KSMB'))).toBe(true);
	});

	it('reads a SID and its transition written with a dot or a space', () => {
		const [made] = cdrCandidates(flight(), [
			cdr('SMPAAAA1', { routeString: 'KSMA SMPDP1 SMPTR SMPFB KSMB' })
		]);
		expect(made.filedBy(filedPath('SMPDP1.SMPTR SMPFB'))).toBe(true);
	});

	it('needs RNAV at both ends for equipment 2 or 3', () => {
		const rnav1 = (routeNavPhase: string) => ({
			data: [{ routeNavClass: 'RNV', routeNavPhase, routeNavLevel: 1 }]
		});
		const requirements = (navEquipment: Cdr['navEquipment']) =>
			cdrCandidates(flight(), [cdr('SMPAAAA1', { navEquipment })])[0].requirements;
		expect(requirements(1)).toEqual([]);
		// ICT's own: RNAV 1 in each phase, on `R`.
		const both = [
			{ facility: 'ICT', icaoCommNavList: ['R'], navQualification: rnav1('D') },
			{ facility: 'ICT', icaoCommNavList: ['R'], navQualification: rnav1('A') }
		];
		expect(requirements(2)).toMatchObject(both);
		expect(requirements(3)).toMatchObject(both);
		expect(requirements(null)).toEqual([]);
	});
});

describe('settling a flight with CDRs', () => {
	const now = new Date('2026-06-01T12:00:00Z');
	const outcome = (cdrs: Cdr[], extra: Partial<VatsimFlightPlan> = {}, routes = [route('A')]) => {
		const f = flight(extra);
		const { candidates } = routeCandidates(f, routes, [], [], now);
		return settle(f, [...candidates, ...cdrCandidates(f, cdrs)]);
	};

	it('accepts a filed no-coordination CDR, with the route that applies as the way back', () => {
		expect(outcome([cdr('SMPAAAA1')])).toMatchObject({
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
			note: 'Filed SMPAAAA1 needing rnav-departure, but the plan shows declined RNAV in NAV/RNV.'
		});
	});

	it('never gives a CDR', () => {
		expect(outcome([cdr('SMPAAAA1')], { route: 'SMPXX' }, [])).toMatchObject({
			kind: 'valid',
			reason: 'no-route'
		});
		expect(outcome([cdr('SMPAAAA1')], { route: 'SMPXX' })).toMatchObject({
			issue: 'reroute',
			route: { id: 'A' }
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
			expect(settle(flight(), [...extra])).toMatchObject({
				filed: { id: expected }
			});
		}
	});
});
