import { describe, expect, it } from 'vitest';
import {
	airlineOf,
	parseAltitude,
	toFlight,
	type VatsimFlightPlan
} from '../src/lib/routing/flight';
import { routeCandidates, type Candidate } from '../src/lib/routing/candidate';
import { formatRoute } from '../src/lib/routing/route-text';
import { settle } from '../src/lib/routing/settle';
import type { Adar } from '../src/lib/routing/types';
import { criteriaNamed } from './fixtures/cms';
import {
	adar as route,
	aircraftClass,
	classed,
	criterion,
	excluding,
	flight,
	NAV_CRITERIA,
	needs,
	plan
} from './fixtures/routes';

// All invented: fixes start SMP, ids are made up.
const now = new Date('2026-06-01T12:00:00Z');

const classes = [
	aircraftClass('JET', { label: 'Jets', aircraftTypes: ['B738'] }),
	aircraftClass('AIR', { carrierIds: ['SMP'] })
];
const candidatesOf = (f: ReturnType<typeof flight>, routes: Adar[]) =>
	routeCandidates(f, routes, classes, NAV_CRITERIA, now).candidates;

describe('reading the flight', () => {
	it('takes the airline from a callsign with digits after three letters', () => {
		expect(airlineOf('SMP123')).toBe('SMP');
		expect(airlineOf('N123AB')).toBeNull();
	});

	it('reads altitude as feet, flight level or hundreds', () => {
		expect(parseAltitude('35000')).toBe(35000);
		expect(parseAltitude('FL350')).toBe(35000);
		expect(parseAltitude('350')).toBe(35000);
		expect(parseAltitude('')).toBeNull();
		expect(parseAltitude('VFR')).toBeNull();
	});

	it('skips VFR and plans with no altitude', () => {
		expect(toFlight('TST1', plan({ flight_rules: 'V' }))).toEqual({ problem: 'vfr' });
		expect(toFlight('TST1', plan({ altitude: '0' }))).toEqual({ problem: 'no-altitude' });
		expect(toFlight('TST1', plan({ arrival: '' }))).toEqual({ problem: 'no-airports' });
	});
});

const on = { name: 'On', start: '2026-06-01T10:00:00Z', end: '2026-06-01T14:00:00Z' };
const over = { name: 'Over', start: '2026-05-01T10:00:00Z', end: '2026-05-01T14:00:00Z' };
const rnavArrival = { ierrCriteria: [needs('SMP-DOWN')] };

describe('routeCandidates', () => {
	const candidates = (routes: Adar[], f = flight()) => candidatesOf(f, routes);
	const ids = (routes: Adar[], f = flight()) => candidates(routes, f).map((c) => c.id);
	/** Best first, as `settle` orders them: rank numbers compared left to right. */
	const ranked = (routes: Adar[]) =>
		candidates(routes)
			.sort((a, b) => {
				const at = a.rank.findIndex((n, i) => n !== b.rank[i]);
				return at === -1 ? 0 : a.rank[at] < b.rank[at] ? -1 : 1;
			})
			.map((c) => c.id);

	it('turns a route into something to assign, carrying its criteria', () => {
		const [made] = candidates([
			route('A', { routeString: '..SMPAA..SMPAB.SMPAR1.', ...rnavArrival })
		]);
		expect(made).toMatchObject({
			id: 'A',
			source: 'adar',
			requirements: [criterion('SMP-DOWN')],
			assignable: true,
			needsCoordination: false,
			label: null
		});
		expect(made.amendTo([])).toBe('SMPAA SMPAB SMPAR1');
		expect(made.filedBy(['SMPDP1', 'SMPAA', 'SMPAB', 'SMPAR1'])).toBe(true);
		expect(made.filedBy(['SMPAA', 'SMPXX', 'SMPAB', 'SMPAR1'])).toBe(false);
	});

	it('names the source, an event route being its own', () => {
		expect(candidates([route('M', { source: 'manual' })])[0].source).toBe('manual');
		expect(candidates([route('R', { source: 'rmt' })])[0].source).toBe('rmt');
		expect(candidates([route('E', { source: 'manual', event: on })])[0].source).toBe('event');
	});

	it('needs the departure and the arrival', () => {
		expect(
			ids([route('A'), route('B', { arrivals: ['KMDW'] }), route('C', { departures: ['KCMH'] })])
		).toEqual(['A']);
	});

	it('treats the altitude limits as inclusive', () => {
		const at350 = flight({ altitude: '35000' });
		expect(ids([route('A', { lowerAltitude: 35000, upperAltitude: 35000 })], at350)).toEqual(['A']);
		expect(ids([route('A', { upperAltitude: 34000 })], at350)).toEqual([]);
		expect(ids([route('A', { lowerAltitude: 36000 })], at350)).toEqual([]);
	});

	it('matches a class on the aircraft type or the airline, and no unknown class', () => {
		expect(ids([route('A', { classCriteria: classed('JET') })])).toEqual(['A']);
		const airline = route('A', { classCriteria: classed('AIR') });
		expect(ids([airline], flight({ aircraft_short: 'C172' }, 'SMP1'))).toEqual(['A']);
		expect(ids([airline])).toEqual([]);
		expect(ids([route('A', { classCriteria: classed('NONE') })])).toEqual([]);
	});

	it("leaves out a route that excludes the flight's class, and the next by order applies", () => {
		const first = route('A', { order: 1, classCriteria: excluding('JET') });
		const next = route('B', { order: 2 });
		expect(ids([first, next])).toEqual(['B']);
		expect(settle(flight(), candidates([first, next]))).toMatchObject({ route: { id: 'B' } });
		const prop = flight({ aircraft_short: 'C172' });
		expect(settle(prop, candidates([first, next], prop))).toMatchObject({ route: { id: 'A' } });
	});

	it("leaves out a route naming a criteria that isn't defined", () => {
		const lost = route('L', { ierrCriteria: [needs('smp-unheard-of')] });
		expect(ids([lost, route('A')])).toEqual(['A']);
	});

	describe('with a silent route', () => {
		const silent = (silentRouteString: string, extra: Partial<Adar> = {}) =>
			route('S', { routeString: null, silentRouteString, ...extra });
		const settled = (filed: string, routes: Adar[], extra = {}) => {
			const f = flight({ route: filed, ...extra });
			return settle(f, candidates(routes, f));
		};

		describe('that has clearance text', () => {
			const worded = silent('..SMPQQ..KSMB..', {
				clearanceSupportAlphas: 'SMPQA V900 SMPQQ DIRECT'
			});
			const direct = silent('..KSMB..', { clearanceSupportAlphas: 'DIRECT' });

			it('gives the text without DIRECT to a flight that filed something else', () => {
				expect(candidates([worded])).toMatchObject([{ id: 'S', source: 'adar', assignable: true }]);
				expect(settled('SMPXX SMPYY', [worded])).toMatchObject({
					issue: 'reroute',
					filed: null,
					route: { id: 'S', text: 'SMPQA V900 SMPQQ' }
				});
			});

			it('is filed by a flight on its silent route', () => {
				expect(settled('SMPXX SMPQQ', [worded])).toMatchObject({
					kind: 'valid',
					reason: 'as-filed',
					filed: { id: 'S' }
				});
			});

			it('is filed direct alone when its silent route is the arrival airport', () => {
				for (const filed of ['', 'DCT', 'KSMA DCT KSMB']) {
					expect(settled(filed, [direct])).toMatchObject({
						reason: 'as-filed',
						filed: { id: 'S' }
					});
				}
				expect(settled('SMPXX', [direct])).toMatchObject({
					issue: 'reroute',
					route: { id: 'S', text: '' }
				});
			});

			it('ranks by its order, hiding nothing behind it', () => {
				const before = route('A', { order: 0 });
				const after = route('B', { order: 2 });
				expect(settled('SMPXX', [worded, before])).toMatchObject({ route: { id: 'A' } });
				expect(settled('SMPB', [worded, after])).toMatchObject({
					issue: 'reroute',
					filed: { id: 'B' },
					route: { id: 'S' }
				});
			});
		});

		describe('that has none', () => {
			const quiet = silent('..SMPQQ..');

			it('accepts any filed route, and is never given', () => {
				expect(settled('SMPXX', [quiet, route('B', { order: 2 })])).toMatchObject({
					kind: 'valid',
					reason: 'accepted',
					filed: { id: 'S', source: 'adar' },
					route: null
				});
			});

			it('is ignored behind another route', () => {
				expect(settled('SMPXX', [quiet, route('A', { order: 0 })])).toMatchObject({
					issue: 'reroute',
					filed: null,
					route: { id: 'A' }
				});
			});

			it("counts behind an event's route only when the plan rules that out", () => {
				const event = route('E', { order: null, event: on, ...rnavArrival });
				expect(settled('SMPXX', [quiet, event])).toMatchObject({ route: { id: 'E' } });
				expect(settled('SMPXX', [quiet, event], { remarks: 'PBN/B2' })).toMatchObject({
					reason: 'accepted',
					filed: { id: 'S' }
				});
			});

			it('is left out for a flight it is not for', () => {
				expect(ids([{ ...quiet, upperAltitude: 17000 }])).toEqual([]);
				expect(ids([{ ...quiet, classCriteria: excluding('JET') }])).toEqual([]);
			});
		});
	});

	it('asks the filed route for one of its content criteria, at each end it has any for', () => {
		const filed = flight({ route: 'SMPXX SMPYY SMPZZ' });
		const fits = (extra: Partial<Adar>) => ids([route('A', extra)], filed).length === 1;
		// Side by side in the filed route, and any one of them.
		const met = ['..SMPQQ..', '..SMPXX..SMPYY..'];
		const unmet = ['..SMPQQ..', '..SMPXX..SMPZZ..'];
		expect(fits({ departureContentCriteria: met })).toBe(true);
		expect(fits({ departureContentCriteria: unmet })).toBe(false);
		expect(fits({ destinationContentCriteria: met })).toBe(true);
		expect(fits({ destinationContentCriteria: unmet })).toBe(false);
		// One end's doesn't stand for the other's.
		expect(fits({ departureContentCriteria: met, destinationContentCriteria: unmet })).toBe(false);
		expect(fits({ departureContentCriteria: unmet, destinationContentCriteria: met })).toBe(false);
	});

	it("says which it can't evaluate, of those that otherwise fit", () => {
		const unchecked = (extra: Partial<Adar>) =>
			routeCandidates(flight(), [route('A', extra)], classes, NAV_CRITERIA, now).unchecked;
		const lost = { classCriteria: classed('NONE') };
		const why = (reason: string, source = 'adar') => [{ source, id: 'A', label: null, reason }];
		const noClass = "class ZYY NONE isn't defined";

		expect(unchecked(lost)).toEqual(why(noClass));
		expect(unchecked({ ...lost, source: 'manual', event: on })).toEqual(why(noClass, 'event'));
		// Being silent is no reason, with clearance text or without.
		const silent = { routeString: null, silentRouteString: '..SMPAA..' };
		expect(unchecked(silent)).toEqual([]);
		expect(unchecked({ ...silent, clearanceSupportAlphas: 'DIRECT' })).toEqual([]);
		expect(unchecked({ ...silent, ...lost })).toEqual(why(noClass));

		expect(unchecked({})).toEqual([]);
		expect(unchecked({ ...lost, departures: ['KCMH'] })).toEqual([]);
		expect(unchecked({ ...lost, arrivals: ['KMDW'] })).toEqual([]);
		expect(unchecked({ ...lost, upperAltitude: 17000 })).toEqual([]);
		expect(unchecked({ ...lost, event: over })).toEqual([]);
		expect(unchecked({ ...lost, departureContentCriteria: ['..SMPQQ..'] })).toEqual([]);
		expect(unchecked({ ...silent, classCriteria: excluding('JET') })).toEqual([]);
	});

	it('judges each of two criteria with one id by its own facility', () => {
		// The same id twice: ZYY's asks for a letter the plan has, ZXX's for one it lacks.
		const served = [
			criteriaNamed('SMP-RULE', { facility: 'ZXX', icaoCommNavList: ['Z'] }),
			criteriaNamed('SMP-RULE', { facility: 'ZYY', icaoCommNavList: ['R'] })
		];
		const by = (facility: string) =>
			route(facility, { ierrCriteria: [{ facility, id: 'SMP-RULE', routePriority: 1 }] });
		const given = (...facilities: string[]) => {
			const f = flight();
			const { candidates } = routeCandidates(f, facilities.map(by), classes, served, now);
			return settle(f, candidates).route?.id;
		};
		expect(given('ZYY')).toBe('ZYY');
		expect(given('ZXX')).toBeUndefined();
		expect(given('ZXX', 'ZYY')).toBe('ZYY');
	});

	it('has an event route only inside its window, beside the others: settle picks', () => {
		expect(ids([route('A'), route('E', { order: null, event: on })])).toEqual(['A', 'E']);
		expect(ids([route('A'), route('E', { order: null, event: over })])).toEqual(['A']);
	});

	it("leaves out an event route that doesn't fit the flight", () => {
		const low = route('E', { order: null, event: on, upperAltitude: 17000 });
		expect(ids([route('A'), low])).toEqual(['A']);
	});

	it('leaves equipment to the judge', () => {
		const none = flight({ aircraft: 'B738/M-V/C', aircraft_faa: '', remarks: '' });
		expect(ids([route('A', rnavArrival)], none)).toEqual(['A']);
	});

	it('ranks ADAR and manual before RMT, RNAV first, then order, then id', () => {
		expect(
			ranked([
				route('R', { source: 'rmt', order: 1, ...rnavArrival }),
				route('D', { order: 2 }),
				route('N', { order: null }),
				route('C', { order: 2 }),
				route('M', { source: 'manual', order: 1 }),
				route('P', { order: 9, ...rnavArrival })
			])
		).toEqual(['P', 'M', 'C', 'D', 'N', 'R']);
	});
});

describe('settle', () => {
	// `needs` is one invented criteria each plan below shows, rules out or leaves unsure.
	const shown = flight({ route: 'FILED', remarks: 'PBN/D1' });
	const ruledOut = flight({ route: 'FILED', remarks: 'PBN/B2' });
	const unsure = flight({ route: 'FILED', remarks: '' });

	function candidate(id: string, rank: number, extra: Partial<Candidate> = {}): Candidate {
		return {
			artcc: 'ZYY',
			id,
			source: 'adar',
			requirements: [],
			assignable: true,
			needsCoordination: false,
			filedBy: () => false,
			amendTo: () => `TEXT ${id}`,
			rank: [rank],
			label: null,
			...extra
		};
	}
	const isFiled = { filedBy: (filed: string[]) => filed.includes('FILED') };
	const rnav = { requirements: [criterion('SMP-UP')] };
	const cdr = { source: 'cdr', assignable: false, label: 'SMPCODE1' } as const;
	const as = (id: string, extra = {}) => ({
		artcc: 'ZYY',
		id,
		source: 'adar',
		text: `TEXT ${id}`,
		label: null,
		...extra
	});
	const settled = (f: typeof shown, ...all: Candidate[]) => settle(f, all);

	it('is valid with no route when there are no candidates', () => {
		expect(settled(shown)).toMatchObject({
			kind: 'valid',
			reason: 'no-route',
			filed: null,
			route: null
		});
	});

	describe('a filed route the plan allows', () => {
		it('is valid as filed when nothing better is shown', () => {
			expect(settled(shown, candidate('B', 2), candidate('A', 1, isFiled))).toMatchObject({
				kind: 'valid',
				reason: 'as-filed',
				filed: as('A'),
				route: as('A')
			});
		});

		it('stands when the plan leaves it unsure, marked as assumed', () => {
			const assumed = as('A', { assumed: true });
			expect(
				settled(unsure, candidate('A', 1, { ...isFiled, ...rnav }), candidate('B', 2))
			).toEqual({ kind: 'valid', reason: 'as-filed', filed: assumed, route: assumed });
		});

		it('gives way to a shown route that ranks above it', () => {
			expect(
				settled(shown, candidate('B', 2, isFiled), candidate('C', 1), candidate('A', 0, rnav))
			).toEqual({
				kind: 'issue',
				issue: 'reroute',
				filed: as('B'),
				route: as('A'),
				note: null
			});
		});

		it('gives way to a route above it that the plan leaves unsure, assumed', () => {
			expect(settled(unsure, candidate('A', 1, rnav), candidate('B', 2, isFiled))).toMatchObject({
				kind: 'issue',
				issue: 'reroute',
				filed: { id: 'B' },
				route: { id: 'A', assumed: true }
			});
		});

		it('is accepted when ICT never gives it, whatever ranks above', () => {
			const filed = candidate('X', 9, { ...cdr, ...isFiled });
			expect(settled(shown, filed, candidate('A', 1))).toEqual({
				kind: 'valid',
				reason: 'accepted',
				filed: as('X', { source: 'cdr', label: 'SMPCODE1' }),
				route: as('A')
			});
			expect(settled(shown, filed)).toMatchObject({ reason: 'accepted', route: null });
		});

		it('is an issue when it needs coordination, with the route to give if there is one', () => {
			const filed = candidate('X', 9, { ...cdr, ...isFiled, needsCoordination: true });
			expect(settled(unsure, filed, candidate('A', 1, rnav), candidate('B', 2))).toEqual({
				kind: 'issue',
				issue: 'coordinate',
				filed: as('X', { source: 'cdr', label: 'SMPCODE1' }),
				route: as('A', { assumed: true }),
				note: null
			});
			expect(settled(ruledOut, filed, candidate('A', 1, rnav))).toMatchObject({
				issue: 'coordinate',
				route: null
			});
		});

		it('is the first by rank when the pilot filed two', () => {
			expect(settled(shown, candidate('B', 2, isFiled), candidate('A', 1, isFiled))).toMatchObject({
				filed: { id: 'A' }
			});
		});
	});

	describe('a filed route the plan rules out', () => {
		it('is a reroute to the best route left, with why', () => {
			expect(
				settled(ruledOut, candidate('A', 1, { ...isFiled, ...rnav }), candidate('B', 2))
			).toEqual({
				kind: 'issue',
				issue: 'reroute',
				filed: as('A'),
				route: as('B'),
				note: "Filed a route needing SMP-UP, but the plan shows PBN/ codes don't include RNAV 1."
			});
		});

		it('names the filed route by its label, coordination or not', () => {
			const filed = candidate('X', 9, { ...cdr, ...isFiled, ...rnav, needsCoordination: true });
			expect(settled(ruledOut, filed, candidate('B', 2))).toMatchObject({
				issue: 'reroute',
				note: "Filed SMPCODE1 needing SMP-UP, but the plan shows PBN/ codes don't include RNAV 1."
			});
		});

		it('names each criteria ruled out by its id as adapted, once, and none the plan shows', () => {
			const asking = (facility: string, id: string, letter: string) =>
				criteriaNamed(id, { facility, icaoCommNavList: [letter] });
			const needing = (...requirements: Candidate['requirements']) =>
				settled(
					flight({ route: 'FILED', aircraft: 'B738/M-V/C', remarks: '' }),
					candidate('A', 1, { ...isFiled, requirements }),
					candidate('B', 2)
				);
			const why = 'but the plan shows no area navigation equipment filed.';
			expect(needing(asking('ZXX', 'SMPQ 7', 'Z'), asking('ZXX', 'SMPV', 'V'))).toMatchObject({
				note: `Filed a route needing SMPQ 7, ${why}`
			});
			expect(
				needing(
					asking('ZXX', 'SMPQ 7', 'Z'),
					asking('ZYY', 'SMPQ 7', 'Z'),
					asking('ZXX', 'SMPK', 'K')
				)
			).toMatchObject({ note: `Filed a route needing SMPQ 7 and SMPK, ${why}` });
		});

		it('stands when what was filed also fits a route the plan allows', () => {
			const needing = candidate('A', 1, { ...isFiled, ...rnav });
			expect(settled(ruledOut, needing, candidate('B', 2, isFiled))).toMatchObject({
				kind: 'valid',
				reason: 'as-filed',
				filed: as('B'),
				route: as('B')
			});
		});

		it('is valid with no route when there is nothing else to give', () => {
			const filed = candidate('A', 1, { ...isFiled, ...rnav });
			expect(settled(ruledOut, filed, candidate('X', 2, cdr))).toMatchObject({
				kind: 'valid',
				reason: 'no-route',
				filed: as('A'),
				route: null
			});
		});

		it('gives another route the plan leaves unsure, assumed', () => {
			const declined = flight({
				route: 'FILED',
				aircraft: 'B738/M-SDGW/C',
				remarks: 'NAV/RNVA0'
			});
			const filed = candidate('A', 1, { ...isFiled, requirements: [criterion('SMP-DOWN')] });
			expect(settled(declined, filed, candidate('B', 2, rnav), candidate('C', 3))).toMatchObject({
				issue: 'reroute',
				route: { id: 'B', assumed: true },
				note: 'Filed a route needing SMP-DOWN, but the plan shows declined RNAV in NAV/RNV.'
			});
		});
	});

	describe('nothing filed', () => {
		it('is a reroute to the best route when it is shown', () => {
			expect(settled(shown, candidate('B', 2), candidate('A', 1, rnav))).toEqual({
				kind: 'issue',
				issue: 'reroute',
				filed: null,
				route: as('A'),
				note: null
			});
		});

		it('gives the best route the plan leaves unsure, assumed, over a lesser one it shows', () => {
			expect(settled(unsure, candidate('A', 1, rnav), candidate('B', 2))).toMatchObject({
				route: { id: 'A', assumed: true }
			});
			expect(settled(unsure, candidate('A', 1, rnav))).toMatchObject({
				kind: 'issue',
				route: { id: 'A', assumed: true }
			});
			// Never marked when the plan shows it.
			expect(settled(shown, candidate('A', 1, rnav))).not.toHaveProperty('route.assumed');
		});

		it('is valid with no route when all are ruled out, or only offered when filed', () => {
			expect(settled(ruledOut, candidate('A', 1, rnav), candidate('X', 2, cdr))).toMatchObject({
				kind: 'valid',
				reason: 'no-route',
				filed: null,
				route: null
			});
		});
	});

	describe('routes whose ranks differ only in the last number', () => {
		const at = (...rank: number[]) => ({ rank });

		it("aren't a reason to move a flight from one to another", () => {
			const filed = candidate('B', 0, { ...isFiled, ...at(1, 5, 1) });
			expect(settled(shown, filed, candidate('A', 0, at(1, 5, 0)))).toEqual({
				kind: 'valid',
				reason: 'as-filed',
				filed: as('B'),
				route: as('A')
			});
			expect(settled(shown, filed, candidate('A', 0, at(1, 4, 0)))).toMatchObject({
				issue: 'reroute',
				filed: { id: 'B' },
				route: { id: 'A' }
			});
		});

		it('are the alternatives on a reroute, best first', () => {
			const filed = candidate('Z', 0, { ...isFiled, ...at(1, 6, 0) });
			expect(
				settled(
					shown,
					filed,
					candidate('C', 0, at(1, 5, 2)),
					candidate('B', 0, at(1, 5, 1)),
					candidate('A', 0, at(1, 5, 0))
				)
			).toMatchObject({ route: { id: 'A' }, alternatives: [as('B'), as('C')] });
		});

		it("are alternatives only when ICT gives them and the plan doesn't rule them out", () => {
			expect(
				settled(
					unsure,
					candidate('A', 0, at(1, 5, 0)),
					candidate('B', 0, { ...rnav, ...at(1, 5, 1) }),
					candidate('X', 0, { assignable: false, ...at(1, 5, 2) }),
					candidate('D', 0, at(1, 6, 3))
				)
			).toEqual({
				kind: 'issue',
				issue: 'reroute',
				filed: null,
				route: as('A'),
				alternatives: [as('B', { assumed: true })],
				note: null
			});
			const none = settled(
				ruledOut,
				candidate('A', 0, at(1, 5, 0)),
				candidate('B', 0, { ...rnav, ...at(1, 5, 1) })
			);
			expect(none).not.toHaveProperty('alternatives');
		});
	});

	it('takes the worst of several requirements', () => {
		const both = { requirements: ['SMP-ANY', 'SMP-UP'].map(criterion) };
		expect(settled(unsure, candidate('A', 1, both))).toMatchObject({
			route: { id: 'A', assumed: true }
		});
		expect(settled(ruledOut, candidate('A', 1, both))).toMatchObject({ reason: 'no-route' });
	});

	it('judges a candidate by the criteria it carries, whatever another of that id asks', () => {
		// Another letter and level 2, where the other `SMP-UP` asks for `R` and 1.
		const served = criteriaNamed('SMP-UP', {
			icaoCommNavList: ['Z'],
			navQualification: {
				conjunction: 'AND',
				data: [{ routeNavMethod: '', routeNavClass: 'RNV', routeNavPhase: 'D', routeNavLevel: 2 }]
			}
		});
		const level2 = flight({
			route: 'FILED',
			aircraft: 'B738/M-SDZ/LB1',
			remarks: 'PBN/C2'
		});
		const carrying = candidate('A', 1, { requirements: [served] });
		expect(settled(level2, carrying)).toMatchObject({ route: { id: 'A' } });
		expect(settled(level2, candidate('A', 1, rnav))).toMatchObject({ reason: 'no-route' });
	});
});

describe("a flight against the CMS's routes", () => {
	const rnav = route('A', { routeString: '..SMPAA..SMPAB..', order: 5, ...rnavArrival });
	const plain = route('B', { routeString: '..SMPBA..SMPBB..', order: 1 });
	const gps = { aircraft: 'B738/M-SDGW/LB1', remarks: '/V/' };
	const outcome = (extra: Partial<VatsimFlightPlan>, routes = [rnav, plain]) => {
		const f = flight(extra);
		return settle(f, candidatesOf(f, routes));
	};

	it('leaves alone a pilot who filed the RNAV route with G and no R', () => {
		expect(outcome({ route: 'KSMA SMPAA DCT SMPAB KSMB', ...gps })).toMatchObject({
			kind: 'valid',
			reason: 'as-filed',
			filed: { id: 'A' }
		});
	});

	it('kicks back the RNAV route when the PBN/ codes rule it out', () => {
		expect(outcome({ route: 'SMPAA SMPAB', remarks: 'PBN/B2 /V/' })).toMatchObject({
			issue: 'reroute',
			route: { id: 'B', text: 'SMPBA SMPBB' },
			note: "Filed a route needing SMP-DOWN, but the plan shows PBN/ codes don't include RNAV 1."
		});
	});

	it('moves the conventional route to the RNAV one, assumed with G and no R', () => {
		const filed = { route: 'SMPBA SMPBB' };
		expect(outcome(filed)).toMatchObject({ issue: 'reroute', route: { id: 'A' }, note: null });
		expect(outcome(filed)).not.toHaveProperty('route.assumed');
		expect(outcome({ ...filed, ...gps })).toMatchObject({
			issue: 'reroute',
			filed: { id: 'B' },
			route: { id: 'A', assumed: true }
		});
	});

	it('gives the RNAV route, assumed, when neither was filed with G and no R', () => {
		const assumed = { id: 'A', text: 'SMPAA SMPAB', assumed: true };
		expect(outcome(gps)).toMatchObject({ issue: 'reroute', route: assumed });
		expect(outcome(gps, [rnav])).toMatchObject({ issue: 'reroute', route: assumed });
	});

	it('gives an aircraft with no RNAV equipment the conventional route, or none', () => {
		const vor = { aircraft: 'DC6/M-SDF/C', aircraft_faa: 'DC6/A', remarks: '/V/' };
		expect(outcome(vor)).toMatchObject({
			issue: 'reroute',
			route: { id: 'B' },
			note: null
		});
		expect(outcome(vor, [rnav])).toMatchObject({ kind: 'valid', reason: 'no-route' });
	});

	it('requires an event route in force, even over a filed ADAR route', () => {
		const event = route('E', { routeString: '..SMPEA..SMPEB..', order: null, event: on });
		const all = [rnav, plain, event];
		expect(outcome({ route: 'SMPAA SMPAB' }, all)).toMatchObject({
			issue: 'reroute',
			route: { id: 'E', source: 'event' }
		});
		expect(outcome({ route: 'SMPEA SMPEB' }, all)).toMatchObject({ kind: 'valid' });
		expect(
			outcome({ route: 'SMPAA SMPAB' }, [rnav, plain, { ...event, event: over }])
		).toMatchObject({ kind: 'valid', filed: { id: 'A' } });
	});
});

describe('formatRoute', () => {
	it('turns the dotted form into what a controller types', () => {
		expect(formatRoute('..SMPAA..SMPAB.SMPAR1.')).toBe('SMPAA SMPAB SMPAR1');
		expect(formatRoute('.SMPDP3.SMPBA..SMPBB.')).toBe('SMPDP3 SMPBA SMPBB');
	});
});
