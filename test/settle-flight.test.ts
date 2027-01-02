import { describe, expect, it } from 'vitest';
import { routeCandidates } from '../src/lib/routing/candidate';
import { cdrCandidates, cdrsByPair } from '../src/lib/routing/cdr';
import { navIndex } from '../src/lib/routing/path';
import { DEFAULT_NAV_CRITERIA } from '../src/lib/routing/pbn';
import { needsCoordination } from '../src/lib/routing/settle';
import {
	coordinationOf,
	ifrFlight,
	settleFlight,
	triesAdrs,
	type Known
} from '../src/lib/routing/settle-flight';
import type { Cdr } from '../src/lib/routing/types';
import {
	adar,
	adr,
	aircraftClass,
	cdr,
	classed,
	fixAt,
	fixRef,
	flight,
	needs,
	plan,
	transitionFix
} from './fixtures/routes';

// All invented: the airports are KSMA and KSMB, fixes start SMP, ids and codes are made up.
const now = new Date('2026-06-01T12:00:00Z');

const known = ({ cdrs = [], ...held }: Partial<Known> & { cdrs?: Cdr[] } = {}): Known => ({
	adars: [],
	cdrsByPair: cdrsByPair(cdrs),
	adrs: [],
	classes: [],
	navCriteria: DEFAULT_NAV_CRITERIA,
	...held
});

/** Filed by way of SMPYY, the transition fix of the ADR below. */
const filed = flight({ route: 'SMPXX SMPYY' });
/** Gives `SMPD1 SMPYY` to a flight whose route names SMPYY. */
const departure = adr('D1', {
	routeString: '.SMPD1.SMPYY..',
	transitionFixes: [transitionFix('SMPYY')]
});
const rnavDeparture = { ierrCriteria: [needs('rnav-departure')] };
/** `R` in Item 10 with `PBN/` codes none of which is RNAV 1: the plan rules RNAV 1 out. */
const noRnav1 = { remarks: 'PBN/B2 /V/' };

const sources = (settled: ReturnType<typeof settleFlight>) =>
	settled.candidates.map(({ source, id }) => `${source} ${id}`);

describe('the ADRs for a flight', () => {
	it('gives an ADR when no route fits the flight', () => {
		const settled = settleFlight(filed, known({ adrs: [departure] }), now);
		expect(settled.adrsTried).toBe(true);
		expect(settled.adrs.map(({ id }) => id)).toEqual(['D1']);
		expect(sources(settled)).toEqual(['adr D1']);
		expect(settled.ruled).toMatchObject({
			kind: 'issue',
			issue: 'reroute',
			route: { id: 'D1', source: 'adr', text: 'SMPD1 SMPYY' }
		});
	});

	it("doesn't try ADRs when a route fits", () => {
		const settled = settleFlight(filed, known({ adars: [adar('A')], adrs: [departure] }), now);
		expect(settled.adrsTried).toBe(false);
		expect(settled.adrs).toEqual([]);
		expect(sources(settled)).toEqual(['adar A']);
		expect(settled.ruled).toMatchObject({ issue: 'reroute', route: { id: 'A', source: 'adar' } });
	});

	it('tries them when the plan rules out every route that fits, and gives the ADR', () => {
		const held = known({ adars: [adar('A', rnavDeparture)], adrs: [departure] });
		const settled = settleFlight(flight({ route: 'SMPXX SMPYY', ...noRnav1 }), held, now);
		expect(settled.adrsTried).toBe(true);
		expect(settled.adrs).toMatchObject([{ id: 'D1' }]);
		// Settled among what it can fly: the ADAR isn't one of them.
		expect(sources(settled)).toEqual(['adr D1']);
		expect(settled.ruled).toMatchObject({ issue: 'reroute', route: { id: 'D1', source: 'adr' } });
	});

	it("doesn't try them while a route the plan allows fits beside one it rules out", () => {
		const held = known({ adars: [adar('A', rnavDeparture), adar('B')], adrs: [departure] });
		const settled = settleFlight(flight({ route: 'SMPXX SMPYY', ...noRnav1 }), held, now);
		expect(settled.adrsTried).toBe(false);
		expect(settled.ruled).toMatchObject({ issue: 'reroute', route: { id: 'B', source: 'adar' } });
	});

	it("doesn't try them for a route the plan leaves unsure, since RNAV 1 is assumed", () => {
		const held = known({ adars: [adar('A', rnavDeparture)], adrs: [departure] });
		const unsure = flight({ route: 'SMPXX SMPYY', aircraft_faa: 'B738/G', remarks: '' });
		const settled = settleFlight(unsure, held, now);
		expect(settled.adrsTried).toBe(false);
		expect(settled.ruled).toMatchObject({ route: { id: 'A', assumed: true } });
	});

	it('finds one by a fix inside a filed airway, from the navigation data it is given', () => {
		const nav = navIndex({
			fixes: ['SMPWA', 'SMPYY', 'SMPWB'].map((name) => fixAt(name, 0, 0)),
			airports: [],
			airways: [{ id: 'T99', fixes: ['SMPWA', 'SMPYY', 'SMPWB'].map((name) => fixRef(name)) }],
			procedures: []
		});
		const onAirway = flight({ route: 'SMPWA T99 SMPWB' });
		expect(settleFlight(onAirway, known({ adrs: [departure] }), now)).toMatchObject({
			adrsTried: true,
			adrs: [],
			ruled: { kind: 'valid', reason: 'no-route' }
		});
		expect(settleFlight(onAirway, known({ adrs: [departure], nav }), now).ruled).toMatchObject({
			issue: 'reroute',
			route: { id: 'D1', text: 'SMPD1 SMPYY T99 SMPWB' }
		});
	});

	const on = { name: 'On', start: '2026-06-01T10:00:00Z', end: '2026-06-01T14:00:00Z' };
	const jets = aircraftClass('JET', { aircraftTypes: ['B738'] });
	it.each([
		['no route is held', known(), true],
		['a route fits', known({ adars: [adar('A')] }), false],
		[
			'the route that fits needs what the plan rules out',
			known({ adars: [adar('A', rnavDeparture)] }),
			true
		],
		[
			'a route the plan allows fits beside one it rules out',
			known({ adars: [adar('A', rnavDeparture), adar('B')] }),
			false
		],
		['an event route fits inside its window', known({ adars: [adar('E', { event: on })] }), false],
		[
			'the only route is for another arrival',
			known({ adars: [adar('A', { arrivals: ['KSMC'] })] }),
			true
		],
		[
			'the only route is for another altitude',
			known({ adars: [adar('A', { upperAltitude: 17000 })] }),
			true
		],
		[
			'the only route is for a class the aircraft is in',
			known({ adars: [adar('A', { classCriteria: classed('JET') })], classes: [jets] }),
			false
		],
		[
			"the only route is for a class the aircraft isn't in",
			known({ adars: [adar('A', { classCriteria: classed('PROP') })], classes: [jets] }),
			true
		],
		[
			"the only route is an event's, outside its window",
			known({ adars: [adar('E', { event: { ...on, end: '2026-06-01T11:00:00Z' } })] }),
			true
		]
	])('triesAdrs says what settleFlight does when %s', (_, held, tried) => {
		const at350 = flight({ altitude: '35000', aircraft_short: 'B738', ...noRnav1 });
		expect(triesAdrs(at350, held, now)).toBe(tried);
		expect(settleFlight(at350, held, now).adrsTried).toBe(tried);
	});
});

describe("the records ICT can't evaluate for a flight", () => {
	const lost = adar('L', { order: 1, classCriteria: classed('LOST') });
	const noClass = "class ZYY LOST isn't defined";
	const lostAdr = adr('D2', { order: 1, classCriteria: classed('LOST') });

	it('are none for most', () => {
		expect(settleFlight(filed, known({ adars: [adar('A')] }), now).unchecked).toEqual([]);
		expect(settleFlight(filed, known({ adrs: [departure] }), now).unchecked).toEqual([]);
	});

	it('are named, and the flight is settled from the rest', () => {
		const settled = settleFlight(filed, known({ adars: [lost, adar('A', { order: 2 })] }), now);
		expect(settled.ruled).toMatchObject({ issue: 'reroute', route: { id: 'A' } });
		expect(settled.unchecked).toEqual([{ source: 'adar', id: 'L', label: null, reason: noClass }]);
	});

	it('leave the ADRs to be tried when no other route fits', () => {
		const settled = settleFlight(filed, known({ adars: [lost], adrs: [departure] }), now);
		expect(settled.adrsTried).toBe(true);
		expect(settled.ruled).toMatchObject({ route: { id: 'D1', source: 'adr' } });
		expect(settled.unchecked).toMatchObject([{ source: 'adar', id: 'L', reason: noClass }]);
	});

	it("count a route naming a criteria that isn't defined, which isn't taken as met", () => {
		const needy = adar('N', { order: 1, ierrCriteria: [needs('smp-unheard-of')] });
		const settled = settleFlight(filed, known({ adars: [needy, adar('A', { order: 2 })] }), now);
		expect(settled.ruled).toMatchObject({ route: { id: 'A' } });
		expect(settled.unchecked).toMatchObject([
			{ id: 'N', reason: "criteria ICT smp-unheard-of isn't defined" }
		]);
	});

	it('never count a silent ADAR or ADR, with clearance text or without', () => {
		const silent = { routeString: null, silentRouteString: '..SMPYY..' };
		const worded = { ...silent, clearanceSupportAlphas: 'DIRECT' };
		for (const fields of [silent, worded]) {
			const byAdar = settleFlight(filed, known({ adars: [adar('S', fields)] }), now);
			expect(byAdar.ruled).toMatchObject({ kind: 'valid', filed: { id: 'S', source: 'adar' } });
			// It fits, as any ADAR does, so no ADR is looked for.
			expect(byAdar.adrsTried).toBe(false);
			expect(byAdar.unchecked).toEqual([]);
			const byAdr = settleFlight(filed, known({ adrs: [adr('Q', fields)] }), now);
			expect(byAdr.ruled).toMatchObject({ kind: 'valid', filed: { id: 'Q', source: 'adr' } });
			expect(byAdr.unchecked).toEqual([]);
		}
	});

	it('count an ADR only when the ADRs are tried', () => {
		const tried = settleFlight(filed, known({ adrs: [lostAdr, departure] }), now);
		expect(tried.ruled).toMatchObject({ route: { id: 'D1' } });
		expect(tried.unchecked).toEqual([{ source: 'adr', id: 'D2', label: 'D2', reason: noClass }]);
		const held = known({ adars: [adar('A')], adrs: [lostAdr] });
		expect(settleFlight(filed, held, now).unchecked).toEqual([]);
	});
});

describe('a filed CDR', () => {
	const coded = cdr('SMPAAAA1', { routeString: 'KSMA SMPFA SMPFB KSMB' });
	const onCdr = flight({ route: 'SMPFA SMPFB' });
	const window = { name: 'Invented', start: '2026-06-01T10:00:00Z', end: '2026-06-01T14:00:00Z' };
	const event = adar('E', { routeString: '..SMPEA..SMPEB..', order: null, event: window });
	const accepted = {
		kind: 'valid',
		reason: 'accepted',
		filed: { id: 'SMPAAAA1', source: 'cdr' }
	};

	it('is accepted, with the route that applies as the way back', () => {
		const settled = settleFlight(onCdr, known({ adars: [adar('A')], cdrs: [coded] }), now);
		expect(sources(settled)).toEqual(['adar A', 'cdr SMPAAAA1']);
		expect(settled.ruled).toMatchObject({ ...accepted, route: { id: 'A' } });
	});

	it('is accepted when no route fits, with the ADR that does as the way back', () => {
		const byYY = cdr('SMPAAAA1', { routeString: 'KSMA SMPFA SMPYY KSMB' });
		const held = known({ cdrs: [byYY], adrs: [departure] });
		const settled = settleFlight(flight({ route: 'SMPFA SMPYY' }), held, now);
		expect(settled.adrsTried).toBe(true);
		expect(sources(settled)).toEqual(['cdr SMPAAAA1', 'adr D1']);
		expect(settled.ruled).toMatchObject({ ...accepted, route: { id: 'D1', source: 'adr' } });
	});

	it("isn't recognised while an event route for the airports is inside its window", () => {
		const settled = settleFlight(onCdr, known({ adars: [event], cdrs: [coded] }), now);
		expect(sources(settled)).toEqual(['event E']);
		expect(settled.ruled).toMatchObject({
			kind: 'issue',
			issue: 'reroute',
			filed: null,
			route: { id: 'E', source: 'event', text: 'SMPEA SMPEB' }
		});
	});

	it.each([
		['before the window opens', '2026-06-01T09:59:00Z'],
		['once the window has passed', '2026-06-01T14:01:00Z']
	])('is recognised %s', (_, at) => {
		const settled = settleFlight(onCdr, known({ adars: [event], cdrs: [coded] }), new Date(at));
		expect(sources(settled)).toEqual(['cdr SMPAAAA1']);
		expect(settled.ruled).toMatchObject({ ...accepted, route: null });
	});

	it("is recognised while the event's route is one the plan rules out, as if it weren't there", () => {
		const needy = { ...event, ...rnavDeparture };
		const held = known({ adars: [needy, adar('A')], cdrs: [coded] });
		const settled = settleFlight(flight({ route: 'SMPFA SMPFB', ...noRnav1 }), held, now);
		expect(sources(settled)).toEqual(['adar A', 'cdr SMPAAAA1']);
		expect(settled.adrsTried).toBe(false);
		expect(settled.ruled).toMatchObject({ ...accepted, route: { id: 'A', source: 'adar' } });
	});

	it("is recognised while the event's route doesn't fit the flight", () => {
		const low = { ...event, upperAltitude: 17000 };
		const settled = settleFlight(
			flight({ route: 'SMPFA SMPFB', altitude: '35000' }),
			known({ adars: [low], cdrs: [coded] }),
			now
		);
		expect(sources(settled)).toEqual(['cdr SMPAAAA1']);
		expect(settled.ruled).toMatchObject(accepted);
	});
});

describe('the flight of a filed plan', () => {
	it('is read from an IFR plan', () => {
		const filedPlan = plan({
			departure: 'KSMA',
			arrival: 'KSMB',
			altitude: 'FL350',
			aircraft_short: 'B738',
			route: ' SMPXX SMPYY '
		});
		expect(ifrFlight('tst1', filedPlan)).toMatchObject({
			callsign: 'TST1',
			departure: 'KSMA',
			arrival: 'KSMB',
			altitude: 35000,
			aircraftType: 'B738',
			airline: 'TST',
			filedRoute: 'SMPXX SMPYY'
		});
		expect(ifrFlight('TST1', plan({ flight_rules: 'i' }))).not.toBeNull();
	});

	it('is null for a VFR plan', () => {
		expect(ifrFlight('TST1', plan({ flight_rules: 'V' }))).toBeNull();
		expect(ifrFlight('TST1', plan({ flight_rules: 'v' }))).toBeNull();
	});

	it('is null for a plan with no altitude', () => {
		expect(ifrFlight('TST1', plan({ altitude: '' }))).toBeNull();
		expect(ifrFlight('TST1', plan({ altitude: '0' }))).toBeNull();
	});

	it('is null for a plan with no airports', () => {
		expect(ifrFlight('TST1', plan({ departure: '' }))).toBeNull();
		expect(ifrFlight('TST1', plan({ arrival: ' ' }))).toBeNull();
	});

	it('is null for a composite plan, Y or Z, which ERAM does not process, and for no rules', () => {
		expect(ifrFlight('TST1', plan({ flight_rules: 'Y' }))).toBeNull();
		expect(ifrFlight('TST1', plan({ flight_rules: 'Z' }))).toBeNull();
		expect(ifrFlight('TST1', plan({ flight_rules: '' }))).toBeNull();
	});
});

describe('whether giving a route needs coordination', () => {
	/** A route as the list of other routes has it: whatever the requested altitude. */
	const offered = (of: ReturnType<typeof flight>, held: Known, id: string) => {
		const all = [
			...routeCandidates(of, held.adars, held.classes, held.navCriteria, now, {
				anyAltitude: true
			}).candidates,
			...cdrCandidates(of, held.cdrsByPair)
		];
		const found = all.find((candidate) => candidate.id === id);
		if (!found) throw new Error(`No route ${id}`);
		return found;
	};
	const coordinate = (of: ReturnType<typeof flight>, held: Known) => {
		const decide = coordinationOf(of, held, now, settleFlight(of, held, now));
		return (id: string) => decide(offered(of, held, id));
	};
	const at350 = flight({ altitude: '35000' });

	it("is as the flight was settled, for a route within the flight's altitude", () => {
		const held = known({
			adars: [adar('A', { order: 1 }), adar('B', { order: 2 })],
			cdrs: [cdr('SMPAAAA1'), cdr('SMPBBBB1', { coordinationRequired: true })]
		});
		const needs = coordinate(at350, held);
		// The route given, a lesser one, and CDRs, which have no altitudes, by their own flag.
		expect(needs('A')).toBe(false);
		expect(needs('B')).toBe(true);
		expect(needs('SMPAAAA1')).toBe(false);
		expect(needs('SMPBBBB1')).toBe(true);
	});

	it('counts an altitude at either end of the range as within it', () => {
		const held = known({ adars: [adar('A', { lowerAltitude: 24000, upperAltitude: 35000 })] });
		expect(coordinate(at350, held)('A')).toBe(false);
		expect(coordinate(flight({ altitude: '24000' }), held)('A')).toBe(false);
	});

	describe('for a route offered at another altitude', () => {
		const high = adar('HIGH', { lowerAltitude: 24000, upperAltitude: 99900 });
		const low = adar('LOW', { lowerAltitude: 0, upperAltitude: 23000 });

		it('is no when it is the route the flight would be given at that altitude', () => {
			const held = known({ adars: [high, low] });
			expect(coordinate(at350, held)('LOW')).toBe(false);
			expect(coordinate(flight({ altitude: '10000' }), held)('HIGH')).toBe(false);
			// At its own altitude the flight is given the other, which is all that is asked here.
			const here = settleFlight(at350, held, now);
			expect(here.ruled.route).toMatchObject({ id: 'HIGH' });
			expect(needsCoordination(here.ruled, offered(at350, held, 'LOW'), here.candidates)).toBe(
				true
			);
		});

		it("is yes when it wouldn't be the route given there either", () => {
			const lesser = adar('LOW2', { lowerAltitude: 0, upperAltitude: 23000, order: 2 });
			const needs = coordinate(at350, known({ adars: [high, low, lesser] }));
			expect(needs('LOW')).toBe(false);
			expect(needs('LOW2')).toBe(true);
		});

		it('judges it at the top of its range from above, and at the bottom from below', () => {
			const middle = adar('MID', { lowerAltitude: 20000, upperAltitude: 30000, order: 2 });
			// Better than MID, and only at the top of MID's range.
			const top = adar('TOP', { lowerAltitude: 30000, upperAltitude: 30000, order: 1 });
			const held = known({ adars: [middle, top] });
			expect(coordinate(at350, held)('MID')).toBe(true);
			expect(coordinate(flight({ altitude: '10000' }), held)('MID')).toBe(false);
		});

		it('tries the ADRs there when no route fits at that altitude', () => {
			// By the fix the flight filed, and only below FL230.
			const lowDeparture = { ...departure, upperAltitude: 23000 };
			const held = known({ adars: [high], adrs: [lowDeparture] });
			const of = flight({ route: 'SMPXX SMPYY', altitude: '35000' });
			const here = settleFlight(of, held, now);
			expect(here.adrsTried).toBe(false);
			const asked = {
				artcc: 'ZYY',
				id: 'D1',
				source: 'adr' as const,
				needsCoordination: false,
				altitudes: { lower: 0, upper: 23000 }
			};
			expect(coordinationOf(of, held, now, here)(asked)).toBe(false);
		});
	});
});
