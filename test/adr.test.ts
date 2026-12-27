import { describe, expect, it } from 'vitest';
import { adrCandidates } from '../src/lib/routing/adr';
import type { Candidate } from '../src/lib/routing/candidate';
import { cdrCandidates } from '../src/lib/routing/cdr';
import { toFlight, type VatsimFlightPlan } from '../src/lib/routing/flight';
import { navIndex } from '../src/lib/routing/path';
import { DEFAULT_NAV_CRITERIA } from '../src/lib/routing/pbn';
import { routeTokens } from '../src/lib/routing/route-text';
import { settle } from '../src/lib/routing/settle';
import type { Adr, AircraftClass, Cdr } from '../src/lib/routing/types';

// All invented: fixes start TST, procedures end in a digit, ADR ids and class codes are made up.
const fix = (name: string, kind: Adr['transitionFixes'][number]['kind'] = 'explicit') => ({
	fix: name,
	kind,
	index: null,
	procedure: null
});

function adr(id: string, extra: Partial<Adr> = {}): Adr {
	return {
		id,
		airports: ['KIND'],
		lowerAltitude: 11000,
		upperAltitude: 99900,
		aircraftClasses: [],
		navRequirements: [],
		order: 10,
		autoRouteLimit: null,
		routeString: '..TSTA..TSTB..',
		silentRouteString: null,
		clearanceText: null,
		procedure: null,
		contentCriteria: [],
		transitionFixes: [fix('TSTB')],
		crossingLines: [],
		...extra
	};
}

const silent = (id: string, silentRouteString: string, extra: Partial<Adr> = {}) =>
	adr(id, { routeString: null, silentRouteString, ...extra });

const rnav = (priority: number | null) => ({
	navRequirements: [{ criteria: 'rnav-departure', priority }]
});

function flight(route = 'TSTX TSTB TSTY', extra: Partial<VatsimFlightPlan> = {}) {
	const made = toFlight('TST1', {
		flight_rules: 'I',
		aircraft: 'B738/M-SDGIRW/LB1',
		aircraft_faa: 'B738/L',
		aircraft_short: 'B738',
		departure: 'KIND',
		arrival: 'KMEM',
		altitude: '24000',
		route,
		remarks: 'PBN/D1 /V/',
		...extra
	});
	if (!('flight' in made)) throw new Error(made.problem);
	return made.flight;
}

const classes: AircraftClass[] = [
	{ code: 'TSTJET', label: '', types: ['B738'], carriers: [] },
	{ code: 'TSTPROP', label: '', types: ['C172'], carriers: [] }
];

const path = (route: string) => routeTokens(route, 'KIND', 'KMEM');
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
		expect(fits({ airports: ['KCMH', 'KIND'] })).toBe(true);
		expect(fits({ airports: ['KCMH', 'KIND'] }, { arrival: 'KSEA' })).toBe(true);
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
		expect(fits({ aircraftClasses: ['TSTPROP', 'TSTJET'] })).toBe(true);
		expect(fits({ aircraftClasses: ['TSTPROP'] })).toBe(false);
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
		expect(given(adr('TST01'), 'KIND DCT TSTA TSTB/N0450F350 TSTY KMEM').filed).toBe(true);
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
			requirements: ['rnav-departure'],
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
		const pointToPoint = { navRequirements: [{ criteria: 'point-to-point', priority: 1 }] };
		expect(
			ranked([
				adr('TST03', { order: 1 }),
				adr('TST02', { order: 2, ...pointToPoint }),
				adr('TST01', { order: 9, ...rnav(100) })
			])
		).toEqual(['TST01', 'TST02', 'TST03']);
	});

	it('goes by the lowest of several priorities', () => {
		const both = adr('TST09', {
			navRequirements: [
				{ criteria: 'rnav-departure', priority: 100 },
				{ criteria: 'point-to-point', priority: 1 }
			]
		});
		expect(ranked([adr('TST01', rnav(50)), both])).toEqual(['TST09', 'TST01']);
	});
});

describe('settling a flight with ADRs', () => {
	const outcome = (adrs: Adr[], route?: string, extra: Partial<VatsimFlightPlan> = {}) => {
		const f = flight(route, extra);
		return settle(f, adrCandidates(f, adrs, classes), DEFAULT_NAV_CRITERIA);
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
		expect(outcome([adr('TST02'), first])).toEqual({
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
			expect(outcome([needy, adr('TST02')], undefined, ruledOut)).toEqual({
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
			expect(outcome([needy], undefined, ruledOut)).toEqual({
				kind: 'valid',
				reason: 'no-route',
				filed: null,
				route: null
			});
		});
	});

	it("takes a silent record over a filed CDR the plan can't fly", () => {
		const f = flight(undefined, ruledOut);
		const coded: Cdr = {
			code: 'TSTCODE1',
			departure: 'KIND',
			arrival: 'KMEM',
			departureFix: 'TSTX',
			routeString: 'KIND TSTX TSTB TSTY KMEM',
			coordinationRequired: false,
			navEquipment: 2
		};
		const candidates = [
			...cdrCandidates(f, [coded]),
			...adrCandidates(f, [silent('TST00', '..TSTB010020..TSTB..')], classes)
		];
		expect(settle(f, candidates, DEFAULT_NAV_CRITERIA)).toMatchObject({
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
	const ref = (name: string) => ({ fix: name, region: 'X1' });
	const nav = navIndex({
		fixes: ['TSTA', 'TSTB', 'TSTC', 'TSTD', 'TSTE', 'TSTF', 'TSTG'].map((name) => ({
			...ref(name),
			kind: 'WAYPOINT',
			latitude: 0,
			longitude: 0,
			inArea: true
		})),
		airports: [],
		airways: [{ id: 'T99', fixes: ['TSTA', 'TSTB', 'TSTC', 'TSTD'].map(ref) }],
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
