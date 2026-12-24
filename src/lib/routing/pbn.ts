/**
 * Navigation eligibility: can this VATSIM flight fly a route's navigation requirement?
 *
 * A route carries `navRequirements`, a list of criteria; all must be met, and an empty list
 * means anyone can fly it:
 *   - `rnav-departure`: starts with an RNAV SID, needs RNAV 1.
 *   - `rnav-arrival`: ends with an RNAV STAR, needs RNAV 1.
 *   - `point-to-point`: goes direct between waypoints, needs any area navigation.
 *
 * The rule (set by the user on 2026-12-24), Item 10 first:
 *
 *   1. Item 10 has R (PBN approved): Item 18's PBN/ codes decide. Codes that meet the
 *      requirement mean it can; anything else, PBN/ missing included, means it can't.
 *   2. No R, but G (GNSS) in Item 10, or an FAA `/G` suffix: the controller is asked to check
 *      with the pilot ("ask").
 *   3. Neither: it can't. DME with inertial doesn't count, nor do other FAA suffixes (only /G).
 *
 * Where they are:
 *   - `aircraft` (Item 10) looks like `B738/M-SDE2E3GIJ4RW/LB1D1`: type / wake - equipment /
 *     surveillance. The `D1` at the end is a transponder code, not RNAV 1, so the parts are
 *     parsed, never the whole string searched.
 *   - `remarks` (Item 18) holds `PBN/A1B1C1D1O1S1`: two-character codes, a navigation
 *     specification letter and a sensor digit. What matters here:
 *       D1 D2 D4   RNAV 1 (D3, DME/DME only, isn't accepted by the FAA)
 *       O1 O2      RNP 1, which covers RNAV 1
 *       C1 C2 C4   RNAV 2: en route only, not enough for a SID or STAR
 *     PBN codes don't say departure or arrival: one RNAV 1 capability covers both.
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
	/**
	 * Where the answer came from: `pbn` Item 10's R with Item 18's codes, `equipment` G
	 * without R (so the controller asks), `none` neither.
	 */
	basis: 'pbn' | 'equipment' | 'none';
	pbnCodes: string[];
	equipment: string[];
};

export type NavOptions = {
	/** False leaves out the G-without-R case, the routes the controller would have to ask about. */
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

/** The FAA suffix letter: `B738/G` and `H/B77W/G` give `G`. Empty when there's none. */
export function faaSuffix(aircraftFaa: string | null | undefined): string {
	const parts = (aircraftFaa ?? '').toUpperCase().split('/');
	const last = parts[parts.length - 1];
	return parts.length > 1 && last.length === 1 ? last : '';
}

export function navCapability(plan: NavFlightPlan, options: NavOptions = {}): NavCapability {
	const { assumeFromEquipment = true, acceptDmeDmeOnly = false } = options;
	const pbnCodes = parsePbnCodes(plan.remarks);
	const equipment = parseEquipment(plan.aircraft);
	const has = (letter: string) => equipment.includes(letter);
	const filed = (codes: string[]) => codes.some((code) => pbnCodes.includes(code));

	// 1. R: Item 18 decides, and no codes means no.
	if (has('R')) {
		const rnav1 = filed(acceptDmeDmeOnly ? [...RNAV1, 'D3', 'O3'] : RNAV1);
		// Any RNAV or RNP specification can navigate direct to a waypoint.
		const areaNav = rnav1 || filed(RNAV2) || pbnCodes.some((code) => 'ABCDLO'.includes(code[0]));
		return { rnav1, areaNav, basis: 'pbn', pbnCodes, equipment };
	}

	// 2. G without R, in Item 10 or as the FAA suffix: likely, but the controller asks.
	if ((has('G') || faaSuffix(plan.aircraft_faa) === 'G') && assumeFromEquipment) {
		return { rnav1: true, areaNav: true, basis: 'equipment', pbnCodes, equipment };
	}

	// 3. Neither.
	return { rnav1: false, areaNav: false, basis: 'none', pbnCodes, equipment };
}

/**
 * - `yes`: Item 10 has R and Item 18's codes meet every requirement, or there are none.
 * - `ask`: G without R (Item 10 or FAA `/G`); the controller confirms RNAV with the pilot
 *   before issuing the route.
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
