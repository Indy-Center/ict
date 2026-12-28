/** What a member has chosen to see on the watch list, kept in their browser. */

/**
 * The departure airports turned off, from a position that's no cab, TRACON or center. Kept as the
 * ones off, so a new airport starts shown.
 */
const HIDDEN_KEY = 'ict:route:hidden';
/** `on` when a TRACON or center also wants the airports staffed below them. */
const BELOW_KEY = 'ict:route:below';

export function savedHidden(): string[] {
	try {
		const saved: unknown = JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? '[]');
		if (Array.isArray(saved)) return saved.filter((code) => typeof code === 'string');
	} catch {
		// Not ours, or cut short: start again with every airport shown.
	}
	return [];
}

export function saveHidden(hidden: string[]) {
	localStorage.setItem(HIDDEN_KEY, JSON.stringify(hidden));
}

/**
 * The same, while instructing: on until they turn it off (the user, 2026-12-27). Its own key, so
 * what a member chose as a controller doesn't turn an instructor's off, nor the other way.
 */
const TEACHING_BELOW_KEY = 'ict:route:below:instructor';

export const savedBelow = (instructor = false) =>
	instructor
		? localStorage.getItem(TEACHING_BELOW_KEY) !== 'off'
		: localStorage.getItem(BELOW_KEY) === 'on';

export function saveBelow(on: boolean, instructor = false) {
	localStorage.setItem(instructor ? TEACHING_BELOW_KEY : BELOW_KEY, on ? 'on' : 'off');
}

/**
 * What the browser tells the server of the above, in a cookie: the airports whose flights this
 * member's page isn't listing, so the shared record doesn't mark them as on a list (the user,
 * 2026-12-28). `seat` says which lists it was worked out for, so one left from another position
 * is never used.
 */
export const VIEW_COOKIE = 'ict-route-view';

type Seated = { kind: string; instructor?: boolean };

/** Which settings apply: they differ by the kind of lists, and for an instructor. */
export const seatOf = (scope: Seated) => `${scope.kind}${scope.instructor ? ':instructor' : ''}`;

export function shareView(scope: Seated, hidden: string[]) {
	const value = encodeURIComponent(JSON.stringify({ seat: seatOf(scope), hidden }));
	document.cookie = `${VIEW_COOKIE}=${value}; path=/routing; max-age=31536000; samesite=lax; secure`;
}

/** The airports not listed, or null when the cookie is missing, cut short or for another seat. */
export function sharedView(cookie: string | undefined, scope: Seated): Set<string> | null {
	try {
		const view: unknown = JSON.parse(cookie ?? '');
		if (typeof view !== 'object' || view === null) return null;
		const { seat, hidden } = view as { seat?: unknown; hidden?: unknown };
		if (seat !== seatOf(scope) || !Array.isArray(hidden)) return null;
		return new Set(hidden.filter((code) => typeof code === 'string'));
	} catch {
		return null;
	}
}
