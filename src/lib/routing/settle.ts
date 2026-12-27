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
	/** The plan doesn't show the RNAV 1 the route needs, or rule it out: it's assumed. */
	assumed?: true;
	/** An ADR that matched by a crossing line; one without it matched by a transition fix. */
	byLine?: true;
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
			/** The route to give. */
			route: SettledRoute | null;
			/** On a reroute, others as good as `route`, for the controller to pick from; absent if none. */
			alternatives?: SettledRoute[];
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
 * first and stands unless the plan rules it out or allows a better one, a tie settled only by the
 * rank's last number being no better. A plan that neither shows RNAV 1 nor rules it out is taken
 * to have it, and the route is marked `assumed` (the user, 2026-12-26; before, the pilot was
 * asked).
 */
export function settle(
	flight: Flight,
	candidates: Candidate[],
	criteria: NavCriteria[]
): Settlement {
	const path = routeTokens(flight.filedRoute, flight.departure, flight.arrival);
	const toRoute = ({ candidate, state }: Judged): SettledRoute => ({
		id: candidate.id,
		source: candidate.source,
		text: candidate.amendTo(path),
		label: candidate.label,
		...(state === 'unsure' ? { assumed: true } : {}),
		...(candidate.byLine ? { byLine: true } : {})
	});
	const describe = (from: Judged | undefined) => (from ? toRoute(from) : null);

	const ranked = [...candidates]
		.sort((a, b) => compareRanks(a.rank, b.rank))
		.map((candidate) => judgeCandidate(flight, candidate, criteria))
		.filter(({ candidate, state }) => !(candidate.hidesRest && state === 'ruled-out'));
	const last = ranked.findIndex(({ candidate }) => candidate.hidesRest);
	const judged = last === -1 ? ranked : ranked.slice(0, last + 1);
	// The filed text can fit several: one the plan allows makes it right, whatever ranks above
	// (ict 0016, 0020).
	const filedAs = judged.filter(({ candidate }) => candidate.filedBy(path));
	const filed = filedAs.find(({ state }) => state !== 'ruled-out') ?? filedAs[0];
	const assignable = judged.filter(({ candidate }) => candidate.assignable);
	// The best the plan doesn't rule out: what it leaves unsure is assumed.
	const best = assignable.find(({ state }) => state !== 'ruled-out');
	const route = describe(best);
	const others = assignable.filter(
		(other) =>
			best &&
			other !== best &&
			other.state !== 'ruled-out' &&
			arePeers(other.candidate, best.candidate)
	);
	const alternatives = others.length > 0 ? { alternatives: others.map(toRoute) } : {};

	if (filed && filed.state !== 'ruled-out') {
		const { needsCoordination, assignable: givable } = filed.candidate;
		if (needsCoordination) {
			return { kind: 'issue', issue: 'coordinate', filed: describe(filed), route, note: null };
		}
		if (
			givable &&
			best &&
			judged.indexOf(best) < judged.indexOf(filed) &&
			!arePeers(best.candidate, filed.candidate)
		) {
			return {
				kind: 'issue',
				issue: 'reroute',
				filed: describe(filed),
				route,
				...alternatives,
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
	if (!best) {
		return { kind: 'valid', reason: 'no-route', filed: describe(filed), route: null };
	}
	return {
		kind: 'issue',
		issue: 'reroute',
		filed: describe(filed),
		route,
		...alternatives,
		note: filed ? ruledOutNote(filed) : null
	};
}

/**
 * Ranked alike in all but the last number, which only settles a tie: neither is better, so the
 * controller may pick between them and a flight that filed one isn't moved to the other (ict 0019,
 * 0021). A rank of one number has nothing before the last to share, so it has no peers.
 */
function arePeers(a: Candidate, b: Candidate): boolean {
	return (
		a.rank.length > 1 &&
		a.rank.length === b.rank.length &&
		a.rank.slice(0, -1).every((number, i) => number === b.rank[i])
	);
}

/**
 * Whether a controller must coordinate before giving this route, or before leaving the flight on
 * the one it `filed`: the only place it's decided. `candidates` are those the flight was settled
 * from. Never for the route `settle` gives or one tied with it, nor for a CDR the FAA says needs
 * none while no event route applies. Any other route needs it, as does leaving a flight that needs
 * a reroute on its own.
 */
export function needsCoordination(
	settlement: Settlement,
	chosen: Pick<Candidate, 'id' | 'source' | 'needsCoordination'> | 'filed',
	candidates: Candidate[]
): boolean {
	if (chosen === 'filed') return settlement.kind === 'issue' && settlement.issue === 'reroute';
	const settledFrom = ({ id, source }: Pick<Candidate, 'id' | 'source'>) =>
		candidates.find((candidate) => candidate.id === id && candidate.source === source);
	const best = settlement.route && settledFrom(settlement.route);
	const same = settledFrom(chosen);
	if (best && same && (same === best || arePeers(same, best))) return false;
	const event = candidates.some(({ source }) => source === 'event');
	return event || chosen.source !== 'cdr' || chosen.needsCoordination;
}

export function compareRanks(a: number[], b: number[]): number {
	for (let i = 0; i < Math.min(a.length, b.length); i++) {
		if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
	}
	return a.length - b.length;
}

/** The worst of what the plan says about each requirement; none means shown. */
export function judgeCandidate(
	flight: Flight,
	candidate: Candidate,
	criteria: NavCriteria[]
): Judged {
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
