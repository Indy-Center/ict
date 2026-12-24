import { watch, type Watch } from './watch';

/*
 * Dev only (`npm run dev`, `/routing?demo`): invented flights, one per case the watch list
 * handles, run through the real checks against the sample routes, so the page can be seen in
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
		// Filed PBN/: the RNAV route, outright.
		{ callsign: 'DEMO1', groundspeed: 0, flight_plan: plan({}) },
		// G but no R, and only an RNAV route at this altitude: offered only if confirmed.
		{
			callsign: 'DEMO3',
			groundspeed: 0,
			flight_plan: plan({
				aircraft: 'B738/M-SDGW/LB1',
				departure: 'KSDF',
				arrival: 'KATL',
				altitude: '37000',
				remarks: '/V/'
			})
		},
		// G but no R, and filed the RNAV route: the controller asks rather than amends.
		{
			callsign: 'DEMO7',
			groundspeed: 0,
			flight_plan: plan({
				aircraft: 'B738/M-VGDW/C',
				remarks: 'DOF/261224 /V/',
				route: 'SMPAA SMPAB SMPAR1'
			})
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
		// G but no R in Item 10: the conventional route, and the RNAV one once the pilot confirms.
		// Prefiled, so it gets the route to copy for the Flight Plan Editor, not the CRC command.
		{
			callsign: 'DEMO2',
			flight_plan: plan({ aircraft: 'B738/M-SDGW/LB1', remarks: '/V/' })
		},
		// No equipment at all, and only an RNAV route at this altitude: nothing fits, so not listed.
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

export function demoWatch(fetcher: typeof fetch): Promise<Watch> {
	const demoFetch = ((input: RequestInfo | URL, init?: RequestInit) =>
		String(input).includes('data.vatsim.net')
			? Promise.resolve(Response.json(DEMO_FEED))
			: fetcher(input, init)) as typeof fetch;
	return watch(demoFetch, undefined, null, new Date(), 'demo');
}
