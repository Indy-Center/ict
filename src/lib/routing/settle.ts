import type { Candidate } from './candidate';
import type { Flight } from './flight';
import type { FinalSettlement } from './listed';
import { judge, type JudgedCriteria, type NavState } from './pbn';
import { routeTokens } from './route-text';

export type SettledRoute = {
	/** As on the candidate; null too on a saved choice's, whose row doesn't keep the center. */
	artcc: string | null;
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
	/** The criteria ruled out, by id, and why. */
	ruledOut: { id: string; reason: string }[];
};

/** A route the plan allows. */
export type Able = {
	candidate: Candidate;
	/** The plan neither shows what the route needs nor rules it out: RNAV 1 is assumed. */
	assumed: boolean;
};

/**
 * The first step, and the only place a route is dropped for equipment (the user, 2026-12-28):
 * the candidates the flight can fly, best ranked first, with those its plan rules out set apart.
 * Everything after this works from `routes` and never asks about equipment again; `ruledOut` is
 * kept only to say why a filed route isn't one. A plan that neither shows RNAV 1 nor rules it out
 * is taken to have it, and the route is `assumed` (the user, 2026-12-26).
 */
export function flyable(
	flight: Flight,
	candidates: Candidate[]
): { routes: Able[]; ruledOut: Judged[] } {
	const judged = [...candidates]
		.sort((a, b) => compareRanks(a.rank, b.rank))
		.map((candidate) => judgeCandidate(flight, candidate));
	return {
		routes: judged
			.filter(({ state }) => state !== 'ruled-out')
			.map(({ candidate, state }) => ({ candidate, assumed: state === 'unsure' })),
		ruledOut: judged.filter(({ state }) => state === 'ruled-out')
	};
}

/**
 * The order a route is looked for in, each tier only when the one before has nothing the flight
 * can fly (ict 0010, 0029): an event route in its window, then ADAR, manual and RMT routes, then
 * ADRs. A CDR is in none: it is never given, and is accepted when filed beside any tier but an
 * event's (ict 0006, 0013).
 */
const TIERS: Candidate['source'][][] = [['event'], ['adar', 'manual', 'rmt'], ['adr']];
const EVENT_TIER = 0;

const tierOf = (source: Candidate['source']) => TIERS.findIndex((tier) => tier.includes(source));

/** True when one of these is a route of the tiers before the ADRs. */
export function hasRoute(routes: Able[]): boolean {
	return routes.some(({ candidate }) => ![-1, TIERS.length - 1].includes(tierOf(candidate.source)));
}

/**
 * The second step: of the routes the flight can fly, those of the first tier that has one, with
 * the CDRs that tier allows. A route that hides the rest, a silent record with no clearance text
 * (ict 0020, 0034), ends the list. `tier` is the tier's place, or one past the last when no tier has
 * a route.
 */
function cascade(routes: Able[]): { among: Able[]; tier: number } {
	const found = TIERS.findIndex((tier) =>
		routes.some(({ candidate }) => tier.includes(candidate.source))
	);
	const tier = found === -1 ? TIERS.length : found;
	const kept = routes.filter(({ candidate: { source } }) =>
		source === 'cdr' ? tier !== EVENT_TIER : tierOf(source) === tier
	);
	const last = kept.findIndex(({ candidate }) => candidate.hidesRest);
	return { among: last === -1 ? kept : kept.slice(0, last + 1), tier };
}

/**
 * The rules, and the only place they live (ict 0014, 0016, 0018), in three steps: the routes the
 * flight can fly (`flyable`), those of the first tier that has one (`cascade`), then the filed
 * route against them: it stands unless a better one applies, a tie settled only by the rank's
 * last number being no better. `among` is what the flight was settled among, for
 * `needsCoordination`.
 */
export function rule(
	flight: Flight,
	candidates: Candidate[]
): { settlement: Settlement; among: Candidate[] } {
	const path = routeTokens(flight.filedRoute, flight.departure, flight.arrival);
	const toRoute = ({ candidate, assumed }: Able): SettledRoute => ({
		artcc: candidate.artcc,
		id: candidate.id,
		source: candidate.source,
		text: candidate.amendTo(path),
		label: candidate.label,
		...(assumed ? { assumed: true } : {}),
		...(candidate.byLine ? { byLine: true } : {})
	});

	const { routes, ruledOut } = flyable(flight, candidates);
	const { among, tier } = cascade(routes);
	const settled = (settlement: Settlement) => ({
		settlement,
		among: among.map(({ candidate }) => candidate)
	});

	// The filed text can fit several: the best ranked makes it right, whatever ranks above
	// (ict 0016, 0020).
	const filed = among.find(({ candidate }) => candidate.filedBy(path));
	const assignable = among.filter(({ candidate }) => candidate.assignable);
	const best = assignable.at(0);
	const route = best ? toRoute(best) : null;
	const others = assignable.filter(
		(other) => best && other !== best && arePeers(other.candidate, best.candidate)
	);
	const alternatives = others.length > 0 ? { alternatives: others.map(toRoute) } : {};

	if (filed) {
		const { needsCoordination, assignable: givable } = filed.candidate;
		if (needsCoordination) {
			return settled({
				kind: 'issue',
				issue: 'coordinate',
				filed: toRoute(filed),
				route,
				note: null
			});
		}
		if (
			givable &&
			best &&
			among.indexOf(best) < among.indexOf(filed) &&
			!arePeers(best.candidate, filed.candidate)
		) {
			return settled({
				kind: 'issue',
				issue: 'reroute',
				filed: toRoute(filed),
				route,
				...alternatives,
				note: null
			});
		}
		return settled({
			kind: 'valid',
			reason: givable ? 'as-filed' : 'accepted',
			filed: toRoute(filed),
			route
		});
	}

	// What was filed may be a route the plan rules out: it is named, and the row says why. Not one
	// of a tier behind the one that applies, which was never looked at, nor a silent record with no
	// clearance text, which any route files and which counts as if it weren't there (ict 0034).
	const refused = ruledOut.find(
		({ candidate }) =>
			!candidate.hidesRest &&
			(candidate.source === 'cdr' ? tier !== EVENT_TIER : tierOf(candidate.source) <= tier) &&
			candidate.filedBy(path)
	);
	const named = refused ? toRoute({ candidate: refused.candidate, assumed: false }) : null;
	// Nothing to give: leave the flight alone.
	if (!best) return settled({ kind: 'valid', reason: 'no-route', filed: named, route: null });
	return settled({
		kind: 'issue',
		issue: 'reroute',
		filed: named,
		route,
		...alternatives,
		note: refused ? ruledOutNote(refused) : null
	});
}

export function settle(flight: Flight, candidates: Candidate[]): Settlement {
	return rule(flight, candidates).settlement;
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
	chosen: Pick<Candidate, 'artcc' | 'id' | 'source' | 'needsCoordination'> | 'filed',
	candidates: Candidate[]
): boolean {
	if (chosen === 'filed') return settlement.kind === 'issue' && settlement.issue === 'reroute';
	const settledFrom = ({ artcc, id, source }: Pick<Candidate, 'artcc' | 'id' | 'source'>) =>
		candidates.find(
			(candidate) => candidate.artcc === artcc && candidate.id === id && candidate.source === source
		);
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

/**
 * The route that applies to a flight: on a reroute the one to give, otherwise the one it filed.
 * Null when no route fits, though the pilot filed one the plan rules out.
 */
export function applyingRoute(settlement: FinalSettlement): SettledRoute | null {
	if (settlement.kind === 'issue') {
		return settlement.issue === 'reroute' ? settlement.route : settlement.filed;
	}
	return settlement.reason === 'no-route' ? null : settlement.filed;
}

/**
 * What the plan says of each criteria a settled route names, in the record's order; null when none
 * of these candidates is that route. A saved choice's route keeps no center, so of two with its id
 * the one with its text is meant.
 */
export function criteriaOf(
	flight: Flight,
	{ artcc, id, source, text }: SettledRoute,
	candidates: Candidate[]
): JudgedCriteria[] | null {
	const path = routeTokens(flight.filedRoute, flight.departure, flight.arrival);
	const named = candidates.filter(
		(candidate) =>
			candidate.source === source &&
			candidate.id === id &&
			(artcc === null || candidate.artcc === artcc)
	);
	const found = named.find((candidate) => candidate.amendTo(path) === text) ?? named.at(0);
	if (!found) return null;
	return found.requirements.map((criteria) => ({
		facility: criteria.facility,
		id: criteria.id,
		state: judge(flight.plan, criteria).state
	}));
}

/** The worst of what the plan says about each requirement; none means shown. */
function judgeCandidate(flight: Flight, candidate: Candidate): Judged {
	let state: NavState = 'shown';
	const ruledOut: Judged['ruledOut'] = [];
	for (const criteria of candidate.requirements) {
		const verdict = judge(flight.plan, criteria);
		if (verdict.state === 'ruled-out') {
			state = 'ruled-out';
			ruledOut.push({ id: criteria.id, reason: verdict.reason ?? '' });
		} else if (verdict.state === 'unsure' && state === 'shown') {
			state = 'unsure';
		}
	}
	return { candidate, state, ruledOut };
}

function ruledOutNote({ candidate, ruledOut }: Judged): string {
	const each = (words: string[]) => [...new Set(words)].join(' and ');
	// By id alone, as its record writes it (ict 0034).
	const needing = each(ruledOut.map(({ id }) => id));
	const reasons = each(ruledOut.map(({ reason }) => reason));
	return `Filed ${candidate.label ?? 'a route'} needing ${needing}, but the plan shows ${reasons}.`;
}
