import type { SessionContext } from '@indy-center/identity';
import type { Universe } from './vnas';
import { watch, type Watch } from './watch';

/*
 * Dev only (`npm run dev`, `/routing?demo`): invented flights, one per case the two lists
 * handle, run through the real checks against the sample routes, so the page can be seen in
 * every state without waiting for traffic. Callsigns start DEMO; nothing here is real.
 */

const plan = (extra: object) => ({
	flight_rules: 'I',
	aircraft: 'B738/M-SDGIRW/LB1',
	aircraft_faa: 'B738/L',
	aircraft_short: 'B738',
	departure: 'KIND',
	arrival: 'KORD',
	altitude: '24000',
	route: 'SMPXX SMPYY',
	remarks: 'PBN/A1C1D1 /V/',
	...extra
});

const DEMO_FEED = {
	pilots: [
		// PBN/ shows RNAV 1: the RNAV route, outright. What it filed goes by a fix far outside the
		// area, so its map shows a route leaving the view.
		{ callsign: 'DEMO1', groundspeed: 0, flight_plan: plan({ route: 'SMPXX SMPWW SMPYY' }) },
		// G but no R, and the only route needs RNAV 1: given, marked as assumed.
		{
			callsign: 'DEMO3',
			groundspeed: 0,
			flight_plan: plan({
				aircraft: 'B738/M-SDGW/LB1',
				departure: 'KSDF',
				arrival: 'KMIA',
				altitude: '37000',
				remarks: '/V/'
			})
		},
		// Filed the RNAV route, but PBN/ has no RNAV 1 code: the conventional route, with why. Its
		// map draws the filed arrival from its fixes, and the other at the fix it is named for.
		{
			callsign: 'DEMO6',
			groundspeed: 0,
			flight_plan: plan({ remarks: 'PBN/B2C1 /V/', route: 'SMPAA SMPAB SMPAR1' })
		},
		// G but no R, and filed the RNAV route: taken on the pilot's word, so valid, as filed.
		{
			callsign: 'DEMO7',
			groundspeed: 0,
			flight_plan: plan({
				aircraft: 'B738/M-VGDW/C',
				remarks: 'DOF/261224 /V/',
				route: 'SMPAA SMPAB SMPAR1'
			})
		},
		// Filed a CDR that needs no coordination, though another route applies: valid, as a CDR.
		{ callsign: 'DEMO8', groundspeed: 0, flight_plan: plan({ route: 'SMPFA SMPFB' }) },
		// Filed a CDR that needs coordination, with a route that applies to amend to instead.
		{ callsign: 'DEMO9', groundspeed: 0, flight_plan: plan({ route: 'SMPFC SMPFD' }) },
		// Filed a CDR that needs coordination, for a pair with no other route.
		{
			callsign: 'DEMO10',
			groundspeed: 0,
			flight_plan: plan({ arrival: 'KMCO', route: 'SMPFE SMPFF' })
		},
		// Filed a CDR that needs no coordination, for a pair with no other route: no way back.
		{
			callsign: 'DEMO11',
			groundspeed: 0,
			flight_plan: plan({ arrival: 'KMCO', route: 'SMPFI SMPFJ' })
		},
		// No route for the pair, so the ADRs are tried: a reroute as far as the transition fix. Its
		// map shows the departure procedure given at the fix it is named for.
		{
			callsign: 'DEMO12',
			groundspeed: 0,
			flight_plan: plan({ arrival: 'KMEM', route: 'SMPXX SMPGA SMPYY' })
		},
		// Two ADRs alike but for the procedure: the controller picks.
		{
			callsign: 'DEMO13',
			groundspeed: 0,
			flight_plan: plan({ arrival: 'KMEM', route: 'SMPXX SMPGF SMPYY' })
		},
		// A silent ADR, which ERAM applies for its own track: valid.
		{
			callsign: 'DEMO14',
			groundspeed: 0,
			flight_plan: plan({ arrival: 'KMEM', route: 'SMPXX SMPGH SMPYY' })
		},
		// The ADRs are tried and none matches: valid.
		{
			callsign: 'DEMO15',
			groundspeed: 0,
			flight_plan: plan({ arrival: 'KMEM', route: 'SMPXX SMPYY' })
		},
		// The only ADR on its fix needs RNAV 1, which the plan rules out: valid.
		{
			callsign: 'DEMO16',
			groundspeed: 0,
			flight_plan: plan({ arrival: 'KMEM', route: 'SMPXX SMPGK SMPYY', remarks: 'NAV/RNVD0 /V/' })
		},
		// Names none of an ADR's fixes, and crosses its line: a reroute by the line's fix.
		{
			callsign: 'DEMO17',
			groundspeed: 0,
			flight_plan: plan({ arrival: 'KMEM', route: 'SMPCC SMPCD SMPYY' })
		},
		// A DC-6, no RNAV equipment: never offered RNAV.
		{
			callsign: 'DEMO4',
			groundspeed: 0,
			flight_plan: plan({
				aircraft: 'DC6/M-SDF/C',
				aircraft_faa: 'DC6/A',
				aircraft_short: 'DC6',
				departure: 'KCMH',
				arrival: 'KJFK',
				altitude: '23000',
				remarks: '/V/'
			})
		}
	],
	prefiles: [
		// G but no R in Item 10: the RNAV route over the conventional one, marked as assumed.
		// Prefiled: its row is the same as a connected flight's.
		{
			callsign: 'DEMO2',
			flight_plan: plan({ aircraft: 'B738/M-SDGW/LB1', remarks: '/V/' })
		},
		// No equipment at all, and the only route at this altitude needs area navigation: nothing to
		// give, so valid, with no route on file.
		{
			callsign: 'DEMO5',
			flight_plan: plan({
				aircraft: 'B738',
				aircraft_faa: '',
				departure: 'KSDF',
				arrival: 'KATL',
				altitude: '37000',
				remarks: ''
			})
		}
	]
};

/** An invented controller on one position, in vNAS's shape. */
const controller = (cid: string, callsign: string, role = 'Controller') => ({
	artccId: 'ZID',
	role,
	isActive: true,
	isObserver: false,
	primaryPositionId: 'demo',
	vatsimData: { cid, callsign },
	positions: [
		{
			positionId: 'demo',
			facilityId: /_(CTR|TMU)$/.test(callsign) ? 'ZID' : callsign.split('_')[0],
			defaultCallsign: callsign,
			isActive: true
		}
	]
});

/**
 * As this position sees it, with IND's tower online in every universe: traffic management, which
 * sees everything, when none is named, and `none` for a member who isn't on a position. On the live
 * network unless a sweatbox is named, and a plain controller unless `instructor`.
 */
export function demoWatch(
	fetcher: typeof fetch,
	callsign = '',
	universe: Universe = 'live',
	instructor = false
): Promise<Watch> {
	const now = new Date();
	const role = instructor ? 'Instructor' : 'Controller';
	const member =
		callsign === 'none' ? null : controller('1', callsign.toUpperCase() || 'ZID_TMU', role);
	const demoFetch = ((input: RequestInfo | URL, init?: RequestInit) => {
		const url = String(input);
		if (url.includes('data.vatsim.net')) return Promise.resolve(Response.json(DEMO_FEED));
		if (url.includes('vnas.vatsim.net')) {
			const here = member && url.includes(`//${universe}.`) ? [member] : [];
			const controllers = [...here, controller('2', 'IND_TWR')];
			return Promise.resolve(Response.json({ updatedAt: now.toISOString(), controllers }));
		}
		return fetcher(input, init);
	}) as typeof fetch;
	const session = { user: { cid: '1' }, activeSession: universe === 'live' ? member : null };
	// Feeds are kept a while by key, and these differ by who is asking.
	const key = `demo:${callsign}:${universe}:${role}`;
	return watch(demoFetch, undefined, session as unknown as SessionContext, now, key);
}
