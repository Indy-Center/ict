import { describe, expect, it } from 'vitest';
import { adrCandidates as fromRecords, type AdrOptions } from '../src/lib/routing/adr';
import type { Candidate } from '../src/lib/routing/candidate';
import { cdrCandidates, cdrsByPair } from '../src/lib/routing/cdr';
import type { Flight, VatsimFlightPlan } from '../src/lib/routing/flight';
import { navIndex } from '../src/lib/routing/path';
import { routeTokens } from '../src/lib/routing/route-text';
import { compareRanks, settle } from '../src/lib/routing/settle';
import type { Adr, AircraftClass } from '../src/lib/routing/types';
import {
	adr as anAdr,
	aircraftClass,
	cdr,
	classed,
	criterion,
	crossingLine,
	excluding,
	fixAt,
	fixRef as ref,
	flight as aFlight,
	NAV_CRITERIA,
	needs,
	transitionFix as fix
} from './fixtures/routes';
import { criteriaNamed } from './fixtures/cms';

/** The candidates when the criteria served are `needs`'s. */
const adrCandidates = (
	of: Flight,
	adrs: Adr[],
	classes: AircraftClass[],
	options?: AdrOptions
): Candidate[] => fromRecords(of, adrs, classes, NAV_CRITERIA, options).candidates;

// All invented: fixes start TST, procedures end in a digit, ADR ids and class ids are made up.
/** This file's record: it gives `TSTA TSTB`, by the fix TSTB, to a flight of any altitude. */
const adr = (id: string, extra: Partial<Adr> = {}) =>
	anAdr(id, { routeString: '..TSTA..TSTB..', transitionFixes: [fix('TSTB')], ...extra });

const silent = (id: string, silentRouteString: string, extra: Partial<Adr> = {}) =>
	adr(id, { routeString: null, silentRouteString, ...extra });

const rnav = (priority: number | null) => ({
	ierrCriteria: [needs('SMP-UP', priority)]
});

/** This file's flight: a B738 that shows RNAV 1, whose route names TSTB between two other fixes. */
const flight = (route = 'TSTX TSTB TSTY', extra: Partial<VatsimFlightPlan> = {}) =>
	aFlight({ route, ...extra });

const classes = [
	aircraftClass('TSTJET', { aircraftTypes: ['B738'] }),
	aircraftClass('TSTPROP', { aircraftTypes: ['C172'] })
];

const path = (route: string) => routeTokens(route, 'KSMA', 'KSMB');
const ids = (made: Candidate[]) => made.map(({ id }) => id);
/** The ids that match, best rank first. */
const ranked = (adrs: Adr[]) => {
	const made = adrCandidates(flight(), adrs, classes);
	return ids(
		made.sort((a, b) => {
			const at = a.rank.findIndex((number, i) => number !== b.rank[i]);
			return at === -1 ? 0 : a.rank[at] - b.rank[at];
		})
	);
};
/** The one candidate's answers for a filed route. */
function given(record: Adr, route: string) {
	const [made] = adrCandidates(flight(route), [record], classes);
	return { text: made.amendTo(path(route)), filed: made.filedBy(path(route)) };
}

describe('which ADRs fit a flight', () => {
	const fits = (extra: Partial<Adr>, plan: Partial<VatsimFlightPlan> = {}, route?: string) =>
		adrCandidates(flight(route, plan), [adr('TST01', extra)], classes).length === 1;

	it('takes any of its departure airports, whatever the arrival', () => {
		expect(fits({ airports: ['KCMH', 'KSMA'] })).toBe(true);
		expect(fits({ airports: ['KCMH', 'KSMA'] }, { arrival: 'KSEA' })).toBe(true);
		expect(fits({ airports: ['KCMH'] })).toBe(false);
	});

	it('takes the filed altitude at both ends of the band, and not past them', () => {
		const band = { lowerAltitude: 11000, upperAltitude: 17000 };
		expect(fits(band, { altitude: '11000' })).toBe(true);
		expect(fits(band, { altitude: '17000' })).toBe(true);
		expect(fits(band, { altitude: '10000' })).toBe(false);
		expect(fits(band, { altitude: '18000' })).toBe(false);
	});

	it('never takes a parked record, whose band is 0 to 1 foot', () => {
		expect(fits({ lowerAltitude: 0, upperAltitude: 1 }, { altitude: '1000' })).toBe(false);
	});

	it('asks for one of its aircraft classes, if it names any', () => {
		expect(fits({ classCriteria: classed('TSTPROP', 'TSTJET') })).toBe(true);
		expect(fits({ classCriteria: classed('TSTPROP') })).toBe(false);
	});

	it('leaves out one that excludes its class, and the next by order applies', () => {
		const first = adr('TST01', { order: 1, classCriteria: excluding('TSTJET') });
		const next = adr('TST02', { order: 2 });
		expect(ranked([next, first])).toEqual(['TST02']);
		const other = { ...first, classCriteria: excluding('TSTPROP') };
		expect(ranked([next, other])).toEqual(['TST01', 'TST02']);
	});

	it("leaves out one naming a criteria that isn't defined", () => {
		expect(fits({ ierrCriteria: [needs('smp-unheard-of')] })).toBe(false);
	});

	it("says which it can't evaluate, of those that otherwise fit, matched by a fix or not", () => {
		const unchecked = (extra: Partial<Adr>, options?: AdrOptions) =>
			fromRecords(flight(), [adr('TST01', extra)], classes, NAV_CRITERIA, options).unchecked;
		const lost = { classCriteria: classed('TSTLOST') };
		const why = (reason: string) => [{ source: 'adr', id: 'TST01', label: 'TST01', reason }];
		const noClass = why("class ZYY TSTLOST isn't defined");

		expect(unchecked(lost)).toEqual(noClass);
		expect(unchecked({ ...lost, transitionFixes: [fix('TSTQ')] })).toEqual(noClass);
		expect(unchecked({ ierrCriteria: [needs('smp-unheard-of')] })).toEqual(
			why("criteria ZYY smp-unheard-of isn't defined")
		);

		expect(unchecked({})).toEqual([]);
		expect(unchecked({ ...lost, airports: ['KCMH'] })).toEqual([]);
		expect(unchecked({ ...lost, upperAltitude: 17000 })).toEqual([]);
		expect(unchecked({ ...lost, upperAltitude: 17000 }, { anyAltitude: true })).toEqual(noClass);
		expect(unchecked({ ...lost, contentCriteria: ['..TSTM..'] })).toEqual([]);
		// Not for the flight by its classes, whatever its criteria.
		const notFor = { classCriteria: classed('TSTPROP'), ierrCriteria: [needs('smp-unheard-of')] };
		expect(unchecked(notFor)).toEqual([]);
	});

	it('asks for one of its content criteria side by side in the filed route', () => {
		const content = { contentCriteria: ['..TSTM..TSTN..', '..TSTB..TSTY..'] };
		expect(fits(content)).toBe(true);
		expect(fits(content, {}, 'TSTB TSTX TSTY')).toBe(false);
		expect(fits(content, {}, 'TSTB TSTM TSTN')).toBe(true);
	});
});

describe('the transition fix', () => {
	it('is the earliest of its fixes in the filed route', () => {
		const several = adr('TST01', {
			routeString: '..TSTA..',
			transitionFixes: [fix('TSTD', 'append'), fix('TSTC', 'append')]
		});
		expect(given(several, 'TSTX TSTC TSTD TSTY').text).toBe('TSTA TSTC TSTD TSTY');
	});

	it('gives no candidate when the filed route names none of them', () => {
		expect(adrCandidates(flight('TSTX TSTY'), [adr('TST01')], classes)).toEqual([]);
	});

	it('is named by a procedure and fix joined with a dot', () => {
		expect(given(adr('TST01'), 'TSTP1.TSTB TSTY').text).toBe('TSTA TSTB TSTY');
	});
});

describe('the route an ADR gives', () => {
	it('ends at an explicit fix, whatever the ADR has after it', () => {
		const longer = adr('TST01', { routeString: '.TSTP1.TSTA..TSTB..TSTC..' });
		expect(given(longer, 'TSTX TSTB TSTY').text).toBe('TSTP1 TSTA TSTB TSTY');
	});

	it("adds an explicit fix its string doesn't have", () => {
		expect(given(adr('TST01', { routeString: '..TSTA..' }), 'TSTB TSTY').text).toBe(
			'TSTA TSTB TSTY'
		);
	});

	it.each(['append', 'implicit'] as const)('adds an %s fix after its whole string', (kind) => {
		const record = adr('TST01', {
			routeString: '.TSTP1.',
			transitionFixes: [fix('TSTB', kind)]
		});
		expect(given(record, 'TSTX TSTB TSTY').text).toBe('TSTP1 TSTB TSTY');
	});

	it.each(['append', 'implicit'] as const)(
		"doesn't end the string at an %s fix it already has",
		(kind) => {
			const record = adr('TST01', {
				routeString: '..TSTB..TSTC..',
				transitionFixes: [fix('TSTB', kind)]
			});
			expect(given(record, 'TSTX TSTB TSTY').text).toBe('TSTB TSTC TSTB TSTY');
		}
	);

	it('leaves a fix-radial-distance point out of an ordinary record only', () => {
		const string = '..TSTB004036..TSTB..';
		expect(given(adr('TST01', { routeString: string }), 'TSTB TSTY')).toEqual({
			text: 'TSTB TSTY',
			filed: true
		});
		expect(given(silent('TST02', string), 'TSTB TSTY').text).toBe('TSTB004036 TSTB TSTY');
	});

	it('is filed when the route matches exactly as far as the fix', () => {
		expect(given(adr('TST01'), 'KSMA DCT TSTA TSTB/N0450F350 TSTY KSMB').filed).toBe(true);
		expect(given(adr('TST01'), 'TSTA TSTB').filed).toBe(true);
		expect(given(adr('TST01'), 'TSTX TSTB TSTY').filed).toBe(false);
		expect(given(adr('TST01'), 'TSTX TSTA TSTB').filed).toBe(false);
		expect(given(adr('TST01'), 'TSTB TSTY').filed).toBe(false);
	});

	it('is filed with an appended fix', () => {
		const record = adr('TST01', {
			routeString: '..TSTA..',
			transitionFixes: [fix('TSTB', 'append')]
		});
		expect(given(record, 'TSTA TSTB TSTY')).toEqual({ text: 'TSTA TSTB TSTY', filed: true });
		expect(given(record, 'TSTA TSTX TSTB TSTY').filed).toBe(false);
	});
});

describe('an ADR as a candidate', () => {
	it('is named by its id and needs what its criteria say', () => {
		expect(adrCandidates(flight(), [adr('TST01', rnav(1))], classes)[0]).toMatchObject({
			id: 'TST01',
			source: 'adr',
			label: 'TST01',
			requirements: [criterion('SMP-UP')],
			assignable: true,
			needsCoordination: false
		});
		expect(adrCandidates(flight(), [adr('TST01')], classes)[0].requirements).toEqual([]);
	});

	it('ranks after every CDR', () => {
		expect(adrCandidates(flight(), [adr('TST01', rnav(1))], classes)[0].rank[0]).toBeGreaterThan(3);
	});

	it('ranks by priority, then order, then id', () => {
		expect(
			ranked([
				adr('TST06', { order: 2, ...rnav(null) }),
				adr('TST05', { order: 1, ...rnav(null) }),
				adr('TST04', { order: 3, ...rnav(100) }),
				adr('TST03', { order: 9, ...rnav(50) }),
				adr('TST02', { order: 8, ...rnav(1) }),
				adr('TST01', { order: 8, ...rnav(1) })
			])
		).toEqual(['TST01', 'TST02', 'TST03', 'TST04', 'TST05', 'TST06']);
	});

	it('ranks a record that needs an RNAV procedure first, whatever its priority and order', () => {
		const lettersAlone = { ierrCriteria: [needs('SMP-ANY')] };
		expect(
			ranked([
				adr('TST03', { order: 1 }),
				adr('TST02', { order: 2, ...lettersAlone }),
				adr('TST01', { order: 9, ...rnav(100) })
			])
		).toEqual(['TST01', 'TST02', 'TST03']);
	});

	it.each([
		// By the phase its record asks for, in an invented second facility's, whatever its id.
		['a departure', 'SMPQ 7', 'D', ['TST02', 'TST01']],
		['an arrival', 'SMPQ 7', 'A', ['TST02', 'TST01']],
		['only en route', 'RNAV-SMP', 'E', ['TST01', 'TST02']],
		['no phase', 'RNAV-SMP', null, ['TST01', 'TST02']]
	])('takes a criteria that asks for %s as its record says', (_, id, phase, expected) => {
		const asked = (routeNavPhase: string) => ({
			routeNavMethod: '',
			routeNavClass: 'RNV',
			routeNavPhase,
			routeNavLevel: 1
		});
		const served = criteriaNamed(id, {
			facility: 'ZXX',
			icaoCommNavList: ['R'],
			navQualification: phase ? { conjunction: 'OR', data: [asked('E'), asked(phase)] } : null
		});
		const needing = adr('TST02', {
			order: 9,
			ierrCriteria: [{ facility: 'ZXX', id, routePriority: null }]
		});
		const made = fromRecords(flight(), [adr('TST01', { order: 1 }), needing], classes, [served]);
		const byRank = made.candidates.sort((a, b) => compareRanks(a.rank, b.rank));
		expect(ids(byRank)).toEqual(expected);
	});

	it('goes by the lowest of several priorities', () => {
		const both = adr('TST09', {
			ierrCriteria: [needs('SMP-UP', 100), needs('SMP-ANY', 1)]
		});
		expect(ranked([adr('TST01', rnav(50)), both])).toEqual(['TST09', 'TST01']);
	});
});

describe('settling a flight with ADRs', () => {
	const outcome = (adrs: Adr[], route?: string, extra: Partial<VatsimFlightPlan> = {}) => {
		const f = flight(route, extra);
		return settle(f, adrCandidates(f, adrs, classes));
	};

	const pair = [
		adr('TST01', { routeString: '.TSTP1.TSTB..', ...rnav(1) }),
		adr('TST02', { routeString: '..TSTA..TSTB..' })
	];
	const unsure = { aircraft: 'B738/M-SDGW/LB1', remarks: '/V/' };
	const ruledOut = { remarks: 'NAV/RNVD0 /V/' };

	it('gives the RNAV record when the plan shows RNAV 1', () => {
		expect(outcome(pair)).toMatchObject({
			issue: 'reroute',
			filed: null,
			route: { id: 'TST01', source: 'adr', text: 'TSTP1 TSTB TSTY', label: 'TST01' }
		});
	});

	it('gives the conventional record when the plan rules RNAV 1 out', () => {
		expect(outcome(pair, undefined, ruledOut)).toMatchObject({
			issue: 'reroute',
			route: { id: 'TST02', text: 'TSTA TSTB TSTY' }
		});
	});

	it('gives the RNAV record, assumed, when the plan leaves RNAV 1 unsure', () => {
		expect(outcome(pair, undefined, unsure)).toMatchObject({
			issue: 'reroute',
			route: { id: 'TST01', assumed: true }
		});
	});

	it('moves a flight off the conventional record unless the plan rules RNAV 1 out', () => {
		expect(outcome(pair, 'TSTA TSTB TSTY')).toMatchObject({
			issue: 'reroute',
			filed: { id: 'TST02' },
			route: { id: 'TST01' }
		});
		expect(outcome(pair, 'TSTA TSTB TSTY', unsure)).toMatchObject({
			issue: 'reroute',
			filed: { id: 'TST02' },
			route: { id: 'TST01', assumed: true }
		});
		expect(outcome(pair, 'TSTA TSTB TSTY', ruledOut)).toMatchObject({
			kind: 'valid',
			reason: 'as-filed',
			filed: { id: 'TST02' }
		});
	});

	const byProcedure = [
		adr('TST01', { routeString: '.TSTP1.TSTA..TSTB..' }),
		adr('TST02', { routeString: '.TSTP2.TSTA..TSTB..' }),
		adr('TST03', { routeString: '.TSTP3.TSTA..TSTB..', order: 11 })
	];

	it.each([
		['TST01', 'TSTP1 TSTA TSTB TSTY'],
		['TST02', 'TSTP2 TSTA TSTB TSTY']
	])('is valid filed on %s, which differs from another only by procedure', (id, route) => {
		expect(outcome(byProcedure, route)).toMatchObject({
			kind: 'valid',
			reason: 'as-filed',
			filed: { id }
		});
	});

	it('gives the first of the records that differ only by procedure, with the other to pick', () => {
		expect(outcome(byProcedure)).toMatchObject({
			issue: 'reroute',
			filed: null,
			route: { id: 'TST01' },
			alternatives: [{ id: 'TST02', source: 'adr', text: 'TSTP2 TSTA TSTB TSTY', label: 'TST02' }]
		});
	});

	it('accepts any filed route when a silent record ranks first', () => {
		const first = silent('TST00', '..TSTB010020..TSTB..', { order: 1 });
		expect(outcome([adr('TST02'), first])).toMatchObject({
			kind: 'valid',
			reason: 'accepted',
			filed: { id: 'TST00', source: 'adr', text: 'TSTB010020 TSTB TSTY', label: 'TST00' },
			route: null
		});
	});

	describe('with a silent record ranked first that needs RNAV 1', () => {
		const needy = silent('TST00', '..TSTB010020..TSTB..', rnav(1));

		it('accepts any filed route unless the plan rules the record out', () => {
			const accepted = { kind: 'valid', reason: 'accepted', filed: { id: 'TST00' }, route: null };
			expect(outcome([needy, adr('TST02')])).toMatchObject(accepted);
			expect(outcome([needy, adr('TST02')], undefined, unsure)).toMatchObject(accepted);
		});

		it('gives the ordinary record behind it when the plan rules it out', () => {
			expect(outcome([needy, adr('TST02')], undefined, ruledOut)).toMatchObject({
				kind: 'issue',
				issue: 'reroute',
				filed: null,
				route: { id: 'TST02', source: 'adr', text: 'TSTA TSTB TSTY', label: 'TST02' },
				note: null
			});
		});

		it('is valid as filed on the ordinary record behind it when the plan rules it out', () => {
			expect(outcome([needy, adr('TST02')], 'TSTA TSTB TSTY', ruledOut)).toMatchObject({
				kind: 'valid',
				reason: 'as-filed',
				filed: { id: 'TST02' }
			});
		});

		it('accepts by the next silent record when the plan rules out the first', () => {
			const next = silent('TST01', '..TSTB030040..TSTB..', { order: 1 });
			expect(outcome([needy, next, adr('TST02')], undefined, ruledOut)).toMatchObject({
				reason: 'accepted',
				filed: { id: 'TST01' },
				route: null
			});
		});

		it('still ignores a silent record behind an ordinary one', () => {
			const last = silent('TST03', '..TSTB030040..TSTB..', { order: 99 });
			expect(outcome([needy, adr('TST02'), last], undefined, ruledOut)).toMatchObject({
				issue: 'reroute',
				filed: null,
				route: { id: 'TST02' }
			});
		});

		it('has nothing to give when the plan rules it out and no other record matches', () => {
			expect(outcome([needy], undefined, ruledOut)).toMatchObject({
				kind: 'valid',
				reason: 'no-route',
				filed: null,
				route: null
			});
		});
	});

	it("takes a silent record over a filed CDR the plan can't fly", () => {
		const f = flight(undefined, ruledOut);
		const coded = cdr('TSTCODE1', {
			departureFix: 'TSTX',
			routeString: 'KSMA TSTX TSTB TSTY KSMB',
			navEquipment: 2
		});
		const candidates = [
			...cdrCandidates(f, cdrsByPair([coded])),
			...adrCandidates(f, [silent('TST00', '..TSTB010020..TSTB..')], classes)
		];
		expect(settle(f, candidates)).toMatchObject({
			kind: 'valid',
			reason: 'accepted',
			filed: { id: 'TST00', source: 'adr' }
		});
	});

	it('ignores a silent record behind an ordinary one', () => {
		const behind = silent('TST00', '..TSTB010020..TSTB..', { order: 99 });
		expect(outcome([behind, adr('TST02')])).toMatchObject({
			issue: 'reroute',
			filed: null,
			route: { id: 'TST02' }
		});
	});

	describe('with a silent record that has clearance text', () => {
		const worded = silent('TST00', '..TSTM..TSTN..', {
			order: 11,
			clearanceSupportAlphas: 'TSTP5.TSTM DIRECT'
		});

		it('gives that text without DIRECT, whatever was filed after the fix', () => {
			expect(outcome([worded])).toMatchObject({
				issue: 'reroute',
				filed: null,
				route: { id: 'TST00', source: 'adr', text: 'TSTP5 TSTM', label: 'TST00' }
			});
		});

		it('is filed by a flight on its silent route', () => {
			expect(outcome([worded], 'TSTB TSTM TSTN')).toMatchObject({
				kind: 'valid',
				reason: 'as-filed',
				filed: { id: 'TST00' }
			});
		});

		it('ranks by its order, and hides nothing behind it', () => {
			expect(outcome([worded, adr('TST02')])).toMatchObject({ route: { id: 'TST02' } });
			expect(outcome([worded, adr('TST02', { order: 12 })], 'TSTA TSTB')).toMatchObject({
				issue: 'reroute',
				filed: { id: 'TST02' },
				route: { id: 'TST00' }
			});
		});

		it('has one without text ignored behind it, as behind any record', () => {
			const quiet = silent('TST09', '..TSTB010020..TSTB..', { order: 99 });
			expect(outcome([quiet, worded])).toMatchObject({ issue: 'reroute', route: { id: 'TST00' } });
		});
	});

	it("ignores a silent record that doesn't match, however it ranks", () => {
		const elsewhere = silent('TST00', '..TSTQ..', { order: 1, transitionFixes: [fix('TSTQ')] });
		expect(outcome([elsewhere, adr('TST02')])).toMatchObject({
			issue: 'reroute',
			route: { id: 'TST02' }
		});
	});
});

describe('a transition fix the filed route passes without naming it', () => {
	// An invented airway and procedure: only their order matters here, so every fix is at 0, 0.
	const nav = navIndex({
		fixes: ['TSTA', 'TSTB', 'TSTC', 'TSTD', 'TSTE', 'TSTF', 'TSTG'].map((name) =>
			fixAt(name, 0, 0)
		),
		airports: [],
		airways: [{ id: 'T99', fixes: ['TSTA', 'TSTB', 'TSTC', 'TSTD'].map((name) => ref(name)) }],
		procedures: [
			{
				id: 'TSTP1',
				rnav: false,
				commonRoute: [ref('TSTE'), ref('TSTF')],
				airports: [],
				transitions: [{ id: 'TSTG', fixes: [ref('TSTF'), ref('TSTB'), ref('TSTG')] }]
			},
			// Vectored: the CMS holds it by name, with no fixes.
			{ id: 'TSTV2', rnav: false, commonRoute: [], airports: [], transitions: [] }
		]
	});
	/** The one candidate's answers for a filed route, with the navigation data; null with none. */
	function found(record: Adr, route: string) {
		const [made] = adrCandidates(flight(route), [record], classes, { nav });
		return made ? { text: made.amendTo(path(route)), filed: made.filedBy(path(route)) } : null;
	}
	/** Gives `TSTX TSTB`, by the transition fix TSTB. */
	const record = adr('TST01', { routeString: '..TSTX..TSTB..' });

	it('finds a fix inside a filed airway, and gives the airway onward from it', () => {
		expect(found(record, 'TSTA T99 TSTD TSTY')).toEqual({
			text: 'TSTX TSTB T99 TSTD TSTY',
			filed: false
		});
	});

	it('finds it whichever way the airway is flown', () => {
		expect(found(record, 'TSTD T99 TSTA TSTY')?.text).toBe('TSTX TSTB T99 TSTA TSTY');
	});

	it('is filed when the route reads as the ADR does up to the airway that passes the fix', () => {
		const onAirway = adr('TST01', { routeString: '..TSTA.T99.TSTB..' });
		expect(found(onAirway, 'TSTA T99 TSTD TSTY')).toEqual({
			// Filed, so its text is the pilot's own: the fix isn't written in.
			text: 'TSTA T99 TSTD TSTY',
			filed: true
		});
		expect(found(onAirway, 'TSTX TSTA T99 TSTD TSTY')?.filed).toBe(false);
	});

	it('takes the earliest of its fixes along the route, named or not', () => {
		const several = adr('TST01', {
			routeString: '..TSTX..',
			transitionFixes: [fix('TSTY', 'append'), fix('TSTC', 'append')]
		});
		expect(found(several, 'TSTA T99 TSTD TSTY')?.text).toBe('TSTX TSTC T99 TSTD TSTY');
		expect(found(several, 'TSTY TSTA T99 TSTD')?.text).toBe('TSTX TSTY TSTA T99 TSTD');
	});

	it("doesn't look inside an airway it doesn't hold, or one the route doesn't join", () => {
		expect(found(record, 'TSTA T88 TSTD TSTY')).toBeNull();
		expect(found(record, 'TSTQ T99 TSTD TSTY')).toBeNull();
		expect(found(record, 'TSTA T99 TSTQ TSTY')).toBeNull();
		expect(found(record, 'TSTC T99 TSTD TSTY')).toBeNull();
	});

	it('still finds a named fix as it did, beside an airway', () => {
		expect(found(record, 'TSTA T99 TSTB TSTY')).toEqual({ text: 'TSTX TSTB TSTY', filed: false });
		expect(found(adr('TST01'), 'TSTA TSTB T99 TSTD')).toEqual({
			text: 'TSTA TSTB T99 TSTD',
			filed: true
		});
	});

	it("finds a fix inside a filed departure procedure's common route or filed transition", () => {
		// In the transition to TSTG, filed by name or joined with a dot.
		expect(found(record, 'TSTP1 TSTG TSTY')).toEqual({ text: 'TSTX TSTB TSTG TSTY', filed: false });
		expect(found(record, 'TSTP1.TSTG TSTY')?.text).toBe('TSTX TSTB TSTG TSTY');
		// In the common route.
		const common = adr('TST01', { routeString: '..TSTX..TSTE..', transitionFixes: [fix('TSTE')] });
		expect(found(common, 'TSTP1 TSTY')?.text).toBe('TSTX TSTE TSTY');
		// Not in a transition the pilot didn't file.
		expect(found(record, 'TSTP1 TSTY')).toBeNull();
	});

	it('is filed on a procedure the ADR gives, when the fix is inside it', () => {
		const implicit = adr('TST01', {
			routeString: '.TSTP1.',
			transitionFixes: [fix('TSTF', 'implicit')]
		});
		expect(found(implicit, 'TSTP1 TSTG TSTY')).toEqual({
			text: 'TSTP1 TSTG TSTY',
			filed: true
		});
	});

	it('finds nothing inside a vectored procedure, or a filed arrival', () => {
		expect(found(record, 'TSTV2 TSTY')).toBeNull();
		// The CMS holds arrivals by name only.
		expect(found(record, 'TSTY TSTS3')).toBeNull();
	});
});

describe('a crossing line the filed route crosses', () => {
	// Invented positions: the airport at 0, 0; an airway east along the equator, a degree (about
	// 60 nmi) between fixes; a procedure north along the meridian.
	const placed: Record<string, [number, number]> = {
		TSTA: [0, 1],
		TSTB: [0, 2],
		TSTC: [0, 3],
		TSTD: [0, 4],
		TSTE: [1, 0],
		TSTF: [2, 0],
		TSTG: [3, 0]
	};
	const airports = [
		{ code: 'KSMA', name: null, latitude: 0, longitude: 0 },
		{ code: 'KSMB', name: null, latitude: 0, longitude: 6 }
	];
	const data = {
		fixes: Object.entries(placed).map(([name, [latitude, longitude]]) =>
			fixAt(name, latitude, longitude)
		),
		airports,
		airways: [{ id: 'T99', fixes: ['TSTA', 'TSTB', 'TSTC', 'TSTD'].map((name) => ref(name)) }],
		procedures: [
			{
				id: 'TSTP1',
				rnav: false,
				commonRoute: [ref('TSTE'), ref('TSTF')],
				airports: [],
				transitions: [{ id: 'TSTG', fixes: [ref('TSTF'), ref('TSTG')] }]
			}
		]
	};
	const nav = navIndex(data);

	type Line = Adr['crossingLines'][number];
	const point = (latitude: number, longitude: number) => ({ latitude, longitude });
	/** A line for the fix TSTL, north to south across the airway at 1.5 degrees east. */
	const line = (id: string, extra: Partial<Line> = {}) =>
		crossingLine(id, {
			transitionFix: 'TSTL',
			distance: 200,
			points: [point(1, 1.5), point(-1, 1.5)],
			...extra
		});
	/** West to east across the procedure, 1.5 degrees north. */
	const north = { points: [point(1.5, -1), point(1.5, 1)] };
	/** Gives `TSTH TSTL`, by the fix TSTL, which no filed route here names. */
	const record = (lines: Line[], extra: Partial<Adr> = {}) =>
		adr('TST01', {
			routeString: '..TSTH..TSTL..',
			transitionFixes: [fix('TSTL')],
			crossingLines: lines,
			...extra
		});

	// TSTY isn't in the data: the legs stop there, and what is before it still counts.
	const DIRECT = 'TSTA TSTC TSTY';
	const AIRWAY = 'TSTA T99 TSTD TSTY';
	const PROCEDURE = 'TSTP1 TSTG TSTY';

	function found(made: Adr, route: string, options: AdrOptions = { nav }) {
		const [candidate] = adrCandidates(flight(route), [made], classes, options);
		if (!candidate) return null;
		return {
			label: candidate.label,
			text: candidate.amendTo(path(route)),
			filed: candidate.filedBy(path(route))
		};
	}
	const matches = (extra: Partial<Line>, route = DIRECT, plan: Partial<VatsimFlightPlan> = {}) =>
		adrCandidates(flight(route, plan), [record([line('DL1', extra)])], classes, { nav }).length ===
		1;

	it("gives the line's fix, then the pilot's route from the fix the crossed leg ends at", () => {
		expect(found(record([line('DL1')]), DIRECT)).toEqual({
			label: 'TST01 · line DL1',
			text: 'TSTH TSTL TSTC TSTY',
			filed: false
		});
	});

	it('gives the airway onward from the fix the crossed leg ends at inside it', () => {
		expect(found(record([line('DL1')]), AIRWAY)?.text).toBe('TSTH TSTL TSTB T99 TSTD TSTY');
		// Crossed on the airway's last leg: the fix it is left at is already written.
		const last = line('DL1', { points: [point(1, 3.5), point(-1, 3.5)], distance: 300 });
		expect(found(record([last]), AIRWAY)?.text).toBe('TSTH TSTL TSTD TSTY');
	});

	it('gives what was filed after a procedure, when the crossed leg is on it', () => {
		expect(found(record([line('DL1', north)]), PROCEDURE)?.text).toBe('TSTH TSTL TSTG TSTY');
	});

	it('gives nothing after the fix when the leg to the arrival airport is the one crossed', () => {
		const late = line('DL1', { points: [point(1, 5), point(-1, 5)], distance: 400 });
		expect(found(record([late]), 'TSTA TSTD')?.text).toBe('TSTH TSTL');
	});

	it("writes the fix once when it is the line's and on the filed route too", () => {
		// The line's fix isn't one of the record's transition fixes, and the route names it.
		const made = record([line('DL1', { transitionFix: 'TSTC' })], {
			routeString: '..TSTH..TSTC..',
			transitionFixes: [fix('TSTQ')]
		});
		expect(found(made, DIRECT)).toEqual({
			label: 'TST01 · line DL1',
			text: 'TSTH TSTC TSTY',
			filed: false
		});
	});

	it("doesn't count a crossing beyond the line's distance along the route", () => {
		// The crossing is 1.5 degrees out: a little over 90 nmi.
		expect(matches({ distance: 91 })).toBe(true);
		expect(matches({ distance: 89 })).toBe(false);
	});

	it("asks the flight to be in the line's altitudes, airports and classes as well", () => {
		const at = (extra: Partial<Line>) => matches(extra, DIRECT, { altitude: '24000' });
		expect(at({ lowerAltitude: 25000 })).toBe(false);
		expect(at({ upperAltitude: 23000 })).toBe(false);
		expect(at({ lowerAltitude: 24000, upperAltitude: 24000 })).toBe(true);
		expect(matches({ airports: ['KCMH'] })).toBe(false);
		expect(matches({ classCriteria: classed('TSTPROP') })).toBe(false);
		expect(matches({ classCriteria: classed('TSTPROP', 'TSTJET') })).toBe(true);
	});

	it("matches no line that excludes the flight's class, and still the record's transition fix", () => {
		const made = record([line('DL1', { classCriteria: excluding('TSTJET') })]);
		expect(found(made, DIRECT)).toBeNull();
		expect(found(made, 'TSTA TSTL TSTY')).toMatchObject({ label: 'TST01' });
		const other = record([line('DL1', { classCriteria: excluding('TSTPROP') })]);
		expect(found(other, DIRECT)).toMatchObject({ label: 'TST01 · line DL1' });
	});

	it("matches no line whose classes can't be evaluated, and the record isn't unchecked for it", () => {
		const made = record([line('DL1', { classCriteria: classed('TSTLOST') })]);
		const sorted = fromRecords(flight(DIRECT), [made], classes, NAV_CRITERIA, { nav });
		expect(sorted).toEqual({ candidates: [], unchecked: [] });
		expect(found(made, 'TSTA TSTL TSTY')).toMatchObject({ label: 'TST01' });
	});

	it('keeps a line the altitude is outside of for the list of other routes, with both bands', () => {
		const made = record([line('DL1', { lowerAltitude: 25000, upperAltitude: 30000 })]);
		const [other] = adrCandidates(flight(DIRECT), [made], classes, { nav, anyAltitude: true });
		expect(other).toMatchObject({
			label: 'TST01 · line DL1',
			altitudes: { lower: 25000, upper: 30000 }
		});
	});

	it('asks for the kind of leg the line allows', () => {
		const allowed = (applicability: Line['applicability']) => [
			matches({ applicability }, DIRECT),
			matches({ applicability }, AIRWAY),
			matches({ applicability, ...north }, PROCEDURE)
		];
		expect(allowed('direct')).toEqual([true, false, false]);
		expect(allowed('adapted')).toEqual([false, true, true]);
		expect(allowed('direct-or-adapted')).toEqual([true, true, true]);
	});

	it("asks for a leg on one of a required list's routes, and not on a prohibited list's", () => {
		const list = (kind: 'required' | 'prohibited', id: string) => ({
			routeList: { kind, routes: [{ type: 'airway', id }] }
		});
		expect(matches(list('required', 'T99'), AIRWAY)).toBe(true);
		expect(matches(list('required', 'T88'), AIRWAY)).toBe(false);
		expect(matches(list('required', 'T99'), DIRECT)).toBe(false);
		expect(matches({ ...list('required', 'TSTP1'), ...north }, PROCEDURE)).toBe(true);
		expect(matches(list('prohibited', 'T99'), AIRWAY)).toBe(false);
		expect(matches(list('prohibited', 'T88'), AIRWAY)).toBe(true);
		expect(matches(list('prohibited', 'T99'), DIRECT)).toBe(true);
		expect(matches({ ...list('prohibited', 'T99'), ...north }, PROCEDURE)).toBe(true);
	});

	it('finds a bent line crossed on its second part, and skips one with a single point', () => {
		expect(matches({ points: [point(2, 0.5), point(1, 1.5), point(-1, 1.5)] })).toBe(true);
		expect(matches({ points: [point(0, 1.5)] })).toBe(false);
	});

	it("still tests a later crossing of a line whose first crossing doesn't count", () => {
		// Across the direct leg from the airport, then back across the airway.
		const twice = line('DL1', {
			applicability: 'adapted',
			points: [point(-1, 0.5), point(1, 0.5), point(1, 1.5), point(-1, 1.5)]
		});
		expect(found(record([twice]), AIRWAY)?.text).toBe('TSTH TSTL TSTB T99 TSTD TSTY');
	});

	it("takes the line crossed earliest, of a record's lines that match", () => {
		const made = record(
			[
				line('DL1'),
				line('DL2', { transitionFix: 'TSTM', points: [point(1, 0.5), point(-1, 0.5)] })
			],
			{ routeString: '..TSTH..', transitionFixes: [fix('TSTL', 'append'), fix('TSTM', 'append')] }
		);
		expect(found(made, DIRECT)).toEqual({
			label: 'TST01 · line DL2',
			// Crossed on the leg from the airport: the whole filed route follows the fix.
			text: 'TSTH TSTM TSTA TSTC TSTY',
			filed: false
		});
	});

	describe('beside a transition fix on the route', () => {
		const both = (prefersLine: boolean) =>
			record([line('DL1', { prefersLine, points: [point(1, 0.5), point(-1, 0.5)] })], {
				routeString: '..TSTH..',
				transitionFixes: [fix('TSTC', 'append'), fix('TSTL', 'append')]
			});

		it('takes the transition fix first', () => {
			expect(found(both(false), DIRECT)).toEqual({
				label: 'TST01',
				text: 'TSTH TSTC TSTY',
				filed: false
			});
		});

		it('takes a line that comes before the transition fixes', () => {
			expect(found(both(true), DIRECT)).toEqual({
				label: 'TST01 · line DL1',
				text: 'TSTH TSTL TSTA TSTC TSTY',
				filed: false
			});
		});

		it("is filed when the route already reads as the ADR does to the line's fix", () => {
			const own = record([line('DL1', { prefersLine: true, transitionFix: 'TSTC' })], {
				routeString: '..TSTA..TSTC..',
				transitionFixes: [fix('TSTC')]
			});
			expect(found(own, DIRECT)).toEqual({
				label: 'TST01 · line DL1',
				text: 'TSTA TSTC TSTY',
				filed: true
			});
		});
	});

	it('ranks a record the same however it matched', () => {
		const byLine = adrCandidates(flight(DIRECT), [record([line('DL1')])], classes, { nav });
		const byFix = adrCandidates(flight('TSTA TSTL TSTY'), [record([])], classes, { nav });
		expect(byLine[0].rank).toEqual(byFix[0].rank);
	});

	it('says on the settled route that it matched by a line, given or silent, and not by a fix', () => {
		const settled = (made: Adr, route: string) => {
			const filed = flight(route);
			const candidates = adrCandidates(filed, [made], classes, { nav });
			return settle(filed, candidates);
		};
		const lined = record([line('DL1')]);
		expect(settled(lined, DIRECT).route).toMatchObject({ id: 'TST01', byLine: true });
		expect(settled(lined, 'TSTA TSTL TSTY').route).not.toHaveProperty('byLine');

		const quiet = silent('TST00', '..TSTL..', {
			transitionFixes: [fix('TSTL')],
			crossingLines: [line('DL1')]
		});
		expect(settled(quiet, DIRECT).filed).toMatchObject({ id: 'TST00', byLine: true });
	});

	it('treats a silent record matched by a line as any silent one: accepted, never given', () => {
		const quiet = silent('TST00', '..TSTL010020..TSTL..', {
			transitionFixes: [fix('TSTL')],
			crossingLines: [line('DL1')]
		});
		const [made] = adrCandidates(flight(DIRECT), [quiet], classes, { nav });
		expect(made).toMatchObject({ assignable: false, hidesRest: true });
		expect(made.filedBy(path(DIRECT))).toBe(true);
	});

	it('matches no line without navigation data, or a position for the departure airport', () => {
		const made = record([line('DL1')]);
		const unplaced = navIndex({ ...data, airports: airports.slice(1) });
		expect(found(made, DIRECT, {})).toBeNull();
		expect(found(made, DIRECT, { nav: unplaced })).toBeNull();
		// A transition fix on the route is found as it was.
		expect(found(made, 'TSTA TSTL TSTY', { nav: unplaced })?.text).toBe('TSTH TSTL TSTY');
	});
});
