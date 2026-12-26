/*
 * What goes with an amended route: the strip remark from Indy Center's SOP, `FRC/<fix>`, and the
 * words to read. The fix is where the amended route goes back to what the pilot filed, so the
 * clearance can end "then as filed" (the user, 2026-12-26).
 */
import { routeTokens } from './route-text';

export type Amendment = {
	/** `FRC/<fix>`, or `FRC` alone when the whole route is new. */
	remark: string;
	/** The clearance as read: the amended route as far as the fix, then "as filed". */
	read: string;
};

type Routed = { departure: string; arrival: string; filedRoute: string };

/**
 * The fix is the first point of the longest tail the two routes share: a point both name
 * earlier, with different routing after it, isn't where the filed route resumes.
 */
export function amendment({ departure, arrival, filedRoute }: Routed, amended: string): Amendment {
	const filed = routeTokens(filedRoute, departure, arrival);
	const given = routeTokens(amended, departure, arrival);
	let shared = 0;
	while (
		shared < Math.min(filed.length, given.length) &&
		filed[filed.length - 1 - shared] === given[given.length - 1 - shared]
	) {
		shared++;
	}
	if (shared === 0) {
		return { remark: 'FRC', read: `Cleared to ${arrival} via ${given.join(' ')}.` };
	}
	const at = given.length - shared;
	const fix = given[at];
	return {
		remark: `FRC/${fix}`,
		read: `Cleared to ${arrival} via ${given.slice(0, at + 1).join(' ')}, then as filed.`
	};
}
