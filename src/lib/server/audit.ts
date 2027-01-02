import { and, desc, eq, getTableColumns, gte, lt, or, sql, type SQL } from 'drizzle-orm';
import {
	APART,
	endOf,
	GROUPS,
	startOf,
	type AuditApart,
	type AuditFilters,
	type AuditGroup
} from '$lib/routing/audit';
import type { Database } from './db';
import { flights, type FlightRow } from './db/schema';
import { isOpen } from './open-rows';

const PAGE_SIZE = 50;

/** Which group a flight is in, or which it's counted apart as. The only place that decides it. */
const group = sql<AuditGroup | AuditApart>`CASE
	WHEN ${flights.leftAt} IS NOT NULL THEN 'left'
	WHEN ${flights.departedAt} IS NULL THEN 'open'
	WHEN ${flights.coverage} = 'none' THEN 'unstaffed'
	WHEN ${flights.coverage} IS NULL OR ${flights.coverage} = 'unknown' THEN 'unknown'
	WHEN ${flights.listedAt} IS NULL THEN 'unlisted'
	ELSE 'listed'
END`;

/** What the page shows of a flight: every column the list and an open flight read. */
const SHOWN = {
	id: flights.id,
	callsign: flights.callsign,
	departure: flights.departure,
	arrival: flights.arrival,
	firstRoute: flights.firstRoute,
	aircraft: flights.aircraft,
	aircraftShort: flights.aircraftShort,
	altitude: flights.altitude,
	settlementKind: flights.settlementKind,
	settlementReason: flights.settlementReason,
	assignedRoute: flights.assignedRoute,
	assignedSource: flights.assignedSource,
	assignedId: flights.assignedId,
	assignedLabel: flights.assignedLabel,
	adrMatch: flights.adrMatch,
	assignedCriteria: flights.assignedCriteria,
	neededReroute: flights.neededReroute,
	choiceKind: flights.choiceKind,
	choiceRoute: flights.choiceRoute,
	choiceSource: flights.choiceSource,
	choiceId: flights.choiceId,
	choiceLabel: flights.choiceLabel,
	choiceAgainst: flights.choiceAgainst,
	choiceCoordinated: flights.choiceCoordinated,
	choiceCid: flights.choiceCid,
	choicePosition: flights.choicePosition,
	choiceAt: flights.choiceAt,
	listedAt: flights.listedAt,
	listedPosition: flights.listedPosition,
	departedAt: flights.departedAt,
	departedRoute: flights.departedRoute,
	coverage: flights.coverage,
	coverageCallsign: flights.coverageCallsign,
	result: flights.result,
	leftAt: flights.leftAt,
	firstSeenAt: flights.firstSeenAt,
	group
};

/** A sweatbox's flights are never in the audit. */
const isLive = eq(flights.universe, 'live');

/** Live flights first seen in the range. */
const inRange = ({ from, to }: AuditFilters) =>
	and(isLive, gte(flights.firstSeenAt, startOf(from)), lt(flights.firstSeenAt, endOf(to)));

function matching(filters: AuditFilters): SQL | undefined {
	const { departure, center, result } = filters;
	return and(
		inRange(filters),
		departure ? eq(flights.departure, departure) : undefined,
		// A flight with no center is under none of them, only under all.
		center ? eq(flights.center, center) : undefined,
		result === 'open' ? isOpen() : undefined,
		result && result !== 'open' ? eq(flights.result, result) : undefined,
		filters.group ? sql`${group} = ${filters.group}` : undefined,
		filters.reroute === 'needed' ? eq(flights.neededReroute, true) : undefined
	);
}

export type AuditCounts = {
	flights: number;
	/** Flights the rules asked a reroute of. The two below are among these. */
	needed: number;
	/** Departed on the assigned route. */
	amended: number;
	/** Kept as filed by a controller who confirmed the coordination. */
	kept: number;
};

type CountedAs = AuditGroup | AuditApart | 'total';

/** Every matching flight, by group; `total` is all of them, those counted apart included. */
async function countFlights(
	db: Database,
	filters: AuditFilters
): Promise<Record<CountedAs, AuditCounts>> {
	const needed = sql`${flights.neededReroute} = 1`;
	const kept = sql`${flights.choiceKind} = 'kept-filed' AND ${flights.choiceCoordinated} = 1`;
	const rows = await db
		.select({
			group,
			flights: sql<number>`COUNT(*)`,
			needed: sql<number>`COUNT(CASE WHEN ${needed} THEN 1 END)`,
			amended: sql<number>`COUNT(CASE WHEN ${needed} AND ${flights.result} = 'amended' THEN 1 END)`,
			kept: sql<number>`COUNT(CASE WHEN ${needed} AND ${kept} THEN 1 END)`
		})
		.from(flights)
		.where(matching(filters))
		.groupBy(group);

	const none = (): AuditCounts => ({ flights: 0, needed: 0, amended: 0, kept: 0 });
	const counts = Object.fromEntries(
		[...GROUPS, ...APART, 'total'].map((name) => [name, none()])
	) as Record<CountedAs, AuditCounts>;
	for (const { group: name, ...row } of rows) {
		counts[name] = row;
		for (const key of ['flights', 'needed', 'amended', 'kept'] as const) {
			counts.total[key] += row[key];
		}
	}
	return counts;
}

/** The airports to filter by: those with a flight in the range, and the one picked. */
async function departuresIn(db: Database, filters: AuditFilters): Promise<string[]> {
	const rows = await db
		.selectDistinct({ departure: flights.departure })
		.from(flights)
		.where(inRange(filters));
	const found = new Set(rows.map((row) => row.departure));
	if (filters.departure) found.add(filters.departure);
	return [...found].sort();
}

/** The centers to filter by: every one with a live flight, whatever its date, and the one picked. */
async function centersHeld(db: Database, picked: string | null): Promise<string[]> {
	const rows = await db.selectDistinct({ center: flights.center }).from(flights).where(isLive);
	const found = new Set(rows.flatMap(({ center }) => center ?? []));
	if (picked) found.add(picked);
	return [...found].sort();
}

/** One page of the audit. A page past the end is the last. */
export async function readAudit(db: Database, filters: AuditFilters, wanted: number) {
	const [counts, departures, centers] = await Promise.all([
		countFlights(db, filters),
		departuresIn(db, filters),
		centersHeld(db, filters.center)
	]);
	const pageCount = Math.max(1, Math.ceil(counts.total.flights / PAGE_SIZE));
	const page = Math.min(Math.max(1, wanted), pageCount);
	const shown = await db
		.select(SHOWN)
		.from(flights)
		.where(matching(filters))
		.orderBy(desc(flights.firstSeenAt), desc(flights.id))
		.limit(PAGE_SIZE)
		.offset((page - 1) * PAGE_SIZE);
	return { filters, counts, departures, centers, flights: shown, page, pageCount };
}

/** One flight as the page is sent it. */
export type AuditFlight = Awaited<ReturnType<typeof readAudit>>['flights'][number];

/** How many flights the CSV reads at once, so a year of them never has to fit in memory. */
const CSV_BATCH = 500;

const COLUMNS = Object.entries(getTableColumns(flights)) as [keyof FlightRow, { name: string }][];

/**
 * One cell. Text a spreadsheet would run as a formula gets an apostrophe in front, which keeps it
 * text: pilots write the routes and remarks.
 */
function cell(value: FlightRow[keyof FlightRow]): string {
	if (value === null) return '';
	if (value instanceof Date) return value.toISOString();
	// The criteria of the assigned route, the one list the table holds.
	const plain = Array.isArray(value) ? JSON.stringify(value) : String(value);
	const text = typeof value === 'string' && /^[=+\-@\t\r]/.test(plain) ? `'${plain}` : plain;
	return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

const line = (cells: string[]) => `${cells.join(',')}\r\n`;

/** Every stored field of the matching flights, newest first, under the table's column names. */
export function auditCsv(db: Database, filters: AuditFilters): ReadableStream<Uint8Array> {
	const encoder = new TextEncoder();
	let last: FlightRow | undefined;
	return new ReadableStream({
		start(controller) {
			controller.enqueue(encoder.encode(line(COLUMNS.map(([, column]) => column.name))));
		},
		async pull(controller) {
			const older = last && [
				lt(flights.firstSeenAt, last.firstSeenAt),
				and(eq(flights.firstSeenAt, last.firstSeenAt), lt(flights.id, last.id))
			];
			const rows = await db
				.select()
				.from(flights)
				.where(and(matching(filters), older && or(...older)))
				.orderBy(desc(flights.firstSeenAt), desc(flights.id))
				.limit(CSV_BATCH);
			last = rows.at(-1);
			if (rows.length > 0) {
				const text = rows.map((row) => line(COLUMNS.map(([key]) => cell(row[key])))).join('');
				controller.enqueue(encoder.encode(text));
			}
			if (rows.length < CSV_BATCH) controller.close();
		}
	});
}
