import { describe, expect, it } from 'vitest';
import {
	eligibility,
	navCapability,
	parseEquipment,
	parsePbnCodes,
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
