/**
 * What a flight plan's equipment says about the navigation a route needs.
 *
 * A route names its needs as criteria; all must be met, and none means anyone can fly it:
 *   - `rnav-departure`: starts with an RNAV SID, needs RNAV 1.
 *   - `rnav-arrival`: ends with an RNAV STAR, needs RNAV 1.
 *   - `point-to-point`: goes direct between waypoints, needs any area navigation, which the FAA
 *     calls general RNAV: "the ability to fly direct from one navaid or waypoint to another".
 *
 * The FAA's own account of how ERAM reads a plan is its En Route Automation Flight Planning
 * Interface Guide, version 3.2 of 2025-08-20, cited here as "the FAA guide". Section 4.2.3:
 * ERAM "processes codes in Item 18 PBN/ to determine eligibility for automated preferred
 * routings and for SIDs and STARs".
 *
 * `judge` answers for one criteria: shown, ruled out or unsure (ict 0016). What to do about the
 * answer is `settle`'s.
 *
 * Where the equipment is:
 *   - `aircraft` (Item 10) looks like `B738/M-SDE2E3GIJ4RW/LB1D1`: type / wake - equipment /
 *     surveillance. The `D1` at the end is a transponder code, not RNAV 1, so the parts are
 *     parsed, never the whole string searched.
 *   - `remarks` (Item 18) holds `PBN/A1B1C1D1O1S1`: two-character codes, a navigation
 *     specification letter and a sensor digit. What matters here:
 *       D1 D2 D4   RNAV 1 (the FAA guide, 4.2.3). D3, DME/DME only, "is never adequate"
 *                  (Appendix C.1).
 *       O1 O2      RNP 1, which is "eligible for all RNAV 1 and RNAV 2 routes" (Appendix C.2).
 *                  ICT has no RNP 1 criteria of its own yet: O1 and O2 count only as RNAV 1.
 *       C1 C2 C4   RNAV 2 (4.2.3), for a criteria that asks no more
 *     PBN codes don't say departure or arrival: a code covers every phase, as in ERAM, which
 *     "will assume that the flight is eligible for both departure and arrival routes" (4.2.4).
 *   - `remarks` may also hold `NAV/RNVD1E2A1`: the RNAV level for each phase, 0 to decline it.
 *     Only the 0 is read. A level there proves nothing (the user, 2026-12-26; ict 0026):
 *     SimBrief writes `NAV/RNVD1E2A1` into plans whose pilot never set it, so a 747 with
 *     `PBN/A1B5L1` was shown as RNAV 1 on that line alone. PBN/ is the only proof, and the
 *     FAA guide agrees: ERAM's eligibility is read from PBN/, and codes in NAV/ are "not
 *     necessary for FAA processing" (Appendix C.3).
 *
 * Two places ICT differs from ERAM on purpose. A plan with `R` or `G` and no PBN/ code has no
 * RNAV 1 eligibility in ERAM; ICT assumes it (ict 0025). And `point-to-point` is met here by
 * the Item 10 letters ZID's adaptation names; the FAA guide says only that any PBN/ code is
 * sufficient for general RNAV.
 */

/**
 * What one criteria asks of a flight plan, as `GET /api/routing/v2/nav-criteria` serves it in
 * ERAM's terms (ict 0034), known by its facility and id together.
 */
export type NavCriteria = {
	/** The center that owns it; `ICT` on one of ICT's own. */
	facility: string;
	/** As the file writes it. */
	id: string;
	/** False for one a record names that the CMS has no definition of: the rest is then empty. */
	defined: boolean;
	/** The equipment group the letters are from. */
	group: { facility: string; id: string } | null;
	/** Item 10 letters. Any one of these will do. Empty asks for none. */
	icaoCommNavList: string[];
	/** Item 10 letters. Every one of these is needed. */
	corequisiteIcaoCommNavList: string[];
	/** Served, but not judged: treated as met. */
	icaoSurvList: string | null;
	/** The accuracy (`routeNavLevel`, in nautical miles) needed in a phase: `D`, `A` or `E`. */
	navQualification: {
		conjunction: 'AND' | 'OR';
		data: {
			routeNavMethod: string;
			routeNavClass: string;
			routeNavPhase: string;
			routeNavLevel: number;
		}[];
	} | null;
	/** Served, but not judged: treated as met. */
	advancedNavCapabilityList: string[];
};

/** One of ICT's own, for RNAV 1 in a phase or, with none, for any area navigation. */
const builtIn = (id: string, icaoCommNavList: string[], routeNavPhase?: string): NavCriteria => ({
	facility: 'ICT',
	id,
	defined: true,
	group: null,
	icaoCommNavList,
	corequisiteIcaoCommNavList: [],
	icaoSurvList: null,
	navQualification: routeNavPhase
		? {
				conjunction: 'AND',
				data: [{ routeNavMethod: '', routeNavClass: 'RNV', routeNavPhase, routeNavLevel: 1 }]
			}
		: null,
	advancedNavCapabilityList: []
});

/**
 * ICT's own criteria, for what a row says of a plan's navigation (`navBasis`) and for the sample
 * routes. No route from the CMS is judged by them.
 */
export const DEFAULT_NAV_CRITERIA: NavCriteria[] = [
	builtIn('rnav-departure', ['R'], 'D'),
	builtIn('rnav-arrival', ['R'], 'A'),
	builtIn('point-to-point', ['G', 'I', 'R', 'X'])
];

/** The parts of a VATSIM `flight_plan` this module reads. */
export type NavFlightPlan = {
	aircraft: string;
	aircraft_faa: string;
	remarks: string;
};

export type NavOptions = {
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
/** RNAV 2. C3, DME/DME only, is left out as D3 is. */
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
 * declines RNAV for the phase, and is the only level `judge` uses.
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
 * - `unsure`: neither. `settle` takes the plan to have it, and marks the route `assumed`.
 */
export type NavState = 'shown' | 'ruled-out' | 'unsure';

export type Judgement = { state: NavState; reason: string | null };

/** The only place a plan's equipment is read. */
export function judge(
	plan: NavFlightPlan,
	criteria: NavCriteria,
	options: NavOptions = {}
): Judgement {
	const shown: Judgement = { state: 'shown', reason: null };
	const unsure: Judgement = { state: 'unsure', reason: null };
	const ruledOut = (reason: string): Judgement => ({ state: 'ruled-out', reason });

	const equipment = parseEquipment(plan.aircraft);
	const has = (letter: string) => equipment.includes(letter);
	const { icaoCommNavList, corequisiteIcaoCommNavList, navQualification } = criteria;
	const qualifications = navQualification?.data ?? [];
	const equipped =
		(icaoCommNavList.length === 0 || icaoCommNavList.some(has)) &&
		corequisiteIcaoCommNavList.every(has);

	if (qualifications.length === 0) {
		return equipped ? shown : ruledOut('no area navigation equipment filed');
	}

	const pbnCodes = parsePbnCodes(plan.remarks);
	const accepted = options.acceptDmeDmeOnly ? [...RNAV1, 'D3', 'O3'] : RNAV1;
	const rnav1 = accepted.some((code) => pbnCodes.includes(code));
	const rnav2 = RNAV2.some((code) => pbnCodes.includes(code));
	// That a PBN/ code gives a level, in every phase, is ICT's own step (ict 0017).
	const pbnLevel = rnav1 ? 1 : rnav2 ? 2 : null;
	const stated = statedLevels(plan.remarks);
	/** The plan's level where a qualification asks for one, null when it doesn't say. */
	const levels = qualifications.map(({ routeNavClass, routeNavPhase }) => {
		if (routeNavClass !== 'RNV') return null;
		// NAV/RNV can decline a phase and prove nothing: only PBN/ gives a level (ict 0026).
		return stated.get(routeNavPhase) === 0 ? 0 : pbnLevel;
	});
	const joined = (test: (level: number | null, i: number) => boolean) =>
		navQualification?.conjunction === 'OR' ? levels.some(test) : levels.every(test);
	const qualified = joined(
		(level, i) => level !== null && level !== 0 && level <= qualifications[i].routeNavLevel
	);
	// Declined when what's left can't meet the join: one 0 under `AND`, every one under `OR`.
	const declined = !joined((level) => level !== 0);

	if (declined) return ruledOut('declined RNAV in NAV/RNV');
	if (!equipped) {
		// The quick FAA filing: likely RNAV capable, though ERAM would refuse it (ict 0016).
		const gnss = has('G') || faaSuffix(plan.aircraft_faa) === 'G';
		return gnss ? unsure : ruledOut('no RNAV equipment filed');
	}
	if (qualified) return shown;
	// Filed properly, and it isn't there. With no PBN/ at all, the plan doesn't say.
	return pbnCodes.length > 0 ? ruledOut("PBN/ codes don't include RNAV 1") : unsure;
}
