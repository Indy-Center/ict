/**
 * Navigation eligibility: can this VATSIM flight fly a route's navigation requirement?
 *
 * A route carries `navRequirements`, a list of criteria; all must be met, and an empty list
 * means anyone can fly it:
 *   - `rnav-departure`: starts with an RNAV SID, needs RNAV 1.
 *   - `rnav-arrival`: ends with an RNAV STAR, needs RNAV 1.
 *   - `point-to-point`: goes direct between waypoints, needs any area navigation.
 *
 * A pilot says what the aircraft can do in two places in the flight plan:
 *
 *   1. `remarks` (Item 18) holds `PBN/A1B1C1D1O1S1`: two-character codes, a navigation
 *      specification letter and a sensor digit. What matters here:
 *        D1 D2 D4   RNAV 1 (D3, DME/DME only, isn't accepted by the FAA)
 *        O1 O2      RNP 1, which covers RNAV 1
 *        C1 C2 C4   RNAV 2: en route only, not enough for a SID or STAR
 *      PBN codes don't say departure or arrival: one RNAV 1 capability covers both.
 *
 *   2. `aircraft` (Item 10) looks like `B738/M-SDE2E3GIJ4RW/LB1D1`: type / wake - equipment /
 *      surveillance. Only G (GPS), D (DME), I (inertial) and R (PBN approved) matter. The
 *      `D1` at the end is a transponder code, not RNAV 1, so the parts are parsed, never the
 *      whole string searched.
 *
 * PBN/ is used when it's there. Some pilots leave it out, so then the equipment letters are
 * read instead, and a match is "ask" rather than "yes": GPS on board isn't an RNAV 1 approval,
 * so the controller confirms with the pilot first.
 */

export type NavCriteria = 'rnav-departure' | 'rnav-arrival' | 'point-to-point';

export type NavRequirement = {
	criteria: NavCriteria;
	/** ERAM's RoutePriority, as published. Not used for eligibility or ordering. */
	priority: number | null;
};

/** The parts of a VATSIM `flight_plan` this module reads. */
export type NavFlightPlan = {
	aircraft: string;
	aircraft_faa: string;
	remarks: string;
};

export type NavCapability = {
	/** Can fly RNAV SIDs and STARs. */
	rnav1: boolean;
	/** Has any area navigation, so can go direct between waypoints. */
	areaNav: boolean;
	/** Where the answer came from: filed PBN/ codes, equipment letters, or nothing usable. */
	basis: 'pbn' | 'equipment' | 'none';
	pbnCodes: string[];
	equipment: string[];
};

export type NavOptions = {
	/**
	 * Real ERAM gives RNAV routes only to flights that file PBN/. On VATSIM some pilots leave
	 * it out, so by default capability is read from the equipment letters when PBN/ is
	 * missing. Set false to require PBN/ as the real system does.
	 */
	assumeFromEquipment?: boolean;
	/** Count D3 (RNAV 1 by DME/DME only) as RNAV 1. The FAA doesn't, so false by default. */
	acceptDmeDmeOnly?: boolean;
};

const VALID_PBN = new Set([
	'A1',
	'B1',
	'B2',
	'B3',
	'B4',
	'B5',
	'B6',
	'C1',
	'C2',
	'C3',
	'C4',
	'D1',
	'D2',
	'D3',
	'D4',
	'L1',
	'O1',
	'O2',
	'O3',
	'O4',
	'S1',
	'S2',
	'T1',
	'T2'
]);

const RNAV1 = ['D1', 'D2', 'D4', 'O1', 'O2'];
const RNAV2 = ['C1', 'C2', 'C4'];

/** PBN codes from remarks: `… PBN/A1B1C1D1 DOF/…` gives `["A1", "B1", "C1", "D1"]`. */
export function parsePbnCodes(remarks: string | null | undefined): string[] {
	const field = /(?:^|\s)PBN\/(\S+)/i.exec(remarks ?? '');
	if (!field) return [];
	// Letter-digit pairs, so junk such as a doubled "PBN" prefix is skipped.
	const pairs = field[1].toUpperCase().match(/[A-Z]\d/g) ?? [];
	return [...new Set(pairs.filter((code) => VALID_PBN.has(code)))];
}

/** Equipment codes from the aircraft field: `B738/M-SDGIRW/LB1` gives `S D G I R W`. */
export function parseEquipment(aircraft: string | null | undefined): string[] {
	const text = aircraft ?? '';
	const dash = text.indexOf('-');
	if (dash === -1) return [];
	const equipment = text
		.slice(dash + 1)
		.split('/')[0]
		.toUpperCase();
	return equipment.match(/[A-Z]\d?/g) ?? [];
}

/** The FAA suffix letter: `H/B77W/L` gives `L`. Empty when there's none. */
function faaSuffix(aircraftFaa: string | null | undefined): string {
	const parts = (aircraftFaa ?? '').toUpperCase().split('/');
	const last = parts[parts.length - 1];
	return parts.length > 1 && last.length === 1 ? last : '';
}

export function navCapability(plan: NavFlightPlan, options: NavOptions = {}): NavCapability {
	const { assumeFromEquipment = true, acceptDmeDmeOnly = false } = options;
	const pbnCodes = parsePbnCodes(plan.remarks);
	const equipment = parseEquipment(plan.aircraft);
	const filed = (codes: string[]) => codes.some((code) => pbnCodes.includes(code));

	if (pbnCodes.length > 0) {
		const rnav1 = filed(acceptDmeDmeOnly ? [...RNAV1, 'D3', 'O3'] : RNAV1);
		// Any RNAV or RNP specification can navigate direct to a waypoint.
		const areaNav = rnav1 || filed(RNAV2) || pbnCodes.some((code) => 'ABCDLO'.includes(code[0]));
		return { rnav1, areaNav, basis: 'pbn', pbnCodes, equipment };
	}

	if (!assumeFromEquipment) {
		return { rnav1: false, areaNav: false, basis: 'none', pbnCodes, equipment };
	}

	if (equipment.length > 0) {
		const has = (letter: string) => equipment.includes(letter);
		// The FAA pairs RNAV 1 with GPS, or with DME and inertial.
		const rnav1 = has('G') || (has('D') && has('I'));
		const areaNav = rnav1 || has('I') || has('R');
		return { rnav1, areaNav, basis: 'equipment', pbnCodes, equipment };
	}

	// Last resort: an old-style FAA suffix with no ICAO equipment at all.
	const suffix = faaSuffix(plan.aircraft_faa) || faaSuffix(plan.aircraft);
	const gnss = suffix !== '' && 'GLSV'.includes(suffix);
	const rnavNoGnss = suffix !== '' && 'IZYC'.includes(suffix);
	if (gnss || rnavNoGnss) {
		return { rnav1: gnss, areaNav: true, basis: 'equipment', pbnCodes, equipment };
	}
	return { rnav1: false, areaNav: false, basis: 'none', pbnCodes, equipment };
}

/**
 * - `yes`: the pilot filed PBN/ codes that meet every requirement, or there are none.
 * - `ask`: no PBN/ filed, but the equipment letters suggest the aircraft can; the controller
 *   confirms with the pilot before issuing the route.
 * - `no`: the requirements aren't met.
 */
export type Eligibility = 'yes' | 'ask' | 'no';

export function eligibility(
	requirements: NavRequirement[],
	capability: NavCapability
): Eligibility {
	if (requirements.length === 0) return 'yes';
	const met = requirements.every((requirement) =>
		requirement.criteria === 'point-to-point' ? capability.areaNav : capability.rnav1
	);
	if (!met) return 'no';
	return capability.basis === 'pbn' ? 'yes' : 'ask';
}
