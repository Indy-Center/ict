// @vitest-environment node
import { getTableColumns } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { readAudit } from '$lib/server/audit';
import { database } from '$lib/server/db';
import { flights, type NewFlight } from '$lib/server/db/schema';
import { load } from '../src/routes/routing/audit/+page.server';
import { GET } from '../src/routes/routing/audit/csv/+server';
import { flight, localD1 } from './local-d1';

// Invented flights throughout.
const NOW = new Date('2026-12-27T18:00:00Z');
const REFUSED = { status: 403, body: { message: "You don't have access to the routing audit." } };

const auditor = { session: { user: { cid: '1000001' }, roles: ['member', 'training:admin'] } };
const member = { session: { user: { cid: '1000002' }, roles: ['member', 'training:mentor'] } };

beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'], now: NOW }));
afterEach(() => void vi.useRealTimers());

/** A request for the page or its CSV, on a database holding these flights. */
async function request(query: string, rows: NewFlight[], locals: object) {
	const DB = localD1();
	for (const row of rows) await database(DB).insert(flights).values(row);
	const url = new URL(`https://tools.example/routing/audit${query}`);
	return { url, locals, platform: { env: { DB } } } as never;
}

type Audit = Awaited<ReturnType<typeof readAudit>>;

async function open(query: string, rows: NewFlight[], locals: object = auditor): Promise<Audit> {
	return (await load(await request(query, rows, locals))) as Audit;
}

async function csv(query: string, rows: NewFlight[], locals: object = auditor) {
	return GET(await request(query, rows, locals));
}

const callsigns = (audit: Audit) => audit.flights.map((row) => row.callsign);

const at = (time: string) => new Date(time);
const departed = (changes: Partial<NewFlight>) =>
	flight({ departedAt: at('2026-12-27T14:30:00Z'), result: 'as-filed', ...changes });

/** Every group and state once or more, each a different callsign. */
const UNSTAFFED = departed({ callsign: 'DEMO1', coverage: 'none', neededReroute: true });
const UNLISTED = departed({
	callsign: 'DEMO2',
	coverage: 'center',
	coverageCallsign: 'IND_CTR',
	neededReroute: true,
	result: 'other'
});
const LISTED = departed({
	callsign: 'DEMO3',
	coverage: 'cab',
	coverageCallsign: 'IND_GND',
	listedAt: at('2026-12-27T14:05:00Z'),
	listedPosition: 'IND_GND',
	neededReroute: true,
	result: 'amended'
});
const KEPT = departed({
	callsign: 'DEMO4',
	coverage: 'tracon',
	coverageCallsign: 'IND_APP',
	listedAt: at('2026-12-27T14:05:00Z'),
	neededReroute: true,
	choiceKind: 'kept-filed',
	choiceCoordinated: true,
	choiceCid: '1000003'
});
const NEVER_NEEDED = departed({
	callsign: 'DEMO5',
	coverage: 'cab',
	listedAt: at('2026-12-27T14:05:00Z'),
	// Its route is the one assigned, but nothing was ever asked of it.
	result: 'amended'
});
const UNKNOWN = departed({ callsign: 'DEMO6', coverage: 'unknown', neededReroute: true });
const OPEN = flight({ callsign: 'DEMO7', neededReroute: true });
const LEFT = flight({ callsign: 'DEMO8', leftAt: at('2026-12-27T15:00:00Z'), result: 'left' });
const SWEATBOX = departed({ ...LISTED, callsign: 'DEMO9', universe: 'sweatbox1' });
const EVERY = [UNSTAFFED, UNLISTED, LISTED, KEPT, NEVER_NEEDED, UNKNOWN, OPEN, LEFT, SWEATBOX];

describe('who may open the routing audit', () => {
	it('opens to a member with the training:admin role', async () => {
		expect(callsigns(await open('', [LISTED]))).toEqual(['DEMO3']);
	});

	it('refuses a member without it, the page and the CSV alike', async () => {
		await expect(open('', [LISTED], member)).rejects.toMatchObject(REFUSED);
		await expect(csv('/csv', [LISTED], member)).rejects.toMatchObject(REFUSED);
	});

	it("says so when identity can't answer, rather than that they have no access", async () => {
		const failed = { session: null, sessionFailed: true };
		const unchecked = { status: 503, body: { message: "We couldn't check your sign-in." } };
		await expect(open('', [LISTED], failed)).rejects.toMatchObject(unchecked);
		await expect(csv('/csv', [LISTED], failed)).rejects.toMatchObject(unchecked);
	});

	describe('the dev stand-in', () => {
		const signedOut = { session: null };
		afterEach(() => {
			vi.doUnmock('$app/environment');
			vi.resetModules();
		});

		it('has the role with ?demo&auditor, and lacks it with ?demo', async () => {
			expect(callsigns(await open('?demo&auditor', [LISTED], signedOut))).toEqual(['DEMO3']);
			await expect(open('?demo', [LISTED], signedOut)).rejects.toMatchObject(REFUSED);
		});

		it('does nothing in a production build', async () => {
			vi.resetModules();
			vi.doMock('$app/environment', () => ({ dev: false }));
			const built = await import('../src/routes/routing/audit/+page.server');
			const event = await request('?demo&auditor', [LISTED], member);
			await expect(built.load(event)).rejects.toMatchObject(REFUSED);
		});
	});
});

describe('the list', () => {
	const seen = (callsign: string, time: string, changes: Partial<NewFlight> = {}) =>
		flight({ callsign, firstSeenAt: at(time), ...changes });

	it('has the last seven UTC days, newest first, unless a range is given', async () => {
		const rows = [
			seen('DEMO1', '2026-12-20T23:59:59Z'),
			seen('DEMO2', '2026-12-21T00:00:00Z'),
			seen('DEMO3', '2026-12-27T17:00:00Z'),
			seen('DEMO4', '2026-12-24T12:00:00Z')
		];
		const audit = await open('', rows);
		expect(callsigns(audit)).toEqual(['DEMO3', 'DEMO4', 'DEMO2']);
		expect(audit.filters).toMatchObject({ from: '2026-12-21', to: '2026-12-27' });
	});

	it('takes a date range, both days included', async () => {
		const rows = [
			seen('DEMO1', '2026-11-30T23:59:59Z'),
			seen('DEMO2', '2026-12-01T00:00:00Z'),
			seen('DEMO3', '2026-12-02T23:59:59Z'),
			seen('DEMO4', '2026-12-03T00:00:00Z')
		];
		const audit = await open('?from=2026-12-01&to=2026-12-02', rows);
		expect(callsigns(audit)).toEqual(['DEMO3', 'DEMO2']);
	});

	it('takes a date range with another filter', async () => {
		const rows = [
			seen('DEMO1', '2026-12-01T10:00:00Z'),
			seen('DEMO2', '2026-12-01T10:00:00Z', { departure: 'KCMH' }),
			seen('DEMO3', '2026-12-10T10:00:00Z', { departure: 'KCMH' })
		];
		const audit = await open('?from=2026-12-01&to=2026-12-02&departure=KCMH', rows);
		expect(callsigns(audit)).toEqual(['DEMO2']);
	});

	it('takes a departure airport, and offers those with flights in the range', async () => {
		const rows = [
			seen('DEMO1', '2026-12-27T10:00:00Z', { departure: 'KSDF' }),
			seen('DEMO2', '2026-12-27T10:00:00Z', { departure: 'KCMH' }),
			seen('DEMO3', '2026-12-01T10:00:00Z', { departure: 'KLEX' }),
			seen('DEMO4', '2026-12-27T10:00:00Z', { departure: 'KDAY', universe: 'sweatbox2' })
		];
		const audit = await open('?departure=ksdf', rows);
		expect(callsigns(audit)).toEqual(['DEMO1']);
		expect(audit.departures).toEqual(['KCMH', 'KSDF']);
		// The one picked stays on offer, so the filter always shows what is in force.
		expect((await open('?departure=KLEX', rows)).departures).toEqual(['KCMH', 'KLEX', 'KSDF']);
	});

	describe('by center', () => {
		const rows = [
			seen('DEMO1', '2026-12-27T10:00:00Z', { center: 'ZID' }),
			seen('DEMO2', '2026-12-27T11:00:00Z', { center: 'ZYY', departure: 'KYYA' }),
			seen('DEMO3', '2026-12-27T12:00:00Z'),
			seen('DEMO4', '2026-12-01T10:00:00Z', { center: 'ZXX', departure: 'KXXA' }),
			seen('DEMO5', '2026-12-27T10:00:00Z', { center: 'ZWW', universe: 'sweatbox1' })
		];
		const inCsv = async (query: string) => {
			const text = await (await csv(`/csv${query}`, rows)).text();
			return text
				.trimEnd()
				.split('\r\n')
				.slice(1)
				.map((line) => line.split(',')[2]);
		};

		it('takes one, in the list, the counts and the CSV', async () => {
			const audit = await open('?center=ZYY', rows);
			expect(callsigns(audit)).toEqual(['DEMO2']);
			expect(audit.counts.total.flights).toBe(1);
			expect(await inCsv('?center=ZYY')).toEqual(['DEMO2']);
			// With another filter, both hold.
			expect(callsigns(await open('?center=ZYY&departure=KIND', rows))).toEqual([]);
		});

		it.each(['', '?center=', '?center=zyy', '?center=ZYYY', '?center=ZY', '?center=Z-Y'])(
			'has every flight, one with no center included, with none it can read: "%s"',
			async (query) => {
				const audit = await open(query, rows);
				expect(audit.filters.center).toBeNull();
				expect(callsigns(audit)).toEqual(['DEMO3', 'DEMO2', 'DEMO1']);
				expect(await inCsv(query)).toEqual(['DEMO3', 'DEMO2', 'DEMO1']);
			}
		);

		it('offers each center the record holds, whatever the dates, and the one picked', async () => {
			expect((await open('', rows)).centers).toEqual(['ZID', 'ZXX', 'ZYY']);
			expect((await open('?center=ZA1', rows)).centers).toEqual(['ZA1', 'ZID', 'ZXX', 'ZYY']);
		});
	});

	it.each([
		['amended', ['DEMO3', 'DEMO5']],
		['as-filed', ['DEMO1', 'DEMO4', 'DEMO6']],
		['other', ['DEMO2']],
		['left', ['DEMO8']],
		['open', ['DEMO7']]
	])('takes a result: %s', async (result, expected) => {
		expect(callsigns(await open(`?result=${result}`, EVERY)).sort()).toEqual(expected);
	});

	it.each([
		['unstaffed', ['DEMO1']],
		['unlisted', ['DEMO2']],
		['listed', ['DEMO3', 'DEMO4', 'DEMO5']]
	])('takes a group: %s', async (group, expected) => {
		expect(callsigns(await open(`?group=${group}`, EVERY)).sort()).toEqual(expected);
	});

	it('takes only the flights that needed a reroute, the count and the CSV too', async () => {
		const audit = await open('?reroute=needed', EVERY);
		expect(callsigns(audit).sort()).toEqual(['DEMO1', 'DEMO2', 'DEMO3', 'DEMO4', 'DEMO6', 'DEMO7']);
		expect(audit.counts.total).toMatchObject({ flights: 6, needed: 6 });
		// With another filter, both hold.
		expect(callsigns(await open('?reroute=needed&group=listed', EVERY)).sort()).toEqual([
			'DEMO3',
			'DEMO4'
		]);
		const text = await (await csv('/csv?reroute=needed', EVERY)).text();
		expect(text).toContain('DEMO1');
		expect(text).not.toContain('DEMO5');
	});

	it('leaves out a filter it does not know', async () => {
		const audit = await open(
			'?from=2026-13-45&to=soon&result=lost&group=x&reroute=all&departure=%27',
			EVERY
		);
		expect(audit.filters).toEqual({
			from: '2026-12-21',
			to: '2026-12-27',
			departure: null,
			center: null,
			result: null,
			group: null,
			reroute: null
		});
		expect(audit.flights).toHaveLength(8);
	});

	it('gives fifty to a page', async () => {
		const start = at('2026-12-27T10:00:00Z').getTime();
		// DEMO52 was seen last, so it comes first.
		const rows = Array.from({ length: 52 }, (_, i) =>
			flight({ callsign: `DEMO${i + 1}`, firstSeenAt: new Date(start + i * 1000) })
		);
		const first = await open('', rows);
		expect(first).toMatchObject({ page: 1, pageCount: 2 });
		expect(first.flights).toHaveLength(50);
		expect(callsigns(first)[0]).toBe('DEMO52');

		const second = await open('?page=2', rows);
		expect(second.page).toBe(2);
		expect(callsigns(second)).toEqual(['DEMO2', 'DEMO1']);
		// The counts are for the filters, not for the page.
		expect(second.counts.total.flights).toBe(52);
		// Past the end is the last page.
		expect((await open('?page=9', rows)).page).toBe(2);
	});

	it('gives each flight what it opens to', async () => {
		const full = departed({
			...LISTED,
			assignedRoute: 'SMPAA SMPAB',
			assignedSource: 'adr',
			assignedId: 'SMP21',
			assignedLabel: 'SMP21 · line DL999',
			adrMatch: 'line',
			assignedCriteria: [{ facility: 'ZYY', id: 'SMPQ 7', state: 'unsure' }],
			departedRoute: 'SMPAA SMPAB',
			choiceKind: 'assigned',
			choiceRoute: 'SMPAC SMPAD',
			choiceSource: 'adar',
			choiceId: '900001',
			choiceCid: '1000003',
			choicePosition: 'IND_GND',
			choiceAt: at('2026-12-27T14:10:00Z'),
			choiceCoordinated: true
		});
		const [row] = (await open('', [full])).flights;
		expect(row).toMatchObject({
			group: 'listed',
			result: 'amended',
			firstRoute: 'SMPXX1 SMPAA',
			assignedRoute: 'SMPAA SMPAB',
			assignedSource: 'adr',
			assignedId: 'SMP21',
			assignedLabel: 'SMP21 · line DL999',
			adrMatch: 'line',
			assignedCriteria: [{ facility: 'ZYY', id: 'SMPQ 7', state: 'unsure' }],
			aircraft: 'B738/M-SDGR/L',
			altitude: 'FL240',
			departedRoute: 'SMPAA SMPAB',
			departedAt: at('2026-12-27T14:30:00Z'),
			coverage: 'cab',
			coverageCallsign: 'IND_GND',
			listedAt: at('2026-12-27T14:05:00Z'),
			listedPosition: 'IND_GND',
			choiceKind: 'assigned',
			choiceRoute: 'SMPAC SMPAD',
			choiceCid: '1000003',
			choicePosition: 'IND_GND',
			choiceAt: at('2026-12-27T14:10:00Z'),
			choiceCoordinated: true
		});
	});
});

describe('the counts', () => {
	it('splits the flights by how they departed, with the rest apart', async () => {
		const { counts } = await open('', EVERY);
		expect(counts).toEqual({
			unstaffed: { flights: 1, needed: 1, amended: 0, kept: 0 },
			unlisted: { flights: 1, needed: 1, amended: 0, kept: 0 },
			listed: { flights: 3, needed: 2, amended: 1, kept: 1 },
			unknown: { flights: 1, needed: 1, amended: 0, kept: 0 },
			open: { flights: 1, needed: 1, amended: 0, kept: 0 },
			left: { flights: 1, needed: 0, amended: 0, kept: 0 },
			total: { flights: 8, needed: 6, amended: 1, kept: 1 }
		});
	});

	it('counts a flight kept as filed only once its coordination was confirmed', async () => {
		const unconfirmed = { ...KEPT, choiceCoordinated: false };
		expect((await open('', [unconfirmed])).counts.total).toMatchObject({ needed: 1, kept: 0 });
	});

	it('follows the filters', async () => {
		const { counts } = await open('?group=listed&result=amended', EVERY);
		expect(counts.total).toEqual({ flights: 2, needed: 1, amended: 1, kept: 0 });
		expect(counts.unstaffed.flights).toBe(0);
	});

	it('is all noughts with no flights', async () => {
		const audit = await open('', []);
		expect(audit).toMatchObject({ flights: [], page: 1, pageCount: 1, departures: [] });
		expect(audit.counts.total).toEqual({ flights: 0, needed: 0, amended: 0, kept: 0 });
	});
});

describe('the CSV', () => {
	it('has every stored field of the filtered flights, one row each', async () => {
		const response = await csv('/csv?result=amended&group=listed', [LISTED, UNLISTED, SWEATBOX]);
		expect(response.headers.get('content-type')).toBe('text/csv; charset=utf-8');
		expect(response.headers.get('content-disposition')).toBe(
			'attachment; filename="routing-audit-2026-12-21-to-2026-12-27.csv"'
		);
		expect(response.headers.get('cache-control')).toBe('private, no-store');

		const [header, ...lines] = (await response.text()).trimEnd().split('\r\n');
		expect(lines).toHaveLength(1);
		const names = header.split(',');
		expect(names).toEqual(Object.values(getTableColumns(flights)).map((column) => column.name));
		const row = Object.fromEntries(lines[0].split(',').map((cell, i) => [names[i], cell]));
		expect(row).toMatchObject({
			universe: 'live',
			callsign: 'DEMO3',
			first_route: 'SMPXX1 SMPAA',
			remarks: 'PBN/D1',
			needed_reroute: 'true',
			listed_at: '2026-12-27T14:05:00.000Z',
			coverage_callsign: 'IND_GND',
			result: 'amended',
			left_at: ''
		});
	});

	it('leaves out sweatbox flights, as the list and the counts do', async () => {
		const text = await (await csv('/csv', EVERY)).text();
		expect(text).toContain('DEMO8');
		expect(text).not.toContain('DEMO9');
	});

	it("quotes a pilot's text, and keeps a spreadsheet from running it", async () => {
		const typed = flight({ remarks: 'SAYS "HI", TWICE', firstRoute: '=SMPAA+SMPAB' });
		const text = await (await csv('/csv', [typed])).text();
		expect(text).toContain('"SAYS ""HI"", TWICE"');
		expect(text).toContain(",'=SMPAA+SMPAB,");
	});

	it('gives the criteria of the assigned route as the JSON stored', async () => {
		const named = flight({ assignedCriteria: [{ facility: 'ZYY', id: 'SMPN', state: 'shown' }] });
		const text = await (await csv('/csv', [named])).text();
		expect(text).toContain('"[{""facility"":""ZYY"",""id"":""SMPN"",""state"":""shown""}]"');
	});

	it('has every flight, however many, newest first', async () => {
		// Many share a second, so a batch ends among flights seen at the same time.
		const start = at('2026-12-27T10:00:00Z').getTime();
		const rows = Array.from({ length: 1203 }, (_, i) =>
			flight({ callsign: `DEMO${i}`, firstSeenAt: new Date(start + Math.floor(i / 7) * 1000) })
		);
		const lines = (await (await csv('/csv', rows)).text()).trimEnd().split('\r\n').slice(1);
		const listed = lines.map((line) => line.split(',')[2]);
		expect(listed).toEqual(rows.map((row) => row.callsign).reverse());
	});
});
