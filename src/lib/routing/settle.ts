import type { Candidate } from './candidate';
import type { Flight } from './flight';
import { judge, type NavCriteria, type NavState } from './pbn';
import { routeTokens } from './route-text';

export type SettledRoute = {
	id: string;
	source: Candidate['source'];
	/** As a controller types it. */
	text: string;
	label: string | null;
};

/** What to do about one flight: nothing, and why; or an issue, with the route to give. */
export type Settlement =
	| {
			kind: 'valid';
			/** `accepted`: filed a route ICT takes when filed but never gives. */
			reason: 'as-filed' | 'accepted' | 'no-route';
			filed: SettledRoute | null;
			/** The best route the plan shows they can fly, for a way back. */
			route: SettledRoute | null;
	  }
	| {
			kind: 'issue';
			issue: 'reroute' | 'coordinate';
			filed: SettledRoute | null;
			/** The route to give without asking the pilot anything. */
			route: SettledRoute | null;
			/** A better route, or the only one, to give once the pilot confirms they can fly it. */
			askRoute: SettledRoute | null;
			/** Why the filed route was ruled out. */
			note: string | null;
	  };

type Judged = {
	candidate: Candidate;
	state: NavState;
	/** The criteria ruled out, and why. */
	ruledOut: { criteria: string; reason: string }[];
};

/**
 * The rules, and the only place they live (ict 0014, 0016, 0018): the filed route is looked at
 * first and stands unless the plan rules it out or shows a better one; a route the plan leaves
 * unsure is never given without asking the pilot.
 */
export function settle(
	flight: Flight,
	candidates: Candidate[],
	criteria: NavCriteria[]
): Settlement {
	const path = routeTokens(flight.filedRoute, flight.departure, flight.arrival);
	const describe = (from: Judged | undefined): SettledRoute | null => {
		if (!from) return null;
		const { id, source, label, amendTo } = from.candidate;
		return { id, source, text: amendTo(path), label };
	};

	const judged = [...candidates]
		.sort((a, b) => compareRanks(a.rank, b.rank))
		.map((candidate) => judgeCandidate(flight, candidate, criteria));
	const filed = judged.find(({ candidate }) => candidate.filedBy(path));
	const assignable = judged.filter(({ candidate }) => candidate.assignable);
	const bestShown = assignable.find(({ state }) => state === 'shown');
	const bestPossible = assignable.find(({ state }) => state !== 'ruled-out');
	const route = describe(bestShown);

	if (filed && filed.state !== 'ruled-out') {
		const { needsCoordination, assignable: givable } = filed.candidate;
		if (needsCoordination) {
			return {
				kind: 'issue',
				issue: 'coordinate',
				filed: describe(filed),
				route,
				askRoute: null,
				note: null
			};
		}
		if (givable && bestShown && judged.indexOf(bestShown) < judged.indexOf(filed)) {
			return {
				kind: 'issue',
				issue: 'reroute',
				filed: describe(filed),
				route,
				askRoute: null,
				note: null
			};
		}
		return {
			kind: 'valid',
			reason: givable ? 'as-filed' : 'accepted',
			filed: describe(filed),
			route
		};
	}

	// Nothing to give: leave the flight alone.
	if (!bestPossible) {
		return { kind: 'valid', reason: 'no-route', filed: describe(filed), route: null };
	}
	const possible = describe(bestPossible);
	return {
		kind: 'issue',
		issue: 'reroute',
		filed: describe(filed),
		route,
		askRoute: possible?.text === route?.text ? null : possible,
		note: filed ? ruledOutNote(filed) : null
	};
}

function compareRanks(a: number[], b: number[]): number {
	for (let i = 0; i < Math.min(a.length, b.length); i++) {
		if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
	}
	return a.length - b.length;
}

/** The worst of what the plan says about each requirement; none means shown. */
function judgeCandidate(flight: Flight, candidate: Candidate, criteria: NavCriteria[]): Judged {
	let state: NavState = 'shown';
	const ruledOut: Judged['ruledOut'] = [];
	for (const name of candidate.requirements) {
		const found = criteria.find((known) => known.criteria === name);
		if (!found) {
			warnUnknown(name);
			continue;
		}
		const verdict = judge(flight.plan, found);
		if (verdict.state === 'ruled-out') {
			state = 'ruled-out';
			ruledOut.push({ criteria: name, reason: verdict.reason ?? '' });
		} else if (verdict.state === 'unsure' && state === 'shown') {
			state = 'unsure';
		}
	}
	return { candidate, state, ruledOut };
}

const warned = new Set<string>();

/** Once for each name: every flight is settled again on each refresh. */
function warnUnknown(name: string): void {
	if (warned.has(name)) return;
	warned.add(name);
	console.warn(`No definition for navigation criteria "${name}": treated as shown`);
}

function ruledOutNote({ candidate, ruledOut }: Judged): string {
	const needing = ruledOut.some(({ criteria }) => criteria !== 'point-to-point')
		? 'RNAV 1'
		: 'RNAV';
	const reasons = [...new Set(ruledOut.map(({ reason }) => reason))].join(' and ');
	return `Filed ${candidate.label ?? 'a route'} needing ${needing}, but the plan shows ${reasons}.`;
}
