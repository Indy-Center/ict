// @vitest-environment jsdom
import { render, screen, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { goto } from '$app/navigation';
import { page } from '$app/state';
import { database } from '$lib/server/db';
import { flights, type NewFlight } from '$lib/server/db/schema';
import { load as loadRouting } from '../src/routes/routing/+page.server';
import RoutingPage from '../src/routes/routing/+page.svelte';
import { load } from '../src/routes/routing/audit/+page.server';
import AuditPage from '../src/routes/routing/audit/+page.svelte';
import { flight, localD1 } from './local-d1';

vi.mock('$app/state', () => ({ page: { url: new URL('https://tools.example/') } }));
vi.mock('$app/navigation', () => ({ goto: vi.fn(), invalidate: vi.fn() }));

// Invented flights throughout.
const NOW = new Date('2026-12-27T18:00:00Z');
const auditor = { session: { user: { cid: '1000001' }, roles: ['training:admin'] } };

beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'], now: NOW }));
afterEach(() => {
	vi.useRealTimers();
	vi.mocked(goto).mockClear();
});

/** Opens the audit at this address, on a database holding these flights. */
async function show(query: string, rows: NewFlight[]) {
	const DB = localD1();
	for (const row of rows) await database(DB).insert(flights).values(row);
	const url = new URL(`https://tools.example/routing/audit${query}`);
	page.url = url as typeof page.url;
	const data = await load({ url, locals: auditor, platform: { env: { DB } } } as never);
	return render(AuditPage, { props: { data } } as never);
}

const at = (time: string) => new Date(time);
const depends = () => {};

/** Reroute needed and given: covered, on a list, with a choice and coordination. */
const FULL: NewFlight = flight({
	callsign: 'DEMO1',
	firstRoute: 'N0450F350 SMPXX1 SMPAA DCT SMPZZ',
	settlementKind: 'issue',
	settlementReason: 'reroute',
	neededReroute: true,
	assignedRoute: 'SMPAA SMPAB',
	assignedSource: 'adr',
	assignedId: 'SMP21',
	assignedLabel: 'SMP21 · line DL999',
	adrMatch: 'line',
	navDeparture: 'unsure',
	navArrival: 'shown',
	navPointToPoint: 'shown',
	choiceKind: 'assigned',
	choiceRoute: 'SMPAC SMPAD',
	choiceSource: 'cdr',
	choiceId: 'SMPCDR01',
	choiceLabel: 'SMPCDR01',
	choiceCid: '1000003',
	choicePosition: 'IND_GND',
	choiceAt: at('2026-12-27T14:10:00Z'),
	choiceCoordinated: true,
	listedAt: at('2026-12-27T14:05:00Z'),
	listedPosition: 'IND_DEL',
	departedAt: at('2026-12-27T14:30:00Z'),
	departedRoute: 'SMPAC DCT SMPAD',
	coverage: 'cab',
	coverageCallsign: 'IND_TWR',
	result: 'other'
});
/** Not ended, not settled: nothing recorded but the plan. */
const BARE = flight({ callsign: 'DEMO2', firstRoute: '', altitude: 'BLOCK' });

/** An open flight's rows, by their terms. */
function facts(callsign: string): Record<string, string> {
	const list = screen.getByText(`${callsign} details`).closest('details')!.querySelector('dl')!;
	return Object.fromEntries(
		[...list.querySelectorAll('dt')].map((term) => [
			term.textContent!.trim(),
			term.nextElementSibling!.textContent!.replace(/\s+/g, ' ').trim()
		])
	);
}

const table = (name: RegExp) => within(screen.getByRole('table', { name }));
/** A row's cells, by the name that heads it. */
const cells = (name: RegExp, row: string) => {
	const line = table(name).getByRole('rowheader', { name: row }).closest('tr')!;
	return [...line.querySelectorAll('td')].map((cell) =>
		cell.textContent!.replace(/\s+/g, ' ').trim()
	);
};

describe('the audit page', () => {
	it('gives each flight one line', async () => {
		await show('', [FULL, BARE]);
		expect(screen.getByRole('heading', { level: 1, name: 'Routing audit' })).toBeInTheDocument();
		expect(cells(/^Flights/, 'DEMO1')).toEqual([
			'KIND–KCVG',
			expect.stringContaining('1400Z'),
			'ADR SMP21 · line DL999',
			'Other route',
			'Staffed, on a list'
		]);
		expect(cells(/^Flights/, 'DEMO2')).toEqual([
			'KIND–KCVG',
			expect.stringContaining('1400Z'),
			'Not settled',
			'Not yet ended',
			'Not yet ended'
		]);
	});

	it('opens a flight to everything recorded about it', async () => {
		await show('', [FULL]);
		expect(facts('DEMO1')).toEqual({
			'First filed': 'SMPXX1 SMPAA SMPZZ',
			Assigned: 'ADR SMP21 · line DL999 Needed a reroute SMPAA SMPAB',
			Matched: 'By a crossing line',
			Flight: 'B738 · FL240',
			Equipment: 'B738/M-SDGR/L',
			Departed: expect.stringMatching(/1430Z SMPAC SMPAD$/),
			'Covered by': 'IND_TWR (tower cab)',
			'First listed': expect.stringMatching(/1405Z, at IND_DEL$/),
			Choice: expect.stringMatching(
				/^Gave another route CDR SMPCDR01 SMPAC SMPAD By 1000003 at IND_GND, .*1410Z Coordination confirmed$/
			)
		});
		// Every route's text opens the whole of it in SkyVector.
		// Named for a screen reader as a link that opens a new tab.
		const link = screen.getByRole('link', { name: 'SMPXX1 SMPAA SMPZZ (opens in a new tab)' });
		expect(link).toHaveTextContent(/^\s*SMPXX1 SMPAA SMPZZ\s*$/);
		expect(link).toHaveAttribute(
			'href',
			'https://skyvector.com/?fpl=KIND%20SMPXX1%20SMPAA%20SMPZZ%20KCVG'
		);
		for (const route of ['SMPAA SMPAB', 'SMPAC SMPAD']) {
			for (const each of screen.getAllByRole('link', { name: `${route} (opens in a new tab)` })) {
				expect(each).toHaveAttribute('href', expect.stringContaining('skyvector.com'));
			}
		}
	});

	it('says what is missing from a flight with little recorded', async () => {
		await show('', [BARE]);
		expect(facts('DEMO2')).toEqual({
			'First filed': 'none filed',
			Assigned: 'Not settled',
			Flight: 'B738 · BLOCK',
			Equipment: 'B738/M-SDGR/L',
			Departed: 'Not yet',
			'Covered by': 'Recorded when it departs',
			'First listed': 'Never',
			Choice: 'None'
		});
	});

	it("names each criteria of the assigned route by id, those assumed marked, but not by an older row's three states", async () => {
		const naming = (callsign: string, assignedCriteria: NewFlight['assignedCriteria']) =>
			flight({ callsign, assignedCriteria });
		await show('', [
			naming('DEMO3', [
				{ facility: 'ZYY', id: 'SMPQ 7', state: 'shown' },
				{ facility: 'ZXX', id: 'SMPN', state: 'unsure' }
			]),
			naming('DEMO4', []),
			// As recorded before: the three states, and no list.
			{ ...FULL, callsign: 'DEMO5' }
		]);
		const list = screen.getByText('DEMO3 details').closest('details')!.querySelector('dl')!;
		const term = within(list).getByText('Navigation', { selector: 'dt' });
		const named = [...term.parentElement!.querySelectorAll('dd')];
		expect(named.map((dd) => dd.textContent!.replace(/\s+/g, ' ').trim())).toEqual([
			'SMPQ 7',
			'SMPN Assumed'
		]);
		expect(facts('DEMO4')).not.toHaveProperty('Navigation');
		expect(facts('DEMO5')).not.toHaveProperty('Navigation');
		expect(facts('DEMO5')).toMatchObject({ Matched: 'By a crossing line' });
	});

	it('tells the ways a flight can have nothing assigned, nobody covering, or left', async () => {
		const ended = { departedAt: at('2026-12-27T14:30:00Z'), departedRoute: 'SMPAA' };
		await show('', [
			flight({
				...ended,
				callsign: 'DEMO3',
				settlementKind: 'valid',
				settlementReason: 'no-route',
				coverage: 'none',
				listedAt: at('2026-12-27T14:05:00Z'),
				choiceKind: 'kept-filed',
				choiceCid: '1000003',
				choiceAt: at('2026-12-27T14:10:00Z')
			}),
			flight({ ...ended, callsign: 'DEMO4', coverage: 'unknown' }),
			flight({ callsign: 'DEMO5', leftAt: at('2026-12-27T15:00:00Z'), result: 'left' })
		]);
		expect(facts('DEMO3')).toMatchObject({
			Assigned: 'No route fits',
			'Covered by': 'Nobody',
			'First listed': expect.stringMatching(/1405Z, on no position$/),
			// Nothing of coordination for a choice that confirmed none.
			Choice: expect.stringMatching(/^Kept as filed By 1000003 on no position, .*1410Z$/)
		});
		expect(facts('DEMO4')['Covered by']).toBe("Unknown: vNAS couldn't say");
		expect(facts('DEMO5')).toMatchObject({
			Departed: expect.stringMatching(/^Never departed, last seen .*1500Z$/),
			'Covered by': 'Not recorded: it never departed'
		});
	});

	it('counts reroutes by group, with the flights in no group apart', async () => {
		const ended = { departedAt: at('2026-12-27T14:30:00Z'), neededReroute: true };
		const listed = { coverage: 'cab' as const, listedAt: at('2026-12-27T14:05:00Z') };
		await show('', [
			flight({ ...ended, callsign: 'DEMO1', coverage: 'none', result: 'as-filed' }),
			flight({ ...ended, callsign: 'DEMO2', coverage: 'center', result: 'amended' }),
			flight({ ...ended, ...listed, callsign: 'DEMO3', result: 'amended' }),
			flight({
				...ended,
				...listed,
				callsign: 'DEMO4',
				result: 'as-filed',
				choiceKind: 'kept-filed',
				choiceCoordinated: true
			}),
			flight({ ...ended, callsign: 'DEMO5', coverage: 'unknown', result: 'other' }),
			flight({ callsign: 'DEMO6' }),
			flight({ callsign: 'DEMO7', leftAt: at('2026-12-27T15:00:00Z'), result: 'left' }),
			flight({ ...ended, ...listed, callsign: 'DEMO8', result: 'amended', universe: 'sweatbox1' })
		]);
		const counts = /^Reroutes needed/;
		expect(cells(counts, 'Unstaffed')).toEqual(['1', '1', '0', '0']);
		expect(cells(counts, 'Staffed, tool not open')).toEqual(['1', '1', '1', '0']);
		expect(cells(counts, 'Staffed, on a list')).toEqual(['2', '2', '1', '1']);
		expect(cells(counts, 'Coverage unknown')).toEqual(['1', '1', '0', '0']);
		expect(cells(counts, 'Not yet ended')).toEqual(['1', '0', '0', '0']);
		expect(cells(counts, 'Never departed')).toEqual(['1', '0', '0', '0']);
		expect(cells(counts, 'All flights')).toEqual(['7', '5', '2', '1']);
		expect(screen.queryByText('DEMO8')).not.toBeInTheDocument();
	});

	it('shows the filters in force, and sends them in the address', async () => {
		const query =
			'?from=2026-12-01&to=2026-12-27&departure=KIND&center=ZYY&result=other&group=listed&reroute=needed';
		await show(`${query}&page=1`, [{ ...FULL, center: 'ZYY' }]);
		const flag = screen.getByRole('checkbox', { name: 'Only flights that needed a reroute' });
		expect(flag).toBeChecked();
		expect(flag).toHaveAttribute('name', 'reroute');
		expect(flag).toHaveAttribute('value', 'needed');
		expect(screen.getByLabelText(/^First seen from/)).toHaveValue('2026-12-01');
		expect(screen.getByLabelText(/^First seen to/)).toHaveValue('2026-12-27');
		expect(screen.getByLabelText('Departure')).toHaveValue('KIND');
		expect(screen.getByLabelText('Center')).toHaveValue('ZYY');
		expect(screen.getByLabelText('Result')).toHaveValue('other');
		expect(screen.getByLabelText('Group')).toHaveValue('listed');

		const form = screen.getByRole('button', { name: 'Apply filters' }).closest('form')!;
		expect(form.method).toBe('get');
		// The page isn't sent: other filters start from the first.
		expect(`?${new URLSearchParams(new FormData(form) as never)}`).toBe(query);
		// The CSV has the same flights.
		expect(screen.getByRole('link', { name: 'Download CSV' })).toHaveAttribute(
			'href',
			`/routing/audit/csv${query}`
		);
	});

	it('offers all centers, picked at first, and each the record holds', async () => {
		await show('', [
			flight({ callsign: 'DEMO1', center: 'ZYY' }),
			flight({ callsign: 'DEMO2', center: 'ZID' }),
			flight({ callsign: 'DEMO3' })
		]);
		const center = screen.getByLabelText('Center');
		expect(center).toHaveValue('');
		const options = within(center).getAllByRole('option');
		expect(options.map((option) => option.textContent)).toEqual(['All centers', 'ZID', 'ZYY']);
	});

	it('needs both dates, and says so in their labels', async () => {
		await show('', []);
		for (const name of ['First seen from', 'First seen to']) {
			const label = screen.getByText(name, { selector: 'label' });
			expect(label).toHaveTextContent(`${name} (required)`);
			expect(screen.getByLabelText(new RegExp(`^${name}`))).toBeRequired();
		}
	});

	it('clears the filters back to the last 7 days, only when the address names one', async () => {
		const first = await show('', []);
		expect(screen.queryByRole('link', { name: 'Clear filters' })).not.toBeInTheDocument();
		first.unmount();
		const plain = await show('?departure=KIND', []);
		expect(screen.getByRole('link', { name: 'Clear filters' })).toHaveAttribute(
			'href',
			'/routing/audit?'
		);
		plain.unmount();
		await show('?demo&auditor&page=2', []);
		expect(screen.getByRole('link', { name: 'Clear filters' })).toHaveAttribute(
			'href',
			'/routing/audit?demo=&auditor='
		);
	});

	it('keeps the dev stand-in in the form, the CSV link and the pages', async () => {
		const rows = Array.from({ length: 51 }, (_, i) => flight({ callsign: `DEMO${i + 1}` }));
		await show('?demo&auditor', rows);
		const form = screen.getByRole('button', { name: 'Apply filters' }).closest('form')!;
		expect([...new FormData(form).keys()]).toEqual(expect.arrayContaining(['demo', 'auditor']));
		const csv = screen.getByRole('link', { name: 'Download CSV' }).getAttribute('href');
		expect(csv).toMatch(/demo=&auditor=/);
		screen.getByRole('button', { name: 'Page 2' }).click();
		expect(goto).toHaveBeenCalledWith('/routing/audit?demo=&auditor=&page=2', expect.anything());
	});

	it('gives the second page, and says which flights it has', async () => {
		const rows = Array.from({ length: 52 }, (_, i) => flight({ callsign: `DEMO${i + 1}` }));
		await show('?departure=KIND&page=2', rows);
		expect(screen.getByRole('table', { name: 'Flights 51 to 52 of 52' })).toBeInTheDocument();
		expect(screen.getAllByText(/^DEMO\d+ details$/)).toHaveLength(2);
		expect(screen.getByRole('button', { name: 'Page 2' })).toHaveAttribute('aria-current', 'page');
		screen.getByRole('button', { name: 'Page 1' }).click();
		// The filters stay as the address has them.
		expect(goto).toHaveBeenCalledWith('/routing/audit?departure=KIND&page=1', expect.anything());
	});

	it('says so when no flight matches', async () => {
		await show('?group=unstaffed', [FULL]);
		expect(screen.getByRole('heading', { name: 'No flights match' })).toBeInTheDocument();
		expect(screen.queryByRole('table', { name: /^Flights/ })).not.toBeInTheDocument();
	});
});

describe("the watch list's link to the audit", () => {
	/** `/routing` in its dev demo, as a member with the role or without it. */
	async function showRouting(query: string) {
		const url = new URL(`https://tools.example/routing${query}`);
		page.url = url as typeof page.url;
		const cookies = { get: () => undefined };
		const event = { url, fetch, platform: undefined, locals: { session: null }, cookies, depends };
		render(RoutingPage, { props: { data: await loadRouting(event as never) } } as never);
	}

	// `demo=none` is a member on no position, who has no Settings panel.
	it.each(['?demo&auditor', '?demo=none&auditor'])(
		'shows in the header to a member with the training:admin role: %s',
		async (query) => {
			await showRouting(query);
			expect(screen.getByRole('link', { name: 'Routing audit' })).toHaveAttribute(
				'href',
				'/routing/audit?demo&auditor'
			);
		}
	);

	it('is not shown to one without it', async () => {
		await showRouting('?demo');
		expect(screen.queryByRole('link', { name: 'Routing audit' })).not.toBeInTheDocument();
	});

	it.each([
		[['member', 'training:admin'], '/routing/audit'],
		[['member', 'training:mentor'], undefined]
	])('goes by the roles in the session: %s', async (roles, link) => {
		const url = new URL('https://tools.example/routing');
		// Nothing is read: the watch fails to load, and the link doesn't depend on it.
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const offline = () => Promise.reject(new Error('offline'));
		const session = { user: { cid: '1000001' }, roles };
		const data = await loadRouting({
			url,
			fetch: offline,
			platform: { env: {} },
			locals: { session },
			cookies: { get: () => undefined },
			depends
		} as never);
		expect(data).toMatchObject({ signedIn: true });
		expect((data as { auditLink?: string }).auditLink).toBe(link);
		vi.restoreAllMocks();
	});
});
