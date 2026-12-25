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
