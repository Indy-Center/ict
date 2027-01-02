import { describe, expect, it } from 'vitest';
import { byFacilityAndId, criteriaFor, judgeClasses } from '../src/lib/routing/applies';
import type { AircraftClassV2, ClassCriterion } from '../src/lib/routing/types';

// All invented: the facilities are ZYY and ZXX, and every class and criteria id starts SMP.

/** A class of ZYY's that is defined and has no filter until it is given one. */
const aClass = (id: string, extra: Partial<AircraftClassV2> = {}): AircraftClassV2 => ({
	facility: 'ZYY',
	id,
	label: '',
	defined: true,
	aircraftTypes: null,
	carrierIds: null,
	engineTypes: null,
	performance: null,
	...extra
});

const climb: AircraftClassV2['performance'] = {
	climbDescentIndicator: 'CLIMB',
	referenceAltitude: 110,
	minAltitudeRate: 1700,
	maxAltitudeRate: null,
	minSpeedTas: null,
	maxSpeedTas: null
};

const classes = byFacilityAndId([
	aClass('SMPJET', { aircraftTypes: ['B738', 'E75L'] }),
	aClass('SMPPROP', { aircraftTypes: ['C172'] }),
	aClass('SMPBIG', { aircraftTypes: ['B738', 'B77W'] }),
	aClass('SMPLINE', { carrierIds: ['TST'] }),
	// One id under two facilities.
	aClass('SMPBOTH', { aircraftTypes: ['B738'] }),
	aClass('SMPBOTH', { facility: 'ZXX', aircraftTypes: ['C172'] }),
	aClass('SMPOLD', { facility: null, aircraftTypes: ['B738'] }),
	aClass('SMPLOST', { defined: false }),
	aClass('SMPNONE'),
	aClass('SMPENG', { engineTypes: ['J'] }),
	aClass('SMPPERF', { performance: climb }),
	aClass('SMPTYPEENG', { aircraftTypes: ['B738'], engineTypes: ['T'] }),
	aClass('SMPTYPEPERF', { aircraftTypes: ['B738'], performance: climb }),
	aClass('SMPTYPELINE', { aircraftTypes: ['B738'], carrierIds: ['TST'] }),
	aClass('SMPENGLINE', { engineTypes: ['J'], carrierIds: ['TST'] }),
	aClass('SMPPERFLINE', { performance: climb, carrierIds: ['TST'] })
]);

const included = (id: string, facility: string | null = 'ZYY'): ClassCriterion => ({
	facility,
	id,
	isExcluded: false
});
const excluded = (id: string, facility: string | null = 'ZYY'): ClassCriterion => ({
	facility,
	id,
	isExcluded: true
});

/** A flight of airline TST's in a B738, which is in SMPJET, SMPBIG and SMPLINE. */
const b738 = { aircraftType: 'B738', airline: 'TST' };
const c172 = { aircraftType: 'C172', airline: null };

const verdict = (list: ClassCriterion[], flight: typeof b738 | typeof c172 = b738) =>
	judgeClasses(list, flight, classes);

const FOR = { state: 'for', reason: null };
const NOT_FOR = { state: 'not-for', reason: null };
const unknown = (reason: string) => ({ state: 'unknown', reason });

describe("a class list's verdict", () => {
	it('is for every flight when the list is empty', () => {
		expect(verdict([])).toEqual(FOR);
		expect(verdict([], c172)).toEqual(FOR);
	});

	it('is for a flight in any included class, by type or by airline, and for no other', () => {
		expect(verdict([included('SMPPROP'), included('SMPJET')])).toEqual(FOR);
		expect(verdict([included('SMPPROP'), included('SMPJET')], c172)).toEqual(FOR);
		expect(verdict([included('SMPPROP')])).toEqual(NOT_FOR);
		expect(verdict([included('SMPLINE')])).toEqual(FOR);
		expect(verdict([included('SMPLINE')], { ...b738, airline: 'TSU' })).toEqual(NOT_FOR);
	});

	it('is for every flight but those in an excluded class when none is included', () => {
		expect(verdict([excluded('SMPJET')])).toEqual(NOT_FOR);
		expect(verdict([excluded('SMPJET')], c172)).toEqual(FOR);
		expect(verdict([excluded('SMPLINE')])).toEqual(NOT_FOR);
		expect(verdict([excluded('SMPLINE')], { ...b738, airline: 'TSU' })).toEqual(FOR);
	});

	it('is not for a flight in an included and an excluded class, whichever is first', () => {
		expect(verdict([included('SMPJET'), excluded('SMPBIG')])).toEqual(NOT_FOR);
		expect(verdict([excluded('SMPBIG'), included('SMPJET')])).toEqual(NOT_FOR);
		expect(
			verdict([included('SMPJET'), excluded('SMPBIG')], { ...b738, aircraftType: 'E75L' })
		).toEqual(FOR);
	});

	it('takes a flight with no airline, as when asked by type alone, to be in no carrier class', () => {
		const byType = { aircraftType: 'B738', airline: null };
		expect(verdict([included('SMPLINE')], byType)).toEqual(NOT_FOR);
		expect(verdict([excluded('SMPLINE')], byType)).toEqual(FOR);
		expect(verdict([included('SMPJET')], byType)).toEqual(FOR);
	});

	it('finds each of two classes with one id by its own facility', () => {
		expect(verdict([included('SMPBOTH')])).toEqual(FOR);
		expect(verdict([included('SMPBOTH', 'ZXX')])).toEqual(NOT_FOR);
		expect(verdict([included('SMPBOTH', 'ZXX')], c172)).toEqual(FOR);
	});

	it('finds a class with no facility only where the list gives none either', () => {
		expect(verdict([included('SMPOLD', null)])).toEqual(FOR);
		expect(verdict([included('SMPOLD')])).toEqual(unknown("class ZYY SMPOLD isn't defined"));
		expect(verdict([included('SMPJET', null)])).toEqual(unknown("class SMPJET isn't defined"));
	});
});

describe("a class that can't be evaluated", () => {
	it.each([
		['is not defined', 'SMPLOST', "class ZYY SMPLOST isn't defined"],
		['is not in the read', 'SMPGONE', "class ZYY SMPGONE isn't defined"],
		['has no filter', 'SMPNONE', 'class ZYY SMPNONE has no filter'],
		['has an engine filter', 'SMPENG', 'class ZYY SMPENG has an engine filter'],
		['has a performance filter', 'SMPPERF', 'class ZYY SMPPERF has a performance filter']
	])('leaves the list without a verdict when it %s', (_, id, reason) => {
		expect(verdict([included(id)])).toEqual(unknown(reason));
		expect(verdict([excluded(id)])).toEqual(unknown(reason));
	});

	it.each([
		['an engine', 'SMPTYPEENG'],
		['a performance', 'SMPTYPEPERF']
	])('takes a flight whose type is listed beside %s filter, and no other', (filter, id) => {
		expect(verdict([included(id)])).toEqual(FOR);
		expect(verdict([excluded(id)])).toEqual(NOT_FOR);
		const reason = `class ZYY ${id} has ${filter} filter`;
		expect(verdict([included(id)], c172)).toEqual(unknown(reason));
		expect(verdict([excluded(id)], c172)).toEqual(unknown(reason));
	});

	it.each(['SMPTYPELINE', 'SMPENGLINE', 'SMPPERFLINE'])(
		'says nothing of any flight when it has carriers and another filter (%s)',
		(id) => {
			const reason = unknown(`class ZYY ${id} has a carrier filter beside another`);
			expect(verdict([included(id)])).toEqual(reason);
			expect(verdict([included(id)], c172)).toEqual(reason);
			expect(verdict([excluded(id)])).toEqual(reason);
		}
	);

	it('matters not when it is included beside one the flight is in', () => {
		expect(verdict([included('SMPLOST'), included('SMPJET')])).toEqual(FOR);
		expect(verdict([included('SMPLOST'), included('SMPPROP')])).toEqual(
			unknown("class ZYY SMPLOST isn't defined")
		);
	});

	it('leaves no verdict when it is excluded, whatever is included', () => {
		const reason = unknown("class ZYY SMPLOST isn't defined");
		expect(verdict([included('SMPJET'), excluded('SMPLOST')])).toEqual(reason);
		expect(verdict([included('SMPPROP'), excluded('SMPLOST')])).toEqual(reason);
		// The excluded class is the reason given, not an included one that is listed first.
		expect(verdict([included('SMPNONE'), excluded('SMPLOST')])).toEqual(reason);
	});

	it('matters not, excluded or included, when the flight is in another excluded class', () => {
		expect(verdict([excluded('SMPLOST'), excluded('SMPJET')])).toEqual(NOT_FOR);
		expect(verdict([included('SMPLOST'), excluded('SMPJET')])).toEqual(NOT_FOR);
	});
});

describe('the criteria a record names', () => {
	const ours = { facility: 'ZYY', id: 'SMP NAV', defined: true, level: 1 };
	const theirs = { facility: 'ZXX', id: 'SMP NAV', defined: true, level: 2 };
	const lost = { facility: 'ZYY', id: 'SMPLOST', defined: false, level: 0 };
	const criteria = byFacilityAndId([ours, theirs, lost]);
	const named = (facility: string, id: string) => ({ facility, id, routePriority: null });

	it('are each found by facility and id, in the order named', () => {
		expect(criteriaFor([named('ZXX', 'SMP NAV'), named('ZYY', 'SMP NAV')], criteria)).toEqual({
			criteria: [theirs, ours],
			reason: null
		});
	});

	it('are none for a record that names none', () => {
		expect(criteriaFor([], criteria)).toEqual({ criteria: [], reason: null });
	});

	it.each([
		['is not defined', 'SMPLOST'],
		['is not in the read', 'SMPGONE']
	])("can't be evaluated when one %s", (_, id) => {
		expect(criteriaFor([named('ZYY', 'SMP NAV'), named('ZYY', id)], criteria)).toEqual({
			criteria: null,
			reason: `criteria ZYY ${id} isn't defined`
		});
	});
});
