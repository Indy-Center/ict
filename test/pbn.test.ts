import { describe, expect, it } from 'vitest';
import {
	DEFAULT_NAV_CRITERIA,
	eligibility,
	judge,
	navCapability,
	parseEquipment,
	parsePbnCodes,
	type NavCriteria,
	type NavRequirement
} from '../src/lib/routing/pbn';

// Invented flight plans, in the shapes the VATSIM feed uses.
const plan = (aircraft: string, aircraft_faa: string, remarks: string) => ({
	aircraft,
	aircraft_faa,
	remarks
});
const needs = (...criteria: NavRequirement['criteria'][]): NavRequirement[] =>
	criteria.map((c) => ({ criteria: c, priority: 1 }));

const airliner = plan(
	'B738/M-SDE2GIRW/LB1',
	'B738/L',
	'PBN/A1B1C1D1O1S1 DOF/261224 REG/N000XX /V/'
);
const gpsNoPbn = plan('C172/L-VGD/A', 'C172/S', 'DOF/261224 /V/');
const vhfOnly = plan('A346/H-V/N', 'H/A346/V', 'SEL/ABCD /V/');
const dmeInertial = plan('C17/H-SDHIJ5W/E', 'H/C17/L', 'OPR/SAMPLE /V/');
const rnav2Only = plan('B190/M-SDGR/C', 'B190/G', 'PBN/B2C2 /V/');

describe('parsePbnCodes', () => {
	it('reads the codes two characters at a time', () => {
		expect(parsePbnCodes(airliner.remarks)).toEqual(['A1', 'B1', 'C1', 'D1', 'O1', 'S1']);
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
	const criteria = (name: string): NavCriteria => {
		const found = DEFAULT_NAV_CRITERIA.find((c) => c.criteria === name);
		if (!found) throw new Error(name);
		return found;
	};
	const [departure, arrival, pointToPoint] = [
		'rnav-departure',
		'rnav-arrival',
		'point-to-point'
	].map(criteria);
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

	it('reads NAV/RNV without PBN/, each phase by itself', () => {
		expect(judge(filed('SDRW', 'NAV/RNVD1'), departure)).toEqual(SHOWN);
		const split = filed('SDRW', 'PBN/D1 NAV/RNVD1E2A0 DOF/261224');
		expect(judge(split, departure)).toEqual(SHOWN);
		expect(judge(split, arrival)).toEqual(DECLINED);
	});

	it('finds RNV among the other NAV/ entries, and not in the next field', () => {
		expect(judge(filed('SDRW', 'NAV/SMPX RNVD1A1 DOF/261224'), arrival)).toEqual(SHOWN);
		expect(judge(filed('SDRW', 'NAV/SMPX RMK/TEST RNVD1'), departure)).toEqual(UNSURE);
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

	it('is unsure when NAV/RNV answers for another phase or a wider level', () => {
		expect(judge(filed('SDRW', 'NAV/RNVA1'), departure)).toEqual(UNSURE);
		expect(judge(filed('SDRW', 'NAV/RNVD2'), departure)).toEqual(UNSURE);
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
		const invented = (extra: Partial<NavCriteria>): NavCriteria => ({
			criteria: 'smp-rule',
			equipmentAnyOf: [],
			equipmentAllOf: [],
			surveillanceAnyOf: [],
			qualificationJoin: 'all',
			qualifications: [],
			...extra
		});
		const rnv = (phase: string, level: number) => ({ navClass: 'RNV', phase, level });

		it('needs every letter of an all-of list, and one of an any-of list', () => {
			const rule = invented({ equipmentAnyOf: ['I', 'X'], equipmentAllOf: ['G', 'R'] });
			expect(judge(filed('GIR'), rule)).toEqual(SHOWN);
			expect(judge(filed('GI'), rule)).toEqual(NO_AREA_NAV);
			expect(judge(filed('GR'), rule)).toEqual(NO_AREA_NAV);
		});

		it('does not judge surveillance codes', () => {
			expect(judge(filed('V'), invented({ surveillanceAnyOf: ['SMP'] }))).toEqual(SHOWN);
		});

		it('meets a level with the same or a finer one', () => {
			const rule = invented({ qualifications: [rnv('E', 2)] });
			expect(judge(filed('R', 'NAV/RNVE2'), rule)).toEqual(SHOWN);
			expect(judge(filed('R', 'NAV/RNVE1'), rule)).toEqual(SHOWN);
			expect(judge(filed('R', 'NAV/RNVE99'), rule)).toEqual(UNSURE);
		});

		it('joins qualifications by all or any', () => {
			const qualifications = [rnv('D', 1), rnv('A', 1)];
			const all = invented({ qualifications });
			const any = invented({ qualifications, qualificationJoin: 'any' });
			const departureOnly = filed('R', 'NAV/RNVD1A0');
			expect(judge(departureOnly, all)).toEqual(DECLINED);
			expect(judge(departureOnly, any)).toEqual(SHOWN);
			expect(judge(filed('R', 'NAV/RNVD0A0'), any)).toEqual(DECLINED);
		});
	});
});

describe('eligibility', () => {
	it('lets a filed RNAV 1 airliner fly everything', () => {
		const capability = navCapability(airliner);
		expect(capability.basis).toBe('pbn');
		expect(eligibility(needs('rnav-departure', 'rnav-arrival'), capability)).toBe('yes');
		expect(eligibility(needs('point-to-point'), capability)).toBe('yes');
	});

	it('counts RNAV 2 for point-to-point but not for a SID or STAR', () => {
		const capability = navCapability(rnav2Only);
		expect(eligibility(needs('rnav-arrival'), capability)).toBe('no');
		expect(eligibility(needs('point-to-point'), capability)).toBe('yes');
	});

	it('says no to filed PBN without RNAV 1, even with GPS on board', () => {
		expect(eligibility(needs('rnav-departure'), navCapability(rnav2Only))).toBe('no');
	});

	it('rejects D3 alone unless told to accept it', () => {
		const dmeOnly = plan('MD82/M-SDR/C', 'MD82/Z', 'PBN/D3 /V/');
		expect(navCapability(dmeOnly).rnav1).toBe(false);
		expect(navCapability(dmeOnly, { acceptDmeDmeOnly: true }).rnav1).toBe(true);
	});

	it('asks when Item 10 has G but no R, whatever Item 18 says', () => {
		expect(eligibility(needs('rnav-arrival'), navCapability(gpsNoPbn))).toBe('ask');
		const filedAnyway = plan('B738/M-SDGW/LB1', 'B738/L', 'PBN/D1 /V/');
		expect(eligibility(needs('rnav-arrival'), navCapability(filedAnyway))).toBe('ask');
	});

	it('says no with R in Item 10 but no PBN/ in Item 18', () => {
		const rNoCodes = plan('B738/M-SDGIRW/LB1', 'B738/L', 'DOF/261224 /V/');
		expect(navCapability(rNoCodes).basis).toBe('pbn');
		expect(eligibility(needs('rnav-arrival'), navCapability(rNoCodes))).toBe('no');
	});

	it('asks for an FAA /G suffix as for G in Item 10, and only /G', () => {
		const faaG = plan('B738/M-SDW/C', 'B738/G', '/V/');
		expect(navCapability(faaG).basis).toBe('equipment');
		expect(eligibility(needs('rnav-arrival'), navCapability(faaG))).toBe('ask');
		expect(
			eligibility(needs('rnav-arrival'), navCapability(plan('B77W/H-SDW/C', 'H/B77W/G', '/V/')))
		).toBe('ask');
		// /L is GNSS too, but the rule counts /G alone.
		expect(
			eligibility(needs('rnav-arrival'), navCapability(plan('B738/M-SDW/C', 'B738/L', '/V/')))
		).toBe('no');
	});

	it('still lets Item 10 R decide before an FAA /G', () => {
		const rNoCodes = plan('B738/M-SDRW/C', 'B738/G', '/V/');
		expect(eligibility(needs('rnav-arrival'), navCapability(rNoCodes))).toBe('no');
	});

	it('counts R with PBN/D2, RNAV 1 by DME/DME/IRU, with no G', () => {
		const dmeIru = plan('B738/M-SDIRW/C', 'B738/L', 'PBN/D2 /V/');
		expect(eligibility(needs('rnav-departure', 'rnav-arrival'), navCapability(dmeIru))).toBe('yes');
	});

	it("doesn't count DME with inertial, without G or R", () => {
		expect(eligibility(needs('rnav-arrival'), navCapability(dmeInertial))).toBe('no');
	});

	it('says no to an aircraft with no area navigation, but still gives it plain routes', () => {
		const capability = navCapability(vhfOnly);
		expect(eligibility(needs('rnav-arrival'), capability)).toBe('no');
		expect(eligibility(needs('point-to-point'), capability)).toBe('no');
		expect(eligibility([], capability)).toBe('yes');
	});

	it('never asks about a route with no requirement', () => {
		expect(eligibility([], navCapability(gpsNoPbn))).toBe('yes');
	});

	it('requires PBN/ in strict mode, as real ERAM does', () => {
		const capability = navCapability(gpsNoPbn, { assumeFromEquipment: false });
		expect(capability.basis).toBe('none');
		expect(eligibility(needs('rnav-arrival'), capability)).toBe('no');
	});

	it("treats a plan with only the old FAA suffix as not RNAV: there's no Item 10 to read", () => {
		expect(navCapability(plan('B738/L', 'B738/L', '/V/')).rnav1).toBe(false);
		expect(navCapability(plan('B738', '', '')).areaNav).toBe(false);
	});
});
