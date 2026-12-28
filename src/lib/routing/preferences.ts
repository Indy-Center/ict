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
