import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { BatchItem } from 'drizzle-orm/batch';
import { buildCoverage, coveredBy, routingSupport } from '$lib/routing/coverage';
import type { VatsimFlightPlan } from '$lib/routing/flight';
import { flightId } from '$lib/routing/identity';
import type { RuledFlight } from '$lib/routing/listed';
import { isOnRoute, isSamePath, routeTokens } from '$lib/routing/route-text';
import type { SettledRoute } from '$lib/routing/settle';
import { ifrFlight, settleFlight } from '$lib/routing/settle-flight';
import { routeOfWords, routeWords } from '$lib/routing/wording';
import { database } from './db';
import {
	flights,
	type ChoiceKind,
	type FlightResult,
	type FlightRow,
	type NewFlight,
	type Universe
} from './db/schema';
import { leftoverPrefiles } from './leftover';
import { openIn, openRowOf } from './open-rows';
import { readFeedNow, type FeedFlight } from './vatsim';
import { readCenter, readControllers } from './vnas';
import { controlling, readRouting, settleWithFarFixes, TAXI_SPEED, type Routing } from './watch';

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
 * The shared record's job (ict 0015), every minute: each departure on the live network from an
 * airport where routing is supported (`routingSupport`), in any center (ict 0033), as it was filed,
 * what the rules assigned, and how it ended.
 *
 * Only what changed is written, all of it at once. Throws, with nothing written, when the feed, the
 * routes, the classes, the criteria, the airports or the shared record itself can't be read, and
 * when the ADRs, the CDRs or the navigation data can't (the user, 2026-12-28), which the page goes
 * on without.
 */
export async function recordDepartures(
	env: App.Platform['env'],
	now: Date,
	{ fetcher, feedKey }: Feeds = { fetcher: fetch }
): Promise<void> {
	const [feed, routing] = await Promise.all([readFeedNow(fetcher), readRouting(fetcher, env)]);
	// What is settled without them would be written over what was settled with them.
	if (routing.partial) throw new Error('The ADRs, CDRs or navigation data could not be read');
	const { centerOf, isSupported } = routingSupport(routing.airports, routing.data);
	const airports = new Set(routing.airports.map(({ code }) => code).filter(isSupported));
	const leftover = await leftoverPrefiles(env.DB, feed.values(), airports, now);
	const settled = await settleWithFarFixes('live', feed.values(), airports, routing, now, leftover);
	const listed = new Map([...settled.flights, ...settled.valid].map((f) => [f.callsign, f]));

	const db = database(env.DB);
	const open = await db.select().from(flights).where(openIn('live'));

	const coverageOf = coverageReader(routing.airports, now, { fetcher, feedKey });

	const writes: BatchItem<'sqlite'>[] = [];
	for (const row of open) {
		const entry = feed.get(row.callsign);
		let changes: Changes;
		if (!entry || !isSameFlight(entry, row)) {
			changes = whileMissing(row, now);
		} else if (entry.groundspeed !== null && entry.groundspeed > TAXI_SPEED) {
			changes = { ...asDeparted(row, entry, routing, now), ...(await coverageOf(row)) };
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
				.values(newRow('live', flight, plan, centerOf(flight.departure), now))
				// Someone else opened its row since `open` was read: the next run brings it up to date.
				.onConflictDoNothing()
		);
	}

	const [first, ...rest] = writes;
	if (first) await db.batch([first, ...rest]);
}

/** A flight's row as it's first seen. `center` owns its departure airport. */
function newRow(
	universe: Universe,
	flight: RuledFlight,
	plan: VatsimFlightPlan,
	center: string | null,
	now: Date
): NewFlight {
	return {
		universe,
		callsign: flight.callsign,
		departure: flight.departure,
		arrival: flight.arrival,
		center,
		origin: 'feed',
		firstRoute: plan.route.trim(),
		...planOf(plan),
		...assignmentOf(flight),
		neededReroute: needsReroute(flight),
		firstSeenAt: now,
		lastSeenAt: now,
		lastConnectedAt: flight.status === 'ground' ? now : null
	};
}

/** What a controller decided, with who they are. */
export type NewChoice = {
	kind: ChoiceKind;
	/** The route chosen, for a choice that names one. */
	route: SettledRoute | null;
	/** Whether they confirmed it was coordinated. */
	coordinated: boolean;
	cid: string;
	position: string | null;
};

/**
 * Keeps a choice on the flight's open row, over any before it, or takes the last one back with
 * null. `flight` is as the rules alone settle it: it makes the row when the job hasn't yet, with
 * `center`, the owner of its departure airport. Only on live: a sweatbox's flight is its row, so one
 * that just departed or was deleted isn't made again.
 */
export async function saveChoice(
	d1: D1Database,
	universe: Universe,
	flight: RuledFlight,
	plan: VatsimFlightPlan,
	center: string | null,
	choice: NewChoice | null,
	now: Date
): Promise<void> {
	const db = database(d1);
	const made = {
		choiceKind: choice?.kind ?? null,
		choiceRoute: choice?.route ? routeWords(choice.route.text) : null,
		choiceSource: choice?.route?.source ?? null,
		choiceId: choice?.route?.id ?? null,
		choiceLabel: choice?.route?.label ?? null,
		choiceAgainst: choice ? flight.filedRoute : null,
		choiceCoordinated: choice?.coordinated ?? null,
		choiceCid: choice?.cid ?? null,
		choicePosition: choice?.position ?? null,
		choiceAt: choice ? now : null
	};
	if (!choice || universe !== 'live') {
		await db.update(flights).set(made).where(openRowOf(universe, flight));
		return;
	}
	// One statement, so the job or another controller can't open a second row in between.
	await db
		.insert(flights)
		.values({ ...newRow(universe, flight, plan, center, now), ...made })
		.onConflictDoUpdate({
			target: [flights.universe, flights.callsign, flights.departure, flights.arrival],
			// As the index says it, or SQLite doesn't take this for its conflict.
			targetWhere: sql`departed_at IS NULL AND left_at IS NULL`,
			set: made
		});
}

/** D1 takes 100 parameters a query; the rest is for what is set. */
const IDS_A_QUERY = 90;

/** Marks these rows as listed on a controller's page, where they aren't yet. */
export async function markListed(
	d1: D1Database,
	ids: number[],
	position: string | null,
	now: Date
): Promise<void> {
	const db = database(d1);
	for (let start = 0; start < ids.length; start += IDS_A_QUERY) {
		const some = inArray(flights.id, ids.slice(start, start + IDS_A_QUERY));
		await db
			.update(flights)
			.set({ listedAt: now, listedPosition: position })
			.where(and(some, isNull(flights.listedAt)));
	}
}

/** A flight is its callsign and airports: a pilot who files for somewhere else is another. */
function isSameFlight(entry: FeedFlight, row: FlightRow): entry is Filed {
	if (entry.plan === null) return false;
	const { departure, arrival } = flightId(entry.callsign, entry.plan);
	return departure === row.departure && arrival === row.arrival;
}

/** On the ground or prefiled. `flight` is absent for one `/routing` doesn't list, such as VFR. */
function whileSeen(
	row: FlightRow,
	entry: Filed,
	flight: RuledFlight | undefined,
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
	/** Whether it departed on this route, as the row stores one. */
	const isOn = (stored: string, source: FlightRow['assignedSource']) =>
		isOnRoute(departed, tokens(routeOfWords(stored)), source);
	// The route a controller chose counts as the rules' does (the user, 2026-12-28).
	if (row.choiceRoute !== null && isOn(row.choiceRoute, row.choiceSource)) return 'amended';
	if (row.assignedRoute === null) return 'other';

	// The rules say which route it filed: an ADR is only the start of one, which its text alone
	// doesn't show.
	const flight = ifrFlight(entry.callsign, entry.plan);
	const known = { ...routing.data, nav: routing.nav };
	const filed = flight && settleFlight(flight, known, now).ruled.filed;
	if (filed?.source === row.assignedSource && filed?.id === row.assignedId) return 'amended';

	// The rules may name another it fits, or no longer have this one, as when an event ends.
	return isOn(row.assignedRoute, row.assignedSource) ? 'amended' : 'other';
}

/**
 * Who covered a flight's departure airport, top-down, by vNAS's record of the flight's own center
 * and the controllers on there. Unknown for a flight with no center, and when vNAS can't say. Each is
 * asked only when something departs, and then once a run.
 */
function coverageReader(airports: Routing['airports'], now: Date, { fetcher, feedKey }: Feeds) {
	const orUnknown = <T>(what: string, asked: Promise<T>) =>
		asked.catch((error) => {
			console.error(`${what} unavailable: who covered a departure is unknown`, error);
			return null;
		});
	const readOnline = () =>
		orUnknown('vNAS controllers', readControllers(fetcher, 'live', now, feedKey));
	const readCoverage = (center: string) =>
		orUnknown(
			`vNAS's record of ${center}`,
			readCenter(fetcher, center, feedKey).then((record) => buildCoverage(record, airports))
		);
	let online: ReturnType<typeof readOnline> | undefined;
	const centers = new Map<string, ReturnType<typeof readCoverage>>();

	return async ({ departure, center }: FlightRow): Promise<Changes> => {
		const unknown: Changes = { coverage: 'unknown', coverageCallsign: null };
		if (!center) return unknown;
		const asked = centers.get(center) ?? readCoverage(center);
		centers.set(center, asked);
		const [everyone, coverage] = await Promise.all([(online ??= readOnline()), asked]);
		if (!everyone || !coverage) return unknown;
		const covering = coveredBy(departure, controlling(everyone, center), coverage);
		return {
			coverage: covering?.level ?? 'none',
			coverageCallsign: covering?.primary.callsign ?? null
		};
	};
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
function assignmentOf({ settlement, navBasis }: RuledFlight) {
	const reason = settlement.kind === 'issue' ? settlement.issue : settlement.reason;
	// The route the flight's chip names, but nothing for one the plan rules out with none to give.
	const assigned =
		reason === 'reroute' ? settlement.route : reason === 'no-route' ? null : settlement.filed;
	return {
		settlementKind: settlement.kind,
		settlementReason: reason,
		// One with no fix in it as DIRECT, so that it doesn't read as none (ict 0034).
		assignedRoute: assigned ? routeWords(assigned.text) : null,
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

const needsReroute = ({ settlement }: RuledFlight) =>
	settlement.kind === 'issue' && settlement.issue === 'reroute';

/** Those of `seen` the row doesn't have already. */
function differences(row: FlightRow, seen: Changes): Changes {
	const changed = Object.entries(seen).filter(([name, value]) => {
		return row[name as keyof FlightRow] !== value;
	});
	return Object.fromEntries(changed);
}
