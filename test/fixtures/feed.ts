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

/** A tower in vNAS's record of a center. */
export const tower = (id: string) => ({ id, type: 'Atct', childFacilities: [] as object[] });
/** A TRACON with a tower of its own there, each of its areas listing some airports. */
export const tracon = (id: string, areas: string[][] = [[id]], ...childFacilities: object[]) => ({
	id,
	type: 'AtctTracon',
	childFacilities,
	starsConfiguration: { areas: areas.map((underlyingAirports) => ({ underlyingAirports })) }
});
/** vNAS's record of a center, with these facilities under it. */
export const centerRecord = (id: string, ...childFacilities: object[]) => ({
	id,
	facility: { id, type: 'Artcc', childFacilities }
});
/** ZID with three TRACONs, each with only its own airport. */
export const ZID = centerRecord('ZID', tracon('IND'), tracon('CMH'), tracon('SDF'));

/** An airport in the CMS's shape, by its FAA identifier. */
export const servedAirport = (faa: string, extra: object = {}) => ({
	code: `K${faa}`,
	faa,
	icao: `K${faa}`,
	name: null,
	latitude: 37,
	longitude: -87,
	artcc: 'ZID',
	...extra
});

/** What the Worker's environment says when it reads the CMS, with an invented token. */
export const CMS_ENV = { ROUTES_SOURCE: 'cms', CMS_API_TOKEN: 'smp-invented-token' };

type Answer = (url: string, init?: RequestInit) => Response | Promise<Response>;

/** Where vNAS's record of a center is read. */
export const isCenterRecord = (url: string) => url.includes('//data-api.vnas.vatsim.net/');

/**
 * A fake `fetch`: VATSIM's flights from `vatsim`, vNAS's controllers from `vnas`, its record of a
 * center from `center` (`ZID` unless given), and the rest from `cms`.
 */
export const fakeFetch = (answer: { vatsim: Answer; vnas: Answer; cms: Answer; center?: Answer }) =>
	(async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = String(input);
		if (url.includes('data.vatsim.net')) return answer.vatsim(url, init);
		if (isCenterRecord(url)) return answer.center?.(url, init) ?? Response.json(ZID);
		if (url.includes('vnas.vatsim.net')) return answer.vnas(url, init);
		return answer.cms(url, init);
	}) as typeof fetch;
