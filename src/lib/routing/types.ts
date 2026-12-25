import type { NavRequirement } from './pbn';

/**
 * A route as the CMS route API serves it (`GET /api/public/v1/routes`). The API isn't live
 * yet; this is its announced v1 shape. Fields it adds later are ignored.
 */
export type Route = {
	/** Stable: the ADAR id for ADAR routes, a UUID otherwise. */
	id: string;
	source: 'adar' | 'rmt' | 'manual';
	/** ADAR's dotted form, such as `..FIXAA..FIXBB.STAR1.`. */
	routeString: string;
	/** Airport codes. The route serves any of its departures to any of its arrivals. */
	departures: string[];
	arrivals: string[];
	/** Feet, inclusive. */
	lowerAltitude: number;
	/** Feet, inclusive. 99900 means no upper limit. */
	upperAltitude: number;
	/** Class codes from `/aircraft-classes`. Empty means any aircraft. */
	aircraftClasses: string[];
	/** Empty means no requirement; otherwise all are required. */
	navRequirements: NavRequirement[];
	/** Lower is preferred. Null only on event routes. */
	order: number | null;
	/** ISO 8601 UTC. Event routes are listed before they start. */
	event: { name: string; start: string; end: string } | null;
};

/**
 * A coded departure route as `GET /api/public/v1/cdrs` serves it. The CMS doesn't serve it
 * yet; this is its announced shape.
 */
export type Cdr = {
	/** The FAA's eight-character code. */
	code: string;
	/** Airport codes (ICAO). */
	departure: string;
	arrival: string;
	departureFix: string | null;
	/** Space-separated, with the airports at each end. */
	routeString: string;
	/** True when the FAA requires coordination before the route is used. */
	coordinationRequired: boolean;
	/** 1 basic navigation, 2 RNAV departure or arrival procedures, 3 Q-routes; null if unsaid. */
	navEquipment: 1 | 2 | 3 | null;
};

/**
 * One of ERAM's adapted departure routes as `GET /api/public/v1/adrs` serves it: the start of a
 * route, as far as a transition fix, whatever the destination. The CMS doesn't serve it yet;
 * this is its announced shape.
 */
export type Adr = {
	id: string;
	/** Departure airport codes. */
	airports: string[];
	/** Feet, inclusive. */
	lowerAltitude: number;
	/** Feet, inclusive. */
	upperAltitude: number;
	/** Class codes from `/aircraft-classes`. Empty means any aircraft. */
	aircraftClasses: string[];
	/** Empty means conventional; otherwise all are required. */
	navRequirements: NavRequirement[];
	/** Lower is preferred. */
	order: number;
	/** Nautical miles from the departure. */
	autoRouteLimit: number | null;
	/** ERAM's dotted form, such as `.SID1.FIXAA..`. Null on a silent record. */
	routeString: string | null;
	/** Set on a silent record: a route ERAM applies for its own track, never as a clearance. */
	silentRouteString: string | null;
	clearanceText: string | null;
	procedure: string | null;
	/** Route strings, in the dotted form. */
	contentCriteria: string[];
	/** Where the ADR hands back to the filed route: any one of these. */
	transitionFixes: {
		fix: string;
		/** `explicit`: in the route string. `implicit`: inside its procedure. `append`: after it. */
		kind: 'explicit' | 'implicit' | 'append';
		index: number | null;
		procedure: string | null;
	}[];
	/** Lines that stand for a transition fix when the filed route crosses them. */
	crossingLines: {
		id: string;
		transitionFix: string;
		distance: number;
		lowerAltitude: number;
		upperAltitude: number;
		airports: string[];
		aircraftClasses: string[];
		applicability: 'direct' | 'adapted' | 'direct-or-adapted';
		prefersLine: boolean;
		routeList: {
			kind: 'required' | 'prohibited';
			routes: { type: string; id: string }[];
		} | null;
		points: { latitude: number; longitude: number }[];
	}[];
};

/** What a class code covers (`GET /api/public/v1/aircraft-classes`). */
export type AircraftClass = {
	code: string;
	/** Plain name; empty when there's none. */
	label: string;
	/** ICAO aircraft types. */
	types: string[];
	/** ICAO airline designators. A flight fits on its type or its airline. */
	carriers: string[];
};
