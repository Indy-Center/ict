import type { Flight } from './flight';
import { pickRoute } from './pick';
import { follows, formatRoute, routeTokens } from './route-text';
import type { AircraftClass, Route } from './types';

export { follows, routeTokens };

/**
 * What can be wrong with a filed flight plan:
 * - `reroute`: a route applies and the filed route doesn't follow it.
 * - `confirm-rnav`: the pilot filed the preferred RNAV route, but only Item 10's G (or an FAA
 *   /G) says they may fly it: the controller asks. If not RNAV 1, they amend to `route`.
 *
 * A flight no route fits isn't flagged: there's nothing to amend it to.
 */
export type IssueKind = 'reroute' | 'confirm-rnav';

export type Issue = { kind: IssueKind; summary: string };

export type ReviewRoute = { id: string; text: string };

export type Review = {
	issues: Issue[];
	/** The route that applies without asking the pilot anything, whether filed or not. */
	route: ReviewRoute | null;
	/**
	 * The route that applies if the pilot confirms RNAV: they filed no PBN/ codes, but the
	 * equipment suggests RNAV. Null when that isn't in question or it's the same route.
	 */
	rnavRoute: (ReviewRoute & { needs: 'RNAV 1' | 'RNAV' }) | null;
};

/** Everything to tell the controller about one flight plan. */
export function reviewFlight(
	flight: Flight,
	routes: Route[],
	classes: AircraftClass[],
	now: Date
): Review {
	const issues: Issue[] = [];
	const summarise = (r: Route): ReviewRoute => ({ id: r.id, text: formatRoute(r.routeString) });
	let route: Review['route'] = null;
	let rnavRoute: Review['rnavRoute'] = null;

	const pick = pickRoute(flight, routes, classes, now);
	if (!pick.route) {
		// Nothing fits: no reroute to give.
	} else if (pick.eligibility === 'yes') {
		route = summarise(pick.route);
	} else {
		// RNAV only on the equipment's word: the route without RNAV is the default, and the
		// RNAV one is there for when the pilot confirms.
		const strict = pickRoute(flight, routes, classes, now, { assumeFromEquipment: false });
		route = strict.route ? summarise(strict.route) : null;
		const sidOrStar = pick.route.navRequirements.some((n) => n.criteria !== 'point-to-point');
		rnavRoute = { ...summarise(pick.route), needs: sidOrStar ? 'RNAV 1' : 'RNAV' };
		if (rnavRoute.text === route?.text) rnavRoute = null;
	}

	const filed = routeTokens(flight.filedRoute, flight.departure, flight.arrival);
	const filedRoute = route !== null && follows(filed, routeTokens(route.text));
	const filedRnav = rnavRoute !== null && follows(filed, routeTokens(rnavRoute.text));
	if (filedRnav) {
		// Right only if they're RNAV capable, which the plan doesn't prove: ask.
		issues.push({ kind: 'confirm-rnav', summary: rnavRoute!.text });
	} else if (!filedRoute) {
		const target = route ?? rnavRoute;
		if (target) issues.push({ kind: 'reroute', summary: target.text });
	}

	return { issues, route, rnavRoute };
}
