import { checkAltitude, formatAltitude, type AltitudeCheck } from './altitude';
import type { Flight } from './flight';
import { formatRoute, pickRoute } from './pick';
import type { AircraftClass, Route } from './types';

/**
 * What can be wrong with a filed flight plan:
 * - `reroute`: a route applies and the filed route doesn't follow it.
 * - `altitude`: the altitude is wrong for the direction of flight.
 *
 * A flight no route fits isn't flagged: there's nothing to amend it to.
 */
export type IssueKind = 'reroute' | 'altitude';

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
	altitude: AltitudeCheck | null;
};

/**
 * The parts of a filed route that name the path: no DCT, no speed and level groups, no airports
 * at the ends, and SID or STAR transitions (`BOJID4.JST`) split into their parts.
 */
export function routeTokens(route: string, departure = '', arrival = ''): string[] {
	return route
		.toUpperCase()
		.split(/[\s.]+/)
		.map((token) => token.split('/')[0])
		.filter(
			(token) =>
				token &&
				token !== 'DCT' &&
				token !== departure &&
				token !== arrival &&
				!/^(IFR|VFR)$/.test(token) &&
				!/^[NKM]\d{3,4}([FAMS]\d{3,4})?$/.test(token)
		);
}

/** True when the filed route runs through the route's parts in order, side by side. */
export function follows(filed: string[], route: string[]): boolean {
	if (route.length === 0) return true;
	for (let start = 0; start + route.length <= filed.length; start++) {
		if (route.every((token, i) => filed[start + i] === token)) return true;
	}
	return false;
}

/** Everything to tell the controller about one flight plan. */
export function reviewFlight(
	flight: Flight,
	routes: Route[],
	classes: AircraftClass[],
	now: Date,
	course: number | null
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
	const filedOne = [route, rnavRoute].some((r) => r && follows(filed, routeTokens(r.text)));
	const target = route ?? rnavRoute;
	if (target && !filedOne) issues.push({ kind: 'reroute', summary: target.text });
	const altitude = checkAltitude(flight.altitude, course);
	if (altitude.status === 'wrong') {
		const way = altitude.eastbound ? 'Eastbound' : 'Westbound';
		const options = altitude.suggestions.map(formatAltitude).join(' or ');
		issues.push({
			kind: 'altitude',
			summary: `${way} at ${formatAltitude(flight.altitude)}: use ${options}.`
		});
	}

	return { issues, route, rnavRoute, altitude };
}
