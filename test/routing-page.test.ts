import { fireEvent, render, screen, within } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Page from '../src/routes/routing/+page.svelte';
import { chime } from '../src/lib/routing/alerts';

// jsdom has no Web Audio: count the chimes instead of playing them.
vi.mock('../src/lib/routing/alerts', async (original) => ({
	...(await original<typeof import('../src/lib/routing/alerts')>()),
	chime: vi.fn()
}));

afterEach(() => {
	vi.useRealTimers();
	vi.mocked(chime).mockClear();
	localStorage.clear();
});

// Invented values throughout.
function show(watch: unknown = { scope: { kind: 'all' }, flights: [] }, sample = false) {
	return render(Page, { props: { data: { sample, watch } as never } } as never);
}

const flagged = {
	callsign: 'TST9',
	departure: 'KIND',
	arrival: 'KORD',
	aircraftType: 'B738',
	altitude: 36000,
	filedRoute: 'SMPXX',
	status: 'ground',
	issues: [{ kind: 'reroute', summary: 'SMPAA SMPAB' }],
	route: { id: 'T', text: 'SMPAA SMPAB' },
	rnavRoute: { id: 'R', text: 'SMPRA SMPRR1', needs: 'RNAV 1' },
	navBasis: 'equipment'
};

describe('route page', () => {
	it('lists flights needing attention, each opening to its details', () => {
		show({ scope: { kind: 'all' }, flights: [flagged] });
		expect(screen.getByRole('heading', { level: 1, name: 'Routing' })).toBeInTheDocument();
		expect(
			screen.getByRole('heading', { level: 2, name: 'Needs attention (1)' })
		).toBeInTheDocument();
		expect(screen.getByText('Reroute')).toBeInTheDocument();
		// The one inside the row; jsdom counts a closed row's content, which browsers hide.
		const row = screen.getByText('TST9').closest('details')!;
		expect(within(row).getByRole('button', { name: "Copy TST9's new route" })).toBeInTheDocument();
		expect(screen.getByText('Amend the route to')).toBeInTheDocument();
		expect(screen.getByText('Amend route to SMPAA SMPAB')).toBeInTheDocument();
		expect(screen.getByText('SMPAA SMPAB', { selector: 'p' })).toBeInTheDocument();
	});

	it('swaps in the RNAV route once the pilot confirms RNAV', async () => {
		show({ scope: { kind: 'all' }, flights: [flagged] });
		const confirm = screen.getByRole('button', { name: 'Pilot confirms RNAV 1' });
		expect(confirm).toHaveAttribute('aria-pressed', 'false');
		await fireEvent.click(confirm);
		expect(confirm).toHaveAttribute('aria-pressed', 'true');
		expect(screen.getByText('SMPRA SMPRR1', { selector: 'p' })).toBeInTheDocument();
		expect(screen.getByText('Amend the route to (RNAV 1 route)')).toBeInTheDocument();
		// The row's one line follows it.
		expect(screen.getByText('Amend route to SMPRA SMPRR1')).toBeInTheDocument();
		expect(screen.getByRole('slider', { name: /Sound/ })).toHaveValue('60');
	});

	const besideRow = (callsign: string) => {
		const item = screen.getByText(callsign).closest('li')!;
		return [...item.querySelectorAll('button')].filter((b) => !b.closest('details'));
	};
	const names = (buttons: HTMLElement[]) =>
		buttons.map((b) => b.getAttribute('aria-label') || b.textContent?.trim());

	it('puts the CRC command beside a closed row for a connected flight', async () => {
		show({ scope: { kind: 'all' }, flights: [flagged] });
		expect(names(besideRow('TST9'))).toEqual(["Copy TST9's CRC command"]);
		// It copies what the row asks for: the conventional route, until RNAV is confirmed.
		const copied = vi.fn().mockResolvedValue(undefined);
		Object.assign(navigator, { clipboard: { writeText: copied } });
		await fireEvent.click(besideRow('TST9')[0]);
		expect(copied).toHaveBeenCalledWith('.am RTE SMPAA SMPAB');
	});

	it('puts the route, not the command, beside a closed row for a prefile', async () => {
		show({ scope: { kind: 'all' }, flights: [{ ...flagged, status: 'prefile' }] });
		expect(names(besideRow('TST9'))).toEqual(["Copy TST9's new route"]);
		const copied = vi.fn().mockResolvedValue(undefined);
		Object.assign(navigator, { clipboard: { writeText: copied } });
		await fireEvent.click(besideRow('TST9')[0]);
		expect(copied).toHaveBeenCalledWith('SMPAA SMPAB');
	});

	it('offers the route and the CRC command inside a connected row', async () => {
		show({ scope: { kind: 'all' }, flights: [flagged] });
		const row = screen.getByText('TST9').closest('details')!;
		expect(within(row).getByRole('button', { name: "Copy TST9's new route" })).toBeInTheDocument();
		const command = within(row).getByRole('button', { name: "Copy TST9's CRC command" });
		const copied = vi.fn().mockResolvedValue(undefined);
		Object.assign(navigator, { clipboard: { writeText: copied } });
		await fireEvent.click(command);
		expect(copied).toHaveBeenCalledWith('.am RTE SMPAA SMPAB');
		expect(within(row).getByText(/in the Messages window and click TST9/)).toBeInTheDocument();
	});

	it('gives a prefile the route only, with no CRC command', () => {
		show({ scope: { kind: 'all' }, flights: [{ ...flagged, status: 'prefile' }] });
		const row = screen.getByText('TST9').closest('details')!;
		expect(within(row).getByRole('button', { name: "Copy TST9's new route" })).toBeInTheDocument();
		expect(within(row).queryByRole('button', { name: /CRC command/ })).not.toBeInTheDocument();
		expect(within(row).queryByText(/Messages window/)).not.toBeInTheDocument();
	});

	it('hides the copy button beside the row once the row is open', async () => {
		show({ scope: { kind: 'all' }, flights: [flagged] });
		const item = screen.getByText('TST9').closest('li')!;
		const row = item.querySelector('details')!;
		row.open = true;
		row.dispatchEvent(new Event('toggle'));
		await tick();
		expect([...item.querySelectorAll('button')].filter((b) => !b.closest('details'))).toEqual([]);
	});

	it('gives a Confirm RNAV row a copy button beside it until the pilot confirms', async () => {
		const asked = {
			...flagged,
			callsign: 'TST7',
			filedRoute: 'SMPRA SMPRR1',
			issues: [{ kind: 'confirm-rnav', summary: 'SMPRA SMPRR1' }]
		};
		show({ scope: { kind: 'all' }, flights: [asked] });
		expect(names(besideRow('TST7'))).toEqual(["Copy TST7's CRC command"]);
		await fireEvent.click(screen.getByRole('button', { name: 'Pilot confirms RNAV 1' }));
		expect(besideRow('TST7')).toEqual([]);
	});

	it('keeps an open row open when the list refreshes', async () => {
		const page = show({ scope: { kind: 'all' }, flights: [flagged] });
		const row = screen.getByText('TST9').closest('details')!;
		expect(row.open).toBe(false);
		row.open = true;
		row.dispatchEvent(new Event('toggle'));
		await tick();
		// The 15-second refresh: new data, same flight.
		await page.rerender({
			data: { sample: false, watch: { scope: { kind: 'all' }, flights: [{ ...flagged }] } }
		} as never);
		await tick();
		expect(screen.getByText('TST9').closest('details')!.open).toBe(true);
	});

	it('chimes five seconds after a new flight, at the chosen volume', async () => {
		vi.useFakeTimers();
		localStorage.setItem('ict:route:volume', '80');
		const empty = { scope: { kind: 'all' }, flights: [] };
		const page = show(empty);
		await tick();
		await page.rerender({
			data: { sample: false, watch: { scope: { kind: 'all' }, flights: [flagged] } }
		} as never);
		await tick();
		vi.advanceTimersByTime(4999);
		expect(chime).not.toHaveBeenCalled();
		vi.advanceTimersByTime(1);
		expect(chime).toHaveBeenCalledExactlyOnceWith(80);
	});

	it("doesn't chime for a flight that's gone before the delay is up", async () => {
		vi.useFakeTimers();
		const empty = { scope: { kind: 'all' }, flights: [] };
		const page = show(empty);
		await tick();
		await page.rerender({
			data: { sample: false, watch: { scope: { kind: 'all' }, flights: [flagged] } }
		} as never);
		await tick();
		await page.rerender({ data: { sample: false, watch: empty } } as never);
		await tick();
		vi.advanceTimersByTime(5000);
		expect(chime).not.toHaveBeenCalled();
	});

	it('previews the chime when the volume moves, and keeps the choice', async () => {
		show({ scope: { kind: 'all' }, flights: [] });
		const slider = screen.getByRole('slider', { name: /Sound/ });
		await fireEvent.input(slider, { target: { value: '30' } });
		await fireEvent.change(slider);
		expect(chime).toHaveBeenCalledWith(30);
		expect(localStorage.getItem('ict:route:volume')).toBe('30');
	});

	it('asks the controller to confirm RNAV for a filed RNAV route, then clears it', async () => {
		const asked = {
			...flagged,
			callsign: 'TST8',
			filedRoute: 'SMPRA SMPRR1',
			issues: [{ kind: 'confirm-rnav', summary: 'SMPRA SMPRR1' }]
		};
		show({ scope: { kind: 'all' }, flights: [asked] });
		expect(screen.getByText('Confirm RNAV')).toBeInTheDocument();
		// Laid out like a reroute row: the route to amend to, the filed route, the confirm button.
		expect(screen.getByText('Amend the route to')).toBeInTheDocument();
		expect(screen.getByText('Amend route to SMPAA SMPAB')).toBeInTheDocument();
		expect(screen.getByText('SMPAA SMPAB', { selector: 'p' })).toBeInTheDocument();
		expect(screen.getByText('SMPRA SMPRR1', { selector: 'span' })).toBeInTheDocument();
		await fireEvent.click(screen.getByRole('button', { name: 'Pilot confirms RNAV 1' }));
		expect(screen.getByText('The filed route is correct. No amendment.')).toBeInTheDocument();
		expect(screen.getByText('RNAV 1 confirmed: filed route is correct')).toBeInTheDocument();
	});

	it('says when nothing needs attention, and shows the airports watched as chips', () => {
		show({
			scope: { kind: 'session', callsigns: ['IND_APP'], airports: ['KIND', 'KMQJ'] },
			flights: []
		});
		expect(screen.getByText('Nothing needs attention')).toBeInTheDocument();
		const watched = screen.getByRole('list', { name: 'Departure airports watched' });
		expect(
			within(watched)
				.getAllByRole('listitem')
				.map((li) => li.textContent?.trim())
		).toEqual(['KIND', 'KMQJ']);
	});

	it('shows no airports when watching all of Indy Center', () => {
		show();
		expect(
			screen.queryByRole('list', { name: 'Departure airports watched' })
		).not.toBeInTheDocument();
		expect(screen.queryByText(/all of Indy Center/)).not.toBeInTheDocument();
	});

	it('warns that sample routes are invented', () => {
		show(undefined, true);
		expect(screen.getByText('Sample routes')).toBeInTheDocument();
	});

	it('says so when the list cannot load', () => {
		show(null);
		expect(screen.getByText(/couldn't load the flights to watch/)).toBeInTheDocument();
	});

	it('keeps the sound in a Settings panel of its own, there even when the list fails', () => {
		show(null);
		const settings = screen.getByRole('region', { name: 'Settings' });
		expect(within(settings).getByRole('slider', { name: /Sound/ })).toBeInTheDocument();
	});
});
