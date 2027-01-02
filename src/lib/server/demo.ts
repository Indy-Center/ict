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
		// PBN/ shows RNAV 1, all the route's criteria ask: the RNAV route, outright. What it filed goes
		// by a fix far from its departure, so its map shows a route leaving the view.
		{ callsign: 'DEMO1', groundspeed: 0, flight_plan: plan({ route: 'SMPXX SMPWW SMPYY' }) },
		// G but no R, and the only route needs RNAV 1: given, marked as assumed. Of the route's two
		// criteria the plan shows one, SMP-AREA, and SMP-OUT is assumed.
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
		},
		// Out of the second center: under a TRACON with a route to give, at a tower under no TRACON,
		// and under its other TRACON.
		{ callsign: 'DEMO18', groundspeed: 0, flight_plan: plan({ departure: 'KYYA' }) },
		{ callsign: 'DEMO19', groundspeed: 0, flight_plan: plan({ departure: 'PYYD' }) },
		{ callsign: 'DEMO20', groundspeed: 0, flight_plan: plan({ departure: 'KYYC' }) },
		// Out of the third, which has no routes loaded: on nobody's lists.
		{ callsign: 'DEMO21', groundspeed: 0, flight_plan: plan({ departure: 'KXXA' }) },
		// In the class the pair's first route excludes: given the next one.
		{
			callsign: 'DEMO22',
			groundspeed: 0,
			flight_plan: plan({
				aircraft: 'C172/L-SDGR/S',
				aircraft_faa: 'C172/G',
				aircraft_short: 'C172',
				arrival: 'KMDW',
				altitude: '8000'
			})
		},
		// One of the pair's routes can't be evaluated: settled from the other, one to reroute and one
		// that filed it.
		{
			callsign: 'DEMO23',
			groundspeed: 0,
			flight_plan: plan({ departure: 'KSDF' })
		},
		{
			callsign: 'DEMO24',
			groundspeed: 0,
			flight_plan: plan({ departure: 'KSDF', route: 'SMPCC SMPAD' })
		},
		// A silent route with clearance text, and something else filed: that text, without DIRECT.
		{
			callsign: 'DEMO25',
			groundspeed: 0,
			flight_plan: plan({ departure: 'KCMH', arrival: 'KIND' })
		},
		// A silent route whose text is DIRECT alone: valid filed direct, and a reroute filed by a fix.
		{
			callsign: 'DEMO26',
			groundspeed: 0,
			flight_plan: plan({ departure: 'KSDF', arrival: 'KIND', route: 'DCT' })
		},
		{
			callsign: 'DEMO27',
			groundspeed: 0,
			flight_plan: plan({ departure: 'KSDF', arrival: 'KIND', route: 'SMPXX' })
		},
		// A silent route with no text: valid, whatever was filed.
		{
			callsign: 'DEMO28',
			groundspeed: 0,
			flight_plan: plan({ departure: 'KSDF', arrival: 'KCMH' })
		},
		// Given an ordinary route, with two silent ones to give instead: one's text, and DIRECT.
		{
			callsign: 'DEMO29',
			groundspeed: 0,
			flight_plan: plan({ departure: 'KCMH', arrival: 'KSDF' })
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

const tower = (id: string) => ({ id, type: 'Atct', childFacilities: [] });
const tracon = (id: string, underlyingAirports: string[], ...towers: string[]) => ({
	id,
	type: 'AtctTracon',
	childFacilities: towers.map(tower),
	starsConfiguration: { areas: [{ underlyingAirports }] }
});
const center = (id: string, ...childFacilities: { id: string }[]) => ({
	id,
	facility: { id, type: 'Artcc', childFacilities }
});

/**
 * Stands in for vNAS's record of each center, in its shape. ZID here is only the airports the
 * sample routes depart from. ZYY and ZXX are made up, with all their airports (`SAMPLE_AIRPORTS`).
 * ZYY has routes loaded: a TRACON with a tower and an untowered field under it, another that also
 * lists an airport ZXX owns, and a tower under none. ZXX, one TRACON, has no routes loaded.
 */
const DEMO_CENTERS = [
	center(
		'ZID',
		tracon('IND', ['IND']),
		tracon('CMH', ['CMH', 'LCK'], 'LCK'),
		tracon('SDF', ['SDF'])
	),
	center(
		'ZYY',
		tracon('YYA', ['YYA', 'YYB', 'Y1Y'], 'YYB'),
		tracon('YYC', ['YYC', 'XXA']),
		tower('YYD')
	),
	center('ZXX', tracon('XXA', ['XXA']))
];

/** What vNAS's record of a center would answer for this address; null for any other address. */
function demoCenter(url: string): Response | null {
	const asked = /data-api\.vnas\.vatsim\.net\/api\/artccs\/(\w+)$/.exec(url);
	if (!asked) return null;
	const found = DEMO_CENTERS.find(({ id }) => id === asked[1]);
	return found ? Response.json(found) : new Response('', { status: 404 });
}

/** An invented controller on one position, in vNAS's shape: in the center its callsign is of. */
const controller = (cid: string, callsign: string, role = 'Controller') => {
	const named = callsign.split('_')[0];
	const artccId = /^(ZYY|YY[ABCD])$/.test(named)
		? 'ZYY'
		: /^(ZXX|XXA)$/.test(named)
			? 'ZXX'
			: 'ZID';
	return {
		artccId,
		role,
		isActive: true,
		isObserver: false,
		primaryPositionId: 'demo',
		vatsimData: { cid, callsign },
		positions: [
			{
				positionId: 'demo',
				facilityId: /_(CTR|TMU)$/.test(callsign) ? artccId : named,
				defaultCallsign: callsign,
				isActive: true
			}
		]
	};
};
/** Online in every universe: IND's tower, and one in the second center. */
const ONLINE = [controller('2', 'IND_TWR'), controller('3', 'YYB_TWR')];

/**
 * As this position sees it, with IND's tower online in every universe: traffic management, which
 * sees everything, when none is named, and `none` for a member who isn't on a position. A position
 * of the invented second center (`ZYY_CTR`, `ZYY_TMU`, `YYA_APP`, `YYB_TWR`, `YYC_APP`, `YYD_TWR`)
 * has that center's airports, with YYB's tower online, and one of the third (`ZXX_CTR`, `XXA_TWR`)
 * has no routes loaded. On the live network unless a sweatbox is named, and a plain controller
 * unless `instructor`. With `failing`, vNAS's record of the center can't be read, nor was it ever.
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
	observer = false,
	failing = false
) {
	const now = new Date();
	const role = instructor ? 'Instructor' : observer ? 'Observer' : 'Controller';
	const seat =
		callsign === 'none' ? null : controller('1', callsign.toUpperCase() || 'ZID_TMU', role);
	const member = seat && { ...seat, isObserver: observer };
	const demoFetch = ((input: RequestInfo | URL, init?: RequestInit) => {
		const url = String(input);
		if (url.includes('data.vatsim.net')) return Promise.resolve(Response.json(DEMO_FEED));
		const record = demoCenter(url);
		if (record) return Promise.resolve(failing ? new Response('', { status: 503 }) : record);
		if (url.includes('vnas.vatsim.net')) {
			const here = member && url.includes(`//${universe}.`) ? [member] : [];
			const controllers = [...here, ...ONLINE];
			return Promise.resolve(Response.json({ updatedAt: now.toISOString(), controllers }));
		}
		return fetcher(input, init);
	}) as typeof fetch;
	const session = { user: { cid: '1' }, activeSession: universe === 'live' ? member : null };
	// Feeds are kept a while by key, and these differ by who is asking. A failing one has a key of its
	// own, so no copy is ever kept for it.
	const feedKey = `demo:${callsign}:${universe}:${role}${failing ? ':failing' : ''}`;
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
		const record = demoCenter(url);
		if (record) return record;
		if (url.includes('vnas.vatsim.net')) {
			return Response.json({ updatedAt: now.toISOString(), controllers: ONLINE });
		}
		return fetcher(input, init);
	}) as typeof fetch;
	// Controllers are kept a while by key, and these say they are from this run's minute.
	return { fetcher: demoFetch, feedKey: `demo:record:${now.getTime()}` };
}
