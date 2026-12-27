import { describe, expect, it } from 'vitest';
import { lineCrossing } from '../src/lib/routing/crossing';
import { drawLegs, drawRoute, navIndex, type Fix } from '../src/lib/routing/path';
import { routeTokens } from '../src/lib/routing/route-text';

// Invented fixes, airways, procedures and positions.
const at = (fix: string, latitude: number, longitude: number, region = 'X1'): Fix => ({
	fix,
	region,
	kind: 'WAYPOINT',
	latitude,
	longitude,
	inArea: true
});
const ref = (fix: string, region = 'X1') => ({ fix, region });

const index = navIndex({
	fixes: [
		at('SMPAA', 38, -86),
		at('SMPAB', 38, -85),
		at('SMPAC', 38, -84),
		at('SMPAD', 38, -83),
		at('SMPDA', 39, -86),
		at('SMPDB', 39, -85),
		at('SMPDC', 40, -85),
		// The same name far away, in another region.
		at('SMPAD', 10, -40, 'X9')
	],
	airports: [
		{ code: 'KSMC', name: 'Sample City', latitude: 37, longitude: -87 },
		{ code: 'SM1', name: null, latitude: 41, longitude: -82 }
	],
	airways: [{ id: 'V999', fixes: [ref('SMPAA'), ref('SMPAB'), ref('SMPAC'), ref('SMPAD')] }],
	procedures: [
		{
			id: 'SMPDP1',
			rnav: true,
			commonRoute: [ref('SMPDA'), ref('SMPDB')],
			airports: [],
			transitions: [{ id: 'SMPDC', fixes: [ref('SMPDB'), ref('SMPDC')] }]
		}
	]
});

/** Each leg as `[from, to, what it is on, the token it ends at]`. */
const legs = (text: string, departure = 'KSMC', arrival = 'SM1') =>
	drawLegs(routeTokens(text, departure, arrival), departure, arrival, index).map(
		({ from, to, on, at }) => [from.name, to.name, on.kind === 'direct' ? 'direct' : on.id, at]
	);

describe('a route as legs', () => {
	it('says what each leg is on: a procedure, an airway or neither', () => {
		expect(legs('SMPDP1 SMPDC SMPAA V999 SMPAC SMPAD')).toEqual([
			// From the airport on the procedure, whose runway part isn't drawn.
			['KSMC', 'SMPDA', 'SMPDP1', 0],
			['SMPDA', 'SMPDB', 'SMPDP1', 0],
			['SMPDB', 'SMPDC', 'SMPDP1', 0],
			['SMPDC', 'SMPAA', 'direct', 2],
			['SMPAA', 'SMPAB', 'V999', 3],
			// The airway's last leg, to the fix it is left at.
			['SMPAB', 'SMPAC', 'V999', 4],
			['SMPAC', 'SMPAD', 'direct', 5],
			['SMPAD', 'SM1', 'direct', 6]
		]);
	});

	it('starts direct when the route starts with a fix', () => {
		expect(legs('SMPAA SMPAC', 'KSMC', 'KSMB')).toEqual([
			['KSMC', 'SMPAA', 'direct', 0],
			['SMPAA', 'SMPAC', 'direct', 1]
		]);
	});

	it("stops at the first name it can't place, the arrival's leg with it", () => {
		expect(legs('SMPAA SMPZZ SMPAC')).toEqual([['KSMC', 'SMPAA', 'direct', 0]]);
		expect(legs('SMPDA V999 SMPAC')).toEqual([['KSMC', 'SMPDA', 'direct', 0]]);
	});

	it('tests a crossing line on the first leg, and none past a second name it lacks', () => {
		const flown = drawLegs(['SMPAA', 'SMPZZ', 'SMPAC'], 'KSMC', 'SM1', index);
		/** A line north to south at this longitude. */
		const line = (longitude: number) => ({
			id: 'DL900',
			transitionFix: 'SMPHB',
			distance: 500,
			lowerAltitude: 0,
			upperAltitude: 99900,
			airports: ['KSMC'],
			aircraftClasses: [],
			applicability: 'direct-or-adapted' as const,
			prefersLine: false,
			routeList: null,
			points: [
				{ latitude: 39, longitude },
				{ latitude: 36, longitude }
			]
		});
		// The first leg runs from -87 to -86; SMPAA to SMPAC would run on to -84.
		expect(lineCrossing(flown, line(-86.5))).not.toBeNull();
		expect(lineCrossing(flown, line(-85))).toBeNull();
	});

	it('gives none without a position for the departure airport', () => {
		expect(legs('SMPAA SMPAC', 'KSMA')).toEqual([]);
	});
});

const names = (text: string) =>
	drawRoute(text, 'KSMA', 'KSMB', index).points.map(({ name }) => name);

describe('a route as points', () => {
	it('places the fixes a route names, in order, without the airports', () => {
		expect(drawRoute('KSMA SMPAA DCT SMPAC KSMB', 'KSMA', 'KSMB', index)).toEqual({
			points: [
				{ name: 'SMPAA', latitude: 38, longitude: -86 },
				{ name: 'SMPAC', latitude: 38, longitude: -84 }
			],
			missed: []
		});
	});

	it('fills in an airway between the fixes either side of it, in either direction', () => {
		expect(names('SMPAA V999 SMPAD')).toEqual(['SMPAA', 'SMPAB', 'SMPAC', 'SMPAD']);
		expect(names('SMPAC V999 SMPAA')).toEqual(['SMPAC', 'SMPAB', 'SMPAA']);
	});

	it("names an airway it can't join as not drawn, and goes on", () => {
		expect(drawRoute('SMPDA V999 SMPAC', 'KSMA', 'KSMB', index)).toMatchObject({
			points: [{ name: 'SMPDA' }, { name: 'SMPAC' }],
			missed: ['V999']
		});
	});

	it("gives a departure procedure's common route, then the transition named next", () => {
		expect(names('SMPDP1 SMPAB')).toEqual(['SMPDA', 'SMPDB', 'SMPAB']);
		expect(names('SMPDP1.SMPDC SMPAB')).toEqual(['SMPDA', 'SMPDB', 'SMPDC', 'SMPAB']);
	});

	it('takes the nearest of the fixes that share a name', () => {
		const drawn = drawRoute('SMPAC SMPAD', 'KSMA', 'KSMB', index);
		expect(drawn.points.at(-1)).toEqual({ name: 'SMPAD', latitude: 38, longitude: -83 });
	});

	it("names what isn't in the data as not drawn", () => {
		expect(drawRoute('SMPAA SMPZZ SMPST4', 'KSMA', 'KSMB', index)).toMatchObject({
			points: [{ name: 'SMPAA' }],
			missed: ['SMPZZ', 'SMPST4']
		});
	});

	it('starts at the departure airport and ends at the arrival, when it holds them', () => {
		expect(drawRoute('KSMC SMPAA DCT SMPAC SM1', 'KSMC', 'SM1', index)).toEqual({
			points: [
				{ name: 'KSMC', latitude: 37, longitude: -87 },
				{ name: 'SMPAA', latitude: 38, longitude: -86 },
				{ name: 'SMPAC', latitude: 38, longitude: -84 },
				{ name: 'SM1', latitude: 41, longitude: -82 }
			],
			missed: []
		});
	});

	it('takes the first fix nearest the departure airport, of those that share a name', () => {
		const shared = navIndex({
			fixes: [at('SMPAD', 38, -83), at('SMPAD', 10, -40, 'X9')],
			airports: [{ code: 'KSMD', name: null, latitude: 11, longitude: -41 }],
			airways: [],
			procedures: []
		});
		expect(drawRoute('SMPAD', 'KSMD', 'KSMB', shared).points.at(-1)).toEqual({
			name: 'SMPAD',
			latitude: 10,
			longitude: -40
		});
	});

	describe('a name held by a near fix and a far one', () => {
		// The far one first, as if nothing but where the route has been could pick the near one.
		const shared = navIndex({
			fixes: [
				{ ...at('SMPEA', 45, -100, 'X9'), inArea: false },
				at('SMPEA', 38, -85),
				at('SMPEB', 38, -86),
				{ ...at('SMPEC', 45, -99, 'X9'), inArea: false }
			],
			airports: [{ code: 'KSMC', name: null, latitude: 37, longitude: -87 }],
			airways: [],
			procedures: []
		});
		const last = (text: string, departure: string) =>
			drawRoute(text, departure, 'KSMB', shared).points.at(-1);
		const near = { name: 'SMPEA', latitude: 38, longitude: -85 };

		it('gives the near one after the departure airport', () => {
			expect(last('SMPEA', 'KSMC')).toEqual(near);
		});

		it('gives the near one after a near fix', () => {
			expect(last('SMPEB SMPEA', 'KSMA')).toEqual(near);
		});

		it('gives the far one when the point before it is far', () => {
			expect(last('SMPEC SMPEA', 'KSMC')).toEqual({
				name: 'SMPEA',
				latitude: 45,
				longitude: -100
			});
		});
	});

	it("leaves out an airport it doesn't hold, without naming it as not drawn", () => {
		expect(drawRoute('SMPAA SMPAC', 'KSMC', 'KSMB', index)).toEqual({
			points: [
				{ name: 'KSMC', latitude: 37, longitude: -87 },
				{ name: 'SMPAA', latitude: 38, longitude: -86 },
				{ name: 'SMPAC', latitude: 38, longitude: -84 }
			],
			missed: []
		});
	});
});
