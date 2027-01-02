import { describe, expect, it } from 'vitest';
import type { SettledRoute, Settlement } from '../src/lib/routing/settle';
import { applyChoice, type OpenFlight } from '../src/lib/server/choices';

// Invented values throughout.
const route = (
	text: string,
	source: SettledRoute['source'] = 'adar',
	label: string | null = null
	// No center, as on a route read back from a saved choice.
): SettledRoute => ({ artcc: null, id: text, source, text, label });
const FILED = 'SMPFA SMPFB';
const cdr = route(FILED, 'cdr', 'SMPINDO1');
const best = route('SMPAA SMPAB');
const other = route('SMPAC');

const flagged = (issue: 'reroute' | 'coordinate'): Settlement => ({
	kind: 'issue',
	issue,
	filed: cdr,
	route: best,
	note: issue === 'reroute' ? 'An invented note.' : null
});
const fine = (
	reason: 'as-filed' | 'accepted' | 'no-route' = 'accepted',
	back: SettledRoute | null = best
): Settlement => ({ kind: 'valid', reason, filed: cdr, route: back });

/** An open row with this choice on it, made against the route above. */
const chose = (
	choiceKind: OpenFlight['choiceKind'],
	chosen: SettledRoute | null = null
): OpenFlight => ({
	id: 1,
	callsign: 'TST1',
	departure: 'KIND',
	arrival: 'KORD',
	listedAt: null,
	choiceKind,
	choiceRoute: chosen?.text ?? null,
	choiceSource: chosen?.source ?? null,
	choiceId: chosen?.id ?? null,
	choiceLabel: chosen?.label ?? null,
	choiceAgainst: FILED,
	choicePosition: 'IND_GND',
	choiceAt: new Date('2026-12-27T14:02:00Z')
});
const made = (kind: string) => ({ kind, position: 'IND_GND', at: '2026-12-27T14:02:00.000Z' });

const apply = (
	ruled: Settlement,
	row: OpenFlight | undefined,
	filed = FILED,
	isFiled: (route: SettledRoute) => boolean = () => false
) => applyChoice(ruled, row, filed, isFiled);

describe("a controller's choice", () => {
	it.each([
		['no row', undefined],
		['a row with none made', { ...chose(null), choiceAt: null }]
	])('changes nothing with %s', (_, row) => {
		expect(apply(flagged('reroute'), row)).toEqual({ settlement: flagged('reroute') });
	});

	it('makes a reroute kept as filed valid, and says who kept it', () => {
		expect(apply(flagged('reroute'), chose('kept-filed'))).toEqual({
			settlement: { kind: 'valid', reason: 'kept-filed', filed: cdr, route: best },
			choice: made('kept-filed')
		});
	});

	it('makes a coordinated CDR valid', () => {
		expect(apply(flagged('coordinate'), chose('coordinated'))).toEqual({
			settlement: { kind: 'valid', reason: 'cdr-coordinated', filed: cdr, route: best },
			choice: made('coordinated')
		});
	});

	it('returns a valid CDR to a reroute to the route that applies', () => {
		expect(apply(fine(), chose('returned', best))).toEqual({
			settlement: { kind: 'issue', issue: 'reroute', filed: cdr, route: best, note: null },
			choice: made('returned')
		});
	});

	it.each([
		['kept-filed on a coordination', flagged('coordinate'), 'kept-filed'],
		['coordinated on a reroute', flagged('reroute'), 'coordinated'],
		['returned on a flagged flight', flagged('reroute'), 'returned'],
		['kept-filed on a valid flight', fine(), 'kept-filed'],
		['coordinated on a valid flight', fine(), 'coordinated'],
		['returned on a flight that is not on a CDR', fine('as-filed'), 'returned'],
		['returned with no route to go back to', fine('accepted', null), 'returned'],
		['returned to the route already filed', fine('accepted', route(FILED)), 'returned']
	] as const)('ignores %s', (_, ruled, kind) => {
		expect(apply(ruled, chose(kind))).toEqual({ settlement: ruled });
	});

	it.each(['kept-filed', 'coordinated', 'returned', 'assigned'] as const)(
		'ignores %s once another route is filed',
		(kind) => {
			const ruled = { 'kept-filed': flagged('reroute'), coordinated: flagged('coordinate') };
			const settlement = kind in ruled ? ruled[kind as keyof typeof ruled] : fine();
			expect(apply(settlement, chose(kind, other), 'SMPFC')).toEqual({ settlement });
		}
	);

	describe('another route assigned', () => {
		it.each([
			['a reroute', flagged('reroute'), 'An invented note.'],
			['a coordination', flagged('coordinate'), null],
			['a valid flight', fine('as-filed'), null],
			['a flight no route fits', fine('no-route', null), null]
		])('is the one to give on %s', (_, ruled, note) => {
			expect(apply(ruled, chose('assigned', other))).toEqual({
				settlement: { kind: 'issue', issue: 'reroute', filed: cdr, route: other, note },
				choice: made('assigned')
			});
		});

		it('is valid once filed, whatever the rules make of it', () => {
			for (const ruled of [flagged('reroute'), flagged('coordinate'), fine()]) {
				const isFiled = (asked: SettledRoute) => asked.text === other.text;
				expect(apply(ruled, chose('assigned', other), 'SMPAC DCT', isFiled)).toEqual({
					settlement: { kind: 'valid', reason: 'assigned', filed: other, route: best },
					choice: made('assigned')
				});
			}
		});
	});
});
