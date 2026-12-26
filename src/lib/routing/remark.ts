/*
 * The strip remark that goes with an amended route, from Indy Center's SOP: `FRC/<fix>`. The fix
 * is where the amended route goes back to what the pilot filed, so the clearance can end "then as
 * filed" (the user, 2026-12-26).
 */
import { routeTokens } from './route-text';

type Routed = { departure: string; arrival: string; filedRoute: string };

/**
 * `FRC/<fix>`, or `FRC` alone when the whole route is new. The fix is the first point of the
 * longest tail the two routes share: a point both name earlier, with different routing after it,
 * isn't where the filed route resumes.
 */
export function remark({ departure, arrival, filedRoute }: Routed, amended: string): string {
	const filed = routeTokens(filedRoute, departure, arrival);
	const given = routeTokens(amended, departure, arrival);
	let shared = 0;
	while (
		shared < Math.min(filed.length, given.length) &&
		filed[filed.length - 1 - shared] === given[given.length - 1 - shared]
	) {
		shared++;
	}
	return shared === 0 ? 'FRC' : `FRC/${given[given.length - shared]}`;
}
