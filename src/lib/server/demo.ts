import type { SessionContext } from '@indy-center/identity';
import type { Feeds } from './record';
import type { Universe, Watch } from '$lib/routing/listed';
import { watch } from './watch';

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
		// PBN/ shows RNAV 1: the RNAV route, outright. What it filed goes by a fix far from its
		// departure, so its map shows a route leaving the view.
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
export function demoWatch(...as: Parameters<typeof demoMember>): Promise<Watch> {
	const { fetcher, session, now, feedKey } = demoMember(...as);
	return watch(fetcher, undefined, session, now, feedKey);
}

/** That position's member and their feeds, for the page's own load and actions. */
export function demoMember(
	fetcher: typeof fetch,
	callsign = '',
	universe: Universe = 'live',
	instructor = false,
	observer = false
) {
	const now = new Date();
	const role = instructor ? 'Instructor' : observer ? 'Observer' : 'Controller';
	const seat =
		callsign === 'none' ? null : controller('1', callsign.toUpperCase() || 'ZID_TMU', role);
	const member = seat && { ...seat, isObserver: observer };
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
	const feedKey = `demo:${callsign}:${universe}:${role}`;
	return { fetcher: demoFetch, session: session as unknown as SessionContext, now, feedKey };
}

/** What the demo's flights are doing, for the job that records departures. */
const DEMO_SKIES = {
	/** All on the ground or prefiled, as the page's demo has them. */
	ground: () => Response.json(DEMO_FEED),
	/** Two have departed: DEMO1 on the route it was given, and DEMO7 on the one it filed. */
	moving: () => {
		const pilots = DEMO_FEED.pilots.map((pilot) => {
			if (pilot.callsign === 'DEMO1') {
				return { ...pilot, groundspeed: 140, flight_plan: plan({ route: 'SMPAA SMPAB SMPAR1' }) };
			}
			return pilot.callsign === 'DEMO7' ? { ...pilot, groundspeed: 140 } : pilot;
		});
		return Response.json({ ...DEMO_FEED, pilots });
	},
	/** VATSIM's feed can't be read. */
	failing: () => new Response('The demo feed is down', { status: 503 })
};
export type DemoSky = keyof typeof DEMO_SKIES;
export const isDemoSky = (name: string): name is DemoSky => Object.hasOwn(DEMO_SKIES, name);

/** Feeds for one scheduled run at `now`, with IND's tower online. */
export function demoFeeds(fetcher: typeof fetch, sky: DemoSky, now: Date): Feeds {
	const demoFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = String(input);
		if (url.includes('data.vatsim.net')) return DEMO_SKIES[sky]();
		if (url.includes('vnas.vatsim.net')) {
			const controllers = [controller('2', 'IND_TWR')];
			return Response.json({ updatedAt: now.toISOString(), controllers });
		}
		return fetcher(input, init);
	}) as typeof fetch;
	// Controllers are kept a while by key, and these say they are from this run's minute.
	return { fetcher: demoFetch, feedKey: `demo:record:${now.getTime()}` };
}
