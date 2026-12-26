import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	applyOverrides,
	flightKey,
	pruneOverrides,
	savedOverrides,
	saveOverrides
} from '../src/lib/routing/overrides';
import type { ValidFlight, WatchedFlight } from '../src/lib/server/watch';

// Invented values throughout.
const route = (text: string, source: 'adar' | 'cdr' = 'adar', label: string | null = null) => ({
	id: text,
	source,
	text,
	label
});
const base = {
	departure: 'KIND',
	arrival: 'KORD',
	aircraftType: 'B738',
	altitude: 36000,
	filedRoute: 'SMPFA SMPFB',
	status: 'ground' as const,
	navBasis: {
		departure: 'shown' as const,
		arrival: 'shown' as const,
		pointToPoint: 'shown' as const
	},
	others: [],
	adrTried: false
};
const cdr = route('SMPFA SMPFB', 'cdr', 'SMPINDO1');
const best = route('SMPAA SMPAB');

const flagged = (callsign: string, issue: 'reroute' | 'coordinate'): WatchedFlight => ({
	...base,
	callsign,
	settlement: {
		kind: 'issue',
		issue,
		filed: cdr,
		route: best,
		askRoute: null,
		note: issue === 'reroute' ? 'An invented note.' : null
	}
});
const fine = (
	callsign: string,
	reason: 'as-filed' | 'accepted' = 'accepted',
	back: ReturnType<typeof route> | null = best
): ValidFlight => ({
	...base,
	callsign,
	settlement: { kind: 'valid', reason, filed: cdr, route: back }
});

const lists = () => ({
	flights: [flagged('TST2', 'reroute'), flagged('TST4', 'coordinate')],
	valid: [fine('TST1'), fine('TST3')]
});
const chose = (callsign: string, choice: 'kept-filed' | 'coordinated' | 'returned') => ({
	[flightKey({ ...base, callsign })]: choice
});
const callsigns = (list: { callsign: string }[]) => list.map((f) => f.callsign);

afterEach(() => vi.unstubAllGlobals());

describe('flightKey', () => {
	it('is the callsign, departure, arrival and filed route', () => {
		expect(flightKey({ ...base, callsign: 'TST1' })).toBe('TST1|KIND|KORD|SMPFA SMPFB');
	});
});

describe('applyOverrides', () => {
	it('changes nothing with no choices', () => {
		expect(applyOverrides(lists(), {})).toEqual(lists());
	});

	it('moves a reroute kept as filed to the valid list, in callsign order', () => {
		const made = applyOverrides(lists(), chose('TST2', 'kept-filed'));
		expect(callsigns(made.flights)).toEqual(['TST4']);
		expect(callsigns(made.valid)).toEqual(['TST1', 'TST2', 'TST3']);
		expect(made.valid[1].settlement).toEqual({
			kind: 'valid',
			reason: 'kept-filed',
			filed: cdr,
			route: best
		});
	});

	it('moves a coordinated CDR to the valid list', () => {
		const made = applyOverrides(lists(), chose('TST4', 'coordinated'));
		expect(callsigns(made.flights)).toEqual(['TST2']);
		expect(callsigns(made.valid)).toEqual(['TST1', 'TST3', 'TST4']);
		expect(made.valid[2].settlement.reason).toBe('cdr-coordinated');
	});

	it('returns a valid CDR to a reroute to the route on its settlement', () => {
		const made = applyOverrides(lists(), chose('TST3', 'returned'));
		expect(callsigns(made.valid)).toEqual(['TST1']);
		expect(callsigns(made.flights)).toEqual(['TST2', 'TST3', 'TST4']);
		expect(made.flights[1]).toMatchObject({
			returned: true,
			settlement: {
				kind: 'issue',
				issue: 'reroute',
				filed: cdr,
				route: best,
				askRoute: null,
				note: null
			}
		});
	});

	it.each([
		['kept-filed on a coordination', 'TST4', 'kept-filed'],
		['coordinated on a reroute', 'TST2', 'coordinated'],
		['returned on a flagged flight', 'TST2', 'returned'],
		['kept-filed on a valid flight', 'TST1', 'kept-filed'],
		['coordinated on a valid flight', 'TST1', 'coordinated']
	] as const)('ignores %s', (_, callsign, choice) => {
		expect(applyOverrides(lists(), chose(callsign, choice))).toEqual(lists());
	});

	it.each([
		['is not on a CDR', fine('TST1', 'as-filed')],
		['has no route to go back to', fine('TST1', 'accepted', null)],
		['filed the route it would go back to', fine('TST1', 'accepted', route('SMPFA SMPFB'))]
	])("won't return a flight that %s", (_, flight) => {
		const watch = { flights: [], valid: [flight] };
		expect(applyOverrides(watch, chose('TST1', 'returned'))).toEqual(watch);
	});

	it('does nothing once the route is refiled', () => {
		const watch = lists();
		watch.flights[0] = { ...watch.flights[0], filedRoute: 'SMPFC' };
		const made = applyOverrides(watch, chose('TST2', 'kept-filed'));
		expect(made).toEqual(watch);
	});

	it('never changes the total across the two lists', () => {
		const made = applyOverrides(lists(), {
			...chose('TST2', 'kept-filed'),
			...chose('TST3', 'returned'),
			...chose('TST4', 'coordinated')
		});
		expect(made.flights.length + made.valid.length).toBe(4);
	});
});

describe('the saved choices', () => {
	const stub = (saved: string | null = null) => {
		const kept = new Map(saved === null ? [] : [['ict:route:overrides', saved]]);
		vi.stubGlobal('sessionStorage', {
			getItem: (key: string) => kept.get(key) ?? null,
			setItem: (key: string, value: string) => kept.set(key, value)
		});
		return kept;
	};

	it('round-trips through sessionStorage', () => {
		const kept = stub();
		const choices = { ...chose('TST2', 'kept-filed'), ...chose('TST3', 'returned') };
		saveOverrides(choices);
		expect([...kept.keys()]).toEqual(['ict:route:overrides']);
		expect(savedOverrides()).toEqual(choices);
	});

	it.each([null, '{not json', '"text"', '["kept-filed"]', 'null'])('reads %s as none', (saved) => {
		stub(saved);
		expect(savedOverrides()).toEqual({});
	});

	it('leaves out a value it does not know', () => {
		stub('{"a":"kept-filed","b":"binned","c":4}');
		expect(savedOverrides()).toEqual({ a: 'kept-filed' });
	});

	it('drops the entries for flights in neither list', () => {
		const choices = {
			...chose('TST2', 'kept-filed'),
			...chose('TST1', 'returned'),
			...chose('TST9', 'kept-filed')
		};
		expect(pruneOverrides(choices, lists())).toEqual({
			...chose('TST2', 'kept-filed'),
			...chose('TST1', 'returned')
		});
	});
});
