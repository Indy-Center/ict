import { sql, type InferInsertModel, type InferSelectModel } from 'drizzle-orm';
import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import type { Candidate } from '$lib/routing/candidate';
import type { Level } from '$lib/routing/coverage';
import type { ChoiceKind, Universe } from '$lib/routing/listed';
import type { JudgedCriteria, NavState } from '$lib/routing/pbn';
import type { Settlement } from '$lib/routing/settle';

export type { ChoiceKind, Universe };

/** `feed`: VATSIM's. `typed`: filed by an instructor. `scenario`: from a sweatbox scenario. */
export type FlightOrigin = 'feed' | 'typed' | 'scenario';

/** What the rules said: a valid settlement's reason, or an issue's kind. */
export type SettlementReason =
	| Extract<Settlement, { kind: 'valid' }>['reason']
	| Extract<Settlement, { kind: 'issue' }>['issue'];

/** The level that covered the airport; `unknown` when vNAS couldn't say. */
export type DepartureCoverage = Level | 'none' | 'unknown';

/**
 * How a flight ended: departed on the assigned route, on the route first filed, or on another;
 * or `left` without departing.
 */
export type FlightResult = 'amended' | 'as-filed' | 'other' | 'left';

const time = (name: string) => integer(name, { mode: 'timestamp' });
const flag = (name: string) => integer(name, { mode: 'boolean' });

/**
 * The shared record (ict 0015): one row for each flight, from when it is first seen until it
 * departs or goes. A row is open until then, and a flight has at most one open row; seen again
 * after its row closed, it gets a new one.
 *
 * Times are whole seconds.
 */
export const flights = sqliteTable(
	'flights',
	{
		id: integer('id').primaryKey({ autoIncrement: true }),

		// Which flight.
		universe: text('universe').$type<Universe>().notNull(),
		callsign: text('callsign').notNull(),
		departure: text('departure').notNull(),
		arrival: text('arrival').notNull(),
		/**
		 * The center that owned the departure airport when the row was made, such as `ZID`. Never null
		 * on a flight recorded; null on one filed on a sweatbox, which isn't.
		 */
		center: text('center'),

		// Where it came from.
		origin: text('origin').$type<FlightOrigin>().notNull(),
		/** Who filed it, when `origin` is `typed`. */
		filedByCid: text('filed_by_cid'),

		// The plan. The route is kept as first seen and as last seen; the rest as last seen, under
		// the feed's own names and as the pilot wrote it (`VatsimFlightPlan`).
		firstRoute: text('first_route').notNull(),
		lastRoute: text('last_route').notNull(),
		aircraft: text('aircraft').notNull(),
		aircraftFaa: text('aircraft_faa').notNull(),
		aircraftShort: text('aircraft_short').notNull(),
		/** As filed (`35000`, `FL350`): `parseAltitude` gives feet. */
		altitude: text('altitude').notNull(),
		remarks: text('remarks').notNull(),

		// What the rules assigned, before any controller's choice. Null until it's settled. The route
		// is the one the flight's chip on `/routing` names: on a reroute the one to give, otherwise
		// the one it filed. Null when no route fits, though the pilot filed one the plan rules out.
		settlementKind: text('settlement_kind').$type<Settlement['kind']>(),
		settlementReason: text('settlement_reason').$type<SettlementReason>(),
		assignedRoute: text('assigned_route'),
		assignedSource: text('assigned_source').$type<Candidate['source']>(),
		assignedId: text('assigned_id'),
		/** The route's own name where it has one: a CDR's code, `SMP21 · line DL999`. */
		assignedLabel: text('assigned_label'),
		/** How an ADR matched: a transition fix on the filed route, or a crossing line. */
		adrMatch: text('adr_match').$type<'fix' | 'line'>(),
		/**
		 * What the plan said of each criteria the assigned route names, in the record's order: empty
		 * when it names none, null when no route was assigned and on a flight recorded before this was.
		 */
		assignedCriteria: text('assigned_criteria', { mode: 'json' }).$type<JudgedCriteria[]>(),
		// What the plan said by three criteria of ICT's own, whatever the route named. No longer
		// written: only flights recorded before `assignedCriteria` have them.
		navDeparture: text('nav_departure').$type<NavState>(),
		navArrival: text('nav_arrival').$type<NavState>(),
		navPointToPoint: text('nav_point_to_point').$type<NavState>(),
		/** Set the first time the rules ask for a reroute, and never unset. */
		neededReroute: flag('needed_reroute').notNull().default(false),

		// The choice controllers share. All null with none made.
		choiceKind: text('choice_kind').$type<ChoiceKind>(),
		/** The route chosen, when the choice names one. */
		choiceRoute: text('choice_route'),
		choiceSource: text('choice_source').$type<Candidate['source']>(),
		choiceId: text('choice_id'),
		choiceLabel: text('choice_label'),
		/** The filed route the choice was made against. */
		choiceAgainst: text('choice_against'),
		/** Whether the controller confirmed it was coordinated. */
		choiceCoordinated: flag('choice_coordinated'),
		choiceCid: text('choice_cid'),
		/** The callsign they were working, null for none. */
		choicePosition: text('choice_position'),
		choiceAt: time('choice_at'),

		// The first time a controller's page listed it. The position is null when they had none.
		listedAt: time('listed_at'),
		listedPosition: text('listed_position'),

		// How it ended: `departedAt` or `leftAt` closes the row, never both.
		departedAt: time('departed_at'),
		departedRoute: text('departed_route'),
		coverage: text('coverage').$type<DepartureCoverage>(),
		/** The controller who covered the airport, null for none or unknown. */
		coverageCallsign: text('coverage_callsign'),
		result: text('result').$type<FlightResult>(),
		/** When it was last seen, for a flight that went without departing. */
		leftAt: time('left_at'),
		/** The first read of the feed it was missing from. Null while it's in the feed. */
		missingSinceAt: time('missing_since_at'),

		firstSeenAt: time('first_seen_at').notNull(),
		/** Refreshed every few minutes at most, never on every read of the feed. */
		lastSeenAt: time('last_seen_at').notNull(),
		/** Null for a flight only ever seen as a prefile. */
		lastConnectedAt: time('last_connected_at')
	},
	(table) => [
		uniqueIndex('flights_one_open')
			.on(table.universe, table.callsign, table.departure, table.arrival)
			.where(sql`departed_at IS NULL AND left_at IS NULL`),
		// A universe's open rows, read by every page and every minute. SQLite won't pick the index
		// above for them, and would read every row the universe has kept.
		index('flights_open')
			.on(table.universe)
			.where(sql`departed_at IS NULL AND left_at IS NULL`),
		index('flights_universe_first_seen').on(table.universe, table.firstSeenAt),
		index('flights_departure').on(table.departure),
		// Every page looks its prefiles up here every 15 seconds: without it, each reads the table.
		index('flights_universe_callsign').on(table.universe, table.callsign)
	]
);

export type FlightRow = InferSelectModel<typeof flights>;
export type NewFlight = InferInsertModel<typeof flights>;
