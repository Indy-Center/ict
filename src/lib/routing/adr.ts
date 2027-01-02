import { byFacilityAndId, criteriaFor, judgeClasses, type ByFacilityAndId } from './applies';
import type { Candidate, CandidateOptions } from './candidate';
import type { Flight } from './flight';
import { lineCrossing, type CrossingLine } from './crossing';
import { drawLegs, routeLegs, type DrawnLeg, type Leg, type NavIndex } from './path';
import type { NavCriteria } from './pbn';
import { follows, formatRoute, routeTokens } from './route-text';
import type { Adr, AircraftClass } from './types';

/** After every CDR, whose first rank number is lower (ict 0010). */
const ADR_TIER = 4;

/** Where a record with no priority ranks: ERAM's priorities run from 1 to 999. */
const NO_PRIORITY = 1000;

/** A fix-radial-distance point: a fix name, three digits of radial and three of distance. */
const FIX_RADIAL_DISTANCE = /^[A-Z]{2,5}\d{6}$/;

type TransitionFix = Adr['transitionFixes'][number];

export type AdrOptions = CandidateOptions & {
	/**
	 * The CMS's fixes, airports, airways and departure procedures: to find a transition fix the
	 * pilot filed only inside an airway or procedure, and to draw the filed route against the
	 * crossing lines. Without it, or where it holds nothing for the route, only a fix the route
	 * names is found, and no line is crossed.
	 */
	nav?: NavIndex;
};

/**
 * How a record matched the filed route: by one of its transition fixes on it, or by a line the
 * route crosses, which stands for one.
 */
type Match = { transition: TransitionFix; line: CrossingLine | null };

/** A filed route's tokens as the legs it flies; none without navigation data. */
type Draw = (filed: string[]) => DrawnLeg[];

/** A fix on a filed route: one it names, or one inside the airway or procedure at that place. */
type Passed = { fix: string; at: number; within: Leg['kind'] };

/** Every fix the filed route passes, in the order it passes them. */
function fixesAlong(filed: string[], nav: NavIndex | undefined): Passed[] {
	const named = (token: string, at: number): Passed => ({ fix: token, at, within: 'named' });
	if (!nav) return filed.map(named);
	return routeLegs(filed, nav).flatMap((leg, at) => [
		named(leg.token, at),
		...leg.inside.map((fix) => ({ fix, at, within: leg.kind }))
	]);
}

/**
 * The ADRs that fit the flight and have a transition fix on its filed route, or a crossing line
 * across it, as candidates. An ADR replaces the route only as far as that fix; the rest is the
 * pilot's own.
 */
export function adrCandidates(
	flight: Flight,
	adrs: Adr[],
	classes: AircraftClass[],
	navCriteria: NavCriteria[],
	{ anyAltitude = false, nav }: AdrOptions = {}
): Candidate[] {
	const classIndex = byFacilityAndId(classes);
	const criteriaIndex = byFacilityAndId(navCriteria);
	const path = routeTokens(flight.filedRoute, flight.departure, flight.arrival);
	const along = fixesAlong(path, nav);
	const draw: Draw = (filed) => (nav ? drawLegs(filed, flight.departure, flight.arrival, nav) : []);
	const legs = draw(path);
	const applies = (to: Applies) => appliesTo(to, flight, classIndex, anyAltitude);

	const matched = adrs
		.filter((adr) => fits(adr, flight, path, classIndex, anyAltitude))
		.flatMap((adr) => {
			// Waiting on unchecked records: a criteria that isn't defined leaves the record out, and the
			// reason is dropped.
			const { criteria } = criteriaFor(adr.ierrCriteria, criteriaIndex);
			const found = criteria && match(adr, along, legs, applies);
			return found ? [{ adr, criteria, found }] : [];
		})
		// How a record matched changes no rank.
		.sort((a, b) => compareAdrs(a.adr, b.adr))
		.map(({ adr, criteria, found }, place) => ({
			silent: isSilent(adr),
			candidate: toCandidate(adr, criteria, found, place, nav, draw)
		}));

	// A silent record counts only when it's the one ERAM would choose, so never behind an ordinary
	// one (ict 0020). The rest stay behind it, for a plan that rules it out.
	const ordinary = matched.findIndex(({ silent }) => !silent);
	return matched
		.filter(({ silent }, place) => !silent || ordinary === -1 || place < ordinary)
		.map(({ candidate }) => candidate);
}

/** What a record, and each of its crossing lines, says about who it is for. */
type Applies = Pick<Adr, 'airports' | 'lowerAltitude' | 'upperAltitude' | 'classCriteria'>;

function appliesTo(
	to: Applies,
	flight: Flight,
	classes: ByFacilityAndId<AircraftClass>,
	anyAltitude: boolean
): boolean {
	return (
		to.airports.includes(flight.departure) &&
		// Assumption (ict 0019): the filed cruise altitude is the one ERAM compares.
		(anyAltitude || (flight.altitude >= to.lowerAltitude && flight.altitude <= to.upperAltitude)) &&
		// Waiting on unchecked records: a list that can't be evaluated leaves the record, or the line,
		// out, and the reason is dropped.
		judgeClasses(to.classCriteria, flight, classes).state === 'for'
	);
}

function fits(
	adr: Adr,
	flight: Flight,
	path: string[],
	classes: ByFacilityAndId<AircraftClass>,
	anyAltitude: boolean
): boolean {
	return (
		appliesTo(adr, flight, classes, anyAltitude) &&
		// Assumption: the filed route has to contain one of them. ERAM's schema says only
		// "content criteria".
		(adr.contentCriteria.length === 0 ||
			adr.contentCriteria.some((content) => follows(path, routeTokens(formatRoute(content)))))
	);
}

/** The one of its transition fixes earliest along the filed route. */
function transitionFix(adr: Adr, along: Passed[]): TransitionFix | undefined {
	const first = along.find((passed) => adr.transitionFixes.some(({ fix }) => fix === passed.fix));
	return first && adr.transitionFixes.find(({ fix }) => fix === first.fix);
}

/**
 * The one of its lines, those that come before its transition fixes or the others, that the
 * route crosses earliest. A line counts when it is for this flight, as the record is, and is
 * crossed within its own distance on a leg it allows (`lineCrossing`). The auto-route limit
 * isn't applied.
 */
function crossedLine(
	adr: Adr,
	legs: DrawnLeg[],
	applies: (line: CrossingLine) => boolean,
	preferred: boolean
): CrossingLine | undefined {
	return adr.crossingLines
		.filter((line) => line.prefersLine === preferred && applies(line))
		.flatMap((line) => {
			const crossing = lineCrossing(legs, line);
			return crossing ? [{ line, distance: crossing.distance }] : [];
		})
		.sort((a, b) => a.distance - b.distance)[0]?.line;
}

/**
 * As ERAM does: a line that says it comes before the transition fixes, then a transition fix on
 * the route, then any other line.
 */
function match(
	adr: Adr,
	along: Passed[],
	legs: DrawnLeg[],
	applies: (line: CrossingLine) => boolean
): Match | undefined {
	const byLine = (line: CrossingLine | undefined): Match | undefined =>
		line && {
			line,
			// A line's fix is one of its record's. Were it not, it's written as one in the route
			// string is, or after it.
			transition: adr.transitionFixes.find(({ fix }) => fix === line.transitionFix) ?? {
				fix: line.transitionFix,
				kind: 'explicit',
				index: null,
				procedure: null
			}
		};
	const preferred = byLine(crossedLine(adr, legs, applies, true));
	if (preferred) return preferred;
	const transition = transitionFix(adr, along);
	if (transition) return { transition, line: null };
	return byLine(crossedLine(adr, legs, applies, false));
}

/**
 * The pilot's route from the far end of the leg that crosses the line (provisional, until the
 * user has seen matches): from the fix a direct leg ends at; from the fix an airway's leg ends
 * at, then that airway onward; after a procedure, which can't be joined part of the way along.
 * Nothing after the leg to the arrival airport.
 */
function afterCrossing(filed: string[], line: CrossingLine, draw: Draw): string[] {
	const crossing = lineCrossing(draw(filed), line);
	if (!crossing) return filed;
	const { on, at, to } = crossing.leg;
	if (on.kind === 'procedure') return filed.slice(at + 1);
	const rest = filed.slice(at);
	// A fix inside an airway isn't written in the route: here it is, before the airway.
	return on.kind === 'airway' && rest[0] === on.id ? [to.name, ...rest] : rest;
}

function toCandidate(
	adr: Adr,
	requirements: NavCriteria[],
	{ transition, line }: Match,
	place: number,
	nav: NavIndex | undefined,
	draw: Draw
): Candidate {
	const silent = isSilent(adr);
	const start = head(adr, transition);
	const passes = (filed: string[]) =>
		fixesAlong(filed, nav).find(({ fix }) => fix === transition.fix);
	/** Did the pilot file this record's own route as far as the fix? Not asked of a silent one. */
	const filedBy = (filed: string[]) => {
		const passed = passes(filed);
		if (!passed) return false;
		// A fix inside an airway or a procedure is flown without being written: the pilot is on the
		// ADR's route when theirs reads as it does up to the fix, what passes it included.
		const needed = passed.within === 'named' ? start : start.slice(0, -1);
		const filedStart = filed.slice(0, passed.at + 1);
		return (
			filedStart.length === needed.length && needed.every((token, i) => filedStart[i] === token)
		);
	};
	return {
		id: adr.id,
		source: 'adr',
		// None means conventional, even when the route names a procedure (ict 0021).
		requirements,
		// ERAM applies a silent record for its own track: nothing to give or flag (ict 0020).
		assignable: !silent,
		needsCoordination: false,
		filedBy: (filed) => silent || filedBy(filed),
		amendTo: (filed) => {
			// A route already filed stays as the pilot wrote it, with no fix written in.
			if (!silent && filedBy(filed)) return filed.join(' ');
			const passed = passes(filed);
			if (passed) {
				// From inside an airway, that airway onward. Otherwise what was filed after the fix, or
				// after the procedure it is inside: a procedure can't be joined part of the way along.
				const from = passed.within === 'airway' ? passed.at : passed.at + 1;
				return [...start, ...filed.slice(from)].join(' ');
			}
			// By a line, the fix isn't on the filed route: the pilot's route is joined where it
			// crossed. A fix that is the line's and the crossed leg's end is written once.
			const rest = line ? afterCrossing(filed, line, draw) : filed;
			return [...start, ...(rest[0] === start.at(-1) ? rest.slice(1) : rest)].join(' ');
		},
		// Records alike in all but the last number differ only in their route.
		rank: [ADR_TIER, withoutRnav(adr), priority(adr), adr.order, place],
		// The page names the line a record matched by (the user, 2026-12-26).
		label: line ? `${adr.id} · line ${line.id}` : adr.id,
		...(line ? { byLine: true } : {}),
		hidesRest: silent,
		// By a line, the flight has to be in the line's band as well as the record's.
		altitudes: {
			lower: Math.max(adr.lowerAltitude, line?.lowerAltitude ?? 0),
			upper: Math.min(adr.upperAltitude, line?.upperAltitude ?? Infinity)
		}
	};
}

/** The ADR's route as far as the transition fix, that fix included. */
function head(adr: Adr, { fix, kind }: TransitionFix): string[] {
	const all = routeTokens(formatRoute(adr.routeString ?? adr.silentRouteString ?? ''));
	// Assumption (ict 0021): the point is a track controllers put the aircraft on, not part of
	// the route to give.
	const tokens = isSilent(adr) ? all : all.filter((token) => !FIX_RADIAL_DISTANCE.test(token));
	const at = kind === 'explicit' ? tokens.indexOf(fix) : -1;
	// Assumption for `implicit`, whose fix is inside the procedure: ERAM's own text for it wasn't
	// found, so it's written as an appended one is.
	return at === -1 ? [...tokens, fix] : tokens.slice(0, at + 1);
}

function isSilent(adr: Adr): boolean {
	return adr.routeString === null;
}

/** Feet. A parked record's band is at most this tall; ERAM's real ones are far taller. */
const PARKED_BAND = 1000;

/**
 * A record ERAM keeps but never applies: its altitudes are a band of 1,000 feet or less, such as
 * 0 to 1 foot, which no real flight files in (the user, 2026-12-27; ai-notes 540). ICT drops
 * them where it reads the ADRs, so nothing gives, offers, draws or lists one, and a pilot who
 * files one is settled as if it weren't there.
 */
export function isParked({ lowerAltitude, upperAltitude }: Adr): boolean {
	return upperAltitude - lowerAltitude <= PARKED_BAND;
}

/**
 * A record that needs an RNAV procedure first (the user, 2026-12-26: ERAM's numbers don't always
 * put it there). Then, by assumption (ict 0019), the best priority, then the best order; then id,
 * to settle a tie.
 */
function compareAdrs(a: Adr, b: Adr): number {
	return (
		withoutRnav(a) - withoutRnav(b) ||
		priority(a) - priority(b) ||
		a.order - b.order ||
		(a.id < b.id ? -1 : 1)
	);
}

/**
 * 0 when the record needs an RNAV procedure, 1 when it doesn't: point-to-point isn't one. By the
 * criteria's id, in whatever case the file writes it.
 */
function withoutRnav(adr: Adr): number {
	return Number(!adr.ierrCriteria.some(({ id }) => id.toLowerCase().startsWith('rnav-')));
}

function priority(adr: Adr): number {
	const known = adr.ierrCriteria.flatMap((needed) => needed.routePriority ?? []);
	return known.length > 0 ? Math.min(...known) : NO_PRIORITY;
}
