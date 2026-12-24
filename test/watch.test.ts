import { describe, expect, it } from 'vitest';
import {
	checkAltitude,
	magneticCourse,
	rightForDirection,
	trueCourse,
	zidVariation
} from '../src/lib/routing/altitude';
import { buildCoverage, coveredAirports } from '../src/lib/routing/coverage';
import { toFlight, type VatsimFlightPlan } from '../src/lib/routing/flight';
import { follows, reviewFlight, routeTokens } from '../src/lib/routing/review';
import type { Route } from '../src/lib/routing/types';

// Invented routes and flights; real airport codes and positions only.
const now = new Date('2026-06-01T12:00:00Z');

describe('altitude for direction of flight', () => {
	it('measures the course and makes it magnetic', () => {
		expect(trueCourse([0, 0], [0, 10])).toBeCloseTo(90, 0);
		expect(trueCourse([10, 0], [0, 0])).toBeCloseTo(180, 0);
		expect(zidVariation(-86.3)).toBeCloseTo(-4.3, 1);
		// West variation makes the magnetic course larger than the true one.
		expect(magneticCourse([39.72, -86.29], [39.72, -80])).toBeGreaterThan(
			trueCourse([39.72, -86.29], [39.72, -80])
		);
	});

	it('wants odd thousands eastbound and even westbound, and the 4,000 steps above FL410', () => {
		expect(rightForDirection(35000, true)).toBe(true);
		expect(rightForDirection(36000, false)).toBe(true);
		expect(rightForDirection(36000, true)).toBe(false);
		expect(rightForDirection(41000, true)).toBe(true);
		expect(rightForDirection(45000, true)).toBe(true);
		expect(rightForDirection(43000, false)).toBe(true);
		expect(rightForDirection(47000, true)).toBe(false);
		expect(rightForDirection(35500, true)).toBe(false);
	});

	it('suggests the nearest right altitudes either side', () => {
		expect(checkAltitude(36000, 90)).toMatchObject({
			status: 'wrong',
			eastbound: true,
			suggestions: [35000, 37000]
		});
		expect(checkAltitude(41000, 270)).toMatchObject({ suggestions: [40000, 43000] });
		expect(checkAltitude(35000, 90).status).toBe('ok');
	});

	it("doesn't judge near north or south, low down, or without a course", () => {
		expect(checkAltitude(36000, 2).status).toBe('not-judged');
		expect(checkAltitude(36000, 178).status).toBe('not-judged');
		expect(checkAltitude(2000, 90).status).toBe('not-judged');
		expect(checkAltitude(36000, null).status).toBe('not-judged');
	});
});

describe('following a route', () => {
	it('reads the filed route without DCT, speeds, end airports or transition dots', () => {
		expect(routeTokens('KIND DCT SMPAA/N0450F350 SMPAB SMPAR1.SMPAB KORD', 'KIND', 'KORD')).toEqual(
			['SMPAA', 'SMPAB', 'SMPAR1', 'SMPAB']
		);
		expect(routeTokens('N0450F350 SMPAA')).toEqual(['SMPAA']);
	});

	it('finds the route inside the filed one, in order', () => {
		expect(follows(['SMPDP1', 'SMPAA', 'SMPAB', 'SMPAR1'], ['SMPAA', 'SMPAB', 'SMPAR1'])).toBe(
			true
		);
		expect(follows(['SMPAA', 'SMPXX', 'SMPAB'], ['SMPAA', 'SMPAB'])).toBe(false);
		expect(follows(['SMPAB', 'SMPAA'], ['SMPAA', 'SMPAB'])).toBe(false);
	});
});

function plan(extra: Partial<VatsimFlightPlan> = {}): VatsimFlightPlan {
	return {
		flight_rules: 'I',
		aircraft: 'B738/M-SDGIRW/LB1',
		aircraft_faa: 'B738/L',
		aircraft_short: 'B738',
		departure: 'KIND',
		arrival: 'KORD',
		altitude: '36000',
		route: 'SMPAA SMPAB',
		remarks: 'PBN/D1 /V/',
		...extra
	};
}

const route: Route = {
	id: 'TEST-1',
	source: 'adar',
	routeString: '..SMPAA..SMPAB..',
	departures: ['KIND'],
	arrivals: ['KORD'],
	lowerAltitude: 0,
	upperAltitude: 99900,
	aircraftClasses: [],
	navRequirements: [],
	order: 1,
	event: null
};

function review(extra: Partial<VatsimFlightPlan>, routes = [route], course: number | null = 270) {
	const made = toFlight('TST1', plan(extra));
	if (!('flight' in made)) throw new Error(made.problem);
	return reviewFlight(made.flight, routes, [], now, course);
}

describe('reviewFlight', () => {
	it('finds nothing wrong with the right route and altitude', () => {
		expect(review({}).issues).toEqual([]);
	});

	it('asks for a reroute when the filed route strays', () => {
		expect(review({ route: 'SMPXX SMPAB' }).issues).toEqual([
			{ kind: 'reroute', summary: 'SMPAA SMPAB' }
		]);
	});

	it('flags the altitude for the direction', () => {
		expect(review({ altitude: '35000' }).issues).toEqual([
			{ kind: 'altitude', summary: 'Westbound at FL350: use FL340 or FL360.' }
		]);
	});

	it("doesn't flag a flight no route fits: there's nothing to amend it to", () => {
		expect(review({ altitude: '36000' }, [{ ...route, upperAltitude: 20000 }]).issues).toEqual([]);
	});

	it('leaves alone a city pair with no routes', () => {
		expect(review({}, []).issues).toEqual([]);
	});
});

describe('RNAV the pilot has to confirm', () => {
	const rnav: Route = {
		...route,
		id: 'TEST-RNAV',
		routeString: '..SMPAA..SMPAB.SMPAR1.',
		navRequirements: [{ criteria: 'rnav-arrival', priority: 1 }],
		order: 1
	};
	const conventional: Route = {
		...route,
		id: 'TEST-CONV',
		routeString: '..SMPCA..SMPCB..',
		order: 2
	};
	const both = [rnav, conventional];

	it('gives a GPS pilot with no PBN/ the conventional route, and the RNAV one to confirm', () => {
		const result = review({ remarks: '/V/', route: 'SMPXX' }, both);
		expect(result.route).toEqual({ id: 'TEST-CONV', text: 'SMPCA SMPCB' });
		expect(result.rnavRoute).toEqual({
			id: 'TEST-RNAV',
			text: 'SMPAA SMPAB SMPAR1',
			needs: 'RNAV 1'
		});
		expect(result.issues).toEqual([{ kind: 'reroute', summary: 'SMPCA SMPCB' }]);
	});

	it("doesn't push a GPS pilot off the RNAV route they filed", () => {
		expect(review({ remarks: '/V/', route: 'SMPAA SMPAB SMPAR1' }, both).issues).toEqual([]);
	});

	it('never offers RNAV to an aircraft with no RNAV equipment', () => {
		// A DC-6: VOR and DME, no GPS, no inertial.
		const dc6 = review(
			{ aircraft: 'DC6/M-SDF/C', aircraft_faa: 'DC6/A', remarks: '/V/', route: 'SMPXX' },
			both
		);
		expect(dc6.route?.id).toBe('TEST-CONV');
		expect(dc6.rnavRoute).toBeNull();
	});

	it('treats a plan with no equipment at all as not RNAV', () => {
		const bare = review({ aircraft: 'B738', aircraft_faa: '', remarks: '', route: 'SMPXX' }, both);
		expect(bare.route?.id).toBe('TEST-CONV');
		expect(bare.rnavRoute).toBeNull();
		// With only an RNAV route for the pair, nothing fits, so it isn't flagged.
		const onlyRnav = review({ aircraft: 'B738', aircraft_faa: '', remarks: '' }, [rnav]);
		expect(onlyRnav.route).toBeNull();
		expect(onlyRnav.rnavRoute).toBeNull();
		expect(onlyRnav.issues).toEqual([]);
	});

	it('offers only the RNAV route, to confirm, when there is no conventional one', () => {
		const result = review({ remarks: '/V/', route: 'SMPXX' }, [rnav]);
		expect(result.route).toBeNull();
		expect(result.rnavRoute?.id).toBe('TEST-RNAV');
		expect(result.issues).toEqual([{ kind: 'reroute', summary: 'SMPAA SMPAB SMPAR1' }]);
	});

	it('gives no hint to a pilot who filed PBN/ without the codes the route needs', () => {
		// RNAV 2 only, with GPS in Item 10: what they filed rules RNAV 1 out.
		const result = review({ remarks: 'PBN/C1 /V/', route: 'SMPXX' }, both);
		expect(result.route?.id).toBe('TEST-CONV');
		expect(result.rnavRoute).toBeNull();
		const onlyRnav = review({ remarks: 'PBN/C1 /V/', route: 'SMPXX' }, [rnav]);
		expect(onlyRnav.rnavRoute).toBeNull();
		expect(onlyRnav.issues).toEqual([]);
	});

	it('gives a pilot who filed PBN/ the RNAV route outright', () => {
		const result = review({ route: 'SMPXX' }, both);
		expect(result.route?.id).toBe('TEST-RNAV');
		expect(result.rnavRoute).toBeNull();
	});
});
describe('coverage', () => {
	// An invented tree in vNAS's shape.
	const tree = [
		{ id: 'ZID', parent: null },
		{ id: 'AAA', parent: 'ZID' },
		{ id: 'BBB', parent: 'AAA' },
		{ id: 'CCC', parent: 'ZID' }
	];
	const lists = [
		['KAAA', 'KBBB', 'X01'],
		['KBBB', 'X01'],
		['KCCC', 'X02']
	];
	const coverage = buildCoverage(tree, lists);
	const work = (facilityId: string, positionType: string) =>
		coveredAirports([{ facilityId, positionType, callsign: '' }], coverage);

	it('gives a center position all of Indy Center', () => {
		expect(work('ZID', 'Ctr')).toBeNull();
		expect([...coverage.all].sort()).toEqual(['KAAA', 'KBBB', 'KCCC', 'X01', 'X02']);
	});

	it('gives an approach its towers and the untowered fields beside them', () => {
		expect([...work('AAA', 'App')!].sort()).toEqual(['KAAA', 'KBBB', 'X01']);
	});

	it('gives a tower its own airport', () => {
		expect([...work('BBB', 'Twr')!]).toEqual(['KBBB']);
		expect([...work('AAA', 'Gnd')!]).toEqual(['KAAA']);
	});
});
