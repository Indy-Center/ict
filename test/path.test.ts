import { describe, expect, it } from 'vitest';
import { lineCrossing } from '../src/lib/routing/crossing';
import {
	drawLegs,
	drawRoute,
	mapRoute,
	navIndex,
	type Fix,
	type NavData
} from '../src/lib/routing/path';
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

describe('arrivals, and procedures with no fixes, on the map', () => {
	const data: NavData = {
		fixes: [
			at('SMPAA', 38, -87),
			at('SMPTA', 38, -86),
			at('SMPTB', 38.5, -86),
			at('SMPCA', 38, -85),
			at('SMPCB', 38, -84),
			at('SMPXX', 38, -83),
			// The same name far away, listed first where nothing but distance could tell them apart.
			at('SMPVP', 10, -40, 'X9'),
			at('SMPVP', 38, -86.5),
			at('SMPVA', 37.5, -84)
		],
		airports: [
			{ code: 'KSMC', name: null, latitude: 37, longitude: -88 },
			{ code: 'KSMD', name: null, latitude: 38, longitude: -82 }
		],
		airways: [],
		procedures: [
			{ id: 'SMPVP3', rnav: false, commonRoute: [], airports: [], transitions: [] },
			{ id: 'SMPNF3', rnav: false, commonRoute: [], airports: [], transitions: [] },
			{
				id: 'SMPDP1',
				rnav: true,
				commonRoute: [ref('SMPAA'), ref('SMPTA')],
				airports: [],
				transitions: []
			}
		]
	};
	const arrivals: NavData['arrivals'] = [
		{
			id: 'SMPAR1',
			rnav: true,
			airports: ['KSMD'],
			commonRoute: [ref('SMPCA'), ref('SMPCB')],
			transitions: [
				{ id: 'SMPTA', fixes: [ref('SMPTA'), ref('SMPCA')] },
				// Its id isn't its first fix's name.
				{ id: 'SMPTZ', fixes: [ref('SMPTB'), ref('SMPCA')] }
			]
		},
		{
			// Two transitions with one id.
			id: 'SMPAR2',
			rnav: true,
			airports: ['KSMD'],
			commonRoute: [ref('SMPCB')],
			transitions: [
				{ id: 'SMPTA', fixes: [ref('SMPTB'), ref('SMPCB')] },
				{ id: 'SMPTA', fixes: [ref('SMPTA'), ref('SMPCA'), ref('SMPCB')] },
				{ id: 'SMPTZ', fixes: [ref('SMPTB'), ref('SMPCB')] },
				{ id: 'SMPTZ', fixes: [ref('SMPCA'), ref('SMPCB')] }
			]
		},
		{ id: 'SMPVA3', rnav: false, airports: ['KSMD'], commonRoute: [], transitions: [] },
		{ id: 'SMPNF4', rnav: false, airports: ['KSMD'], commonRoute: [], transitions: [] }
	];
	const held = navIndex({ ...data, arrivals });
	/** The points past the departure airport; one with a dashed leg into it is marked `~`. */
	const drawn = (text: string, arrival = 'KSMD', nav = held) => {
		const { points, missed } = mapRoute(text, 'KSMC', arrival, nav);
		expect(points[0]).toMatchObject({ name: 'KSMC', dashed: false });
		return [
			points
				.slice(1)
				.map(({ name, dashed }) => (dashed ? `~${name}` : name))
				.join(' '),
			missed
		];
	};

	it("draws an arrival's transition, by id, and common route, then a dashed leg", () => {
		expect(drawn('SMPAA SMPTA SMPAR1')).toEqual(['SMPAA SMPTA SMPCA SMPCB ~KSMD', []]);
		expect(drawn('SMPAA SMPTA.SMPAR1')).toEqual(['SMPAA SMPTA SMPCA SMPCB ~KSMD', []]);
	});

	it('takes the transition that starts at the point before the arrival', () => {
		expect(drawn('SMPAA SMPTB SMPAR1')).toEqual(['SMPAA SMPTB SMPCA SMPCB ~KSMD', []]);
		// The point before it is a departure procedure's last.
		expect(drawn('SMPDP1 SMPAR2')).toEqual(['SMPAA SMPTA SMPCA SMPCB ~KSMD', []]);
	});

	it('draws the common route alone when no transition matches', () => {
		expect(drawn('SMPAA SMPAR1')).toEqual(['SMPAA SMPCA SMPCB ~KSMD', []]);
	});

	it('takes, of two transitions with one id, the one that starts there, else the first', () => {
		expect(drawn('SMPTA SMPAR2')).toEqual(['SMPTA SMPCA SMPCB ~KSMD', []]);
		expect(drawn('SMPTZ SMPAR2')).toEqual(['SMPTB SMPCB ~KSMD', ['SMPTZ']]);
	});

	it("doesn't draw twice a point the route has drawn", () => {
		expect(drawn('SMPCB SMPAR1')).toEqual(['SMPCB SMPCA ~KSMD', []]);
	});

	it('draws nothing after an arrival to an airport it lacks', () => {
		expect(drawn('SMPTA SMPAR1', 'KSMB')).toEqual(['SMPTA SMPCA SMPCB', []]);
	});

	it('dashes only the leg to the airport: a fix filed after the arrival is reached solid', () => {
		expect(drawn('SMPTA SMPAR1 SMPXX')).toEqual(['SMPTA SMPCA SMPCB SMPXX KSMD', []]);
		expect(drawn('SMPTA SMPAR1 SMPZZ')).toEqual(['SMPTA SMPCA SMPCB ~KSMD', ['SMPZZ']]);
	});

	it('shows a procedure it lacks at the fix it is named for, dashed either side', () => {
		expect(drawn('SMPAA SMPXX1')).toEqual(['SMPAA ~SMPXX ~KSMD', []]);
		expect(drawn('SMPXX1 SMPAA SMPTA')).toEqual(['~SMPXX ~SMPAA SMPTA KSMD', []]);
	});

	it('names it as not drawn with no such fix, or when more than one digit ends it', () => {
		expect(drawn('SMPAA SMPQQ1')).toEqual(['SMPAA KSMD', ['SMPQQ1']]);
		expect(drawn('SMPAA SMPXX12')).toEqual(['SMPAA KSMD', ['SMPXX12']]);
	});

	it('dashes no leg into a point that starts the route', () => {
		const { points } = mapRoute('SMPXX1 SMPAA', 'KSMB', 'KSMB', held);
		expect(points.map(({ name, dashed }) => [name, dashed])).toEqual([
			['SMPXX', false],
			['SMPAA', true]
		]);
	});

	it('shows a vectored procedure at the fix of its name, the nearest of those sharing it', () => {
		expect(drawn('SMPVP3 SMPTA')).toEqual(['~SMPVP ~SMPTA KSMD', []]);
		expect(mapRoute('SMPVP3', 'KSMC', 'KSMD', held).points[1]).toMatchObject({ latitude: 38 });
		expect(drawn('SMPTA SMPVA3')).toEqual(['SMPTA ~SMPVA ~KSMD', []]);
	});

	it('leaves one with no such fix as it was: a departure is skipped, an arrival not drawn', () => {
		expect(drawn('SMPNF3 SMPTA')).toEqual(['SMPTA KSMD', []]);
		expect(drawn('SMPTA SMPNF4')).toEqual(['SMPTA KSMD', ['SMPNF4']]);
	});

	it('draws a departure procedure with fixes solid', () => {
		expect(drawn('SMPDP1 SMPCA')).toEqual(['SMPAA SMPTA SMPCA KSMD', []]);
	});

	it('gives the same legs, for matching, with and without arrivals held', () => {
		const without = navIndex({ ...data, arrivals: [] });
		const legsBy = (text: string, nav: typeof held) =>
			drawLegs(routeTokens(text, 'KSMC', 'KSMD'), 'KSMC', 'KSMD', nav);
		const ends = (text: string) => legsBy(text, held).map(({ to }) => to.name);
		for (const text of ['SMPAA SMPTA SMPAR1', 'SMPAA SMPXX1', 'SMPVP3 SMPAA', 'SMPAA SMPVA3']) {
			expect(legsBy(text, held)).toEqual(legsBy(text, without));
		}
		// They stop at the arrival, and no point stands in for a procedure.
		expect(ends('SMPAA SMPTA SMPAR1')).toEqual(['SMPAA', 'SMPTA']);
		expect(ends('SMPAA SMPXX1')).toEqual(['SMPAA']);
		expect(ends('SMPVP3 SMPAA')).toEqual(['SMPAA', 'KSMD']);
	});
});
