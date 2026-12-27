import { and, eq, isNull } from 'drizzle-orm';
import { adrCandidates } from '$lib/routing/adr';
import type { Flight } from '$lib/routing/flight';
import { canReturn } from '$lib/routing/overrides';
import { follows, routeTokens } from '$lib/routing/route-text';
import type { SettledRoute, Settlement } from '$lib/routing/settle';
import type { Database } from './db';
import { flights, type ChoiceKind, type FlightRow, type Universe } from './db/schema';
import type { Routing } from './watch';

/*
 * What controllers decided about a flight, the same for everyone who sees it (ict 0014, 0015): keep
 * the filed route, a CDR is coordinated, return a filed CDR to the route that applies, or give
 * another route. It's kept on the flight's row, and applied here before any list is sent.
 */

type ValidSettlement = Extract<Settlement, { kind: 'valid' }>;
type Issue = Extract<Settlement, { kind: 'issue' }>;

/** A settlement once a choice is applied: a flight can also be valid by a controller's word. */
export type FinalSettlement =
	| (Omit<ValidSettlement, 'reason'> & {
			reason: ValidSettlement['reason'] | 'kept-filed' | 'cdr-coordinated' | 'assigned';
	  })
	| Issue;

/** A choice as the page is sent it. Who made it is their position: their CID stays here. */
export type MadeChoice = {
	kind: ChoiceKind;
	/** The callsign they were working, null for none. */
	position: string | null;
	/** ISO 8601, in UTC. */
	at: string;
};

const COLUMNS = {
	id: flights.id,
	callsign: flights.callsign,
	departure: flights.departure,
	arrival: flights.arrival,
	listedAt: flights.listedAt,
	choiceKind: flights.choiceKind,
	choiceRoute: flights.choiceRoute,
	choiceSource: flights.choiceSource,
	choiceId: flights.choiceId,
	choiceLabel: flights.choiceLabel,
	choiceAgainst: flights.choiceAgainst,
	choicePosition: flights.choicePosition,
	choiceAt: flights.choiceAt
};

/** What a list needs of an open row. */
export type OpenFlight = Pick<FlightRow, keyof typeof COLUMNS>;
/** One universe's open rows, by `rowKey()`. */
export type OpenFlights = Map<string, OpenFlight>;

/** A flight within its universe: it has one open row at most. */
export const rowKey = (flight: Pick<FlightRow, 'callsign' | 'departure' | 'arrival'>) =>
	[flight.callsign, flight.departure, flight.arrival].join('|');

export async function openFlights(db: Database, universe: Universe): Promise<OpenFlights> {
	const rows = await db
		.select(COLUMNS)
		.from(flights)
		.where(and(eq(flights.universe, universe), isNull(flights.departedAt), isNull(flights.leftAt)));
	return new Map(rows.map((row) => [rowKey(row), row]));
}

/** The route a choice names, null when it names none. */
function chosenRoute(row: OpenFlight): SettledRoute | null {
	const { choiceRoute: text, choiceSource: source, choiceId: id, choiceLabel: label } = row;
	return text !== null && source !== null && id !== null ? { id, source, text, label } : null;
}

/**
 * What the rules said, with the flight's choice made. A choice applies while the filed route is the
 * one it was made against, and fits what the rules say now; an assigned route also once `isFiled`
 * says the flight is on it, whatever the rules make of that route. Any other is ignored, so a pilot
 * who files something else is settled afresh.
 */
export function applyChoice(
	ruled: Settlement,
	row: OpenFlight | undefined,
	filedRoute: string,
	isFiled: (route: SettledRoute) => boolean
): { settlement: FinalSettlement; choice?: MadeChoice } {
	if (!row?.choiceKind || !row.choiceAt) return { settlement: ruled };
	const { choiceKind: kind, choicePosition: position, choiceAt } = row;
	const choice = { kind, position, at: choiceAt.toISOString() };
	const { filed, route } = ruled;

	const assigned = kind === 'assigned' ? chosenRoute(row) : null;
	if (assigned && isFiled(assigned)) {
		return { settlement: { kind: 'valid', reason: 'assigned', filed: assigned, route }, choice };
	}
	if (row.choiceAgainst !== filedRoute) return { settlement: ruled };

	const reroute = { kind: 'issue', issue: 'reroute', filed } as const;
	if (assigned) {
		const note = ruled.kind === 'issue' ? ruled.note : null;
		return { settlement: { ...reroute, route: assigned, note }, choice };
	}
	if (ruled.kind === 'valid') {
		if (kind !== 'returned' || !canReturn(ruled)) return { settlement: ruled };
		return { settlement: { ...reroute, route, note: null }, choice };
	}
	if (kind === 'kept-filed' && ruled.issue === 'reroute') {
		return { settlement: { kind: 'valid', reason: 'kept-filed', filed, route }, choice };
	}
	if (kind === 'coordinated' && ruled.issue === 'coordinate') {
		return { settlement: { kind: 'valid', reason: 'cdr-coordinated', filed, route }, choice };
	}
	return { settlement: ruled };
}

/** Whether the flight filed this route, compared as `settle` compares one with a candidate. */
export function hasFiled(flight: Flight, route: SettledRoute, { data, nav }: Routing): boolean {
	const tokens = (text: string) => routeTokens(text, flight.departure, flight.arrival);
	const filed = tokens(flight.filedRoute);
	const given = tokens(route.text);
	// A CDR is only ever the whole path.
	if (route.source === 'cdr') {
		return filed.length === given.length && given.every((token, i) => token === filed[i]);
	}
	if (follows(filed, given)) return true;
	if (route.source !== 'adr') return false;
	// An ADR is only the start of a route: the pilot may have changed what comes after it.
	const options = { anyAltitude: true, nav };
	return adrCandidates(flight, data.adrs, data.classes, options).some(
		(candidate) => candidate.id === route.id && candidate.assignable && candidate.filedBy(filed)
	);
}
