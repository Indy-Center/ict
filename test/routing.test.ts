import { describe, expect, it, vi } from 'vitest';
import {
	airlineOf,
	parseAltitude,
	toFlight,
	type VatsimFlightPlan
} from '../src/lib/routing/flight';
import { routeCandidates, type Candidate } from '../src/lib/routing/candidate';
import { DEFAULT_NAV_CRITERIA } from '../src/lib/routing/pbn';
import { formatRoute } from '../src/lib/routing/route-text';
import { settle } from '../src/lib/routing/settle';
import type { AircraftClass, Route } from '../src/lib/routing/types';

// All invented: fixes start SMP, ids are made up.
const now = new Date('2026-06-01T12:00:00Z');

function route(id: string, extra: Partial<Route> = {}): Route {
	return {
		id,
		source: 'adar',
		routeString: `..SMP${id}..`,
		departures: ['KIND'],
		arrivals: ['KORD'],
		lowerAltitude: 0,
		upperAltitude: 99900,
		aircraftClasses: [],
		navRequirements: [],
		order: 1,
		event: null,
		...extra
	};
}

const classes: AircraftClass[] = [
	{ code: 'JET', label: 'Jets', types: ['B738'], carriers: [] },
	{ code: 'AIR', label: '', types: [], carriers: ['SMP'] }
];

function plan(extra: Partial<VatsimFlightPlan> = {}): VatsimFlightPlan {
	return {
		flight_rules: 'I',
		aircraft: 'B738/M-SDGIRW/LB1',
		aircraft_faa: 'B738/L',
		aircraft_short: 'B738',
		departure: 'KIND',
		arrival: 'KORD',
		altitude: '35000',
		route: 'SMPXX SMPYY',
		remarks: 'PBN/A1C1D1 /V/',
		...extra
	};
}

function flight(callsign = 'TST123', extra: Partial<VatsimFlightPlan> = {}) {
	const made = toFlight(callsign, plan(extra));
	if (!('flight' in made)) throw new Error(made.problem);
	return made.flight;
}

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
const rnavArrival = { navRequirements: [{ criteria: 'rnav-arrival', priority: 1 }] };

describe('routeCandidates', () => {
	const candidates = (routes: Route[], f = flight()) => routeCandidates(f, routes, classes, now);
	const ids = (routes: Route[], f = flight()) => candidates(routes, f).map((c) => c.id);
	/** Best first, as `settle` orders them: rank numbers compared left to right. */
	const ranked = (routes: Route[]) =>
		candidates(routes)
			.sort((a, b) => {
				const at = a.rank.findIndex((n, i) => n !== b.rank[i]);
				return at === -1 ? 0 : a.rank[at] < b.rank[at] ? -1 : 1;
			})
			.map((c) => c.id);

	it('turns a route into something to assign, naming its criteria', () => {
		const [made] = candidates([
			route('A', { routeString: '..SMPAA..SMPAB.SMPAR1.', ...rnavArrival })
		]);
		expect(made).toMatchObject({
			id: 'A',
			source: 'adar',
			requirements: ['rnav-arrival'],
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
		expect(ids([route('A', { lowerAltitude: 35000, upperAltitude: 35000 })])).toEqual(['A']);
		expect(ids([route('A', { upperAltitude: 34000 })])).toEqual([]);
		expect(ids([route('A', { lowerAltitude: 36000 })])).toEqual([]);
	});

	it('matches a class on the aircraft type or the airline, and no unknown class', () => {
		expect(ids([route('A', { aircraftClasses: ['JET'] })])).toEqual(['A']);
		const airline = route('A', { aircraftClasses: ['AIR'] });
		expect(ids([airline], flight('SMP1', { aircraft_short: 'C172' }))).toEqual(['A']);
		expect(ids([airline])).toEqual([]);
		expect(ids([route('A', { aircraftClasses: ['NONE'] })])).toEqual([]);
	});

	it('leaves only event routes while one that fits is in its window', () => {
		expect(ids([route('A'), route('E', { order: null, event: on })])).toEqual(['E']);
		expect(ids([route('A'), route('E', { order: null, event: over })])).toEqual(['A']);
	});

	it("keeps the other routes when the event's doesn't fit the flight", () => {
		const low = route('E', { order: null, event: on, upperAltitude: 17000 });
		expect(ids([route('A'), low])).toEqual(['A']);
	});

	it('leaves equipment to the judge', () => {
		const none = flight('TST1', { aircraft: 'B738/M-V/C', aircraft_faa: '', remarks: '' });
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
	const shown = flight('TST1', { route: 'FILED', remarks: 'PBN/D1' });
	const ruledOut = flight('TST1', { route: 'FILED', remarks: 'PBN/B2' });
	const unsure = flight('TST1', { route: 'FILED', remarks: '' });

	function candidate(id: string, rank: number, extra: Partial<Candidate> = {}): Candidate {
		return {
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
	const rnav = { requirements: ['rnav-departure'] };
	const cdr = { source: 'cdr', assignable: false, label: 'SMPCODE1' } as const;
	const as = (id: string, extra = {}) => ({
		id,
		source: 'adar',
		text: `TEXT ${id}`,
		label: null,
		...extra
	});
	const settled = (f: typeof shown, ...all: Candidate[]) => settle(f, all, DEFAULT_NAV_CRITERIA);

	it('is valid with no route when there are no candidates', () => {
		expect(settled(shown)).toEqual({
			kind: 'valid',
			reason: 'no-route',
			filed: null,
			route: null
		});
	});

	describe('a filed route the plan allows', () => {
		it('is valid as filed when nothing better is shown', () => {
			expect(settled(shown, candidate('B', 2), candidate('A', 1, isFiled))).toEqual({
				kind: 'valid',
				reason: 'as-filed',
				filed: as('A'),
				route: as('A')
			});
		});

		it("is taken on the pilot's word when unsure, with the shown route as the way back", () => {
			expect(
				settled(unsure, candidate('A', 1, { ...isFiled, ...rnav }), candidate('B', 2))
			).toEqual({ kind: 'valid', reason: 'as-filed', filed: as('A'), route: as('B') });
		});

		it('gives way to a shown route that ranks above it', () => {
			expect(
				settled(shown, candidate('B', 2, isFiled), candidate('C', 1), candidate('A', 0, rnav))
			).toEqual({
				kind: 'issue',
				issue: 'reroute',
				filed: as('B'),
				route: as('A'),
				askRoute: null,
				note: null
			});
		});

		it("doesn't give way to an unsure route that ranks above it", () => {
			expect(settled(unsure, candidate('A', 1, rnav), candidate('B', 2, isFiled))).toMatchObject({
				kind: 'valid',
				reason: 'as-filed',
				filed: { id: 'B' }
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

		it('is an issue when it needs coordination, with the shown route if there is one', () => {
			const filed = candidate('X', 9, { ...cdr, ...isFiled, needsCoordination: true });
			expect(settled(unsure, filed, candidate('A', 1, rnav), candidate('B', 2))).toEqual({
				kind: 'issue',
				issue: 'coordinate',
				filed: as('X', { source: 'cdr', label: 'SMPCODE1' }),
				route: as('B'),
				askRoute: null,
				note: null
			});
			expect(settled(unsure, filed, candidate('A', 1, rnav))).toMatchObject({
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
				askRoute: null,
				note: "Filed a route needing RNAV 1, but the plan shows PBN/ codes don't include RNAV 1."
			});
		});

		it('names the filed route by its label, coordination or not', () => {
			const filed = candidate('X', 9, { ...cdr, ...isFiled, ...rnav, needsCoordination: true });
			expect(settled(ruledOut, filed, candidate('B', 2))).toMatchObject({
				issue: 'reroute',
				note: "Filed SMPCODE1 needing RNAV 1, but the plan shows PBN/ codes don't include RNAV 1."
			});
		});

		it('words point-to-point as RNAV', () => {
			const none = flight('TST1', { route: 'FILED', aircraft: 'B738/M-V/C', remarks: '' });
			const filed = candidate('A', 1, { ...isFiled, requirements: ['point-to-point'] });
			expect(settled(none, filed, candidate('B', 2))).toMatchObject({
				note: 'Filed a route needing RNAV, but the plan shows no area navigation equipment filed.'
			});
		});

		it('stands when what was filed also fits a route the plan allows', () => {
			const needing = candidate('A', 1, { ...isFiled, ...rnav });
			expect(settled(ruledOut, needing, candidate('B', 2, isFiled))).toEqual({
				kind: 'valid',
				reason: 'as-filed',
				filed: as('B'),
				route: as('B')
			});
		});

		it('is valid with no route when there is nothing else to give', () => {
			const filed = candidate('A', 1, { ...isFiled, ...rnav });
			expect(settled(ruledOut, filed, candidate('X', 2, cdr))).toEqual({
				kind: 'valid',
				reason: 'no-route',
				filed: as('A'),
				route: null
			});
		});

		it('asks before giving another route the plan leaves unsure', () => {
			const declined = flight('TST1', {
				route: 'FILED',
				aircraft: 'B738/M-SDGW/C',
				remarks: 'NAV/RNVA0'
			});
			const filed = candidate('A', 1, { ...isFiled, requirements: ['rnav-arrival'] });
			expect(settled(declined, filed, candidate('B', 2, rnav), candidate('C', 3))).toMatchObject({
				issue: 'reroute',
				route: { id: 'C' },
				askRoute: { id: 'B' },
				note: 'Filed a route needing RNAV 1, but the plan shows declined RNAV in NAV/RNV.'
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
				askRoute: null,
				note: null
			});
		});

		it('gives the shown route, and the unsure one to ask about', () => {
			expect(settled(unsure, candidate('A', 1, rnav), candidate('B', 2))).toMatchObject({
				route: { id: 'B' },
				askRoute: { id: 'A' }
			});
			expect(settled(unsure, candidate('A', 1, rnav))).toMatchObject({
				kind: 'issue',
				route: null,
				askRoute: { id: 'A' }
			});
		});

		it("doesn't ask when both routes read the same", () => {
			const same = { amendTo: () => 'SAME' };
			expect(
				settled(unsure, candidate('A', 1, { ...rnav, ...same }), candidate('B', 2, same))
			).toMatchObject({ route: { id: 'B' }, askRoute: null });
		});

		it('is valid with no route when all are ruled out, or only offered when filed', () => {
			expect(settled(ruledOut, candidate('A', 1, rnav), candidate('X', 2, cdr))).toEqual({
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

		it("are alternatives only when ICT gives them and the plan says the same of them as the route's", () => {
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
				askRoute: null,
				note: null
			});
		});

		it("aren't alternatives to a route to ask about", () => {
			const made = settled(
				unsure,
				candidate('A', 0, { ...rnav, ...at(1, 5, 0) }),
				candidate('B', 0, { ...rnav, ...at(1, 5, 1) })
			);
			expect(made).toMatchObject({ route: null, askRoute: { id: 'A' } });
			expect(made).not.toHaveProperty('alternatives');
		});
	});

	it('takes the worst of several requirements', () => {
		const both = { requirements: ['point-to-point', 'rnav-departure'] };
		expect(settled(unsure, candidate('A', 1, both))).toMatchObject({ askRoute: { id: 'A' } });
		expect(settled(ruledOut, candidate('A', 1, both))).toMatchObject({ reason: 'no-route' });
	});

	it('lets the criteria it is given decide, not the built-in copy', () => {
		// Another letter and level 2, where the built-in `rnav-departure` asks for `R` and 1.
		const served = {
			criteria: 'rnav-departure',
			equipmentAnyOf: ['Z'],
			equipmentAllOf: [],
			surveillanceAnyOf: [],
			qualificationJoin: 'all' as const,
			qualifications: [{ navClass: 'RNV', phase: 'D', level: 2 }]
		};
		const level2 = flight('TST1', {
			route: 'FILED',
			aircraft: 'B738/M-SDZ/LB1',
			remarks: 'NAV/RNVD2'
		});
		const route = candidate('A', 1, rnav);
		expect(settle(level2, [route], [served])).toMatchObject({ route: { id: 'A' } });
		expect(settled(level2, route)).toMatchObject({ reason: 'no-route' });
	});

	it("treats a criteria it doesn't know as shown, and says so once", () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const odd = candidate('A', 1, { requirements: ['smp-unheard-of'] });
		expect(settled(ruledOut, odd)).toMatchObject({ route: { id: 'A' } });
		settled(ruledOut, odd);
		expect(warn).toHaveBeenCalledTimes(1);
		expect(warn.mock.calls[0].join(' ')).toContain('smp-unheard-of');
		warn.mockRestore();
	});
});

describe("a flight against the CMS's routes", () => {
	const rnav = route('A', { routeString: '..SMPAA..SMPAB..', order: 5, ...rnavArrival });
	const plain = route('B', { routeString: '..SMPBA..SMPBB..', order: 1 });
	const gps = { aircraft: 'B738/M-SDGW/LB1', remarks: '/V/' };
	const outcome = (extra: Partial<VatsimFlightPlan>, routes = [rnav, plain]) => {
		const f = flight('TST1', extra);
		return settle(f, routeCandidates(f, routes, classes, now), DEFAULT_NAV_CRITERIA);
	};

	it('leaves alone a pilot who filed the RNAV route with G and no R', () => {
		expect(outcome({ route: 'KIND SMPAA DCT SMPAB KORD', ...gps })).toMatchObject({
			kind: 'valid',
			reason: 'as-filed',
			filed: { id: 'A' }
		});
	});

	it('kicks back the RNAV route when the PBN/ codes rule it out', () => {
		expect(outcome({ route: 'SMPAA SMPAB', remarks: 'PBN/B2 /V/' })).toMatchObject({
			issue: 'reroute',
			route: { id: 'B', text: 'SMPBA SMPBB' },
			note: "Filed a route needing RNAV 1, but the plan shows PBN/ codes don't include RNAV 1."
		});
	});

	it('moves the conventional route to the RNAV one only when RNAV 1 is shown', () => {
		const filed = { route: 'SMPBA SMPBB' };
		expect(outcome(filed)).toMatchObject({ issue: 'reroute', route: { id: 'A' }, note: null });
		expect(outcome({ ...filed, ...gps })).toMatchObject({ kind: 'valid', filed: { id: 'B' } });
	});

	it('gives the conventional route and asks about the RNAV one when neither was filed', () => {
		expect(outcome(gps)).toMatchObject({
			issue: 'reroute',
			route: { id: 'B' },
			askRoute: { id: 'A' }
		});
	});

	it('has only the RNAV route to ask about when there is no conventional one', () => {
		expect(outcome(gps, [rnav])).toMatchObject({
			issue: 'reroute',
			route: null,
			askRoute: { id: 'A', text: 'SMPAA SMPAB' }
		});
	});

	it('gives an aircraft with no RNAV equipment the conventional route, or none', () => {
		const vor = { aircraft: 'DC6/M-SDF/C', aircraft_faa: 'DC6/A', remarks: '/V/' };
		expect(outcome(vor)).toMatchObject({
			issue: 'reroute',
			route: { id: 'B' },
			askRoute: null,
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
