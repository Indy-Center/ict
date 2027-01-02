// `/routing`'s server side, its load and its form actions, over a database of its own: what the
// tests of controllers' shared choices and of a sweatbox's flights stand on. Invented flights and
// controllers, against the sample routes: out of KIND to KORD, GIVEN is given to a flight that
// filed anything ICT doesn't know.
import { afterEach, beforeEach, vi } from 'vitest';
import { database } from '$lib/server/db';
import { flights as flightRows } from '$lib/server/db/schema';
import type { watch } from '$lib/server/watch';
import { localD1 } from '../local-d1';
import { controller, fakeFetch, pilot } from './feed';

export const FILED = 'SMPXX SMPGA SMPYY';
export const GIVEN = 'SMPAA SMPAB SMPAR1';
/** An ADR, which fits FILED though an ADAR applies. */
export const ADR = {
	artcc: 'ZID',
	source: 'adr',
	id: 'SMPADR1',
	route: 'SMPDP7 SMPGA SMPYY'
};
/** CDRs, without and with coordination. No center's, so none is sent. */
export const CDR = { source: 'cdr', id: 'SMPINDO1', route: 'SMPFA SMPFB' };
export const COORDINATED_CDR = { source: 'cdr', id: 'SMPINDO2', route: 'SMPFC SMPFD' };

export const FLIGHT = { callsign: 'TST1', departure: 'KIND', arrival: 'KORD' };
export const START = new Date('2026-12-27T14:02:00Z');

export type Member = {
	user: { cid: string };
	roles: string[];
	activeSession: object | null;
} | null;
/** A signed-in member on a live position. */
export const member = (cid: string, callsign: string, extra: object = {}): Member => ({
	user: { cid },
	roles: [],
	activeSession: controller(cid, callsign, extra)
});
export const ground = member('1000001', 'IND_GND');
export const approach = member('1000002', 'IND_APP');
export const elsewhere = member('1000003', 'CMH_TWR');

/** What a form sends to say the coordination was confirmed. */
export const confirmed = { confirmed: 'true' };

/**
 * The page's server for the tests of one describe block. Before each test it starts afresh at
 * START: nothing read yet, an empty database, nobody online, and TST1 parked at KIND on FILED.
 */
export function routingServer() {
	/** The Worker's environment. A test may put another database in it. */
	const env = {} as { DB: D1Database };
	let page: typeof import('../../src/routes/routing/+page.server');
	/**
	 * What VATSIM's feed has, who vNAS says is on the live network (`online`) and who on each
	 * sweatbox. A test changes them as it goes.
	 */
	const sky = {
		pilots: [] as ReturnType<typeof pilot>[],
		online: [] as object[],
		sweatboxes: { sweatbox1: [] as object[], sweatbox2: [] as object[] }
	};

	const fetcher = fakeFetch({
		vatsim: () => Response.json({ pilots: sky.pilots, prefiles: [] }),
		vnas: (url) => {
			const sweatbox = /\/\/(sweatbox[12])\./.exec(url)?.[1] as
				keyof typeof sky.sweatboxes | undefined;
			const controllers = sweatbox ? sky.sweatboxes[sweatbox] : sky.online;
			return Response.json({ updatedAt: new Date().toISOString(), controllers });
		},
		cms: (url) => {
			throw new Error(`Unexpected read: ${url}`);
		}
	});
	/** The pilot files this. */
	const file = (route: string, arrival = 'KORD') => {
		sky.pilots = [pilot('TST1', { route, arrival })];
	};

	beforeEach(async () => {
		// Only the clock: what is read is kept a while by it.
		vi.useFakeTimers({ toFake: ['Date'], now: START });
		vi.resetModules();
		page = await import('../../src/routes/routing/+page.server');
		env.DB = localD1();
		sky.online = [];
		sky.sweatboxes = { sweatbox1: [], sweatbox2: [] };
		file(FILED);
	});
	afterEach(() => void vi.useRealTimers());

	const event = (session: Member, view?: string) => ({
		fetch: fetcher,
		platform: { env },
		locals: { session },
		cookies: { get: () => view },
		depends: () => {},
		url: new URL('https://tools.flyindycenter.com/routing')
	});
	/** What the browser says of the airports its page isn't listing, for those lists. */
	const view = (seat: string, hidden: string[] = []) => JSON.stringify({ seat, hidden });
	/** The member's lists, a poll later than whatever came before. */
	async function sees(who: Member, told?: string) {
		vi.setSystemTime(Date.now() + 20_000);
		const data = (await page.load(event(who, told) as never)) as {
			watch: Awaited<ReturnType<typeof watch>>;
		};
		return data.watch;
	}
	/** One of the page's form actions, sent this form by this member. */
	const send = (name: string, who: Member, form: FormData) =>
		page.actions[name]({ ...event(who), request: { formData: async () => form } } as never);
	/** One action on the flight, as its row showed it. */
	async function act(
		name: string,
		who: Member,
		fields: Record<string, string> = {},
		showed = FILED
	) {
		const form = new FormData();
		const all = { ...FLIGHT, filedRoute: showed, ...fields };
		for (const [key, value] of Object.entries(all)) form.set(key, value);
		return send(name, who, form);
	}
	/** Every row of the shared record. */
	const rows = () => database(env.DB).select().from(flightRows);

	return { env, sky, fetcher, file, view, sees, send, act, rows };
}
