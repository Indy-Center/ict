import { fitsClasses, type Candidate, type CandidateOptions } from './candidate';
import type { Flight } from './flight';
import { follows, formatRoute, routeTokens } from './route-text';
import type { Adr, AircraftClass } from './types';

/** After every CDR, whose first rank number is lower (ict 0010). */
const ADR_TIER = 4;

/** Where a record with no priority ranks: ERAM's priorities run from 1 to 999. */
const NO_PRIORITY = 1000;

/** A fix-radial-distance point: a fix name, three digits of radial and three of distance. */
const FIX_RADIAL_DISTANCE = /^[A-Z]{2,5}\d{6}$/;

type TransitionFix = Adr['transitionFixes'][number];

/**
 * The ADRs that fit the flight and have a transition fix in its filed route, as candidates. An
 * ADR replaces the route only as far as that fix; the rest is the pilot's own.
 */
export function adrCandidates(
	flight: Flight,
	adrs: Adr[],
	classes: AircraftClass[],
	{ anyAltitude = false }: CandidateOptions = {}
): Candidate[] {
	const byCode = new Map(classes.map((found) => [found.code, found]));
	const path = routeTokens(flight.filedRoute, flight.departure, flight.arrival);

	const matched = adrs
		.filter((adr) => fits(adr, flight, path, byCode, anyAltitude))
		.flatMap((adr) => {
			const transition = transitionFix(adr, path);
			return transition ? [{ adr, transition }] : [];
		})
		.sort((a, b) => compareAdrs(a.adr, b.adr))
		.map(({ adr, transition }, place) => ({
			silent: isSilent(adr),
			candidate: toCandidate(adr, transition, place)
		}));

	// A silent record counts only when it's the one ERAM would choose, so never behind an ordinary
	// one (ict 0020). The rest stay behind it, for a plan that rules it out.
	const ordinary = matched.findIndex(({ silent }) => !silent);
	return matched
		.filter(({ silent }, place) => !silent || ordinary === -1 || place < ordinary)
		.map(({ candidate }) => candidate);
}

function fits(
	adr: Adr,
	flight: Flight,
	path: string[],
	classes: Map<string, AircraftClass>,
	anyAltitude: boolean
): boolean {
	return (
		adr.airports.includes(flight.departure) &&
		// Assumption (ict 0019): the filed cruise altitude is the one ERAM compares.
		(anyAltitude ||
			(flight.altitude >= adr.lowerAltitude && flight.altitude <= adr.upperAltitude)) &&
		fitsClasses(adr.aircraftClasses, flight, classes) &&
		// Assumption: the filed route has to contain one of them. ERAM's schema says only
		// "content criteria".
		(adr.contentCriteria.length === 0 ||
			adr.contentCriteria.some((content) => follows(path, routeTokens(formatRoute(content)))))
	);
}

/** The one of its transition fixes named earliest in the filed route. */
function transitionFix(adr: Adr, path: string[]): TransitionFix | undefined {
	return adr.transitionFixes
		.filter(({ fix }) => path.includes(fix))
		.sort((a, b) => path.indexOf(a.fix) - path.indexOf(b.fix))[0];
}

function toCandidate(adr: Adr, transition: TransitionFix, place: number): Candidate {
	const silent = isSilent(adr);
	const start = head(adr, transition);
	const afterFix = (filed: string[]) => filed.indexOf(transition.fix) + 1;
	return {
		id: adr.id,
		source: 'adr',
		// None means conventional, even when the route names a procedure (ict 0021).
		requirements: adr.navRequirements.map((needed) => needed.criteria),
		// ERAM applies a silent record for its own track: nothing to give or flag (ict 0020).
		assignable: !silent,
		needsCoordination: false,
		filedBy: (filed) => {
			const filedStart = filed.slice(0, afterFix(filed));
			return (
				silent ||
				(filedStart.length === start.length && start.every((token, i) => filedStart[i] === token))
			);
		},
		amendTo: (filed) => [...start, ...filed.slice(afterFix(filed))].join(' '),
		// Records alike in all but the last number differ only in their route.
		rank: [ADR_TIER, withoutRnav(adr), priority(adr), adr.order, place],
		label: adr.id,
		hidesRest: silent,
		altitudes: { lower: adr.lowerAltitude, upper: adr.upperAltitude }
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

/** 0 when the record needs an RNAV procedure, 1 when it doesn't: point-to-point isn't one. */
function withoutRnav(adr: Adr): number {
	return Number(!adr.navRequirements.some(({ criteria }) => criteria.startsWith('rnav-')));
}

function priority(adr: Adr): number {
	const known = adr.navRequirements.flatMap((needed) => needed.priority ?? []);
	return known.length > 0 ? Math.min(...known) : NO_PRIORITY;
}
