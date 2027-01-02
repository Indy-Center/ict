import { describe, expect, it } from 'vitest';
import { judge, parseEquipment, parsePbnCodes, type NavCriteria } from '../src/lib/routing/pbn';
import { criteriaNamed } from './fixtures/cms';
import { criterion } from './fixtures/routes';

// Invented flight plans, in the shapes the VATSIM feed uses.
const plan = (aircraft: string, aircraft_faa: string, remarks: string) => ({
	aircraft,
	aircraft_faa,
	remarks
});

describe('parsePbnCodes', () => {
	it('reads the codes two characters at a time', () => {
		expect(parsePbnCodes('PBN/A1B1C1D1O1S1 DOF/261224 REG/N000XX /V/')).toEqual([
			'A1',
			'B1',
			'C1',
			'D1',
			'O1',
			'S1'
		]);
	});

	it('survives a doubled prefix, lower case and a missing field', () => {
		expect(parsePbnCodes('PBN/PBNA1C1D1 /V/')).toEqual(['A1', 'C1', 'D1']);
		expect(parsePbnCodes('pbn/a1d2 /v/')).toEqual(['A1', 'D2']);
		expect(parsePbnCodes('DOF/261224 /T/')).toEqual([]);
		expect(parsePbnCodes(null)).toEqual([]);
	});
});

describe('parseEquipment', () => {
	it("doesn't take the transponder's D1 for RNAV 1", () => {
		const equipment = parseEquipment('B738/M-SDE2E3GIJ4RW/LB1D1');
		expect(equipment).toEqual(['S', 'D', 'E2', 'E3', 'G', 'I', 'J4', 'R', 'W']);
		expect(equipment).not.toContain('D1');
	});
});

describe('judge', () => {
	const [departure, arrival, pointToPoint] = [
		'rnav-departure',
		'rnav-arrival',
		'point-to-point'
	].map(criterion);
	/** A plan with these Item 10 letters and remarks, and no FAA suffix. */
	const filed = (equipment: string, remarks = '') => plan(`B738/M-${equipment}/LB1`, '', remarks);

	const SHOWN = { state: 'shown', reason: null };
	const UNSURE = { state: 'unsure', reason: null };
	const DECLINED = { state: 'ruled-out', reason: 'declined RNAV in NAV/RNV' };
	const NOT_RNAV1 = { state: 'ruled-out', reason: "PBN/ codes don't include RNAV 1" };
	const NO_RNAV = { state: 'ruled-out', reason: 'no RNAV equipment filed' };
	const NO_AREA_NAV = { state: 'ruled-out', reason: 'no area navigation equipment filed' };

	it.each(['D1', 'D2', 'D4', 'O1', 'O2'])('shows RNAV 1 on R with PBN/%s', (code) => {
		// No G, so D2 isn't checked against its sensors.
		expect(judge(filed('SDRW', `PBN/B2${code}`), departure)).toEqual(SHOWN);
		expect(judge(filed('SDRW', `PBN/B2${code}`), arrival)).toEqual(SHOWN);
	});

	it('takes no level from NAV/RNV: only PBN/ proves RNAV 1', () => {
		// A planner's default line, on a plan whose PBN/ codes leave RNAV 1 out.
		const defaulted = filed('SWHYDFIR', 'PBN/A1B5L1 NAV/RNVD1E2A1');
		expect(judge(defaulted, departure)).toEqual(NOT_RNAV1);
		expect(judge(defaulted, arrival)).toEqual(NOT_RNAV1);
		expect(judge(filed('SDRW', 'NAV/RNVD1A1'), departure)).toEqual(UNSURE);
	});

	it('reads a decline in NAV/RNV, each phase by itself', () => {
		const split = filed('SDRW', 'PBN/D1 NAV/RNVD1E2A0 DOF/261224');
		expect(judge(split, departure)).toEqual(SHOWN);
		expect(judge(split, arrival)).toEqual(DECLINED);
	});

	it('finds RNV among the other NAV/ entries, and not in the next field', () => {
		expect(judge(filed('SDRW', 'PBN/D1 NAV/SMPX RNVD1A0 DOF/261224'), arrival)).toEqual(DECLINED);
		expect(judge(filed('SDRW', 'PBN/D1 NAV/SMPX RMK/TEST RNVD0'), departure)).toEqual(SHOWN);
	});

	it('lets a decline win over a PBN/ code, and over G alone', () => {
		expect(judge(filed('SDRW', 'PBN/D2 NAV/RNVD0'), departure)).toEqual(DECLINED);
		expect(judge(filed('SDGW', 'NAV/RNVD0'), departure)).toEqual(DECLINED);
	});

	it('is unsure of R with no codes at all', () => {
		expect(judge(filed('SDGRW', 'DOF/261224'), departure)).toEqual(UNSURE);
	});

	it('rules out R whose PBN/ codes leave RNAV 1 out', () => {
		expect(judge(filed('SDGRW', 'PBN/B2'), departure)).toEqual(NOT_RNAV1);
		expect(judge(filed('SDGRW', 'PBN/B2 NAV/RNVD2'), departure)).toEqual(NOT_RNAV1);
	});

	it('is not declined by a 0 for another phase', () => {
		expect(judge(filed('SDRW', 'NAV/RNVA0'), departure)).toEqual(UNSURE);
		expect(judge(filed('SDRW', 'PBN/D1 NAV/RNVA0'), departure)).toEqual(SHOWN);
	});

	it('is unsure of G without R, in Item 10 or as the FAA suffix, and only /G', () => {
		expect(judge(filed('SDGW', 'PBN/D1'), departure)).toEqual(UNSURE);
		expect(judge(plan('B738/M-SDW/C', 'H/B738/G', ''), departure)).toEqual(UNSURE);
		expect(judge(plan('B738/M-SDW/C', 'B738/L', ''), departure)).toEqual(NO_RNAV);
	});

	it('rules out a plan with no RNAV equipment', () => {
		expect(judge(filed('V'), departure)).toEqual(NO_RNAV);
		expect(judge(filed('SDI'), departure)).toEqual(NO_RNAV);
		expect(judge(plan('B738', '', ''), departure)).toEqual(NO_RNAV);
	});

	it.each(['G', 'I', 'R', 'X'])('shows point-to-point on %s alone', (letter) => {
		expect(judge(filed(letter), pointToPoint)).toEqual(SHOWN);
	});

	it('is never unsure of point-to-point', () => {
		expect(judge(filed('SDW'), pointToPoint)).toEqual(NO_AREA_NAV);
		expect(judge(plan('B738/M-SDW/C', 'B738/G', ''), pointToPoint)).toEqual(NO_AREA_NAV);
	});

	it('leaves PBN/D3 out unless told to accept it', () => {
		expect(judge(filed('SDR', 'PBN/D3'), arrival)).toEqual(NOT_RNAV1);
		expect(judge(filed('SDR', 'PBN/D3'), arrival, { acceptDmeDmeOnly: true })).toEqual(SHOWN);
	});

	describe('with invented criteria', () => {
		const invented = (extra: Partial<NavCriteria>) => criteriaNamed('smp-rule', extra);
		const rnv = (routeNavPhase: string, routeNavLevel: number) => ({
			routeNavMethod: 'SMP',
			routeNavClass: 'RNV',
			routeNavPhase,
			routeNavLevel
		});
		const level = (phase: string, asked: number) =>
			invented({ navQualification: { conjunction: 'AND', data: [rnv(phase, asked)] } });

		it('needs every letter of the corequisite list, and one of the other', () => {
			const rule = invented({
				icaoCommNavList: ['I', 'X'],
				corequisiteIcaoCommNavList: ['G', 'R']
			});
			expect(judge(filed('GIR'), rule)).toEqual(SHOWN);
			expect(judge(filed('GI'), rule)).toEqual(NO_AREA_NAV);
			expect(judge(filed('GR'), rule)).toEqual(NO_AREA_NAV);
		});

		it('does not judge surveillance codes or advanced capabilities', () => {
			expect(judge(filed('V'), invented({ icaoSurvList: 'SMP' }))).toEqual(SHOWN);
			expect(judge(filed('V'), invented({ advancedNavCapabilityList: ['SMP1'] }))).toEqual(SHOWN);
		});

		it('meets a level with the same or a finer one', () => {
			const rule = level('E', 2);
			// RNAV 2 by a C code, RNAV 1 by a D code; C3, DME/DME only, is neither.
			expect(judge(filed('R', 'PBN/C2'), rule)).toEqual(SHOWN);
			expect(judge(filed('R', 'PBN/D1'), rule)).toEqual(SHOWN);
			expect(judge(filed('R', 'PBN/C3'), rule)).toEqual(NOT_RNAV1);
			expect(judge(filed('R', 'NAV/RNVE2'), rule)).toEqual(UNSURE);
			expect(judge(filed('R', 'PBN/C2'), level('E', 1))).toEqual(NOT_RNAV1);
		});

		it('joins qualifications by AND or OR', () => {
			const data = [rnv('D', 1), rnv('A', 1)];
			const all = invented({ navQualification: { conjunction: 'AND', data } });
			const any = invented({ navQualification: { conjunction: 'OR', data } });
			const departureOnly = filed('R', 'PBN/D1 NAV/RNVD1A0');
			expect(judge(departureOnly, all)).toEqual(DECLINED);
			expect(judge(departureOnly, any)).toEqual(SHOWN);
			expect(judge(filed('R', 'PBN/D1 NAV/RNVD0A0'), any)).toEqual(DECLINED);
		});
	});
});
