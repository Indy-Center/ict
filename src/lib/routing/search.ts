/*
 * The route search (the user, 2026-12-27): every route ICT holds, of every source, found by
 * whatever is known of it. For planning an event or researching routes, not for a flight: nothing
 * here settles one, and no rule lives here.
 */
import { byFacilityAndId, judgeClasses } from './applies';
import { withoutAirports } from './cdr';
import { parseAltitude } from './flight';
import { icaoAirport } from './identity';
import { formatRoute } from './route-text';
import type { SettledRoute } from './settle';
import { silentRecord } from './silent';
import type { Adar, Adr, AircraftClass, Cdr, ClassCriterion, IerrCriterion } from './types';
import { routeWords } from './wording';

export const SOURCES = ['event', 'adar', 'manual', 'rmt', 'cdr', 'adr'] as const;
export type Source = (typeof SOURCES)[number];

/** What a route needs of an aircraft's navigation, for the filter and the table. */
export const NAVIGATIONS = ['rnav', 'point-to-point', 'conventional'] as const;
export type Navigation = (typeof NAVIGATIONS)[number];

/** One route as the search lists it, whatever its source. */
export type FoundRoute = Pick<SettledRoute, 'source' | 'id' | 'label'> & {
	/** The center whose record it is, within which `id` is unique; null on a CDR, the FAA's. */
	artcc: string | null;
	departures: string[];
	/** None on an ADR: it is the start of a route, whatever the destination. */
	arrivals: string[];
	/** As a controller types it, or DIRECT for a silent record that gives no fix. */
	route: string;
	/** Feet, inclusive; null where the source gives none (a CDR). */
	altitudes: { lower: number; upper: number } | null;
	/** The classes it names. With none included, any aircraft but the excluded. */
	classes: ClassCriterion[];
	navigation: Navigation;
	/** What else the source says: an event's name and window, coordination, a silent record. */
	notes: string[];
};

export type Filters = {
	departure?: string;
	arrival?: string;
	/** Words, each of which the route's text or id must hold. */
	text?: string;
	source?: Source;
	/** An ICAO aircraft type. */
	aircraft?: string;
	/** As typed: feet or a flight level. */
	altitude?: string;
	navigation?: Navigation;
};

export type RouteLists = { adars: Adar[]; cdrs: Cdr[]; adrs: Adr[]; classes: AircraftClass[] };

const isOneOf = <T extends string>(all: readonly T[], value: string): value is T =>
	(all as readonly string[]).includes(value);

/** The filters an address names. One that means nothing is left out, not refused. */
export function readFilters(params: URLSearchParams): Filters {
	const field = (name: string) => (params.get(name) ?? '').trim();
	const source = field('source');
	const navigation = field('navigation');
	return {
		...(field('departure') && { departure: icaoAirport(field('departure')) }),
		...(field('arrival') && { arrival: icaoAirport(field('arrival')) }),
		...(field('text') && { text: field('text') }),
		...(isOneOf(SOURCES, source) && { source }),
		...(field('aircraft') && { aircraft: field('aircraft').toUpperCase() }),
		...(parseAltitude(field('altitude')) !== null && { altitude: field('altitude') }),
		...(isOneOf(NAVIGATIONS, navigation) && { navigation })
	};
}

/** By the criteria's ids, in whatever case the file writes them. */
function navigationOf(criteria: IerrCriterion[]): Navigation {
	const ids = criteria.map(({ id }) => id.toLowerCase());
	if (ids.some((id) => id.startsWith('rnav'))) return 'rnav';
	return ids.includes('point-to-point') ? 'point-to-point' : 'conventional';
}

/** A Zulu time as `2026-06-01 12:00Z`. */
const zulu = (iso: string) => `${iso.slice(0, 10)} ${iso.slice(11, 16)}Z`;

/**
 * A record's route, and a silent one's note (ict 0034): one with clearance text is listed by the
 * route that gives, one with none by its silent route, as "Silent".
 */
function routeOf(record: Adar | Adr): { route: string; silent: string[] } {
	const silent = silentRecord(record);
	if (silent && silent.given !== null) return { route: routeWords(silent.given), silent: [] };
	const route = formatRoute(record.routeString ?? record.silentRouteString ?? '');
	return { route, silent: silent ? ['Silent'] : [] };
}

function fromAdar(adar: Adar): FoundRoute {
	const { event } = adar;
	const { route, silent } = routeOf(adar);
	return {
		source: event ? 'event' : adar.source,
		artcc: adar.artcc,
		id: adar.id,
		label: null,
		departures: adar.departures,
		arrivals: adar.arrivals,
		route,
		altitudes: { lower: adar.lowerAltitude, upper: adar.upperAltitude },
		classes: adar.classCriteria,
		navigation: navigationOf(adar.ierrCriteria),
		notes: [
			...silent,
			...(event ? [`${event.name}: ${zulu(event.start)} to ${zulu(event.end)}`] : [])
		]
	};
}

function fromCdr(cdr: Cdr): FoundRoute {
	return {
		source: 'cdr',
		artcc: null,
		id: cdr.code,
		label: cdr.code,
		departures: [cdr.departure],
		arrivals: [cdr.arrival],
		route: withoutAirports(cdr),
		altitudes: null,
		classes: [],
		// The FAA's number doesn't say which end has the RNAV part (ict 0018).
		navigation: cdr.navEquipment === 2 || cdr.navEquipment === 3 ? 'rnav' : 'conventional',
		notes: cdr.coordinationRequired ? ['Needs coordination'] : []
	};
}

function fromAdr(adr: Adr): FoundRoute {
	const fixes = [...new Set(adr.transitionFixes.map(({ fix }) => fix))];
	const lines = adr.crossingLines.map(({ id }) => id);
	const { route, silent } = routeOf(adr);
	return {
		source: 'adr',
		artcc: adr.artcc,
		id: adr.id,
		label: null,
		departures: adr.airports,
		arrivals: [],
		route,
		altitudes: { lower: adr.lowerAltitude, upper: adr.upperAltitude },
		classes: adr.classCriteria,
		navigation: navigationOf(adr.ierrCriteria),
		notes: [
			...silent,
			...(fixes.length
				? [`Transition ${fixes.length === 1 ? 'fix' : 'fixes'} ${fixes.join(', ')}`]
				: []),
			...(lines.length
				? [`Crossing ${lines.length === 1 ? 'line' : 'lines'} ${lines.join(', ')}`]
				: [])
		]
	};
}

/**
 * Every route the filters fit, in the order the sources are preferred, then by airports and id.
 * A filter the source says nothing about leaves the route in: a CDR has no altitudes or classes,
 * an ADR no arrival. So does a class list that can't be evaluated for the aircraft type.
 */
export function searchRoutes(lists: RouteLists, filters: Filters): FoundRoute[] {
	const classes = byFacilityAndId(lists.classes);
	// By type alone.
	const typed = filters.aircraft && { aircraftType: filters.aircraft, airline: null };
	const altitude = parseAltitude(filters.altitude);
	const words = (filters.text ?? '').toUpperCase().split(/\s+/).filter(Boolean);
	// Converting a CDR costs more than asking its airports, and most are for other airports.
	const cdrs = lists.cdrs.filter(
		(cdr) =>
			(!filters.departure || cdr.departure === filters.departure) &&
			(!filters.arrival || cdr.arrival === filters.arrival)
	);
	const all = [...lists.adars.map(fromAdar), ...cdrs.map(fromCdr), ...lists.adrs.map(fromAdr)];
	const found = all.filter((route) => {
		const { departure, arrival, source, navigation } = filters;
		if (departure && !route.departures.includes(departure)) return false;
		if (arrival && route.arrivals.length > 0 && !route.arrivals.includes(arrival)) return false;
		if (source && route.source !== source) return false;
		if (navigation && route.navigation !== navigation) return false;
		if (typed && judgeClasses(route.classes, typed, classes).state === 'not-for') return false;
		if (altitude !== null && route.altitudes) {
			if (altitude < route.altitudes.lower || altitude > route.altitudes.upper) return false;
		}
		const text = `${route.id} ${route.route} ${route.notes.join(' ')}`.toUpperCase();
		return words.every((word) => text.includes(word));
	});
	const place = (route: FoundRoute) => [
		String(SOURCES.indexOf(route.source)),
		route.departures[0] ?? '',
		route.arrivals[0] ?? '',
		route.id
	];
	return found.sort((a, b) => {
		const [first, second] = [place(a), place(b)];
		const at = first.findIndex((part, i) => part !== second[i]);
		return at === -1 ? 0 : first[at] < second[at] ? -1 : 1;
	});
}
