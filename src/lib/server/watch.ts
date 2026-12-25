import type { OnlineController, SessionContext } from '@indy-center/identity';
import {
	ARTCC,
	buildCoverage,
	coveredAirports,
	isRamp,
	levelOf,
	staffedBelow,
	type Staffing
} from '$lib/routing/coverage';
import { routeCandidates } from '$lib/routing/candidate';
import { cdrCandidates } from '$lib/routing/cdr';
import { toFlight } from '$lib/routing/flight';
import {
	DEFAULT_NAV_CRITERIA,
	judge,
	type NavCriteria,
	type NavFlightPlan,
	type NavState
} from '$lib/routing/pbn';
import { settle, type Settlement } from '$lib/routing/settle';
import { facilities, routeData } from './routes-api';
import { readFeed } from './vatsim';
import { readControllers } from './vnas';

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
	settlement: Extract<Settlement, { kind: 'issue' }>;
	navBasis: NavBasis;
};

/** What the plan says of RNAV 1, by phase: a pilot can decline one and not the other. */
export type NavBasis = { departure: NavState; arrival: NavState };

export type Watch = {
	/**
	 * Whose airports. `session`: a cab's or TRACON's own. `all`: a center's, all of Indy Center.
	 * `pick`: a position that's no cab, TRACON or center (traffic management), so the page lets
	 * them choose. `offline`: the member isn't on a position, so there's nothing to show.
	 * `unused`: a ramp, or a position outside Indy Center, which has no use for the tool.
	 *
	 * `staffed` are the airports among them staffed at a level below. `flights` has their flights
	 * too: the page leaves them out unless the member asks to see them.
	 */
	scope:
		| {
				kind: 'session';
				level: 'cab' | 'tracon';
				callsigns: string[];
				airports: string[];
				staffed: string[];
		  }
		| { kind: 'all'; staffed: string[] }
		| { kind: 'pick'; airports: string[] }
		| { kind: 'unused'; reason: 'ramp' | 'outside'; callsign: string }
		| { kind: 'offline' };
	flights: WatchedFlight[];
};

/**
 * What a controller is working, null when they aren't on a position. An observer's is the
 * position they opened to observe, which vNAS lists as theirs but not active.
 */
export function staffing(active: OnlineController | null | undefined): Staffing | null {
	if (!active) return null;
	const working = active.positions.filter((p) => p.isActive);
	const signedOn = active.positions.find((p) => p.positionId === active.primaryPositionId);
	const main = signedOn ?? working[0];
	if (!main) return null;
	const primary = toWorked(main);
	const positions = working.length ? working.map(toWorked) : [primary];
	return { level: levelOf(primary), primary, positions };
}

function toWorked(position: OnlineController['positions'][number]) {
	return {
		facilityId: position.facilityId,
		callsign: position.callsign ?? position.defaultCallsign ?? ''
	};
}

/**
 * Everyone else controlling in Indy Center. Nobody when vNAS can't say: a flight listed for two
 * controllers is better than one listed for neither.
 */
async function othersOnline(
	fetcher: typeof fetch,
	self: OnlineController,
	now: Date,
	feedKey?: string
): Promise<Staffing[]> {
	try {
		const online = await readControllers(fetcher, now, feedKey);
		return online
			.filter((c) => c.isActive && !c.isObserver)
			.filter((c) => String(c.vatsimData.cid) !== String(self.vatsimData.cid))
			.map(staffing)
			.filter((s) => s !== null);
	} catch (error) {
		console.error('vNAS controllers unavailable', error);
		return [];
	}
}

function navBasis(plan: NavFlightPlan, criteria: NavCriteria[]): NavBasis {
	const stateOf = (name: string): NavState => {
		const found = criteria.find((known) => known.criteria === name);
		return found ? judge(plan, found).state : 'unsure';
	};
	return { departure: stateOf('rnav-departure'), arrival: stateOf('rnav-arrival') };
}

/** Departures from the member's airports that need a reroute, or a CDR coordinated. */
export async function watch(
	fetcher: typeof fetch,
	source: string | undefined,
	session: SessionContext | null,
	now: Date,
	feedKey?: string
): Promise<Watch> {
	const self = session?.activeSession;
	const worked = staffing(self);
	if (!self || !worked) return { scope: { kind: 'offline' }, flights: [] };
	const outside = self.artccId !== ARTCC;
	if (outside || isRamp(worked.primary)) {
		const { callsign } = worked.primary;
		const reason = outside ? 'outside' : 'ramp';
		return { scope: { kind: 'unused', reason, callsign }, flights: [] };
	}
	const [feed, data, tree, online] = await Promise.all([
		readFeed(fetcher, feedKey),
		routeData(fetcher, source),
		facilities(fetcher),
		othersOnline(fetcher, self, now, feedKey)
	]);
	const coverage = buildCoverage(
		tree,
		data.routes.map((route) => route.departures)
	);
	const { level, positions } = worked;
	const covered = coveredAirports(positions, coverage);
	const below = staffedBelow(level, online, coverage);
	const watched = level && covered ? covered : coverage.all;
	const staffed = [...below].filter((airport) => watched.has(airport)).sort();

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
			navBasis: navBasis(plan, DEFAULT_NAV_CRITERIA)
		};

		const made = toFlight(entry.callsign, plan);
		// VFR, or a plan VATSIM shouldn't have let through: nothing to check.
		if ('problem' in made) continue;

		const { flight } = made;
		const routes = routeCandidates(flight, data.routes, data.classes, now);
		// An event route that applies wins over everything, so no CDR is recognised (ict 0006).
		const event = routes.some((candidate) => candidate.source === 'event');
		const candidates = [...routes, ...(event ? [] : cdrCandidates(flight, data.cdrs))];
		const settlement = settle(flight, candidates, DEFAULT_NAV_CRITERIA);
		if (settlement.kind === 'valid') continue;
		flights.push({
			...base,
			aircraftType: flight.aircraftType,
			altitude: flight.altitude,
			settlement
		});
	}

	flights.sort((a, b) => (a.callsign < b.callsign ? -1 : a.callsign > b.callsign ? 1 : 0));
	return {
		scope: scopeOf(),
		flights
	};

	function scopeOf(): Watch['scope'] {
		const airports = [...watched].sort();
		if (!level) return { kind: 'pick', airports };
		if (level === 'center' || !covered) return { kind: 'all', staffed };
		const callsigns = positions.map((p) => p.callsign).filter(Boolean);
		return { kind: 'session', level, callsigns, airports, staffed };
	}
}
