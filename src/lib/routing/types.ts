import type { NavRequirement } from './pbn';

/**
 * A route as the CMS serves it (`GET /api/routing/v1/adars`). The read is named for ERAM's ADAR
 * routes; RMT, manual and event routes are served in it too, told apart by `source` and `event`.
 * Fields it adds later are ignored.
 */
export type Adar = {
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

/** A coded departure route as `GET /api/routing/v1/cdrs` serves it. */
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
 * One of ERAM's adapted departure routes as `GET /api/routing/v1/adrs` serves it: the start of a
 * route, as far as a transition fix, whatever the destination.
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

/** What a class code covers (`GET /api/routing/v1/aircraft-classes`). */
export type AircraftClass = {
	code: string;
	/** Plain name; empty when there's none. */
	label: string;
	/** ICAO aircraft types. */
	types: string[];
	/** ICAO airline designators. A flight fits on its type or its airline. */
	carriers: string[];
};

/** A class a record or a crossing line names. With none included, any but the excluded. */
export type ClassCriterion = {
	/** Who owns the class. Null on one the CMS stored before it kept that, until its next upload. */
	facility: string | null;
	id: string;
	isExcluded: boolean;
};

/** A navigation criteria a record requires. */
export type IerrCriterion = {
	facility: string;
	/** As the file writes it. */
	id: string;
	routePriority: number | null;
};

/**
 * A class as `GET /api/routing/v2/aircraft-classes` serves it, known by its facility and id
 * together. A filter it doesn't have is null.
 */
export type AircraftClassV2 = {
	/** Null on one the CMS stored before it kept facilities, until the next upload. */
	facility: string | null;
	id: string;
	/** Plain name; empty when there's none. */
	label: string;
	/** False for one a record names that the CMS has no definition of: its filters are then null. */
	defined: boolean;
	/** ICAO aircraft types. */
	aircraftTypes: string[] | null;
	/** ICAO airline designators. */
	carrierIds: string[] | null;
	engineTypes: ('P' | 'T' | 'J')[] | null;
	performance: {
		climbDescentIndicator: 'CLIMB' | 'DESCENT' | null;
		/** Hundreds of feet. */
		referenceAltitude: number | null;
		/** Feet per minute. */
		minAltitudeRate: number | null;
		maxAltitudeRate: number | null;
		/** Knots, true. */
		minSpeedTas: number | null;
		maxSpeedTas: number | null;
	} | null;
};
