/**
 * What the controller decided about a flight: keep the route the pilot filed, that a CDR is
 * coordinated, or return a filed CDR to the route ICT would give (ict 0014). Kept for the browser
 * session, and nothing is sent to the server.
 */
import type { ValidFlight, WatchedFlight } from '$lib/server/watch';

export type Override = 'kept-filed' | 'coordinated' | 'returned';

/** By `flightKey()`. */
export type Overrides = Record<string, Override>;

/**
 * The id of the route the controller picked for a flight, where several are as good (ict 0019).
 * By `flightKey()`, and kept as the overrides are.
 */
export type Picks = Record<string, string>;

/** A row of "Needs attention". `returned`: it's there because the controller put it back. */
export type AttentionFlight = WatchedFlight & { returned?: boolean };

type Settled = ValidFlight['settlement'];

/** A row of "Valid": as `settle` left it, or as the controller did. */
export type ValidRow = Omit<ValidFlight, 'settlement'> & {
	settlement: Omit<Settled, 'reason'> & {
		reason: Settled['reason'] | 'kept-filed' | 'cdr-coordinated';
	};
};

type Keyed = Pick<WatchedFlight, 'callsign' | 'departure' | 'arrival' | 'filedRoute'>;
type Lists = { flights: WatchedFlight[]; valid: ValidFlight[] };

const KEY = 'ict:route:overrides';
const PICK_KEY = 'ict:route:pick';
const CHOICES: unknown[] = ['kept-filed', 'coordinated', 'returned'] satisfies Override[];

/**
 * The one way a flight is named for a saved choice. The airports and filed route are part of it,
 * so a refiled route, or a new flight under the same callsign, starts with no choice.
 */
export const flightKey = ({ callsign, departure, arrival, filedRoute }: Keyed) =>
	[callsign, departure, arrival, filedRoute].join('|');

/** What's saved by flight under a storage key, without the values that aren't of its kind. */
function savedByFlight<T>(key: string, isKind: (value: unknown) => value is T): Record<string, T> {
	try {
		const saved: unknown = JSON.parse(sessionStorage.getItem(key) ?? '{}');
		if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
			return Object.fromEntries(
				Object.entries(saved).filter((entry): entry is [string, T] => isKind(entry[1]))
			);
		}
	} catch {
		// Not ours, or cut short: start with none.
	}
	return {};
}

export const savedOverrides = (): Overrides =>
	savedByFlight(KEY, (value): value is Override => CHOICES.includes(value));

export function saveOverrides(overrides: Overrides) {
	sessionStorage.setItem(KEY, JSON.stringify(overrides));
}

export const savedPicks = (): Picks =>
	savedByFlight(PICK_KEY, (value): value is string => typeof value === 'string');

export function savePicks(picks: Picks) {
	sessionStorage.setItem(PICK_KEY, JSON.stringify(picks));
}

/** Overrides or picks, without those for flights in neither list. */
export function pruneOverrides<T>(
	saved: Record<string, T>,
	{ flights, valid }: Lists
): Record<string, T> {
	const listed = new Set([...flights, ...valid].map(flightKey));
	return Object.fromEntries(Object.entries(saved).filter(([key]) => listed.has(key)));
}

/** A filed CDR with a route to give that isn't what was filed, so it can be returned to it. */
export function canReturn({ reason, filed, route }: ValidRow['settlement']): boolean {
	return (
		reason === 'accepted' && filed?.source === 'cdr' && route !== null && route.text !== filed.text
	);
}

/**
 * The two lists as the page shows them: what the watch found, with each choice that fits its
 * flight's present state. A choice that doesn't is ignored.
 */
export function applyOverrides(
	watch: Lists,
	overrides: Overrides
): { flights: AttentionFlight[]; valid: ValidRow[] } {
	const flights: AttentionFlight[] = [];
	const valid: ValidRow[] = [];

	for (const flight of watch.flights) {
		const choice = overrides[flightKey(flight)];
		const { issue, filed, route } = flight.settlement;
		const reason =
			choice === 'kept-filed' && issue === 'reroute'
				? 'kept-filed'
				: choice === 'coordinated' && issue === 'coordinate'
					? 'cdr-coordinated'
					: null;
		if (reason) valid.push({ ...flight, settlement: { kind: 'valid', reason, filed, route } });
		else flights.push(flight);
	}

	for (const flight of watch.valid) {
		const { filed, route } = flight.settlement;
		if (overrides[flightKey(flight)] === 'returned' && canReturn(flight.settlement)) {
			flights.push({
				...flight,
				returned: true,
				settlement: {
					kind: 'issue',
					issue: 'reroute',
					filed,
					route,
					askRoute: null,
					note: null
				}
			});
		} else valid.push(flight);
	}

	const byCallsign = (a: Keyed, b: Keyed) =>
		a.callsign < b.callsign ? -1 : a.callsign > b.callsign ? 1 : 0;
	return { flights: flights.sort(byCallsign), valid: valid.sort(byCallsign) };
}
