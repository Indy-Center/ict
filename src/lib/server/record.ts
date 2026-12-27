import { and, eq, isNull } from 'drizzle-orm';
import type { BatchItem } from 'drizzle-orm/batch';
import { coveredBy, type Staffing } from '$lib/routing/coverage';
import type { VatsimFlightPlan } from '$lib/routing/flight';
import { follows, routeTokens } from '$lib/routing/route-text';
import { database } from './db';
import { flights, type FlightResult, type FlightRow } from './db/schema';
import { leftoverPrefiles } from './leftover';
import { readFeedNow, type FeedFlight } from './vatsim';
import { readControllers } from './vnas';
import {
	controlling,
	readRouting,
	settleDepartures,
	settleWithFarFixes,
	TAXI_SPEED,
	type Routing,
	type ValidFlight,
	type WatchedFlight
} from './watch';

const MINUTE = 60 * 1000;
/** "Last seen" alone is written this often: a write a flight a minute is past D1's daily limit. */
const SEEN_EVERY = 5 * MINUTE;
/** Gone from the feed this long without departing, a flight has left. */
const LEFT_AFTER = 10 * MINUTE;

/** Where the feeds are read. `feedKey` keeps a stand-in's controllers apart from the real ones. */
export type Feeds = { fetcher: typeof fetch; feedKey?: string };

/** A flight whose plan is filed. */
type Filed = FeedFlight & { plan: VatsimFlightPlan };
type Changes = Partial<FlightRow>;

/**
 * The shared record's job (ict 0015), every minute: each departure `/routing` lists on the live
 * network, for all of Indy Center, as it was filed, what the rules assigned, and how it ended.
 *
 * Only what changed is written, all of it at once. Throws, with nothing written, when the feed, the
 * routes, the classes, the facilities or the record itself can't be read.
 */
export async function recordDepartures(
	env: App.Platform['env'],
	now: Date,
	{ fetcher, feedKey }: Feeds = { fetcher: fetch }
): Promise<void> {
	const [feed, routing] = await Promise.all([readFeedNow(fetcher), readRouting(fetcher, env)]);
	const airports = routing.coverage.all;
	const leftover = await leftoverPrefiles(env.DB, feed.values(), airports, now);
	const settled = await settleWithFarFixes(feed.values(), airports, routing, now, leftover);
	const listed = new Map([...settled.flights, ...settled.valid].map((f) => [f.callsign, f]));

	const db = database(env.DB);
	const open = await db
		.select()
		.from(flights)
		.where(and(eq(flights.universe, 'live'), isNull(flights.departedAt), isNull(flights.leftAt)));

	// Asked only when something departs, and then once.
	let online: Promise<Staffing[] | null> | undefined;
	const whoIsOn = () => (online ??= readStaffing(fetcher, now, feedKey));

	const writes: BatchItem<'sqlite'>[] = [];
	for (const row of open) {
		const entry = feed.get(row.callsign);
		let changes: Changes;
		if (!entry || !isSameFlight(entry, row)) {
			changes = whileMissing(row, now);
		} else if (entry.groundspeed !== null && entry.groundspeed > TAXI_SPEED) {
			changes = {
				...asDeparted(row, entry, routing, now),
				...coverageOf(row.departure, await whoIsOn(), routing)
			};
		} else {
			const flight = listed.get(row.callsign);
			listed.delete(row.callsign);
			changes = whileSeen(row, entry, flight, now);
		}
		if (Object.keys(changes).length > 0) {
			writes.push(db.update(flights).set(changes).where(eq(flights.id, row.id)));
		}
	}

	for (const flight of listed.values()) {
		const { plan } = feed.get(flight.callsign) as Filed;
		writes.push(
			db
				.insert(flights)
				.values({
					universe: 'live',
					callsign: flight.callsign,
					departure: flight.departure,
					arrival: flight.arrival,
					origin: 'feed',
					firstRoute: plan.route.trim(),
					...planOf(plan),
					...assignmentOf(flight),
					neededReroute: needsReroute(flight),
					firstSeenAt: now,
					lastSeenAt: now,
					lastConnectedAt: flight.status === 'ground' ? now : null
				})
				// Someone else opened its row since `open` was read: the next run brings it up to date.
				.onConflictDoNothing()
		);
	}

	const [first, ...rest] = writes;
	if (first) await db.batch([first, ...rest]);
}

/** A flight is its callsign and airports: a pilot who files for somewhere else is another. */
function isSameFlight(entry: FeedFlight, row: FlightRow): entry is Filed {
	const at = (airport: string) => airport.trim().toUpperCase();
	return (
		entry.plan !== null &&
		at(entry.plan.departure) === row.departure &&
		at(entry.plan.arrival) === row.arrival
	);
}

/** On the ground or prefiled. `flight` is absent for one `/routing` doesn't list, such as VFR. */
function whileSeen(
	row: FlightRow,
	entry: Filed,
	flight: WatchedFlight | ValidFlight | undefined,
	now: Date
): Changes {
	const connected = entry.groundspeed !== null;
	const changes = differences(row, {
		...planOf(entry.plan),
		...(flight ? assignmentOf(flight) : {}),
		// Set once, and never unset.
		neededReroute: row.neededReroute || (flight !== undefined && needsReroute(flight)),
		missingSinceAt: null
	});
	const due = now.getTime() - row.lastSeenAt.getTime() >= SEEN_EVERY;
	const connects = connected && row.lastConnectedAt === null;
	if (!due && !connects && Object.keys(changes).length === 0) return {};
	return { ...changes, lastSeenAt: now, ...(connected ? { lastConnectedAt: now } : {}) };
}

/** `lastSeenAt` can be minutes old, so the ten minutes run from the first read without it. */
function whileMissing(row: FlightRow, now: Date): Changes {
	if (!row.missingSinceAt) return { missingSinceAt: now };
	if (now.getTime() - row.missingSinceAt.getTime() < LEFT_AFTER) return {};
	return { leftAt: row.lastSeenAt, result: 'left' };
}

function asDeparted(row: FlightRow, entry: Filed, routing: Routing, now: Date): Changes {
	const plan = planOf(entry.plan);
	return {
		...plan,
		departedAt: now,
		departedRoute: plan.lastRoute,
		result: resultOf(row, entry, routing, now),
		missingSinceAt: null,
		lastSeenAt: now,
		lastConnectedAt: now
	};
}

/**
 * A flight that filed the assigned route and left on it changed nothing, so `as-filed` comes first.
 */
function resultOf(row: FlightRow, entry: Filed, routing: Routing, now: Date): FlightResult {
	const tokens = (route: string) => routeTokens(route, row.departure, row.arrival);
	const departed = tokens(entry.plan.route);
	if (isSamePath(departed, tokens(row.firstRoute))) return 'as-filed';
	if (row.assignedRoute === null) return 'other';

	// The rules say which route it filed, as if it were still on the ground: an ADR is only the
	// start of one, which its text alone doesn't show.
	const parked = { ...entry, groundspeed: 0 };
	const settled = settleDepartures([parked], new Set([row.departure]), routing, now, new Set());
	const filed = [...settled.flights, ...settled.valid][0]?.settlement.filed;
	if (filed?.source === row.assignedSource && filed?.id === row.assignedId) return 'amended';

	// The rules may name another it fits, or no longer have this one, as when an event ends. A CDR
	// is only ever the whole path.
	const assigned = tokens(row.assignedRoute);
	const onIt =
		row.assignedSource === 'cdr' ? isSamePath(departed, assigned) : follows(departed, assigned);
	return onIt ? 'amended' : 'other';
}

const isSamePath = (a: string[], b: string[]) =>
	a.length === b.length && a.every((token, i) => token === b[i]);

/** Who covered the airport, top-down. `online` is null when vNAS couldn't say. */
function coverageOf(airport: string, online: Staffing[] | null, { coverage }: Routing): Changes {
	if (!online) return { coverage: 'unknown', coverageCallsign: null };
	const covering = coveredBy(airport, online, coverage);
	return {
		coverage: covering?.level ?? 'none',
		coverageCallsign: covering?.primary.callsign ?? null
	};
}

async function readStaffing(
	fetcher: typeof fetch,
	now: Date,
	feedKey?: string
): Promise<Staffing[] | null> {
	try {
		return controlling(await readControllers(fetcher, 'live', now, feedKey));
	} catch (error) {
		console.error('vNAS controllers unavailable: who covered a departure is unknown', error);
		return null;
	}
}

/** The plan as the pilot wrote it. */
function planOf(plan: VatsimFlightPlan) {
	return {
		lastRoute: plan.route.trim(),
		aircraft: plan.aircraft ?? '',
		aircraftFaa: plan.aircraft_faa ?? '',
		aircraftShort: plan.aircraft_short ?? '',
		altitude: plan.altitude ?? '',
		remarks: plan.remarks ?? ''
	};
}

/** What the rules said, before any controller's choice. */
function assignmentOf({ settlement, navBasis }: WatchedFlight | ValidFlight) {
	const reason = settlement.kind === 'issue' ? settlement.issue : settlement.reason;
	// The route the flight's chip names, but nothing for one the plan rules out with none to give.
	const assigned =
		reason === 'reroute' ? settlement.route : reason === 'no-route' ? null : settlement.filed;
	return {
		settlementKind: settlement.kind,
		settlementReason: reason,
		assignedRoute: assigned?.text ?? null,
		assignedSource: assigned?.source ?? null,
		assignedId: assigned?.id ?? null,
		assignedLabel: assigned?.label ?? null,
		adrMatch:
			assigned?.source === 'adr' ? (assigned.byLine ? ('line' as const) : ('fix' as const)) : null,
		navDeparture: navBasis.departure,
		navArrival: navBasis.arrival,
		navPointToPoint: navBasis.pointToPoint
	};
}

const needsReroute = ({ settlement }: WatchedFlight | ValidFlight) =>
	settlement.kind === 'issue' && settlement.issue === 'reroute';

/** Those of `seen` the row doesn't have already. */
function differences(row: FlightRow, seen: Changes): Changes {
	const changed = Object.entries(seen).filter(([name, value]) => {
		return row[name as keyof FlightRow] !== value;
	});
	return Object.fromEntries(changed);
}
