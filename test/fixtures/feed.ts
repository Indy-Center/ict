// Invented flights and controllers in the shapes the feeds give them, for the tests that go
// through the server. Real airport codes only; every route is a sample one.

/** A VATSIM flight plan: IFR from KIND to KORD in an RNAV 1 aircraft, on a route ICT doesn't know. */
export const plan = (extra: object = {}) => ({
	flight_rules: 'I',
	aircraft: 'B738/M-SDGIRW/LB1',
	aircraft_faa: 'B738/L',
	aircraft_short: 'B738',
	departure: 'KIND',
	arrival: 'KORD',
	altitude: '24000',
	route: 'SMPXX SMPYY',
	remarks: 'PBN/D1 /V/',
	...extra
});

/** A connected pilot on that plan, parked unless given a speed. */
export const pilot = (callsign: string, extra: object = {}, groundspeed = 0) => ({
	callsign,
	groundspeed,
	flight_plan: plan(extra)
});

/** The same plan as a prefile. */
export const prefile = (callsign: string, extra: object = {}) => ({
	callsign,
	flight_plan: plan(extra)
});

/** A controller in vNAS's shape, working one position, at the facility its callsign names. */
export const controller = (cid: string, callsign: string, extra: object = {}) => ({
	artccId: 'ZID',
	isActive: true,
	isObserver: false,
	primaryPositionId: 'p1',
	vatsimData: { cid, callsign },
	positions: [
		{
			positionId: 'p1',
			facilityId: /_(CTR|TMU)$/.test(callsign) ? 'ZID' : callsign.split('_')[0],
			defaultCallsign: callsign,
			isActive: true
		}
	],
	...extra
});

/** The CMS's facility tree: ZID, with these facilities under it. */
export const facilities = (...ids: string[]) => [
	{ facility: { id: 'ZID', parent: null } },
	...ids.map((id) => ({ facility: { id, parent: { id: 'ZID' } } }))
];

/** What the Worker's environment says when it reads the CMS, with an invented token. */
export const CMS_ENV = { ROUTES_SOURCE: 'cms', CMS_API_TOKEN: 'smp-invented-token' };

type Answer = (url: string, init?: RequestInit) => Response | Promise<Response>;

/** A fake `fetch`: VATSIM's flights from `vatsim`, vNAS's controllers from `vnas`, the rest from `cms`. */
export const fakeFetch = (answer: { vatsim: Answer; vnas: Answer; cms: Answer }) =>
	(async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = String(input);
		if (url.includes('data.vatsim.net')) return answer.vatsim(url, init);
		if (url.includes('vnas.vatsim.net')) return answer.vnas(url, init);
		return answer.cms(url, init);
	}) as typeof fetch;
