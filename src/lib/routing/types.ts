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
	/** As published. Orders ADRs only; never used for judging. */
	routePriority: number | null;
};

/**
 * A route as the CMS serves it (`GET /api/routing/v2/adars`), every center's, in ERAM's terms. The
 * read is named for ERAM's ADAR routes; RMT, manual and event routes are served in it too, told
 * apart by `source` and `event`. Fields it adds later are ignored.
 */
export type Adar = {
	/** The center whose file it is from; a manual or event route's is its maker's. */
	artcc: string;
	/** Stable, and unique within its center: the ADAR id for ADAR routes, one of the CMS's otherwise. */
	id: string;
	source: 'adar' | 'rmt' | 'manual';
	/** ERAM's dotted form, such as `..FIXAA..FIXBB.STAR1.`. Null on a silent record. */
	routeString: string | null;
	/** Set on a silent record, which has no `routeString`. */
	silentRouteString: string | null;
	clearanceSupportAlphas: string | null;
	/** Airport codes. The route serves any of its departures to any of its arrivals. */
	departures: string[];
	arrivals: string[];
	/** Feet, inclusive. */
	lowerAltitude: number;
	/** Feet, inclusive. 99900 means no upper limit. */
	upperAltitude: number;
	autoRouteLimit: number | null;
	/** Empty means any aircraft. */
	classCriteria: ClassCriterion[];
	/** Empty means no requirement; otherwise all are required. */
	ierrCriteria: IerrCriterion[];
	/** Route strings, in the dotted form. */
	departureContentCriteria: string[];
	destinationContentCriteria: string[];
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
 * One of ERAM's adapted departure routes as `GET /api/routing/v2/adrs` serves it, every center's:
 * the start of a route, as far as a transition fix, whatever the destination.
 */
export type Adr = {
	/** The center whose file it is from. */
	artcc: string;
	/** Unique within its center. */
	id: string;
	/** Departure airport codes. */
	airports: string[];
	/** Feet, inclusive. */
	lowerAltitude: number;
	/** Feet, inclusive. */
	upperAltitude: number;
	/** Empty means any aircraft. */
	classCriteria: ClassCriterion[];
	/** Empty means conventional; otherwise all are required. */
	ierrCriteria: IerrCriterion[];
	/** Lower is preferred. */
	order: number;
	/** Nautical miles from the departure. */
	autoRouteLimit: number | null;
	/** ERAM's dotted form, such as `.SID1.FIXAA..`. Null on a silent record. */
	routeString: string | null;
	/** Set on a silent record: a route ERAM applies for its own track, never as a clearance. */
	silentRouteString: string | null;
	clearanceSupportAlphas: string | null;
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
		/** The line's own list, not its record's. */
		classCriteria: ClassCriterion[];
		applicability: 'direct' | 'adapted' | 'direct-or-adapted';
		prefersLine: boolean;
		routeList: {
			kind: 'required' | 'prohibited';
			routes: { type: string; id: string }[];
		} | null;
		points: { latitude: number; longitude: number }[];
	}[];
};

/**
 * A class as `GET /api/routing/v2/aircraft-classes` serves it, known by its facility and id
 * together. A filter it doesn't have is null.
 */
export type AircraftClass = {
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
