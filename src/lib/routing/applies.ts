/*
 * Who a record is for, by the classes, criteria and content it names (ict 0034). The only place a
 * flight is set against any of them, and a class or criteria found by its name. Each rule says what
 * it is: the schema's (ERAM's ACCriteria.xsd, ADR.xsd or ADAR.xsd), an Assumption where the schema
 * doesn't say, or a Deviation from it.
 *
 * ACCriteria.xsd, of a class: "If a flight meets the performance or engine type filter, or is in
 * the include list of aircraft types of any other Aircraft Class Criteria adapted for the [record,
 * it] is applicable to the flight. When multiple criteria are adapted [...], one must evaluate to
 * applicable, and there must be none that have the aircraft type in an exclude list."
 *
 * ADR.xsd and ADAR.xsd, of a record's list: "Each criteria is evaluated and if any is met the ADR
 * is applicable. IsExcluded criteria must not be met to be applicable."
 */
import type { Flight } from './flight';
import { follows, formatRoute, routeTokens } from './route-text';
import type { AircraftClass, ClassCriterion, IerrCriterion } from './types';

type Name = { facility: string | null; id: string };

/** Records of one kind, each found by its facility and id together. */
export type ByFacilityAndId<T> = ReadonlyMap<string, T>;

/** What a class is asked of. By type alone, give no airline: the flight is in no carrier class. */
export type Aircraft = Pick<Flight, 'aircraftType' | 'airline'>;

/**
 * Who a class list is for:
 * - `for`: this flight.
 * - `not-for`: not this flight.
 * - `unknown`: it can't be evaluated, and `reason` says why, for the page.
 */
export type Verdict =
	{ state: 'for' | 'not-for'; reason: null } | { state: 'unknown'; reason: string };

/** The criteria a record names, or why one of them can't be evaluated. */
export type NamedCriteria<T> = { criteria: T[]; reason: null } | { criteria: null; reason: string };

/** Whether a flight is in a class. */
type Membership = 'in' | 'out' | { unknown: string };

/** As the page names it. One the CMS holds no facility for is named by its id alone. */
const nameOf = ({ facility, id }: Name) => (facility === null ? id : `${facility} ${id}`);

/** A facility has no space in it, so no two names share a key. */
const keyOf = ({ facility, id }: Name) => `${facility ?? ''} ${id}`;

/**
 * The schema's: a class and a criteria are each known by their owning facility and id, so two
 * centers' may share an id. One with no facility is found only by a name with none.
 */
export function byFacilityAndId<T extends Name>(records: T[]): ByFacilityAndId<T> {
	return new Map(records.map((record) => [keyOf(record), record]));
}

/** Whether the flight is in the class named: the first rule that fits. */
function membership(
	named: Name,
	flight: Aircraft,
	classes: ByFacilityAndId<AircraftClass>
): Membership {
	const unknown = (why: string): Membership => ({ unknown: `class ${nameOf(named)} ${why}` });
	const found = classes.get(keyOf(named));

	// Assumption (ict 0034): a class with no definition, or with no filter, can't be evaluated. The
	// schema says nothing of either.
	if (!found?.defined) return unknown("isn't defined");
	const { aircraftTypes, carrierIds, engineTypes, performance } = found;
	if (!aircraftTypes && !carrierIds && !engineTypes && !performance) {
		return unknown('has no filter');
	}

	if (carrierIds) {
		// Assumption (ict 0009): carriers beside another filter can't be evaluated. The schema's
		// sentence says nothing of carriers, so not how the two combine.
		if (aircraftTypes || engineTypes || performance) {
			return unknown('has a carrier filter beside another');
		}
		// Assumption (ict 0009): a class of carriers alone takes their flights.
		return flight.airline !== null && carrierIds.includes(flight.airline) ? 'in' : 'out';
	}

	// The schema's: the type, engine and performance filters are alternatives, so a listed type is
	// enough whatever the others ask.
	if (aircraftTypes?.includes(flight.aircraftType)) return 'in';
	// Deviation (ict 0034): the schema has a flight that meets either filter in the class. ICT has no
	// aircraft data to meet one with, so it can't be evaluated.
	if (engineTypes) return unknown('has an engine filter');
	if (performance) return unknown('has a performance filter');
	return 'out';
}

/**
 * Whether a record, or a crossing line, is for the flight by the classes it names. Where several
 * can't be evaluated, the reason is the first one's.
 */
export function judgeClasses(
	list: ClassCriterion[],
	flight: Aircraft,
	classes: ByFacilityAndId<AircraftClass>
): Verdict {
	const of = (isExcluded: boolean) =>
		list
			.filter((named) => named.isExcluded === isExcluded)
			.map((named) => membership(named, flight, classes));
	const firstUnknown = (found: Membership[]): Verdict | undefined => {
		const first = found.find((one) => typeof one === 'object');
		return first && { state: 'unknown', reason: first.unknown };
	};
	const excluded = of(true);
	const included = of(false);

	// The schema's: an exclusion comes before any inclusion. It speaks of the aircraft type; that an
	// excluded carrier class is the same is an Assumption.
	if (excluded.includes('in')) return { state: 'not-for', reason: null };
	// Assumption (ict 0034): the flight might be in an excluded class that can't be evaluated, so the
	// record can't be said to be for it.
	const unsure = firstUnknown(excluded);
	if (unsure) return unsure;
	// The schema's: any one included class is enough. A list with none included is for any aircraft
	// but the excluded.
	if (included.length === 0 || included.includes('in')) return { state: 'for', reason: null };
	// Assumption (ict 0034): a flight in none ICT can evaluate might be in one it can't, so the
	// record can't be said not to be for it. With none such, the schema's: one must be met.
	return firstUnknown(included) ?? { state: 'not-for', reason: null };
}

/**
 * The criteria a record names, for `judge` (`pbn.ts`) to set against the plan.
 *
 * Assumption (ict 0034): one that isn't defined, or isn't in the read, can't be evaluated. The
 * reason is the first such one's.
 *
 * Deviation: a criteria's surveillance codes and advanced navigation capabilities are read and not
 * judged, as if met. ICT doesn't read Item 10b, and NAV/ proves nothing (ict 0026).
 */
export function criteriaFor<T extends Name & { defined: boolean }>(
	list: IerrCriterion[],
	criteria: ByFacilityAndId<T>
): NamedCriteria<T> {
	const found: T[] = [];
	for (const named of list) {
		const one = criteria.get(keyOf(named));
		if (!one?.defined) {
			return { criteria: null, reason: `criteria ${nameOf(named)} isn't defined` };
		}
		found.push(one);
	}
	return { criteria: found, reason: null };
}

/** Whether a record is for the flight by all it names, with the criteria it needs when it is. */
export type RecordVerdict<T> =
	{ state: 'for'; criteria: T[] } | { state: 'not-for' } | { state: 'unknown'; reason: string };

/**
 * A record's classes, then its criteria. The schema's: one that isn't for the flight by its classes
 * is that, whatever its criteria. Assumption (ict 0034): one with either that can't be evaluated is
 * unchecked, never applied.
 */
export function judgeRecord<T extends Name & { defined: boolean }>(
	record: { classCriteria: ClassCriterion[]; ierrCriteria: IerrCriterion[] },
	flight: Aircraft,
	classes: ByFacilityAndId<AircraftClass>,
	criteria: ByFacilityAndId<T>
): RecordVerdict<T> {
	const verdict = judgeClasses(record.classCriteria, flight, classes);
	if (verdict.state === 'unknown') return verdict;
	if (verdict.state === 'not-for') return { state: 'not-for' };
	const named = criteriaFor(record.ierrCriteria, criteria);
	return named.criteria
		? { state: 'for', criteria: named.criteria }
		: { state: 'unknown', reason: named.reason };
}

/**
 * Whether a filed path, from `routeTokens()`, meets one of a record's lists of content criteria.
 *
 * Assumption: the filed route has to contain one of them. ERAM's schema says only "content
 * criteria".
 */
export function meetsContent(contentCriteria: string[], filed: string[]): boolean {
	return (
		contentCriteria.length === 0 ||
		contentCriteria.some((content) => follows(filed, routeTokens(formatRoute(content))))
	);
}
