/** The routing audit's filters, as its address carries them, and how it groups flights (ict 0015). */

/** How a flight ended, or `open` for one that hasn't. */
export const RESULTS = ['amended', 'as-filed', 'other', 'left', 'open'] as const;
export type AuditResult = (typeof RESULTS)[number];

/**
 * How a flight departed. `unstaffed`: nobody covered the airport. `unlisted`: covered, and never on
 * a controller's list, so the tool wasn't open. `listed`: covered, and on one.
 */
export const GROUPS = ['unstaffed', 'unlisted', 'listed'] as const;
export type AuditGroup = (typeof GROUPS)[number];

/**
 * Flights in no group, counted apart. `unknown`: vNAS couldn't say who covered the airport. `open`:
 * not ended. `left`: went without departing, so nobody covered a departure.
 */
export const APART = ['unknown', 'open', 'left'] as const;
export type AuditApart = (typeof APART)[number];

export type AuditFilters = {
	/** The first and last UTC days a flight was first seen on, both included: `2026-12-27`. */
	from: string;
	to: string;
	departure: string | null;
	/** The center that owned the departure airport, such as `ZID`; null for all of them (ict 0033). */
	center: string | null;
	result: AuditResult | null;
	group: AuditGroup | null;
	/** `needed`: only the flights the rules asked a reroute of (the user, 2026-12-28). */
	reroute: 'needed' | null;
};

const DAY_MS = 24 * 60 * 60 * 1000;

/** The last this many UTC days, today included, unless the address says otherwise. */
const DEFAULT_DAYS = 7;

const dayOf = (time: number) => new Date(time).toISOString().slice(0, 10);

/** Midnight UTC as a day starts. */
export const startOf = (day: string) => new Date(`${day}T00:00:00Z`);

/** Midnight UTC as a day ends. */
export const endOf = (day: string) => new Date(startOf(day).getTime() + DAY_MS);

/** A real day written `2026-12-27`, or null. */
function readDay(value: string | null): string | null {
	if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
	const time = startOf(value).getTime();
	// The 30th of February reads as a day in March.
	return !Number.isNaN(time) && dayOf(time) === value ? value : null;
}

function readOne<T extends string>(value: string | null, allowed: readonly T[]): T | null {
	return allowed.find((one) => one === value) ?? null;
}

/** The filters in an address. One it doesn't know, or can't read, is as if it weren't there. */
export function readFilters(query: URLSearchParams, now: Date): AuditFilters {
	const to = readDay(query.get('to')) ?? dayOf(now.getTime());
	const firstDay = dayOf(startOf(to).getTime() - (DEFAULT_DAYS - 1) * DAY_MS);
	const departure = (query.get('departure') ?? '').trim().toUpperCase();
	const center = query.get('center') ?? '';
	return {
		from: readDay(query.get('from')) ?? firstDay,
		to,
		departure: /^[A-Z0-9]{3,4}$/.test(departure) ? departure : null,
		center: /^[A-Z0-9]{3}$/.test(center) ? center : null,
		result: readOne(query.get('result'), RESULTS),
		group: readOne(query.get('group'), GROUPS),
		reroute: readOne(query.get('reroute'), ['needed'] as const)
	};
}
