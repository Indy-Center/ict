import { describe, expect, it } from 'vitest';
import {
	buildCoverage,
	coveredAirports,
	levelOf,
	staffedBelow,
	type Level,
	type Staffing
} from '../src/lib/routing/coverage';
import { toFlight, type VatsimFlightPlan } from '../src/lib/routing/flight';
import { follows, reviewFlight, routeTokens } from '../src/lib/routing/review';
import type { Route } from '../src/lib/routing/types';

// Invented routes and flights; real airport codes only.
const now = new Date('2026-06-01T12:00:00Z');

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

function review(extra: Partial<VatsimFlightPlan>, routes = [route]) {
	const made = toFlight('TST1', plan(extra));
	if (!('flight' in made)) throw new Error(made.problem);
	return reviewFlight(made.flight, routes, [], now);
}

describe('reviewFlight', () => {
	it('finds nothing wrong with the right route', () => {
		expect(review({}).issues).toEqual([]);
	});

	it('asks for a reroute when the filed route strays', () => {
		expect(review({ route: 'SMPXX SMPAB' }).issues).toEqual([
			{ kind: 'reroute', summary: 'SMPAA SMPAB' }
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
		const result = review({ aircraft: 'B738/M-SDGW/LB1', remarks: '/V/', route: 'SMPXX' }, both);
		expect(result.route).toEqual({ id: 'TEST-CONV', text: 'SMPCA SMPCB' });
		expect(result.rnavRoute).toEqual({
			id: 'TEST-RNAV',
			text: 'SMPAA SMPAB SMPAR1',
			needs: 'RNAV 1'
		});
		expect(result.issues).toEqual([{ kind: 'reroute', summary: 'SMPCA SMPCB' }]);
	});

	it('asks the controller to confirm RNAV when a GPS pilot filed the RNAV route', () => {
		expect(
			review({ aircraft: 'B738/M-SDGW/LB1', remarks: '/V/', route: 'SMPAA SMPAB SMPAR1' }, both)
				.issues
		).toEqual([{ kind: 'confirm-rnav', summary: 'SMPAA SMPAB SMPAR1' }]);
	});

	it("leaves alone a GPS pilot who filed the conventional route: it's valid without asking", () => {
		expect(
			review({ aircraft: 'B738/M-SDGW/LB1', remarks: '/V/', route: 'SMPCA SMPCB' }, both).issues
		).toEqual([]);
	});

	describe('when the conventional route has the lower order', () => {
		// Like KIND to KMDW: the RNAV route comes second on order alone.
		const later = [
			{ ...rnav, order: 7010 },
			{ ...conventional, order: 7000 }
		];

		it('prefers the RNAV route for an aircraft that can fly it', () => {
			const result = review({ route: 'SMPXX' }, later);
			expect(result.route?.id).toBe('TEST-RNAV');
			expect(result.issues).toEqual([{ kind: 'reroute', summary: 'SMPAA SMPAB SMPAR1' }]);
		});

		it('offers it, to confirm, to an aircraft that may fly it', () => {
			const result = review({ aircraft: 'B738/M-SDGW/LB1', remarks: '/V/', route: 'SMPXX' }, later);
			expect(result.route?.id).toBe('TEST-CONV');
			expect(result.rnavRoute?.id).toBe('TEST-RNAV');
		});

		it('asks about the RNAV route a GPS pilot filed, rather than amending it away', () => {
			const result = review(
				{ aircraft: 'B738/M-VGDW/C', remarks: 'DOF/261224 /V/', route: 'SMPAA SMPAB SMPAR1' },
				later
			);
			expect(result.issues).toEqual([{ kind: 'confirm-rnav', summary: 'SMPAA SMPAB SMPAR1' }]);
			expect(result.route?.id).toBe('TEST-CONV');
		});

		it('still gives the conventional route to an aircraft that cannot fly RNAV', () => {
			const dc6 = review({ aircraft: 'DC6/M-SDF/C', aircraft_faa: 'DC6/A', remarks: '/V/' }, later);
			expect(dc6.route?.id).toBe('TEST-CONV');
			expect(dc6.rnavRoute).toBeNull();
		});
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
		const result = review({ aircraft: 'B738/M-SDGW/LB1', remarks: '/V/', route: 'SMPXX' }, [rnav]);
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
	const at = (callsign: string) => ({
		facilityId: callsign.endsWith('_CTR') ? 'ZID' : callsign.split('_')[0],
		callsign
	});
	const work = (callsign: string) => coveredAirports([at(callsign)], coverage);
	const on = (...callsigns: string[]) => ({
		level: levelOf(at(callsigns[0])),
		primary: at(callsigns[0]),
		positions: callsigns.map(at)
	});
	const below = (level: Level | null, ...online: Staffing[]) =>
		[...staffedBelow(level, online, coverage)].sort();

	it('gives a center position all of Indy Center', () => {
		expect(work('AAA_81_CTR')).toBeNull();
		expect([...coverage.all].sort()).toEqual(['KAAA', 'KBBB', 'KCCC', 'X01', 'X02']);
	});

	it("doesn't treat ZID's traffic management as center", () => {
		const tmu = { facilityId: 'ZID', callsign: 'AAA_TMU' };
		expect(levelOf(tmu)).toBeNull();
		expect([...coveredAirports([tmu], coverage)!]).toEqual([]);
	});

	it('gives an approach its towers and the untowered fields beside them', () => {
		expect([...work('AAA_E_APP')!].sort()).toEqual(['KAAA', 'KBBB', 'X01']);
	});

	it('gives a tower its own airport', () => {
		expect([...work('BBB_TWR')!]).toEqual(['KBBB']);
		expect([...work('AAA_GND')!]).toEqual(['KAAA']);
	});

	it('takes an airport from the TRACON and center once any cab position is staffed', () => {
		for (const cab of ['BBB_DEL', 'BBB_GND', 'BBB_TWR']) {
			expect(below('tracon', on(cab))).toEqual(['KBBB']);
			expect(below('center', on(cab))).toEqual(['KBBB']);
			expect(below('cab', on(cab))).toEqual([]);
		}
	});

	it("takes a TRACON's airports from center only", () => {
		expect(below('center', on('AAA_APP'))).toEqual(['KAAA', 'KBBB', 'X01']);
		expect(below('tracon', on('AAA_APP'))).toEqual([]);
		expect(below('cab', on('AAA_APP'))).toEqual([]);
	});

	it('counts a controller at the level they signed on to, not what they hold top-down', () => {
		expect(below('center', on('AAA_81_CTR', 'AAA_APP', 'BBB_TWR'))).toEqual([]);
		expect(below('tracon', on('AAA_81_CTR', 'BBB_TWR'))).toEqual([]);
	});

	it("doesn't count a ramp, or take anything from one", () => {
		expect(below('center', on('AAA_RMP'))).toEqual([]);
		expect(below(null, on('AAA_TWR'))).toEqual([]);
	});
});
