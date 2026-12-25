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

/**
 * What one named criteria asks of a flight plan, as ERAM's adaptation defines it (ict 0017).
 * The equipment lists are Item 10 letters.
 */
export type NavCriteria = {
	criteria: string;
	/** Any one of these will do. Empty asks for none. */
	equipmentAnyOf: string[];
	/** Every one of these is needed. */
	equipmentAllOf: string[];
	/** Served, but not judged: treated as met. */
	surveillanceAnyOf: string[];
	qualificationJoin: 'all' | 'any';
	/** The accuracy (`level`, in nautical miles) needed in a phase: `D`, `A` or `E`. */
	qualifications: { navClass: string; phase: string; level: number }[];
};

/** The criteria the CMS's routes name, as ZID's adaptation defines them. */
export const DEFAULT_NAV_CRITERIA: NavCriteria[] = [
	{
		criteria: 'rnav-departure',
		equipmentAnyOf: ['R'],
		equipmentAllOf: [],
		surveillanceAnyOf: [],
		qualificationJoin: 'all',
		qualifications: [{ navClass: 'RNV', phase: 'D', level: 1 }]
	},
	{
		criteria: 'rnav-arrival',
		equipmentAnyOf: ['R'],
		equipmentAllOf: [],
		surveillanceAnyOf: [],
		qualificationJoin: 'all',
		qualifications: [{ navClass: 'RNV', phase: 'A', level: 1 }]
	},
	{
		criteria: 'point-to-point',
		equipmentAnyOf: ['G', 'I', 'R', 'X'],
		equipmentAllOf: [],
		surveillanceAnyOf: [],
		qualificationJoin: 'all',
		qualifications: []
	}
];

export type NavRequirement = {
	/** The name of a `NavCriteria`, such as `rnav-departure`. */
	criteria: string;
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

/**
 * The levels Item 18's NAV/RNV states, by phase: `NAV/RNVD1E2A0` gives D 1, E 2 and A 0. A 0
 * declines RNAV for the phase.
 */
function statedLevels(remarks: string | null | undefined): Map<string, number> {
	const text = (remarks ?? '').toUpperCase();
	// The field runs until the next one, which starts with its own `XXX/`.
	const field = /(?:^|\s)NAV\/(\S*(?:\s+[^\s/]+(?=\s|$))*)/.exec(text)?.[1] ?? '';
	const entry = field.split(/\s+/).find((token) => token.startsWith('RNV')) ?? '';
	const pairs = entry.slice(3).matchAll(/([A-Z])(\d+(?:\.\d+)?)/g);
	return new Map([...pairs].map(([, phase, level]) => [phase, Number(level)]));
}

/**
 * What a plan says about one criteria (ict 0016):
 * - `shown`: the plan proves it.
 * - `ruled-out`: the pilot declined it, or filed properly and it isn't there; `reason` says which.
 * - `unsure`: neither. The pilot may fly what they filed, but is asked before being given a
 *   route that needs it.
 */
export type NavState = 'shown' | 'ruled-out' | 'unsure';

export type Judgement = { state: NavState; reason: string | null };

/** The only place a plan's equipment is read. */
export function judge(
	plan: NavFlightPlan,
	criteria: NavCriteria,
	options: Pick<NavOptions, 'acceptDmeDmeOnly'> = {}
): Judgement {
	const shown: Judgement = { state: 'shown', reason: null };
	const unsure: Judgement = { state: 'unsure', reason: null };
	const ruledOut = (reason: string): Judgement => ({ state: 'ruled-out', reason });

	const equipment = parseEquipment(plan.aircraft);
	const has = (letter: string) => equipment.includes(letter);
	const { equipmentAnyOf, equipmentAllOf, qualifications } = criteria;
	const equipped =
		(equipmentAnyOf.length === 0 || equipmentAnyOf.some(has)) && equipmentAllOf.every(has);

	if (qualifications.length === 0) {
		return equipped ? shown : ruledOut('no area navigation equipment filed');
	}

	const pbnCodes = parsePbnCodes(plan.remarks);
	const accepted = options.acceptDmeDmeOnly ? [...RNAV1, 'D3', 'O3'] : RNAV1;
	const rnav1 = accepted.some((code) => pbnCodes.includes(code));
	const stated = statedLevels(plan.remarks);
	/** The plan's level where a qualification asks for one, null when it doesn't say. */
	const levels = qualifications.map(({ navClass, phase }) => {
		if (navClass !== 'RNV') return null;
		// That a PBN/ code for RNAV 1 gives level 1 is ICT's own step (ict 0017).
		return stated.get(phase) ?? (rnav1 && 'DA'.includes(phase) ? 1 : null);
	});
	const joined = (test: (level: number | null, i: number) => boolean) =>
		criteria.qualificationJoin === 'any' ? levels.some(test) : levels.every(test);
	const qualified = joined(
		(level, i) => level !== null && level !== 0 && level <= qualifications[i].level
	);
	// Declined when what's left can't meet the join: one 0 under `all`, every one under `any`.
	const declined = !joined((level) => level !== 0);

	if (declined) return ruledOut('declined RNAV in NAV/RNV');
	if (!equipped) {
		// The quick FAA filing: likely RNAV capable, though ERAM would refuse it (ict 0016).
		const gnss = has('G') || faaSuffix(plan.aircraft_faa) === 'G';
		return gnss ? unsure : ruledOut('no RNAV equipment filed');
	}
	if (qualified) return shown;
	if (pbnCodes.length > 0 && (!rnav1 || levels.includes(null))) {
		return ruledOut("PBN/ codes don't include RNAV 1");
	}
	return unsure;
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
