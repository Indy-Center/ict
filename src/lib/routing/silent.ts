/*
 * What ICT makes of a silent record, an ADAR or an ADR alike: one ERAM applies by a route it
 * doesn't show, `SilentRouteString`. The only place it's decided. The schema's sentence on its
 * `ClearanceSupportAlphas`: "Character string adapted for an Adapted Route (AAR/ADR/ADAR) to be
 * provided to the controller at the time the auto-route is applied."
 */
import type { Candidate } from './candidate';
import type { FinalSettlement } from './listed';
import { formatRoute, isOnRoute, routeTokens } from './route-text';
import { compareRanks } from './settle';
import type { Adar } from './types';

/** The fields that say a record is silent, the same on an ADAR and an ADR. */
type RouteFields = Pick<Adar, 'routeString' | 'silentRouteString' | 'clearanceSupportAlphas'>;

/**
 * The route a silent record gives a controller: its clearance text with every DIRECT taken out.
 * Empty when the text is DIRECT alone; null when the record has no text, so gives nothing. The
 * whole answer is null for a record that isn't silent.
 */
export function silentRecord(record: RouteFields): { given: string | null } | null {
	if (record.routeString !== null) return null;
	const words = (record.clearanceSupportAlphas ?? '').split(/[\s.]+/).filter(Boolean);
	if (words.length === 0) return { given: null };
	return { given: words.filter((word) => word.toUpperCase() !== 'DIRECT').join(' ') };
}

/**
 * What a silent record's candidate has in place of an ordinary one's; null for a record that isn't
 * silent. With clearance text it is given like any route, and the flight filed it when it is on the
 * silent route without its airports: with nothing left of that, when it filed no fix. With none,
 * ERAM applies it for its own track: every flight it fits has filed it, and it is never given or
 * shown (ict 0020).
 */
export function silentRules(
	record: RouteFields,
	{ departure, arrival }: { departure: string; arrival: string }
): Partial<Candidate> | null {
	const silent = silentRecord(record);
	if (!silent) return null;
	const { given } = silent;
	if (given === null) return { assignable: false, hidesRest: true, filedBy: () => true };
	const route = routeTokens(record.silentRouteString ?? '', departure, arrival);
	return { filedBy: (filed) => isOnRoute(filed, route, null), amendTo: () => given };
}

/**
 * Whether a flight's row says nothing of the record it is on: a silent one with no clearance text,
 * which ERAM applies for its own track. Only such a record and a CDR are ever accepted.
 */
export function saysNothing(settlement: FinalSettlement): boolean {
	return (
		settlement.kind === 'valid' &&
		settlement.reason === 'accepted' &&
		settlement.filed?.source !== 'cdr'
	);
}

/**
 * One source's candidates without the silent ones never given that rank behind any other: such a
 * record counts only when it's the one ERAM would choose (ict 0020). Event routes are a tier of
 * their own (`settle`), so one of them hides nothing of the rest. The silent ones among themselves
 * all stay, for a plan that rules the first out.
 */
export function withoutOutranked(candidates: Candidate[]): Candidate[] {
	const isEvent = ({ source }: Candidate) => source === 'event';
	return candidates.filter(
		(candidate) =>
			!candidate.hidesRest ||
			!candidates.some(
				(other) =>
					!other.hidesRest &&
					isEvent(other) === isEvent(candidate) &&
					compareRanks(other.rank, candidate.rank) < 0
			)
	);
}
