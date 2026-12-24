import type { SessionContext } from '@indy-center/identity';
import { buildCoverage, coveredAirports, type WorkedPosition } from '$lib/routing/coverage';
import { toFlight } from '$lib/routing/flight';
import { navCapability } from '$lib/routing/pbn';
import { reviewFlight, type Issue, type Review } from '$lib/routing/review';
import { facilities, routeData } from './routes-api';
import { readFeed } from './vatsim';

/** Faster than this on the ground means the flight is moving: it's past clearance. */
const TAXI_SPEED = 50;

/** One flight that needs the controller, everything the page shows about it. */
export type WatchedFlight = {
	callsign: string;
	departure: string;
	arrival: string;
	aircraftType: string;
	/** Feet. */
	altitude: number;
	filedRoute: string;
	/** `prefile` hasn't connected yet; `ground` is connected and not yet moving. */
	status: 'prefile' | 'ground';
	issues: Issue[];
	route: Review['route'];
	rnavRoute: Review['rnavRoute'];
	/** Where the RNAV answer came from: filed PBN/, equipment letters, or nothing. */
	navBasis: 'pbn' | 'equipment' | 'none';
};

export type Watch = {
	/** Whose airports: the controller's, or all of Indy Center when they aren't controlling. */
	scope: { kind: 'session'; callsigns: string[]; airports: string[] } | { kind: 'all' };
	flights: WatchedFlight[];
};

/** What identity says the member is working, empty when they aren't controlling. */
export function workedPositions(session: SessionContext | null): WorkedPosition[] {
	const active = session?.activeSession;
	if (!active || active.isObserver) return [];
	const working = active.positions.filter((p) => p.isActive);
	const positions = working.length
		? working
		: active.positions.filter((p) => p.positionId === active.primaryPositionId);
	return positions.map((p) => ({
		facilityId: p.facilityId,
		positionType: p.positionType ?? '',
		callsign: p.callsign ?? p.defaultCallsign ?? ''
	}));
}

/** Departures from the covered airports that need a reroute. */
export async function watch(
	fetcher: typeof fetch,
	source: string | undefined,
	session: SessionContext | null,
	now: Date,
	feedKey?: string
): Promise<Watch> {
	const [feed, data, tree] = await Promise.all([
		readFeed(fetcher, feedKey),
		routeData(fetcher, source),
		facilities(fetcher)
	]);
	const coverage = buildCoverage(
		tree,
		data.routes.map((route) => route.departures)
	);
	const worked = workedPositions(session);
	const covered = worked.length ? coveredAirports(worked, coverage) : null;
	const watched = covered ?? coverage.all;

	const flights: WatchedFlight[] = [];
	for (const entry of feed.values()) {
		const plan = entry.plan;
		if (!plan || plan.flight_rules.toUpperCase() !== 'I') continue;
		const departure = plan.departure.trim().toUpperCase();
		if (!watched.has(departure)) continue;
		if (entry.groundspeed !== null && entry.groundspeed > TAXI_SPEED) continue;

		const base = {
			callsign: entry.callsign,
			departure,
			arrival: plan.arrival.trim().toUpperCase(),
			aircraftType: plan.aircraft_short?.toUpperCase() ?? '',
			filedRoute: plan.route.trim(),
			status: entry.groundspeed === null ? ('prefile' as const) : ('ground' as const),
			navBasis: navCapability(plan).basis
		};

		const made = toFlight(entry.callsign, plan);
		// VFR, or a plan VATSIM shouldn't have let through: nothing to check.
		if ('problem' in made) continue;

		const { flight } = made;
		const pairRoutes = data.routes.filter(
			(r) => r.departures.includes(flight.departure) && r.arrivals.includes(flight.arrival)
		);
		const review = reviewFlight(flight, pairRoutes, data.classes, now);
		if (review.issues.length === 0) continue;
		flights.push({
			...base,
			aircraftType: flight.aircraftType,
			altitude: flight.altitude,
			issues: review.issues,
			route: review.route,
			rnavRoute: review.rnavRoute
		});
	}

	flights.sort((a, b) => (a.callsign < b.callsign ? -1 : a.callsign > b.callsign ? 1 : 0));
	return {
		scope: covered
			? {
					kind: 'session',
					callsigns: worked.map((p) => p.callsign).filter(Boolean),
					airports: [...covered].sort()
				}
			: { kind: 'all' },
		flights
	};
}
