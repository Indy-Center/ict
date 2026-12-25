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
function show(
	watch: unknown = { scope: { kind: 'all', staffed: [] }, flights: [] },
	sample = false
) {
	return render(Page, { props: { data: { signedIn: true, sample, watch } as never } } as never);
}

/** An approach's scope, or a tower's. */
const session = (airports: string[], staffed: string[] = [], level = 'tracon') => ({
	kind: 'session',
	level,
	callsigns: ['IND_APP'],
	airports,
	staffed
});

const flagged = {
	callsign: 'TST9',
	departure: 'KIND',
	arrival: 'KORD',
	aircraftType: 'B738',
	altitude: 36000,
	filedRoute: 'SMPXX',
	status: 'ground',
	settlement: {
		kind: 'issue',
		issue: 'reroute',
		filed: null,
		route: { id: 'T', source: 'adar', text: 'SMPAA SMPAB', label: null },
		askRoute: { id: 'R', source: 'adar', text: 'SMPRA SMPRR1', label: null },
		note: null
	},
	navBasis: { departure: 'unsure', arrival: 'unsure' }
};
/** The same flight, settled another way. */
const settledAs = (extra: object) => ({
	...flagged,
	settlement: { ...flagged.settlement, ...extra }
});

describe('route page', () => {
	it('lists flights needing attention, each opening to its details', () => {
		show({ scope: { kind: 'all', staffed: [] }, flights: [flagged] });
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
		show({ scope: { kind: 'all', staffed: [] }, flights: [flagged] });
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

	it('puts the route beside a closed row, for the route it asks for', async () => {
		show({ scope: { kind: 'all', staffed: [] }, flights: [flagged] });
		expect(names(besideRow('TST9'))).toEqual(["Copy TST9's new route"]);
		// It copies what the row asks for: the conventional route, until RNAV is confirmed.
		const copied = vi.fn().mockResolvedValue(undefined);
		Object.assign(navigator, { clipboard: { writeText: copied } });
		await fireEvent.click(besideRow('TST9')[0]);
		expect(copied).toHaveBeenCalledWith('SMPAA SMPAB');
	});

	it('gives a connected flight the two CRC commands in order, .fp then .am RTE', async () => {
		show({ scope: { kind: 'all', staffed: [] }, flights: [flagged] });
		const row = screen.getByText('TST9').closest('details')!;
		const copied = vi.fn().mockResolvedValue(undefined);
		Object.assign(navigator, { clipboard: { writeText: copied } });
		const steps = within(row).getAllByRole('listitem');
		expect(steps.map((li) => li.querySelector('p')?.textContent?.trim())).toEqual([
			'.fp TST9',
			'.am RTE SMPAA SMPAB'
		]);
		await fireEvent.click(
			within(row).getByRole('button', { name: "Copy TST9's Flight Plan Editor command" })
		);
		expect(copied).toHaveBeenLastCalledWith('.fp TST9');
		await fireEvent.click(
			within(row).getByRole('button', { name: "Copy TST9's route amendment command" })
		);
		expect(copied).toHaveBeenLastCalledWith('.am RTE SMPAA SMPAB');
		// ATM gives the clearance by voice, so no .rte step.
		expect(within(row).queryByText('.rte')).not.toBeInTheDocument();
	});

	it('gives a prefile the route only, with no CRC commands until it connects', () => {
		show({ scope: { kind: 'all', staffed: [] }, flights: [{ ...flagged, status: 'prefile' }] });
		const row = screen.getByText('TST9').closest('details')!;
		expect(within(row).getByRole('button', { name: "Copy TST9's new route" })).toBeInTheDocument();
		expect(within(row).queryByText(/Messages window/)).not.toBeInTheDocument();
		expect(within(row).queryByText('.fp TST9')).not.toBeInTheDocument();
		expect(within(row).queryByRole('button', { name: /command/ })).not.toBeInTheDocument();
	});

	it('hides the copy button beside the row once the row is open', async () => {
		show({ scope: { kind: 'all', staffed: [] }, flights: [flagged] });
		const item = screen.getByText('TST9').closest('li')!;
		const row = item.querySelector('details')!;
		row.open = true;
		row.dispatchEvent(new Event('toggle'));
		await tick();
		expect([...item.querySelectorAll('button')].filter((b) => !b.closest('details'))).toEqual([]);
	});

	it('asks nothing when the plan settles the route', () => {
		show({ scope: { kind: 'all', staffed: [] }, flights: [settledAs({ askRoute: null })] });
		expect(screen.getByText('Amend route to SMPAA SMPAB')).toBeInTheDocument();
		expect(screen.queryByRole('button', { name: /Pilot confirms/ })).not.toBeInTheDocument();
		expect(screen.queryByText(/Only if the pilot confirms/)).not.toBeInTheDocument();
	});

	it('marks the only route as one to give if the pilot confirms RNAV 1', () => {
		show({ scope: { kind: 'all', staffed: [] }, flights: [settledAs({ route: null })] });
		expect(screen.getByText('Amend route to SMPRA SMPRR1 (if RNAV 1)')).toBeInTheDocument();
		expect(screen.getByText('Amend the route to (RNAV 1 route)')).toBeInTheDocument();
		expect(screen.getByText('Only if the pilot confirms RNAV 1.')).toBeInTheDocument();
		expect(screen.queryByRole('button', { name: /Pilot confirms/ })).not.toBeInTheDocument();
	});

	it('says above the route to amend to why the filed route was ruled out', () => {
		const note = 'Filed a route needing RNAV 1, but the plan shows an invented reason.';
		show({ scope: { kind: 'all', staffed: [] }, flights: [settledAs({ askRoute: null, note })] });
		const above = screen
			.getByText(note)
			.compareDocumentPosition(screen.getByText('Amend the route to'));
		expect(above & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
	});

	const coordinate = (extra: object = {}) =>
		settledAs({
			issue: 'coordinate',
			filed: { id: 'SMPINDO2', source: 'cdr', text: 'SMPFC SMPFD', label: 'SMPINDO2' },
			askRoute: null,
			...extra
		});

	it('asks for coordination on a filed CDR that needs it, with the route that applies', () => {
		show({ scope: { kind: 'all', staffed: [] }, flights: [coordinate()] });
		const row = screen.getByText('TST9').closest('li')!;
		expect(within(row).getByText('CDR: coordinate')).toBeInTheDocument();
		expect(within(row).queryByText('Reroute')).not.toBeInTheDocument();
		expect(row).toHaveTextContent(
			'Filed CDR SMPINDO2, which needs coordination with traffic management before it is used.'
		);
		expect(within(row).getByText('Or amend to the route that applies:')).toBeInTheDocument();
		expect(within(row).getByText('SMPAA SMPAB', { selector: 'p' })).toBeInTheDocument();
		expect(within(row).getByText('.am RTE SMPAA SMPAB')).toBeInTheDocument();
		// The closed row names no route, so there's none to copy beside it.
		expect(besideRow('TST9')).toEqual([]);
	});

	it('offers no route on a coordination CDR when none applies', () => {
		show({ scope: { kind: 'all', staffed: [] }, flights: [coordinate({ route: null })] });
		const row = screen.getByText('TST9').closest('li')!;
		expect(within(row).getByText('CDR: coordinate')).toBeInTheDocument();
		expect(within(row).queryByText(/Or amend to/)).not.toBeInTheDocument();
		expect(within(row).queryByText(/Messages window/)).not.toBeInTheDocument();
		expect(within(row).queryByRole('button', { name: /Copy/ })).not.toBeInTheDocument();
	});

	it('says what the plan shows of RNAV 1, by phase where they differ', () => {
		const other = { ...flagged, callsign: 'TST8' };
		const navBasis = { departure: 'shown', arrival: 'ruled-out' };
		show({ scope: { kind: 'all', staffed: [] }, flights: [flagged, { ...other, navBasis }] });
		const row = (callsign: string) => screen.getByText(callsign).closest('details')!;
		expect(row('TST9')).toHaveTextContent('RNAV 1: unsure from the plan');
		expect(row('TST8')).toHaveTextContent(
			'RNAV 1: shown by the plan for departures, ruled out by the plan for arrivals'
		);
	});

	it('keeps an open row open when the list refreshes', async () => {
		const page = show({ scope: { kind: 'all', staffed: [] }, flights: [flagged] });
		const row = screen.getByText('TST9').closest('details')!;
		expect(row.open).toBe(false);
		row.open = true;
		row.dispatchEvent(new Event('toggle'));
		await tick();
		// The 15-second refresh: new data, same flight.
		await page.rerender({
			data: {
				signedIn: true,
				sample: false,
				watch: { scope: { kind: 'all', staffed: [] }, flights: [{ ...flagged }] }
			}
		} as never);
		await tick();
		expect(screen.getByText('TST9').closest('details')!.open).toBe(true);
	});

	it('chimes five seconds after a new flight, at the chosen volume', async () => {
		vi.useFakeTimers();
		localStorage.setItem('ict:route:volume', '80');
		const empty = { scope: { kind: 'all', staffed: [] }, flights: [] };
		const page = show(empty);
		await tick();
		await page.rerender({
			data: {
				signedIn: true,
				sample: false,
				watch: { scope: { kind: 'all', staffed: [] }, flights: [flagged] }
			}
		} as never);
		await tick();
		vi.advanceTimersByTime(4999);
		expect(chime).not.toHaveBeenCalled();
		vi.advanceTimersByTime(1);
		expect(chime).toHaveBeenCalledExactlyOnceWith(80);
	});

	it("doesn't chime for a flight that's gone before the delay is up", async () => {
		vi.useFakeTimers();
		const empty = { scope: { kind: 'all', staffed: [] }, flights: [] };
		const page = show(empty);
		await tick();
		await page.rerender({
			data: {
				signedIn: true,
				sample: false,
				watch: { scope: { kind: 'all', staffed: [] }, flights: [flagged] }
			}
		} as never);
		await tick();
		await page.rerender({ data: { signedIn: true, sample: false, watch: empty } } as never);
		await tick();
		vi.advanceTimersByTime(5000);
		expect(chime).not.toHaveBeenCalled();
	});

	it('previews the chime when the volume moves, and keeps the choice', async () => {
		show({ scope: { kind: 'all', staffed: [] }, flights: [] });
		const slider = screen.getByRole('slider', { name: /Sound/ });
		await fireEvent.input(slider, { target: { value: '30' } });
		await fireEvent.change(slider);
		expect(chime).toHaveBeenCalledWith(30);
		expect(localStorage.getItem('ict:route:volume')).toBe('30');
	});

	it('says when nothing needs attention, and shows the airports watched as chips', () => {
		show({
			scope: session(['KIND', 'KMQJ']),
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

	it('says so when every airport is staffed below, with no empty list of chips', () => {
		show({ scope: session(['KIND'], ['KIND']), flights: [flagged] });
		expect(screen.queryByText('TST9')).not.toBeInTheDocument();
		expect(screen.getByText(/Every airport you cover is staffed below you/)).toBeInTheDocument();
		expect(
			screen.queryByRole('list', { name: 'Departure airports watched' })
		).not.toBeInTheDocument();
	});

	describe('picking departure airports', () => {
		const pick = (flights: unknown[] = [flagged]) => ({
			scope: { kind: 'pick', airports: ['KCVG', 'KIND'] },
			flights
		});
		const chip = (code: string) => screen.getByRole('button', { name: code });
		const refresh = (watch: unknown) =>
			({ data: { signedIn: true, sample: false, watch } }) as never;

		it('hides and shows an airport, and keeps the choice', async () => {
			const page = show(pick());
			expect(chip('KIND')).toHaveAttribute('aria-pressed', 'true');
			await fireEvent.click(chip('KIND'));
			expect(chip('KIND')).toHaveAttribute('aria-pressed', 'false');
			expect(screen.queryByText('TST9')).not.toBeInTheDocument();
			expect(
				screen.getByRole('heading', { level: 2, name: 'Needs attention (0)' })
			).toBeInTheDocument();
			page.unmount();
			show(pick());
			expect(screen.queryByText('TST9')).not.toBeInTheDocument();
			await fireEvent.click(chip('KIND'));
			expect(screen.getByText('TST9')).toBeInTheDocument();
		});

		it('turns every airport off and on, and says when none are left', async () => {
			show(pick());
			await fireEvent.click(screen.getByRole('button', { name: 'Hide all' }));
			expect(
				screen.getByText('Every departure airport is turned off in Settings.')
			).toBeInTheDocument();
			await fireEvent.click(screen.getByRole('button', { name: 'Show all' }));
			expect(screen.getByText('TST9')).toBeInTheDocument();
		});

		it("doesn't chime for an airport turned off, or for turning it on", async () => {
			vi.useFakeTimers();
			const page = show(pick([]));
			await fireEvent.click(chip('KIND'));
			await page.rerender(refresh(pick()));
			await tick();
			vi.advanceTimersByTime(6000);
			await fireEvent.click(chip('KIND'));
			await tick();
			vi.advanceTimersByTime(6000);
			expect(screen.getByText('TST9')).toBeInTheDocument();
			expect(chime).not.toHaveBeenCalled();
		});

		it('offers it to no one whose position decides their airports', () => {
			show({ scope: session(['KIND'], [], 'cab'), flights: [] });
			expect(screen.queryByText('Departure airports')).not.toBeInTheDocument();
		});
	});

	describe('positions staffed below', () => {
		const setting = () => screen.queryByRole('switch', { name: /Show staffed positions below/ });
		const refresh = (watch: unknown) =>
			({ data: { signedIn: true, sample: false, watch } }) as never;

		it('lists their flights and airports once the member asks, and keeps the choice', async () => {
			const watch = { scope: session(['KIND', 'KMQJ'], ['KIND']), flights: [flagged] };
			const page = show(watch);
			expect(screen.queryByText('TST9')).not.toBeInTheDocument();
			expect(screen.queryByText('KIND')).not.toBeInTheDocument();
			expect(setting()).not.toBeChecked();
			await fireEvent.click(setting()!);
			expect(screen.getByText('TST9')).toBeInTheDocument();
			expect(screen.getByText('KIND')).toBeInTheDocument();
			page.unmount();
			show(watch);
			await tick();
			expect(setting()).toBeChecked();
			expect(screen.getByText('TST9')).toBeInTheDocument();
		});

		it('offers it to a TRACON and center, not to a cab or a member picking airports', () => {
			for (const [scope, offered] of [
				[session(['KIND']), true],
				[{ kind: 'all', staffed: [] }, true],
				[session(['KIND'], [], 'cab'), false],
				[{ kind: 'pick', airports: ['KIND'] }, false]
			] as const) {
				const page = show({ scope, flights: [] });
				expect(setting() !== null).toBe(offered);
				page.unmount();
			}
		});

		it('chimes when a position below signs off, not when the member turns it on', async () => {
			vi.useFakeTimers();
			const watch = (staffed: string[]) => ({
				scope: { kind: 'all', staffed },
				flights: [flagged]
			});
			const page = show(watch(['KIND']));
			await tick();
			await fireEvent.click(setting()!);
			await tick();
			vi.advanceTimersByTime(6000);
			await fireEvent.click(setting()!);
			await tick();
			expect(chime).not.toHaveBeenCalled();
			await page.rerender(refresh(watch([])));
			await tick();
			vi.advanceTimersByTime(6000);
			expect(chime).toHaveBeenCalledOnce();
		});
	});

	it("tells a member who isn't on a position so, with no list or settings", () => {
		show({ scope: { kind: 'offline' }, flights: [] });
		expect(screen.getByRole('heading', { name: 'Not logged into a position' })).toBeInTheDocument();
		expect(screen.queryByText(/Needs attention/)).not.toBeInTheDocument();
		expect(screen.queryByRole('region', { name: 'Settings' })).not.toBeInTheDocument();
	});

	it('shows a ramp why the tool is empty, with no list or settings', () => {
		show({ scope: { kind: 'unused', reason: 'ramp', callsign: 'IND_RMP' }, flights: [] });
		expect(
			screen.getByRole('heading', { name: "You're not on a position that uses this tool" })
		).toBeInTheDocument();
		expect(screen.getByText(/IND_RMP is a ramp position/)).toBeInTheDocument();
		expect(screen.queryByText(/Needs attention/)).not.toBeInTheDocument();
		expect(screen.queryByRole('region', { name: 'Settings' })).not.toBeInTheDocument();
	});

	it('says the same to a position outside Indy Center', () => {
		const scope = { kind: 'unused', reason: 'outside', callsign: 'ZZZ_CTR' };
		show({ scope, flights: [] });
		expect(
			screen.getByRole('heading', { name: "You're not on a position that uses this tool" })
		).toBeInTheDocument();
		expect(screen.getByText(/ZZZ_CTR isn't an Indy Center position/)).toBeInTheDocument();
	});

	it("says so when the member's sign-in can't be checked", () => {
		render(Page, { props: { data: { signedIn: false, sample: false, watch: null } } } as never);
		expect(screen.getByText(/couldn't check your sign-in/)).toBeInTheDocument();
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
