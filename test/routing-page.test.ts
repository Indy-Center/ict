// @vitest-environment jsdom
import { Toaster } from '@indy-center/centerline-svelte';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { invalidate } from '$app/navigation';
import Page from '../src/routes/routing/+page.svelte';
import { chime } from '../src/lib/routing/alerts';

vi.mock('$app/state', () => ({
	page: { url: new URL('https://tools.example/routing?demo=IND_GND') }
}));
vi.mock('$app/navigation', () => ({ invalidate: vi.fn() }));
// SvelteKit's own needs a started app to read an answer's data; `answer` below writes it plain.
// Nor does its `enhance` answer without one: this one sends the form and hands back the answer.
vi.mock('$app/forms', () => ({
	deserialize: JSON.parse,
	enhance: (form: HTMLFormElement, submit: (input: object) => Promise<unknown>) => {
		form.addEventListener('submit', async (event) => {
			event.preventDefault();
			const formData = new FormData(form);
			let cancelled = false;
			const cancel = () => (cancelled = true);
			const answered = await submit({ formData, formElement: form, cancel });
			if (cancelled) return;
			const init = { method: 'POST', body: formData };
			const result = await fetch(form.getAttribute('action')!, init)
				.then(async (response) => JSON.parse(await response.text()))
				.catch((error) => ({ type: 'error', error }));
			await (answered as (input: object) => Promise<void>)({ result, formElement: form });
		});
	}
}));

// jsdom has no Web Audio: count the chimes instead of playing them.
vi.mock('../src/lib/routing/alerts', async (original) => ({
	...(await original<typeof import('../src/lib/routing/alerts')>()),
	chime: vi.fn()
}));

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllEnvs();
	vi.unstubAllGlobals();
	vi.mocked(chime).mockClear();
	vi.mocked(invalidate).mockClear();
	localStorage.clear();
});

// Invented values throughout.
/** The page's props for a watch, with an empty valid list and no CDR list unless it has them. */
function propsFor(watch: object | null, sample = false) {
	const full = watch && { valid: [], cdrFile: { uploadedAt: null }, ...watch };
	return { data: { signedIn: true, sample, watch: full } } as never;
}

function show(
	watch: object | null = { scope: { kind: 'all', staffed: [] }, flights: [] },
	sample = false
) {
	return render(Page, { props: propsFor(watch, sample) } as never);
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
		route: { artcc: 'ZYY', id: 'T', source: 'adar', text: 'SMPAA SMPAB', label: null },
		note: null
	},
	navBasis: { departure: 'unsure', arrival: 'unsure', pointToPoint: 'shown' },
	unchecked: []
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
		// The one inside the row; jsdom counts a closed row's content, which browsers hide.
		const row = screen.getByText('TST9').closest('details')!;
		expect(within(row.querySelector('summary')!).getByText('Reroute')).toBeInTheDocument();
		expect(within(row).getByRole('button', { name: "Copy TST9's new route" })).toBeInTheDocument();
		// On a line of its own under the callsign and chips, whatever the width.
		expect(
			screen.getByText('SMPAA SMPAB', { selector: 'summary .font-mono' }).closest('.w-full')
		).not.toBeNull();
		// The route is a link to the whole of it in SkyVector.
		expect(screen.getByRole('link', { name: 'SMPAA SMPAB (opens in a new tab)' })).toHaveAttribute(
			'href',
			'https://skyvector.com/?fpl=KIND%20SMPAA%20SMPAB%20KORD'
		);
		// The chip names the route to give.
		expect(within(row).getByText('ADAR T')).toBeInTheDocument();
	});

	it('opens every row to the same rows, in the same order', () => {
		const valid = {
			...flagged,
			callsign: 'TST1',
			settlement: { kind: 'valid', reason: 'no-route', filed: null, route: null }
		};
		show({ scope: { kind: 'all', staffed: [] }, flights: [flagged], valid: [valid] });
		const terms = (callsign: string) =>
			[...screen.getByText(callsign).closest('details')!.querySelectorAll('dt')].map(
				(dt) => dt.textContent
			);
		expect(terms('TST9')).toEqual(['Reroute', 'Remarks', 'Filed', 'Flight', 'Navigation']);
		// The same, without the two that go with a route to give.
		expect(terms('TST1')).toEqual(['Filed', 'Flight', 'Navigation']);
	});

	describe("a flight with records ICT can't evaluate", () => {
		// Two centers' records may share an id, and here a reason too.
		const lost = {
			source: 'adar',
			id: 'SMPR1',
			label: null,
			reason: "class ZYY SMPC isn't defined"
		};
		const unchecked = [
			lost,
			{ source: 'adr', id: 'SMPADR1', label: 'SMPADR1', reason: "criteria ZXX SMPN isn't defined" },
			lost
		];
		const noRoute = { kind: 'valid', reason: 'no-route', filed: null, route: null };
		const cdr = { id: 'SMPINDO2', source: 'cdr', text: 'SMPFC SMPFD', label: 'SMPINDO2' };
		const rows: [string, object, 'flights' | 'valid'][] = [
			['a reroute', flagged, 'flights'],
			['a CDR to coordinate', settledAs({ issue: 'coordinate', filed: cdr }), 'flights'],
			['a valid flight', { ...flagged, settlement: noRoute }, 'valid']
		];
		const shown = (flight: object, list: 'flights' | 'valid') => {
			show({ scope: { kind: 'all', staffed: [] }, flights: [], [list]: [flight] });
			const row = screen.getByText('TST9').closest('details')!;
			return { row, line: within(row.querySelector('summary')!) };
		};

		it.each(rows)('marks the closed row of %s, and opens to each last', (_, flight, list) => {
			const { row, line } = shown({ ...flight, unchecked }, list);
			expect(line.getByText('Not checked')).toBeInTheDocument();
			const last = row.querySelector('dl > div:last-child')!;
			expect(last.querySelector('dt')).toHaveTextContent(/^Not checked$/);
			expect([...last.querySelectorAll('dd')].map((dd) => dd.textContent?.trim())).toEqual([
				"ADAR SMPR1: class ZYY SMPC isn't defined",
				"ADR SMPADR1: criteria ZXX SMPN isn't defined",
				"ADAR SMPR1: class ZYY SMPC isn't defined"
			]);
			expect(last.previousElementSibling!.querySelector('dt')).toHaveTextContent('Navigation');
		});

		it.each(rows)('says nothing of it on %s without any', (_, flight, list) => {
			const { row } = shown(flight, list);
			expect(within(row).queryByText('Not checked')).not.toBeInTheDocument();
		});
	});

	it('gives a route that needs RNAV 1 the plan only lets us assume, unmarked on the line, and asks nothing', () => {
		const assumed = { id: 'R', source: 'adar', text: 'SMPRA SMPRR1', label: null, assumed: true };
		const other = { ...flagged, callsign: 'TST8' };
		show({
			scope: { kind: 'all', staffed: [] },
			flights: [settledAs({ route: assumed }), other]
		});
		const line = (callsign: string) =>
			within(screen.getByText(callsign).closest('details')!.querySelector('summary')!);
		// The open row's Navigation says it's assumed; the line doesn't.
		expect(line('TST9').queryByText('RNAV 1 assumed')).not.toBeInTheDocument();
		expect(line('TST9').getByText('SMPRA SMPRR1')).toBeInTheDocument();
		expect(line('TST8').queryByText('RNAV 1 assumed')).not.toBeInTheDocument();
		expect(screen.queryByRole('button', { name: /Pilot confirms/ })).not.toBeInTheDocument();
		expect(screen.queryByText(/if the pilot confirms|if RNAV 1/)).not.toBeInTheDocument();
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
		const copied = vi.fn().mockResolvedValue(undefined);
		Object.assign(navigator, { clipboard: { writeText: copied } });
		await fireEvent.click(besideRow('TST9')[0]);
		expect(copied).toHaveBeenCalledWith('SMPAA SMPAB');
	});

	it.each(['ground', 'prefile'])(
		'gives a %s flight the remark, the route and the line to read, and no CRC commands',
		async (status) => {
			// Filed through SMPAB, which the route to give ends on.
			const flight = { ...flagged, status, filedRoute: 'SMPXX SMPAB' };
			show({ scope: { kind: 'all', staffed: [] }, flights: [flight] });
			const row = screen.getByText('TST9').closest('details')!;
			const copied = vi.fn().mockResolvedValue(undefined);
			Object.assign(navigator, { clipboard: { writeText: copied } });
			expect(within(row).getByText('FRC/SMPAB', { selector: 'p' })).toBeInTheDocument();
			await fireEvent.click(within(row).getByRole('button', { name: "Copy TST9's remarks" }));
			expect(copied).toHaveBeenLastCalledWith('FRC/SMPAB');
			await fireEvent.click(within(row).getByRole('button', { name: "Copy TST9's new route" }));
			expect(copied).toHaveBeenLastCalledWith('SMPAA SMPAB');
			expect(row).not.toHaveTextContent('Cleared to');
			expect(row).not.toHaveTextContent(/Messages window|\.fp|\.am RTE/);
			expect(within(row).queryByRole('button', { name: /command/ })).not.toBeInTheDocument();
		}
	);

	it("has the route and its remark, and no words, on a closed reroute row's action line", () => {
		// Filed through SMPAB, which the route to give ends on.
		const flight = { ...flagged, filedRoute: 'SMPXX SMPAB' };
		show({ scope: { kind: 'all', staffed: [] }, flights: [flight] });
		const summary = screen.getByText('TST9').closest('summary')!;
		const line = within(summary).getByText('SMPAA SMPAB').closest('.w-full')!;
		expect(line).toHaveTextContent(/^SMPAA SMPAB · FRC\/SMPAB$/);
		// The route is cut short when it's long; the remark never is.
		expect(within(summary).getByText('FRC/SMPAB')).toHaveClass('shrink-0');
	});

	it('gives FRC alone when none of the filed route is kept', () => {
		show({ scope: { kind: 'all', staffed: [] }, flights: [flagged] });
		const row = screen.getByText('TST9').closest('details')!;
		expect(within(row).getByText('FRC', { selector: 'p' })).toBeInTheDocument();
	});

	it('lists the other routes under More routes, each with its notes and a copy button', async () => {
		const others = [
			{
				id: 'LOW',
				source: 'adar',
				label: null,
				text: 'SMPLA SMPLB',
				notes: [],
				needsCoordination: true
			},
			{
				id: 'SMPINDO2',
				source: 'cdr',
				label: 'SMPINDO2',
				text: 'SMPFC SMPFD',
				notes: [],
				needsCoordination: true
			}
		];
		show({ scope: { kind: 'all', staffed: [] }, flights: [{ ...flagged, others }] });
		const more = screen.getByText('More routes (2)').closest('details')!;
		expect(within(more).getByText('ADAR LOW')).toBeInTheDocument();
		// A badge beside the name of every route that needs it, not only a CDR, and no line for it.
		expect(within(more).getAllByText('Needs coordination')).toHaveLength(2);
		expect(within(more).queryByText(/Coordinate with traffic management/)).not.toBeInTheDocument();
		const copied = vi.fn().mockResolvedValue(undefined);
		Object.assign(navigator, { clipboard: { writeText: copied } });
		await fireEvent.click(within(more).getByRole('button', { name: 'Copy CDR SMPINDO2 for TST9' }));
		expect(copied).toHaveBeenLastCalledWith('SMPFC SMPFD');
	});

	describe('a route to give with no fix in it', () => {
		const direct = { artcc: 'ZYY', id: 'D', source: 'adar', text: '', label: null };
		const sky = 'https://skyvector.com/?fpl=KIND%20KORD';

		it('reads DIRECT, closed and open, with only the remark to copy', async () => {
			show({ scope: { kind: 'all', staffed: [] }, flights: [settledAs({ route: direct })] });
			const row = screen.getByText('TST9').closest('details')!;
			const line = within(row.querySelector('summary')!).getByText('DIRECT').closest('.w-full')!;
			expect(line).toHaveTextContent(/^DIRECT · FRC$/);
			expect(names(besideRow('TST9'))).toEqual([]);
			const reroute = within(row).getByText('Reroute', { selector: 'dt' }).parentElement!;
			expect(reroute.querySelector('dd')).toHaveTextContent(/^DIRECT$/);
			expect(within(reroute).getByRole('link')).toHaveAttribute('href', sky);
			const copies = within(row).getAllByRole('button', { name: /^Copy/ });
			expect(names(copies)).toEqual(["Copy TST9's remarks"]);
		});

		it('reads DIRECT among the other routes, to assign and not to copy', () => {
			const others = [{ ...direct, notes: [], needsCoordination: false }];
			show({ scope: { kind: 'all', staffed: [] }, flights: [{ ...flagged, others }] });
			const more = screen.getByText('More routes (1)').closest('details')!;
			expect(within(more).getByText('DIRECT')).toBeInTheDocument();
			expect(names(within(more).getAllByRole('button'))).toEqual(['Assign ADAR D to TST9']);
		});
	});

	it('has no More routes when there are none', () => {
		show({ scope: { kind: 'all', staffed: [] }, flights: [flagged] });
		expect(screen.queryByText(/More routes/)).not.toBeInTheDocument();
	});

	it('hides the copy button beside the row once the row is open', async () => {
		show({ scope: { kind: 'all', staffed: [] }, flights: [flagged] });
		const item = screen.getByText('TST9').closest('li')!;
		const row = item.querySelector('details')!;
		row.open = true;
		row.dispatchEvent(new Event('toggle'));
		await tick();
		expect([...item.querySelectorAll('button')].filter((b) => !b.closest('details'))).toEqual([]);
		// The action line stays: the line pressed is the same open as closed.
		expect(within(row.querySelector('summary')!).getByText('SMPAA SMPAB')).toBeInTheDocument();
	});

	it('says above the route to amend to why the filed route was ruled out', () => {
		const note = 'Filed a route needing RNAV 1, but the plan shows an invented reason.';
		show({ scope: { kind: 'all', staffed: [] }, flights: [settledAs({ note })] });
		const above = screen
			.getByText(note)
			.compareDocumentPosition(screen.getByText('Remarks', { selector: 'dt' }));
		expect(above & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
	});

	const coordinate = (extra: object = {}) =>
		settledAs({
			issue: 'coordinate',
			filed: { id: 'SMPINDO2', source: 'cdr', text: 'SMPFC SMPFD', label: 'SMPINDO2' },
			...extra
		});

	it('asks for coordination on a filed CDR that needs it, with the route that applies', () => {
		show({ scope: { kind: 'all', staffed: [] }, flights: [coordinate()] });
		const row = screen.getByText('TST9').closest('li')!;
		expect(within(row).getByText('CDR: coordinate')).toBeInTheDocument();
		expect(within(row.querySelector('summary')!).queryByText('Reroute')).not.toBeInTheDocument();
		expect(row).toHaveTextContent(
			'Filed CDR SMPINDO2, which needs coordination with traffic management before it is used.'
		);
		expect(within(row).getByText('Or amend to the route that applies:')).toBeInTheDocument();
		expect(within(row).getByText('SMPAA SMPAB', { selector: 'p a' })).toBeInTheDocument();
		// The chip names the CDR the flight is on, not the route offered in its place.
		expect(within(row).getByText('CDR SMPINDO2')).toBeInTheDocument();
		// Its action line, on the closed row's second line as a reroute's is.
		expect(
			within(row).getByText('Coordinate the filed route, or amend to').parentElement
		).toHaveTextContent(/^Coordinate the filed route, or amend to SMPAA SMPAB · FRC$/);
		// The route the line says to amend to can be copied beside it (the user, 2026-12-27).
		expect(names(besideRow('TST9'))).toEqual(["Copy TST9's new route"]);
	});

	it('offers no route on a coordination CDR when none applies', () => {
		show({ scope: { kind: 'all', staffed: [] }, flights: [coordinate({ route: null })] });
		const row = screen.getByText('TST9').closest('li')!;
		expect(within(row).getByText('CDR: coordinate')).toBeInTheDocument();
		expect(within(row).queryByText(/Or amend to/)).not.toBeInTheDocument();
		expect(within(row).getByText('Coordinate the filed route')).toBeInTheDocument();
		expect(within(row).queryByText(/Messages window/)).not.toBeInTheDocument();
		expect(within(row).queryByRole('button', { name: /Copy/ })).not.toBeInTheDocument();
	});

	it('names the navigation the plan shows, by phase where they differ', () => {
		const as = (callsign: string, departure: string, arrival: string, pointToPoint: string) => ({
			...flagged,
			callsign,
			navBasis: { departure, arrival, pointToPoint }
		});
		const flights = [
			flagged,
			as('TST8', 'shown', 'ruled-out', 'shown'),
			as('TST7', 'shown', 'shown', 'shown'),
			as('TST6', 'ruled-out', 'ruled-out', 'shown'),
			as('TST5', 'ruled-out', 'ruled-out', 'ruled-out')
		];
		show({ scope: { kind: 'all', staffed: [] }, flights });
		const navigation = (callsign: string) =>
			screen.getByText(callsign).closest('details')!.querySelector('dl > div:last-child dd');
		// Neither shown nor ruled out: taken as RNAV 1, and marked.
		expect(navigation('TST9')).toHaveTextContent(/^RNAV 1 Assumed$/);
		expect(navigation('TST8')).toHaveTextContent('RNAV 1 on departure, General RNAV on arrival');
		expect(navigation('TST7')).toHaveTextContent(/^RNAV 1$/);
		expect(navigation('TST6')).toHaveTextContent(/^General RNAV$/);
		expect(navigation('TST5')).toHaveTextContent(/^Conventional$/);
	});

	it('keeps an open row open when the list refreshes', async () => {
		const page = show({ scope: { kind: 'all', staffed: [] }, flights: [flagged] });
		const row = screen.getByText('TST9').closest('details')!;
		expect(row.open).toBe(false);
		row.open = true;
		row.dispatchEvent(new Event('toggle'));
		await tick();
		// The 15-second refresh: new data, same flight.
		await page.rerender(
			propsFor({ scope: { kind: 'all', staffed: [] }, flights: [{ ...flagged }] })
		);
		await tick();
		expect(screen.getByText('TST9').closest('details')!.open).toBe(true);
	});

	it('chimes five seconds after a new flight, at the chosen volume', async () => {
		vi.useFakeTimers();
		localStorage.setItem('ict:route:volume', '80');
		const empty = { scope: { kind: 'all', staffed: [] }, flights: [] };
		const page = show(empty);
		await tick();
		await page.rerender(propsFor({ scope: { kind: 'all', staffed: [] }, flights: [flagged] }));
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
		await page.rerender(propsFor({ scope: { kind: 'all', staffed: [] }, flights: [flagged] }));
		await tick();
		await page.rerender(propsFor(empty));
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
		expect(screen.getByText('Nothing needs attention.')).toBeInTheDocument();
		const watched = screen.getByRole('list', { name: 'Departure airports watched' });
		expect(
			within(watched)
				.getAllByRole('listitem')
				.map((li) => li.textContent?.trim())
		).toEqual(['KIND', 'KMQJ']);
	});

	it('names the sweatbox the member is on, whatever their position, and not the live network', () => {
		for (const position of [
			session(['KIND']),
			session(['KIND'], ['KIND']),
			{ kind: 'all', staffed: [] },
			{ kind: 'pick', airports: ['KIND'] }
		]) {
			for (const [universe, name] of [
				['sweatbox1', 'Sweatbox 1'],
				['sweatbox2', 'Sweatbox 2'],
				['live', null]
			]) {
				const page = show({ scope: { ...position, universe }, flights: [] });
				expect(screen.queryByText(/sweatbox/i)?.textContent?.trim() ?? null).toBe(name);
				page.unmount();
			}
		}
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
			await page.rerender(propsFor(pick()));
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
		const setting = () => screen.queryByRole('switch', { name: 'Show positions below' });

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

		it('lists them for an instructor with the switch on, whatever they saved as a controller', async () => {
			for (const saved of [null, 'off']) {
				if (saved) localStorage.setItem('ict:route:below', saved);
				for (const position of [
					{ kind: 'all', staffed: ['KIND'] },
					session(['KIND', 'KMQJ'], ['KIND'])
				]) {
					const page = show({ scope: { ...position, instructor: true }, flights: [flagged] });
					await tick();
					expect(screen.getByText('TST9')).toBeInTheDocument();
					expect(setting()).toBeChecked();
					expect(localStorage.getItem('ict:route:below')).toBe(saved);
					page.unmount();
				}
			}
			// The same member, no longer instructing.
			show({ scope: { kind: 'all', staffed: ['KIND'], instructor: false }, flights: [flagged] });
			expect(screen.queryByText('TST9')).not.toBeInTheDocument();
			expect(setting()).not.toBeChecked();
		});

		it('lets an instructor turn it off, and keeps that apart from their own setting', async () => {
			localStorage.setItem('ict:route:below', 'on');
			const teaching = { kind: 'all', staffed: ['KIND'], instructor: true };
			const page = show({ scope: teaching, flights: [flagged] });
			await tick();
			await fireEvent.click(setting()!);
			expect(setting()).not.toBeChecked();
			expect(screen.queryByText('TST9')).not.toBeInTheDocument();
			page.unmount();
			// Still off when they come back to instruct.
			const again = show({ scope: teaching, flights: [flagged] });
			await tick();
			expect(setting()).not.toBeChecked();
			expect(screen.queryByText('TST9')).not.toBeInTheDocument();
			again.unmount();
			// And what they chose as a controller is as they left it.
			show({ scope: { ...teaching, instructor: false }, flights: [flagged] });
			await tick();
			expect(setting()).toBeChecked();
			expect(screen.getByText('TST9')).toBeInTheDocument();
		});

		it('shows an instructor on a cab everything, with no switch', async () => {
			show({ scope: { ...session(['KIND'], [], 'cab'), instructor: true }, flights: [flagged] });
			await tick();
			expect(setting()).not.toBeInTheDocument();
			expect(screen.getByText('TST9')).toBeInTheDocument();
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
			await page.rerender(propsFor(watch([])));
			await tick();
			vi.advanceTimersByTime(6000);
			expect(chime).toHaveBeenCalledOnce();
		});
	});

	describe('the valid list', () => {
		/** A flight that needs nothing, for this reason. */
		const fine = (callsign: string, reason: string, filed: object | null = null, extra = {}) => ({
			callsign,
			departure: 'KIND',
			arrival: 'KORD',
			aircraftType: 'B738',
			altitude: 36000,
			filedRoute: 'SMPFA SMPFB',
			status: 'ground',
			navBasis: { departure: 'shown', arrival: 'shown' },
			unchecked: [],
			settlement: { kind: 'valid', reason, filed, route: null },
			...extra
		});
		const cdr = { id: 'SMPINDO1', source: 'cdr', text: 'SMPFA SMPFB', label: 'SMPINDO1' };
		const adar = { id: 'T', source: 'adar', text: 'SMPFA SMPFB', label: null };
		const asFiled = fine('TST1', 'as-filed', adar);
		const onCdr = fine('TST2', 'accepted', cdr);
		const noRoute = fine('TST3', 'no-route', null, { status: 'prefile', arrival: 'KMEM' });
		const all = { kind: 'all', staffed: [] };
		const panel = () => screen.getByRole('region', { name: /^Valid/ });
		const row = (callsign: string) => within(panel()).getByText(callsign).closest('li')!;

		it('counts its rows in its title, and says in a chip why each flight is fine', () => {
			show({ scope: all, flights: [flagged], valid: [asFiled, onCdr, noRoute] });
			expect(screen.getByRole('heading', { level: 2, name: 'Valid (3)' })).toBeInTheDocument();
			expect(
				screen.getByRole('heading', { level: 2, name: 'Needs attention (1)' })
			).toBeInTheDocument();
			// One that filed the route that applies is named by that route.
			expect(within(row('TST1')).getByText('ADAR T')).toBeInTheDocument();
			expect(row('TST1')).not.toHaveTextContent('As filed');
			expect(within(row('TST2')).getByText('CDR SMPINDO1')).toBeInTheDocument();
			// One nothing applies to has no chip or badge.
			expect(row('TST3')).not.toHaveTextContent('No adapted route');
			expect(within(panel()).queryByText('TST9')).not.toBeInTheDocument();
		});

		it('gives the type and airports, and marks no prefile', () => {
			show({ scope: all, flights: [], valid: [asFiled, noRoute] });
			expect(row('TST1')).toHaveTextContent('B738');
			expect(row('TST1')).toHaveTextContent('KIND–KORD');
			expect(row('TST3')).toHaveTextContent('KIND–KMEM');
			expect(within(row('TST3')).queryByText('Prefile')).not.toBeInTheDocument();
			expect(row('TST3')).toHaveTextContent('Prefiled');
		});

		it('opens every row, with no reroute where none is given, and keeps it open on a refresh', async () => {
			const watch = { scope: all, flights: [], valid: [asFiled, onCdr, noRoute] };
			const page = show(watch);
			expect(row('TST1').querySelector('details')).not.toBeNull();
			for (const callsign of ['TST1', 'TST2', 'TST3']) {
				expect(within(row(callsign)).queryByText('Reroute')).not.toBeInTheDocument();
			}
			const details = row('TST2').querySelector('details')!;
			expect(details.open).toBe(false);
			// Once, as filed: the route the flight is on isn't repeated.
			expect(within(details).getAllByText('SMPFA SMPFB')).toHaveLength(1);
			details.open = true;
			details.dispatchEvent(new Event('toggle'));
			await tick();
			await page.rerender(propsFor({ ...watch, valid: [asFiled, { ...onCdr }, noRoute] }));
			expect(row('TST2').querySelector('details')!.open).toBe(true);
		});

		describe('with ADRs', () => {
			const adr = (id: string, text: string) => ({ id, source: 'adr', text, label: id });
			const silent = fine('TST5', 'accepted', adr('SMPADR9', 'SMPKA SMPKB SMPYY'), {
				filedRoute: 'SMPXX SMPKB SMPYY'
			});

			it('names the crossing line an ADR matched by, on the chip and among the other routes', () => {
				const byLine = { ...adr('SMPADR7', 'SMPKA SMPKB SMPYY'), label: 'SMPADR7 · line DL901' };
				const other = { ...adr('SMPADR6', 'SMPKC SMPKB SMPYY'), label: 'SMPADR6 · line DL902' };
				show({
					scope: all,
					flights: [{ ...settledAs({ route: byLine }), others: [{ ...other, notes: [] }] }]
				});
				const row = screen.getByText('TST9').closest('details')!;
				expect(
					within(row.querySelector('summary')!).getByText('ADR SMPADR7 · line DL901')
				).toBeInTheDocument();
				expect(within(row).getByText('ADR SMPADR6 · line DL902')).toBeInTheDocument();
			});

			it('says nothing of a silent ADR: a valid row with no chip, badge, note or route of its own', () => {
				show({ scope: all, flights: [], valid: [silent] });
				const line = row('TST5');
				expect(within(line).queryByText(/SMPADR9/)).not.toBeInTheDocument();
				expect(within(line).queryByText('Silent')).not.toBeInTheDocument();
				expect(within(line).queryByText(/ERAM applies/)).not.toBeInTheDocument();
				expect(within(line).queryByText('ADR route')).not.toBeInTheDocument();
				// The ADR's own route, which the plan doesn't have, is nowhere; the filed one is.
				expect(within(line).queryByText('SMPKA SMPKB SMPYY')).not.toBeInTheDocument();
				expect(within(line).getByText('SMPXX SMPKB SMPYY')).toBeInTheDocument();
				expect(within(line).queryByRole('button', { name: /Copy/ })).toBeNull();
			});

			it('says nothing of a silent ADAR either', () => {
				const on = { id: 'SMPR9', source: 'adar', text: 'SMPKA SMPKB', label: null };
				show({ scope: all, flights: [], valid: [fine('TST5', 'accepted', on)] });
				expect(within(row('TST5')).queryByText(/SMPR9/)).not.toBeInTheDocument();
				expect(within(row('TST5')).queryByText('SMPKA SMPKB')).not.toBeInTheDocument();
			});

			it("has no silent ADR's words on a CDR row", () => {
				show({ scope: all, flights: [], valid: [onCdr] });
				expect(within(row('TST2')).queryByText(/ERAM applies/)).not.toBeInTheDocument();
				expect(within(row('TST2')).queryByRole('button', { name: /Copy/ })).toBeNull();
			});

			it('puts no badge on a flight nothing applies to, ADRs ruled out or not', () => {
				const tried = fine('TST6', 'no-route', null, { adrTried: true });
				const out = fine('TST8', 'no-route', null, { adrTried: true, adrsRuledOut: true });
				show({ scope: all, flights: [], valid: [tried, noRoute, out] });
				for (const callsign of ['TST6', 'TST3', 'TST8']) {
					expect(row(callsign)).not.toHaveTextContent(/No adapted route|ADR ruled out/);
				}
			});

			it("names the ADR a flight filed, like any other route it's on", () => {
				const onAdr = fine('TST7', 'as-filed', adr('SMPADR8', 'SMPFA SMPFB'), { adrTried: true });
				show({ scope: all, flights: [], valid: [onAdr] });
				expect(within(row('TST7')).getByText('ADR SMPADR8')).toBeInTheDocument();
				expect(row('TST7')).not.toHaveTextContent('As filed');
				expect(row('TST7')).not.toHaveTextContent('Remarks');
			});
		});

		it('says when no departure is valid', () => {
			show({ scope: all, flights: [], valid: [] });
			expect(within(panel()).getByText('No valid departures.')).toBeInTheDocument();
		});

		it('leaves out an airport turned off in Settings, as the other list does', async () => {
			const scope = { kind: 'pick', airports: ['KCVG', 'KIND'] };
			const elsewhere = { ...asFiled, callsign: 'TST4', departure: 'KCVG' };
			show({ scope, flights: [flagged], valid: [asFiled, elsewhere] });
			await fireEvent.click(screen.getByRole('button', { name: 'KIND' }));
			expect(screen.queryByText('TST9')).not.toBeInTheDocument();
			expect(screen.queryByText('TST1')).not.toBeInTheDocument();
			expect(row('TST4')).toBeInTheDocument();
			expect(screen.getByRole('heading', { level: 2, name: 'Valid (1)' })).toBeInTheDocument();
		});

		it('leaves out an airport staffed below, as the other list does', () => {
			show({ scope: { kind: 'all', staffed: ['KIND'] }, flights: [flagged], valid: [asFiled] });
			expect(screen.getByRole('heading', { level: 2, name: 'Valid (0)' })).toBeInTheDocument();
			expect(screen.queryByText('TST1')).not.toBeInTheDocument();
		});

		it('never chimes, counts or flashes for a flight in it', async () => {
			vi.useFakeTimers();
			const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
			const page = show({ scope: all, flights: [], valid: [] });
			await tick();
			await page.rerender(propsFor({ scope: all, flights: [], valid: [asFiled, onCdr] }));
			await tick();
			// Past the chime's delay, and an odd number of seconds: a flashing title is back to
			// "Routing" on every even one.
			vi.advanceTimersByTime(7000);
			await tick();
			expect(chime).not.toHaveBeenCalled();
			expect(document.title).toMatch(/^Routing/);
			hidden.mockRestore();
		});

		it("says nothing about the CDR list's age", () => {
			show({ scope: all, flights: [], valid: [asFiled] });
			expect(panel()).not.toHaveTextContent('CDR list');
		});
	});

	describe('a reroute to an ADR', () => {
		const all = { kind: 'all', staffed: [] };
		const adr = (id: string, text: string) => ({ id, source: 'adr', text, label: id });
		const first = adr('SMPADR1', 'SMPDPA1 SMPKC SMPYY');
		const second = adr('SMPADR2', 'SMPDPB2 SMPKC SMPYY');
		const third = adr('SMPADR3', 'SMPDPC3 SMPKC SMPYY');
		const given = settledAs({ route: first });
		const tied = [second, third].map((route) => ({ ...route, needsCoordination: false }));
		const watching = (...flights: object[]) => ({ scope: all, flights });

		const item = () => screen.getByText('TST9').closest('li')!;
		const inRow = () => within(item().querySelector('details')!);
		const copyButtons = () => within(item()).getAllByRole('button', { name: /^Copy/ });
		/** What each copy button on the flight's row copies, the closed row's own last. */
		async function copies() {
			const copied = vi.fn().mockResolvedValue(undefined);
			Object.assign(navigator, { clipboard: { writeText: copied } });
			for (const copy of copyButtons()) await fireEvent.click(copy);
			return copied.mock.calls.map(([text]) => text);
		}
		/** The row gives this ADR everywhere: chip, line, route and copy buttons. */
		async function expectGiven({ id, text }: { id: string; text: string }) {
			expect(within(item()).getByText(/^ADR /)).toHaveTextContent(`ADR ${id}`);
			expect(
				within(item()).getByText(text, { selector: 'summary .font-mono' })
			).toBeInTheDocument();
			expect(inRow().getByText(text, { selector: 'p a' })).toBeInTheDocument();
			// None of `SMPXX` is kept, so the remark is FRC alone.
			expect(await copies()).toEqual([text, 'FRC', text]);
		}

		it('names the ADR and gives the whole amended route', async () => {
			show(watching(given));
			await expectGiven(first);
			expect(inRow().getByText('SMPXX')).toBeInTheDocument();
			expect(
				inRow().getByRole('button', { name: "Keep the pilot's filed route" })
			).toBeInTheDocument();
		});

		it('names no ADR on a reroute to any other route', () => {
			show(watching(flagged));
			expect(within(item()).queryByText(/^ADR/)).not.toBeInTheDocument();
		});

		const AS_GOOD = { name: 'Routes as good as the one to give' };

		it('offers none to assign in its place without alternatives', () => {
			show(watching(given));
			expect(screen.queryByRole('list', AS_GOOD)).not.toBeInTheDocument();
			expect(screen.queryByRole('button', { name: /^Assign/ })).not.toBeInTheDocument();
		});

		it('offers those as good to assign, above the route to give, in order', () => {
			show(watching(settledAs({ route: first, alternatives: tied })));
			const list = inRow().getByRole('list', AS_GOOD);
			expect(
				within(list)
					.getAllByRole('button', { name: /^Assign/ })
					.map((button) => button.getAttribute('aria-label'))
			).toEqual(['Assign ADR SMPADR2 to TST9', 'Assign ADR SMPADR3 to TST9']);
			expect(within(list).getByText(second.text)).toBeInTheDocument();
			const below = list.compareDocumentPosition(screen.getByText('Remarks', { selector: 'dt' }));
			expect(below & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
			expect(inRow().queryByRole('radio')).not.toBeInTheDocument();
		});

		it("offers two centers' routes that are alike in all but whose they are", () => {
			const alternatives = ['ZXX', 'ZYY'].map((artcc) => ({ ...tied[0], artcc }));
			show(watching(settledAs({ route: first, alternatives })));
			const list = inRow().getByRole('list', AS_GOOD);
			const assign = { name: 'Assign ADR SMPADR2 to TST9' };
			expect(within(list).getAllByRole('button', assign)).toHaveLength(2);
		});

		it('gives the route a controller assigned everywhere on the row, with no undo', async () => {
			const at = '2026-12-27T14:02:00.000Z';
			const choice = { kind: 'assigned', position: 'IND_GND', at };
			const note = 'Update the requested altitude: FL230 or below.';
			show(watching({ ...settledAs({ route: second, note }), choice }));
			await expectGiven(second);
			expect(inRow().getByText(note)).toBeInTheDocument();
			// A choice is changed by making another: the filed route can still be kept.
			expect(inRow().queryByRole('button', { name: /^Undo/ })).not.toBeInTheDocument();
			expect(inRow().getByRole('button', { name: /^Keep/ })).toBeInTheDocument();
		});
	});

	describe("the controller's controls", () => {
		const all = { kind: 'all', staffed: [] };
		const filed = { id: 'SMPINDO2', source: 'cdr', text: 'SMPFC SMPFD', label: 'SMPINDO2' };
		const coordinate = settledAs({ issue: 'coordinate', filed });
		const onCdr = (route: object | null = flagged.settlement.route) => ({
			...flagged,
			callsign: 'TST2',
			filedRoute: 'SMPFC SMPFD',
			settlement: { kind: 'valid', reason: 'accepted', filed, route }
		});
		const attention = () => screen.getByRole('region', { name: /^Needs attention/ });
		const validPanel = () => screen.getByRole('region', { name: /^Valid/ });
		const keep = "Keep the pilot's filed route";
		const coordinated = 'Coordinated with traffic management';
		const box = (name: string) => screen.getByRole('button', { name });
		const idle = (name: string) => expect(box(name)).not.toHaveAttribute('aria-busy', 'true');
		const button = (name: string) => screen.queryByRole('button', { name });

		/** When the flight's choice was made, which the page is sent whether or not it applies. */
		const choiceAt = '2026-12-27T14:02:00.000Z';
		const by = (kind: string, position: string | null = 'IND_GND') => ({
			choice: { kind, position, at: choiceAt },
			choiceAt
		});
		/** The flight once a choice made it valid. */
		const fine = (reason: string, kind: string, filed: object | null = null) => ({
			...flagged,
			settlement: { kind: 'valid', reason, filed, route: flagged.settlement.route },
			...by(kind)
		});
		const other = (needsCoordination: boolean) => ({
			artcc: 'ZYY',
			id: 'LOW',
			source: 'adar',
			label: null,
			text: 'SMPLA SMPLB',
			notes: [],
			needsCoordination
		});

		it('disables every choice for an observer, and says they are observing', async () => {
			const more = { ...flagged, others: [other(false)] };
			answer({ type: 'success', status: 200 });
			show({ scope: { ...all, observer: true }, flights: [more], valid: [onCdr()] });
			expect(within(attention()).getByText('Observing')).toBeVisible();
			await fireEvent.click(screen.getByText('TST9'));
			await fireEvent.click(screen.getByText(/^More routes/));
			const choices = [keep, 'Assign ADAR LOW to TST9'].map(box);
			for (const choice of choices) {
				expect(choice).toBeDisabled();
				await fireEvent.click(choice);
			}
			expect(sent).toEqual([]);
			// What they only read or copy still works.
			expect(within(attention()).getAllByRole('button', { name: /^Copy/ })[0]).toBeEnabled();
		});

		it('leaves the choices to anyone else, with no word of observing', async () => {
			show({ scope: { ...all, observer: false }, flights: [flagged] });
			expect(screen.queryByText('Observing')).not.toBeInTheDocument();
			await fireEvent.click(screen.getByText('TST9'));
			expect(box(keep)).toBeEnabled();
		});

		/** What the page sent the server, by action. */
		let sent: { address: string; fields: Record<string, unknown> }[];
		/** Stands in for the page's actions. */
		function answer(result: object, ok = true) {
			sent = [];
			const post = async (address: string, { body }: { body: FormData }) => {
				sent.push({ address, fields: Object.fromEntries(body) });
				if (!ok) throw new TypeError('An invented network failure');
				return new Response(JSON.stringify(result));
			};
			vi.stubGlobal('fetch', vi.fn(post));
		}
		beforeEach(() => {
			answer({ type: 'success', status: 204 });
			// jsdom has no modal dialogs: enough of one to open and close.
			HTMLDialogElement.prototype.showModal = function () {
				this.open = true;
			};
			HTMLDialogElement.prototype.close = function () {
				this.open = false;
				this.dispatchEvent(new Event('close'));
			};
		});

		const plan = { callsign: 'TST9', departure: 'KIND', arrival: 'KORD', filedRoute: 'SMPXX' };
		const to = (action: string) => `/routing?/${action}&demo=IND_GND`;
		const question = () => screen.findByRole('alertdialog');
		const reloaded = () => waitFor(() => expect(invalidate).toHaveBeenCalledWith('app:watch'));

		it('asks for coordination before keeping the filed route, then saves it and reloads', async () => {
			show({ scope: all, flights: [flagged] });
			await fireEvent.click(box(keep));
			const asked = await question();
			expect(asked).toHaveAccessibleName('Keep the filed route?');
			expect(asked).toHaveTextContent('TST9 stays on SMPXX.');
			expect(asked).toHaveTextContent('Confirm this was coordinated.');
			expect(sent).toEqual([]);
			await fireEvent.click(within(asked).getByRole('button', { name: 'Coordinated' }));
			await reloaded();
			expect(sent).toEqual([{ address: to('keep'), fields: { ...plan, confirmed: 'true' } }]);
		});

		it.each([
			['keeping the filed route', () => box(keep)],
			['assigning a route that needs coordination', () => button('Assign ADAR LOW to TST9')!]
		])('sends nothing when %s is cancelled', async (_, control) => {
			show({ scope: all, flights: [{ ...flagged, others: [other(true)] }] });
			await fireEvent.click(control());
			await fireEvent.click(within(await question()).getByRole('button', { name: 'Cancel' }));
			await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
			expect(sent).toEqual([]);
			expect(invalidate).not.toHaveBeenCalled();
			// The button is back as it was.
			await waitFor(() => idle(keep));
			// And it can be asked for again.
			await fireEvent.click(control());
			expect(await question()).toBeInTheDocument();
			await fireEvent.click(within(await question()).getByRole('button', { name: 'Cancel' }));
		});

		it('asks about the plan the row showed, though the pilot refiles meanwhile', async () => {
			const page = show({ scope: all, flights: [flagged] });
			await fireEvent.click(box(keep));
			const asked = await question();
			await page.rerender(propsFor({ scope: all, flights: [{ ...flagged, filedRoute: 'SMPYY' }] }));
			await fireEvent.click(within(asked).getByRole('button', { name: 'Coordinated' }));
			await reloaded();
			expect(sent[0].fields.filedRoute).toBe('SMPXX');
		});

		const chosen = { artcc: 'ZYY', source: 'adar', id: 'LOW', route: 'SMPLA SMPLB' };

		it.each([
			['a flight that needs a reroute', { flights: [{ ...flagged, others: [other(false)] }] }],
			[
				'a valid flight',
				{
					flights: [],
					valid: [{ ...fine('as-filed', ''), choice: undefined, others: [other(false)] }]
				}
			],
			['one with a route as good', { flights: [settledAs({ alternatives: [other(false)] })] }]
		])('assigns a route with no coordination to %s without a question', async (_, lists) => {
			show({ scope: all, ...lists });
			await fireEvent.click(button('Assign ADAR LOW to TST9')!);
			await reloaded();
			expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
			expect(sent).toEqual([{ address: to('assign'), fields: { ...plan, ...chosen } }]);
		});

		it('names a route that needs coordination in the question, and sends the answer', async () => {
			show({ scope: all, flights: [{ ...flagged, others: [other(true)] }] });
			await fireEvent.click(button('Assign ADAR LOW to TST9')!);
			const asked = await question();
			expect(asked).toHaveAccessibleName('Assign ADAR LOW?');
			expect(asked).toHaveTextContent('TST9 gets SMPLA SMPLB.');
			await fireEvent.click(within(asked).getByRole('button', { name: 'Coordinated' }));
			await reloaded();
			expect(sent).toEqual([
				{ address: to('assign'), fields: { ...plan, ...chosen, confirmed: 'true' } }
			]);
		});

		it('asks about a route with no fix in it as DIRECT, and sends it empty', async () => {
			show({ scope: all, flights: [{ ...flagged, others: [{ ...other(true), text: '' }] }] });
			await fireEvent.click(button('Assign ADAR LOW to TST9')!);
			const asked = await question();
			expect(asked).toHaveTextContent('TST9 gets DIRECT.');
			await fireEvent.click(within(asked).getByRole('button', { name: 'Coordinated' }));
			await reloaded();
			expect(sent[0].fields).toEqual({ ...plan, ...chosen, route: '', confirmed: 'true' });
		});

		it('assigns a filed CDR the route that applies, without a question', async () => {
			show({ scope: all, flights: [coordinate] });
			const { artcc, source, id, text } = coordinate.settlement.route!;
			// Beside "Coordinated", and named as the route is.
			const assign = within(attention()).getByRole('button', { name: /^Assign ADAR .* to TST9$/ });
			await fireEvent.click(assign);
			await reloaded();
			expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
			expect(sent).toEqual([
				{ address: to('assign'), fields: { ...plan, artcc, source, id, route: text } }
			]);
		});

		it('offers a flight given a route in place of its CDR the coordination still', () => {
			show({ scope: all, flights: [{ ...flagged, ...by('assigned'), cdrToCoordinate: true }] });
			expect(box(coordinated)).toBeInTheDocument();
			expect(button("Keep the pilot's filed route")).not.toBeInTheDocument();
		});

		it.each([
			['a CDR coordinated', { flights: [coordinate] }, () => box(coordinated), 'coordinated'],
			[
				'a CDR returned to the ADAR route',
				{ flights: [], valid: [{ ...onCdr(), callsign: 'TST9', filedRoute: 'SMPXX' }] },
				// Named as the route that applies is.
				() => within(validPanel()).getByRole('button', { name: /^Assign ADAR / }),
				'return'
			],
			[
				'a returned CDR accepted again',
				{ flights: [{ ...settledAs({ filed }), returned: true, ...by('returned') }] },
				() => button('Accept CDR SMPINDO2')!,
				'undo'
			],
			[
				// Fine as filed by the rules, so only the route a controller gave is taken back.
				'the filed route kept on a flight given another, though its own was fine',
				{ flights: [{ ...flagged, ...by('assigned'), validAsFiled: true }] },
				() => button("Keep the pilot's filed route")!,
				'undo'
			]
		])('saves %s without a question', async (_, lists, control, action) => {
			show({ scope: all, ...lists });
			await fireEvent.click(control());
			await reloaded();
			expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
			expect(sent).toEqual([{ address: to(action), fields: plan }]);
		});

		it.each([
			[
				"the server's message",
				{ type: 'failure', status: 409, data: { message: 'An invented refusal.' } },
				true,
				'An invented refusal.'
			],
			[
				'its own on an error',
				{ type: 'error', status: 500 },
				true,
				"We couldn't save that. Try again."
			],
			['its own when nothing answers', {}, false, "We couldn't save that. Try again."]
		])('shows %s when a choice is not saved, and reloads', async (_, result, ok, message) => {
			vi.spyOn(console, 'error').mockImplementation(() => {});
			answer(result, ok);
			render(Toaster);
			show({ scope: all, flights: [coordinate] });
			await fireEvent.click(box(coordinated));
			await reloaded();
			expect((await screen.findAllByText(message)).length).toBeGreaterThan(0);
			await waitFor(() => idle(coordinated));
			vi.mocked(console.error).mockRestore();
		});

		it.each([
			['kept-filed', 'Kept as filed', 'Kept as filed by IND_GND, 1402Z'],
			['cdr-coordinated', 'Coordinated', 'Coordinated by IND_GND, 1402Z'],
			['assigned', 'Manually assigned', 'Assigned by IND_GND, 1402Z']
		])('badges a flight valid as %s, and says whose choice it was', (reason, badge, who) => {
			const kind = reason === 'cdr-coordinated' ? 'coordinated' : reason;
			show({ scope: all, flights: [], valid: [fine(reason, kind, filed)] });
			const row = within(validPanel()).getByText('TST9').closest('details')!;
			expect(within(row.querySelector('summary')!).getByText(badge)).toBeInTheDocument();
			expect(within(row).getByText('Choice').nextElementSibling).toHaveTextContent(who);
			// No Undo (the user, 2026-12-28): another route is assigned from "More routes".
			expect(within(row).queryByRole('button', { name: /^Undo/ })).not.toBeInTheDocument();
		});

		it('says whose choice put a flight in Needs attention, position or not', () => {
			const returned = { ...settledAs({ filed }), returned: true, ...by('returned', null) };
			const assigned = { ...flagged, callsign: 'TST8', ...by('assigned') };
			show({ scope: all, flights: [assigned, returned] });
			const who = (callsign: string) =>
				within(within(attention()).getByText(callsign).closest('details')!).getByText('Choice')
					.nextElementSibling;
			expect(who('TST8')).toHaveTextContent('Assigned by IND_GND, 1402Z');
			expect(who('TST9')).toHaveTextContent('Assigned the route that applies, 1402Z');
			// The badge "Valid" gives an assigned flight, here too; the rules' own route has none.
			const line = (callsign: string) =>
				within(within(attention()).getByText(callsign).closest('summary')!);
			expect(line('TST8').getByText('Manually assigned')).toBeInTheDocument();
			expect(line('TST9').queryByText('Manually assigned')).not.toBeInTheDocument();
		});

		it('keeps no choice in the browser, and reads none from it', () => {
			sessionStorage.setItem(
				'ict:route:overrides',
				JSON.stringify({ 'TST9|KIND|KORD|SMPXX': 'kept-filed' })
			);
			const read = vi.spyOn(Storage.prototype, 'getItem');
			show({ scope: all, flights: [flagged] });
			expect(within(attention()).getByText('TST9')).toBeInTheDocument();
			// Volume and what to show, no more.
			for (const [key] of read.mock.calls) {
				expect(key).toMatch(/^ict:route:(volume|sound|hidden|below|below:instructor)$/);
			}
			read.mockRestore();
			sessionStorage.clear();
		});

		it('offers no way back when no other route applies', () => {
			show({ scope: all, flights: [], valid: [onCdr(null)] });
			expect(within(validPanel()).getByText('CDR SMPINDO2')).toBeInTheDocument();
			expect(
				within(validPanel()).queryByRole('button', { name: /^Assign/ })
			).not.toBeInTheDocument();
		});

		describe('the chime', () => {
			/** Past the delay of any chime a move set off. */
			const wait = async () => {
				await tick();
				vi.advanceTimersByTime(6000);
			};

			const kept = fine('kept-filed', 'kept-filed');
			/** What an undo leaves on the flight: a row with no choice. */
			const undone = { choiceAt: null };

			// Whoever chose: all this page sees is the lists the server sends next.
			it.each([
				['a kept route given up', [kept], { ...flagged, ...undone }],
				[
					'a coordination taken back',
					[fine('cdr-coordinated', 'coordinated', filed)],
					{ ...coordinate, ...undone }
				],
				['a CDR returned', [onCdr()], { ...flagged, callsign: 'TST2', ...by('returned') }],
				[
					'a valid flight assigned another route',
					[{ ...kept, choice: undefined, ...undone }],
					{ ...flagged, ...by('assigned') }
				],
				[
					'a kept flight assigned another route',
					[kept],
					{
						...flagged,
						choice: { kind: 'assigned', position: 'IND_APP', at: '2026-12-27T14:03:00.000Z' },
						choiceAt: '2026-12-27T14:03:00.000Z'
					}
				],
				[
					'an assignment undone once filed',
					[fine('assigned', 'assigned')],
					{ ...flagged, ...undone }
				]
			])('stays silent for %s', async (_, valid, moved) => {
				vi.useFakeTimers();
				const page = show({ scope: all, flights: [], valid });
				await tick();
				await page.rerender(propsFor({ scope: all, flights: [moved] }));
				await wait();
				expect(chime).not.toHaveBeenCalled();
				expect(document.title).toMatch(/^\(1\) Routing/);
				// Nor on the refreshes after it.
				await page.rerender(propsFor({ scope: all, flights: [{ ...moved }] }));
				await wait();
				expect(chime).not.toHaveBeenCalled();
			});

			// Nobody acted between the two reads, though the flight has, or had, a choice.
			it.each([
				[
					'a coordinated CDR once an event route applies',
					fine('cdr-coordinated', 'coordinated', filed),
					{ ...flagged, choiceAt }
				],
				[
					'an assigned route the pilot files away from again',
					{ ...fine('assigned', 'assigned'), filedRoute: 'SMPZZ' },
					{ ...flagged, ...by('assigned') }
				],
				[
					'a returned CDR the pilot files again',
					{ ...fine('as-filed', ''), choice: undefined, filedRoute: 'SMPZZ' },
					{ ...settledAs({ filed }), returned: true, ...by('returned') }
				],
				[
					'a choice undone and the plan refiled',
					kept,
					{ ...flagged, filedRoute: 'SMPYY', ...undone }
				],
				['a kept route whose record cannot be read', kept, flagged]
			])('sounds for %s', async (_, before, after) => {
				vi.useFakeTimers();
				const page = show({ scope: all, flights: [], valid: [before] });
				await tick();
				await page.rerender(propsFor({ scope: all, flights: [after] }));
				await tick();
				vi.advanceTimersByTime(4000);
				expect(chime).not.toHaveBeenCalled();
				vi.advanceTimersByTime(2000);
				expect(chime).toHaveBeenCalledOnce();
			});

			it('sounds for an assigned flight that comes to them as a position below signs off', async () => {
				vi.useFakeTimers();
				const flights = [{ ...flagged, ...by('assigned') }];
				const staffed = { scope: { kind: 'all', staffed: ['KIND'] }, flights };
				const page = show(staffed);
				await tick();
				await page.rerender(propsFor(staffed));
				await tick();
				await page.rerender(propsFor({ scope: all, flights }));
				await wait();
				expect(chime).toHaveBeenCalledOnce();
			});

			it('sounds for a flight not on the last lists that comes with a choice already on it', async () => {
				vi.useFakeTimers();
				// It left the feed and came back, or the member changed position.
				const page = show({ scope: all, flights: [] });
				await tick();
				await page.rerender(propsFor({ scope: all, flights: [{ ...flagged, ...by('assigned') }] }));
				await wait();
				expect(chime).toHaveBeenCalledOnce();
			});

			it('sounds for a new flight that comes in with one that was moved', async () => {
				vi.useFakeTimers();
				const page = show({ scope: all, flights: [], valid: [kept] });
				await tick();
				const flights = [
					{ ...flagged, ...undone },
					{ ...flagged, callsign: 'TST8' }
				];
				await page.rerender(propsFor({ scope: all, flights }));
				await wait();
				expect(chime).toHaveBeenCalledOnce();
			});

			it("doesn't sound for a flight dealt with before its delay is up", async () => {
				vi.useFakeTimers();
				const page = show({ scope: all, flights: [] });
				await tick();
				await page.rerender(propsFor({ scope: all, flights: [flagged] }));
				await tick();
				await page.rerender(propsFor({ scope: all, flights: [], valid: [kept] }));
				await wait();
				expect(chime).not.toHaveBeenCalled();
			});

			it('sounds, with the title flashing, when a refile drops the choice', async () => {
				vi.useFakeTimers();
				const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
				const page = show({ scope: all, flights: [], valid: [kept] });
				await tick();
				await page.rerender(
					propsFor({ scope: all, flights: [{ ...flagged, filedRoute: 'SMPYY', choiceAt }] })
				);
				await wait();
				// An odd number of seconds, while the flashing title shows its alert.
				vi.advanceTimersByTime(1000);
				await tick();
				expect(chime).toHaveBeenCalledOnce();
				expect(document.title).toBe('● Flight needs attention');
				hidden.mockRestore();
			});
		});
	});

	it("tells a member who isn't on a position so, with no list or settings", () => {
		show({ scope: { kind: 'offline' }, flights: [] });
		expect(screen.getByRole('heading', { name: 'Not logged into a position' })).toBeInTheDocument();
		expect(screen.queryByText(/Needs attention/)).not.toBeInTheDocument();
		expect(screen.queryByRole('region', { name: 'Settings' })).not.toBeInTheDocument();
	});

	it('shows a ramp why the tool is empty, with no list or settings', () => {
		show({ scope: { kind: 'unused', callsign: 'IND_RMP' }, flights: [] });
		expect(
			screen.getByRole('heading', { name: "You're not on a position that uses this tool" })
		).toBeInTheDocument();
		expect(screen.getByText(/IND_RMP is a ramp position/)).toBeInTheDocument();
		expect(screen.queryByText(/Needs attention/)).not.toBeInTheDocument();
		expect(screen.queryByRole('region', { name: 'Settings' })).not.toBeInTheDocument();
	});

	it.each([
		[['ZYY'], 'ZYY'],
		[['ZXX', 'ZYY'], 'ZXX and ZYY'],
		[['ZWW', 'ZXX', 'ZYY'], 'ZWW, ZXX and ZYY']
	])('says %j has no routes loaded, with no list or settings', (centers, named) => {
		show({ scope: { kind: 'unloaded', centers }, flights: [] });
		expect(
			screen.getByRole('heading', { name: `No routes loaded for ${named}` })
		).toBeInTheDocument();
		expect(
			screen.getByText(`Routing needs ${named}'s routes in the CMS before it can check departures.`)
		).toBeInTheDocument();
		expect(screen.queryByText(/Needs attention/)).not.toBeInTheDocument();
		expect(screen.queryByRole('region', { name: 'Settings' })).not.toBeInTheDocument();
	});

	it('names the centers with no routes loaded above the lists of the others', () => {
		const unloaded = ['ZXX', 'ZYY'];
		show({ scope: { ...session(['KIND']), unloaded }, flights: [flagged] });
		const notice = screen.getByText('No routes loaded for ZXX and ZYY.');
		const list = screen.getByRole('heading', { name: /Needs attention \(1\)/ });
		expect(notice.compareDocumentPosition(list)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
		expect(screen.getByRole('region', { name: 'Settings' })).toBeInTheDocument();
	});

	it('says nothing of routes loaded when every center has them', () => {
		show({ scope: session(['KIND']), flights: [flagged] });
		expect(screen.queryByText(/No routes loaded/)).not.toBeInTheDocument();
	});

	describe("an instructor's flights on a sweatbox", () => {
		const seat = { universe: 'sweatbox1', instructor: true };
		const teaching = { ...session(['KIND'], [], 'cab'), ...seat };
		const filed = { id: 'SMPINDO2', source: 'cdr', text: 'SMPFC SMPFD', label: 'SMPINDO2' };
		const coordinate = { ...settledAs({ issue: 'coordinate', filed }), callsign: 'TST1' };
		const valid = {
			...flagged,
			callsign: 'TST5',
			settlement: { kind: 'valid', reason: 'no-route', filed: null, route: null }
		};
		const panel = () => screen.queryByRole('region', { name: 'Sweatbox flights' });
		const inPanel = () => within(panel()!);
		const button = (name: string) => screen.getByRole('button', { name });
		/** The form, once "New flight" opened it. */
		const form = () => within(screen.getByRole('dialog', { name: 'New flight on Sweatbox 1' }));
		const field = (name: string) => form().getByLabelText(new RegExp(`^${name}`));
		const opened = () => fireEvent.click(button('New flight'));

		let sent: { address: string; fields: [string, unknown][] }[];
		function answer(result: object | null) {
			sent = [];
			const post = async (address: string, { body }: { body: FormData }) => {
				sent.push({ address, fields: [...body] });
				if (!result) throw new TypeError('An invented network failure');
				return new Response(JSON.stringify(result));
			};
			vi.stubGlobal('fetch', vi.fn(post));
		}
		beforeEach(() => {
			answer({ type: 'success', status: 204 });
			HTMLDialogElement.prototype.showModal = function () {
				this.open = true;
			};
			HTMLDialogElement.prototype.close = function () {
				this.open = false;
				this.dispatchEvent(new Event('close'));
			};
		});
		const to = (action: string) => `?/${action}&demo=IND_GND`;
		const reloaded = () => waitFor(() => expect(invalidate).toHaveBeenCalledWith('app:watch'));

		it('has a panel for an instructor on a sweatbox, whatever their position, and no one else', () => {
			for (const position of [
				session(['KIND'], [], 'cab'),
				session(['KIND']),
				{ kind: 'all', staffed: [] },
				{ kind: 'pick', airports: ['KIND'] }
			]) {
				for (const universe of ['live', 'sweatbox1', 'sweatbox2']) {
					for (const instructor of [true, false]) {
						const page = show({ scope: { ...position, universe, instructor }, flights: [] });
						expect(panel() !== null).toBe(instructor && universe !== 'live');
						page.unmount();
					}
				}
			}
			for (const scope of [{ kind: 'offline' }, { kind: 'unused', callsign: 'IND_RMP' }]) {
				const page = show({ scope, flights: [] });
				expect(panel()).toBeNull();
				page.unmount();
			}
		});

		it('comes before Settings, with the form closed', () => {
			show({ scope: teaching, flights: [] });
			const settings = screen.getByRole('region', { name: 'Settings' });
			expect(panel()!.compareDocumentPosition(settings)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
			expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
		});

		it("puts Delete on each flight's own row, in both lists, and Delete all in the panel", () => {
			show({ scope: teaching, flights: [coordinate, flagged], valid: [valid] });
			for (const callsign of ['TST1', 'TST9', 'TST5']) {
				const row = screen.getByText(callsign).closest('li')!;
				expect(within(row).getByRole('button', { name: `Delete ${callsign}` })).toBeInTheDocument();
			}
			expect(
				inPanel()
					.getAllByRole('button')
					.map((b) => b.textContent!.trim())
			).toEqual(['New flight', 'Delete all']);
		});

		it('puts Amended beside a route to give, and nowhere else, and says so without asking', async () => {
			show({ scope: teaching, flights: [coordinate, flagged], valid: [valid] });
			expect(screen.getAllByRole('button', { name: /amended$/ })).toHaveLength(1);
			const row = screen.getByText('TST9').closest('li')!;
			await fireEvent.click(within(row).getByRole('button', { name: 'TST9 amended' }));
			await reloaded();
			expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
			expect(sent).toEqual([{ address: to('amend'), fields: [['flight', 'TST9|KIND|KORD']] }]);
		});

		it('leaves out a flight the page leaves out', async () => {
			const scope = { kind: 'pick', airports: ['KIND'], ...seat };
			show({ scope, flights: [flagged] });
			expect(button('Delete TST9')).toBeInTheDocument();
			await fireEvent.click(screen.getByRole('button', { name: 'Hide all' }));
			expect(screen.queryByRole('button', { name: /^Delete/ })).toBeNull();
		});

		it("gives a student's rows no way to delete", () => {
			show({ scope: { ...teaching, instructor: false }, flights: [flagged], valid: [valid] });
			expect(screen.queryByRole('button', { name: /Delete/ })).not.toBeInTheDocument();
		});

		it('files what was typed, closes the form, and empties every field', async () => {
			show({ scope: teaching, flights: [] });
			await opened();
			expect(field('Navigation')).toHaveValue('');
			const options = within(field('Navigation')).getAllByRole('option');
			expect(options.slice(1).map((option) => option.textContent)).toEqual([
				'RNAV 1',
				'RNAV 1 (assumed)',
				'General RNAV',
				'Conventional'
			]);
			const typed = {
				Callsign: ['callsign', 'TST3'],
				'Aircraft type': ['aircraftType', 'B738'],
				Departure: ['departure', 'KIND'],
				Arrival: ['arrival', 'KORD'],
				Altitude: ['altitude', 'FL240'],
				Navigation: ['navigation', 'Conventional'],
				Route: ['route', 'SMPXX']
			};
			expect(form().queryByLabelText(/^Remarks/)).not.toBeInTheDocument();
			await waitFor(() => expect(field('Callsign')).toHaveFocus());
			for (const [label, [, value]] of Object.entries(typed)) {
				if (label === 'Navigation') await fireEvent.change(field(label), { target: { value } });
				else await fireEvent.input(field(label), { target: { value } });
				expect(field(label)).toBeRequired();
			}
			await fireEvent.click(button('File flight'));
			await reloaded();
			expect(sent).toEqual([{ address: to('file'), fields: Object.values(typed) }]);
			await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
			await opened();
			for (const label of Object.keys(typed)) expect(field(label)).toHaveValue('');
			await waitFor(() => expect(field('Callsign')).toHaveFocus());
		});

		it('names the flight when Delete all has only one to delete', async () => {
			show({ scope: teaching, flights: [flagged] });
			await fireEvent.click(button('Delete all'));
			const asked = await screen.findByRole('alertdialog');
			expect(asked).toHaveAccessibleName('Delete TST9?');
			await fireEvent.click(within(asked).getByRole('button', { name: 'Cancel' }));
			await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
		});

		it('says each refusal on its field, goes to the first, and keeps what was typed', async () => {
			answer({
				type: 'failure',
				status: 400,
				data: { errors: { departure: 'Enter the departure.', route: 'Enter the route.' } }
			});
			show({ scope: teaching, flights: [] });
			await opened();
			await fireEvent.input(field('Callsign'), { target: { value: 'TST3' } });
			await fireEvent.click(button('File flight'));
			await waitFor(() => expect(field('Departure')).toHaveFocus());
			expect(field('Departure')).toHaveAccessibleDescription(/Enter the departure\./);
			expect(field('Route')).toHaveAccessibleDescription(/Enter the route\./);
			expect(field('Callsign')).toHaveValue('TST3');
			expect(field('Callsign')).not.toHaveAttribute('aria-invalid', 'true');
		});

		it('keeps a flight half typed through a failed read and through closing the form', async () => {
			const page = show({ scope: teaching, flights: [flagged] });
			await opened();
			await fireEvent.input(field('Callsign'), { target: { value: 'TST3' } });
			await page.rerender(propsFor(null));
			await page.rerender(propsFor({ scope: teaching, flights: [flagged] }));
			expect(field('Callsign')).toHaveValue('TST3');
			await fireEvent.click(form().getByRole('button', { name: 'Cancel' }));
			expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
			await opened();
			expect(field('Callsign')).toHaveValue('TST3');
		});

		it.each([
			['Delete TST9', 'Delete TST9?', 'Delete flight', ['TST9|KIND|KORD']],
			[
				'Delete all',
				'Delete all 2 flights on your list?',
				'Delete all',
				['TST9|KIND|KORD', 'TST5|KIND|KORD']
			]
		])('asks before %s, and deletes only once told to', async (name, title, confirm, flights) => {
			show({ scope: teaching, flights: [flagged], valid: [valid] });
			await fireEvent.click(button(name));
			const asked = await screen.findByRole('alertdialog');
			expect(asked).toHaveAccessibleName(title);
			await fireEvent.click(within(asked).getByRole('button', { name: 'Cancel' }));
			await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
			expect(sent).toEqual([]);

			await fireEvent.click(button(name));
			const again = await screen.findByRole('alertdialog');
			await fireEvent.click(within(again).getByRole('button', { name: confirm }));
			await reloaded();
			expect(sent).toEqual([
				{ address: to('delete'), fields: flights.map((flight) => ['flight', flight]) }
			]);
		});

		it.each([
			[
				"That flight isn't on your list.",
				{ type: 'failure', status: 403, data: { message: "That flight isn't on your list." } }
			],
			["We couldn't save that. Try again.", null]
		])('says %s when it was refused, and reloads', async (message, result) => {
			answer(result);
			render(Toaster);
			show({ scope: teaching, flights: [flagged] });
			await fireEvent.click(button('Delete TST9'));
			const asked = await screen.findByRole('alertdialog');
			await fireEvent.click(within(asked).getByRole('button', { name: 'Delete flight' }));
			expect(await screen.findByText(message)).toBeInTheDocument();
			await reloaded();
		});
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
		expect(screen.getByText(/couldn't load the flights to watch/)).toHaveTextContent(
			"They'll come back when VATSIM, vNAS and the CMS all answer again."
		);
		expect(screen.queryByText(/No routes loaded|uses this tool/)).not.toBeInTheDocument();
	});

	it('keeps the sound in a Settings panel of its own, there even when the list fails', () => {
		show(null);
		const settings = screen.getByRole('region', { name: 'Settings' });
		expect(within(settings).getByRole('slider', { name: /Sound/ })).toBeInTheDocument();
	});
});
