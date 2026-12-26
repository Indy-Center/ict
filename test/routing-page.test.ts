import { fireEvent, render, screen, within } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Page from '../src/routes/routing/+page.svelte';
import { chime } from '../src/lib/routing/alerts';

vi.mock('$app/state', () => ({ page: { url: new URL('https://tools.example/routing') } }));

// jsdom has no Web Audio: count the chimes instead of playing them.
vi.mock('../src/lib/routing/alerts', async (original) => ({
	...(await original<typeof import('../src/lib/routing/alerts')>()),
	chime: vi.fn()
}));

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllEnvs();
	vi.mocked(chime).mockClear();
	localStorage.clear();
	sessionStorage.clear();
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
		route: { id: 'T', source: 'adar', text: 'SMPAA SMPAB', label: null },
		askRoute: { id: 'R', source: 'adar', text: 'SMPRA SMPRR1', label: null },
		note: null
	},
	navBasis: { departure: 'unsure', arrival: 'unsure', pointToPoint: 'shown' }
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
		expect(screen.getByText('Amend route to SMPAA SMPAB')).toBeInTheDocument();
		// The route is a link to the whole of it in SkyVector.
		expect(screen.getByRole('link', { name: 'SMPAA SMPAB' })).toHaveAttribute(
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

	it('swaps in the RNAV route once the pilot confirms RNAV', async () => {
		show({ scope: { kind: 'all', staffed: [] }, flights: [flagged] });
		const confirm = screen.getByRole('button', { name: 'Pilot confirms RNAV 1' });
		expect(confirm).toHaveAttribute('aria-pressed', 'false');
		await fireEvent.click(confirm);
		expect(confirm).toHaveAttribute('aria-pressed', 'true');
		expect(screen.getByText('SMPRA SMPRR1', { selector: 'p a' })).toBeInTheDocument();
		expect(screen.getByText('RNAV 1 route')).toBeInTheDocument();
		// The row's one line follows it.
		expect(screen.getByText('Amend route to SMPRA SMPRR1')).toBeInTheDocument();
		expect(screen.getByRole('slider', { name: /Sound/ })).toHaveValue('60');
	});

	it('asks again once the same callsign has another route filed', async () => {
		const scope = { kind: 'all', staffed: [] };
		const page = show({ scope, flights: [flagged] });
		await fireEvent.click(screen.getByRole('button', { name: 'Pilot confirms RNAV 1' }));
		await page.rerender(propsFor({ scope, flights: [{ ...flagged, filedRoute: 'SMPYY' }] }));
		expect(screen.getByRole('button', { name: 'Pilot confirms RNAV 1' })).toHaveAttribute(
			'aria-pressed',
			'false'
		);
		expect(screen.getByText('Amend route to SMPAA SMPAB')).toBeInTheDocument();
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

	it('gives FRC alone when none of the filed route is kept', () => {
		show({ scope: { kind: 'all', staffed: [] }, flights: [flagged] });
		const row = screen.getByText('TST9').closest('details')!;
		expect(within(row).getByText('FRC', { selector: 'p' })).toBeInTheDocument();
	});

	it('lists the other routes under More routes, each with its notes and a copy button', async () => {
		const others = [
			{ id: 'LOW', source: 'adar', label: null, text: 'SMPLA SMPLB', notes: [] },
			{
				id: 'SMPINDO2',
				source: 'cdr',
				label: 'SMPINDO2',
				text: 'SMPFC SMPFD',
				notes: ['Coordinate with traffic management.']
			}
		];
		show({ scope: { kind: 'all', staffed: [] }, flights: [{ ...flagged, others }] });
		const more = screen.getByText('More routes (2)').closest('details')!;
		expect(within(more).getByText('ADAR LOW')).toBeInTheDocument();
		expect(within(more).getByText('Coordinate with traffic management.')).toBeInTheDocument();
		const copied = vi.fn().mockResolvedValue(undefined);
		Object.assign(navigator, { clipboard: { writeText: copied } });
		await fireEvent.click(within(more).getByRole('button', { name: 'Copy CDR SMPINDO2 for TST9' }));
		expect(copied).toHaveBeenLastCalledWith('SMPFC SMPFD');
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
		expect(screen.getByText('RNAV 1 route')).toBeInTheDocument();
		expect(screen.getByText('Only if the pilot confirms RNAV 1.')).toBeInTheDocument();
		expect(screen.queryByRole('button', { name: /Pilot confirms/ })).not.toBeInTheDocument();
	});

	it('says above the route to amend to why the filed route was ruled out', () => {
		const note = 'Filed a route needing RNAV 1, but the plan shows an invented reason.';
		show({ scope: { kind: 'all', staffed: [] }, flights: [settledAs({ askRoute: null, note })] });
		const above = screen.getByText(note).compareDocumentPosition(screen.getByText('Remarks'));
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
		expect(within(row.querySelector('summary')!).queryByText('Reroute')).not.toBeInTheDocument();
		expect(row).toHaveTextContent(
			'Filed CDR SMPINDO2, which needs coordination with traffic management before it is used.'
		);
		expect(within(row).getByText('Or amend to the route that applies:')).toBeInTheDocument();
		expect(within(row).getByText('SMPAA SMPAB', { selector: 'p a' })).toBeInTheDocument();
		// The chip names the CDR the flight is on, not the route offered in its place.
		expect(within(row).getByText('CDR SMPINDO2')).toBeInTheDocument();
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
		expect(navigation('TST9')).toHaveTextContent('RNAV 1 if the pilot confirms');
		expect(navigation('TST8')).toHaveTextContent('RNAV 1 on departure, Point-to-point on arrival');
		expect(navigation('TST7')).toHaveTextContent(/^RNAV 1$/);
		expect(navigation('TST6')).toHaveTextContent(/^Point-to-point$/);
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
			expect(within(row('TST3')).getByText('No adapted route')).toBeInTheDocument();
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

			it('names a silent ADR, and opens to its route with no amendment asked for', async () => {
				show({ scope: all, flights: [], valid: [silent] });
				expect(within(row('TST5')).getByText('ADR SMPADR9')).toBeInTheDocument();
				expect(within(row('TST5')).getByText('Silent')).toBeInTheDocument();
				const details = row('TST5').querySelector('details')!;
				const note = within(details).getByText(
					'ERAM applies this route for its own track. There is no clearance change; amending the plan is optional.'
				);
				const route = within(details).getByText('SMPKA SMPKB SMPYY');
				expect(note.compareDocumentPosition(route) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
				const copied = vi.fn().mockResolvedValue(undefined);
				Object.assign(navigator, { clipboard: { writeText: copied } });
				// The only button: no CRC steps, and no way back, which is a CDR's.
				await fireEvent.click(within(details).getByRole('button'));
				expect(copied).toHaveBeenCalledExactlyOnceWith('SMPKA SMPKB SMPYY');
				expect(within(details).queryByText(/Messages window|^\.fp|^\.am/)).not.toBeInTheDocument();
			});

			it("has no silent ADR's words on a CDR row", () => {
				show({ scope: all, flights: [], valid: [onCdr] });
				expect(within(row('TST2')).queryByText(/ERAM applies/)).not.toBeInTheDocument();
				expect(within(row('TST2')).queryByRole('button', { name: /Copy/ })).toBeNull();
			});

			it('says the same when nothing applies, whether or not the airport has ADRs', () => {
				const tried = fine('TST6', 'no-route', null, { adrTried: true });
				show({ scope: all, flights: [], valid: [tried, noRoute] });
				expect(within(row('TST6')).getByText('No adapted route')).toBeInTheDocument();
				expect(within(row('TST3')).getByText('No adapted route')).toBeInTheDocument();
			});

			it('says when every ADR that matched is ruled out', () => {
				const out = fine('TST8', 'no-route', null, { adrTried: true, adrsRuledOut: true });
				show({ scope: all, flights: [], valid: [out] });
				expect(within(row('TST8')).getByText('ADR ruled out')).toBeInTheDocument();
				expect(within(row('TST8')).queryByText('No adapted route')).not.toBeInTheDocument();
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
		const given = settledAs({ route: first, askRoute: null });
		const choice = settledAs({ route: first, alternatives: [second, third], askRoute: null });
		const watching = (...flights: object[]) => ({ scope: all, flights });

		const item = () => screen.getByText('TST9').closest('li')!;
		const inRow = () => within(item().querySelector('details')!);
		const options = () => inRow().queryAllByRole('radio');
		const option = (name: string) => inRow().getByRole('radio', { name });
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
			expect(within(item()).getByText(`Amend route to ${text}`)).toBeInTheDocument();
			expect(inRow().getByText(text, { selector: 'p a' })).toBeInTheDocument();
			// None of `SMPXX` is kept, so the remark is FRC alone.
			expect(await copies()).toEqual([text, 'FRC', text]);
		}

		it('names the ADR and gives the whole amended route', async () => {
			show(watching(given));
			await expectGiven(first);
			expect(inRow().getByText('SMPXX')).toBeInTheDocument();
			expect(
				inRow().getByRole('switch', { name: "Keep the pilot's filed route" })
			).toBeInTheDocument();
		});

		it('names no ADR on a reroute to any other route', () => {
			show(watching(flagged));
			expect(within(item()).queryByText(/^ADR/)).not.toBeInTheDocument();
		});

		it('offers no options without alternatives', () => {
			show(watching(given));
			expect(options()).toEqual([]);
			expect(screen.queryByText(/Pick the departure/)).not.toBeInTheDocument();
		});

		it('offers each route above the one to amend to, in order, with the first picked', async () => {
			show(watching(choice));
			const group = inRow().getByRole('group', {
				name: 'Pick the departure for the runway in use'
			});
			expect(options().map((radio) => radio.closest('label')?.textContent?.trim())).toEqual([
				first.text,
				second.text,
				third.text
			]);
			expect(option(first.text)).toBeChecked();
			const below = group.compareDocumentPosition(screen.getByText('Remarks'));
			expect(below & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
			await expectGiven(first);
		});

		it('gives the route picked, chip and commands included', async () => {
			show(watching(choice));
			await fireEvent.click(option(second.text));
			expect(option(second.text)).toBeChecked();
			expect(option(first.text)).not.toBeChecked();
			await expectGiven(second);
			await fireEvent.click(option(first.text));
			await expectGiven(first);
		});

		it('changes only the flight picked for', async () => {
			show(watching(choice, { ...choice, callsign: 'TST8' }));
			await fireEvent.click(option(second.text));
			const other = screen.getByText('TST8').closest('li')!;
			expect(within(other).getByText('ADR SMPADR1')).toBeInTheDocument();
			expect(within(other).getByRole('radio', { name: first.text })).toBeChecked();
		});

		it('keeps the pick over a refresh and a reload, until the flight goes', async () => {
			const page = show(watching(choice));
			await fireEvent.click(option(second.text));
			await page.rerender(propsFor(watching({ ...choice })));
			await tick();
			await expectGiven(second);
			page.unmount();
			const again = show(watching(choice));
			await tick();
			await expectGiven(second);
			expect(JSON.parse(sessionStorage.getItem('ict:route:pick')!)).toEqual({
				'TST9|KIND|KORD|SMPXX': 'SMPADR2'
			});
			await again.rerender(propsFor(watching()));
			await tick();
			await again.rerender(propsFor(watching(choice)));
			await tick();
			await expectGiven(first);
		});

		it('ignores a pick that is no longer an option', async () => {
			const page = show(watching(choice));
			await fireEvent.click(option(second.text));
			await page.rerender(
				propsFor(watching(settledAs({ route: first, alternatives: [third], askRoute: null })))
			);
			await tick();
			expect(options()).toHaveLength(2);
			expect(option(first.text)).toBeChecked();
			await expectGiven(first);
		});

		it('still keeps the filed route after a pick, and has the pick when that is undone', async () => {
			show(watching(choice));
			await fireEvent.click(option(second.text));
			const keep = { name: "Keep the pilot's filed route" };
			await fireEvent.click(screen.getByRole('switch', keep));
			const validPanel = within(screen.getByRole('region', { name: 'Valid (1)' }));
			expect(validPanel.getByText('Kept as filed')).toBeInTheDocument();
			await fireEvent.click(validPanel.getByRole('switch', keep));
			await expectGiven(second);
		});

		it('never lists the route to ask the pilot about, and puts it in place of the options', async () => {
			const askRoute = adr('SMPADR4', 'SMPDPD4 SMPKC SMPYY');
			show(watching(settledAs({ route: first, alternatives: [second], askRoute })));
			expect(options()).toHaveLength(2);
			expect(inRow().queryByRole('radio', { name: askRoute.text })).not.toBeInTheDocument();
			await fireEvent.click(option(second.text));
			const confirm = screen.getByRole('button', { name: 'Pilot confirms RNAV 1' });
			await fireEvent.click(confirm);
			expect(options()).toEqual([]);
			await expectGiven(askRoute);
			await fireEvent.click(confirm);
			await expectGiven(second);
		});
	});

	describe("the controller's controls", () => {
		const all = { kind: 'all', staffed: [] };
		const filed = { id: 'SMPINDO2', source: 'cdr', text: 'SMPFC SMPFD', label: 'SMPINDO2' };
		const coordinate = settledAs({ issue: 'coordinate', filed, askRoute: null });
		const onCdr = (route: object | null = flagged.settlement.route) => ({
			...flagged,
			callsign: 'TST2',
			filedRoute: 'SMPFC SMPFD',
			settlement: { kind: 'valid', reason: 'accepted', filed, route }
		});
		const attention = () => screen.getByRole('region', { name: /^Needs attention/ });
		const validPanel = () => screen.getByRole('region', { name: /^Valid/ });
		const titles = (needing: number, fine: number) => {
			expect(
				screen.getByRole('heading', { level: 2, name: `Needs attention (${needing})` })
			).toBeInTheDocument();
			expect(
				screen.getByRole('heading', { level: 2, name: `Valid (${fine})` })
			).toBeInTheDocument();
		};
		const keep = "Keep the pilot's filed route";
		const coordinated = 'Coordinated with traffic management';
		const box = (name: string) => screen.getByRole('switch', { name });
		const button = (name: string) => screen.queryByRole('button', { name });

		it('moves a reroute kept as filed to the valid list, and back when unticked', async () => {
			show({ scope: all, flights: [flagged] });
			expect(box(keep)).not.toBeChecked();
			await fireEvent.click(box(keep));
			titles(0, 1);
			expect(within(attention()).queryByText('TST9')).not.toBeInTheDocument();
			expect(within(validPanel()).getByText('Kept as filed')).toBeInTheDocument();
			const row = within(validPanel()).getByText('TST9').closest('details')!;
			expect(within(row).getByRole('switch', { name: keep })).toBeChecked();
			await fireEvent.click(box(keep));
			titles(1, 0);
			expect(box(keep)).not.toBeChecked();
		});

		it('moves a coordinated CDR to the valid list, and back when unticked', async () => {
			show({ scope: all, flights: [coordinate] });
			expect(screen.queryByRole('switch', { name: keep })).not.toBeInTheDocument();
			await fireEvent.click(box(coordinated));
			titles(0, 1);
			expect(within(validPanel()).getByText('CDR SMPINDO2')).toBeInTheDocument();
			expect(within(validPanel()).getByText('Coordinated')).toBeInTheDocument();
			const row = within(validPanel()).getByText('TST9').closest('details')!;
			expect(within(row).getByRole('switch', { name: coordinated })).toBeChecked();
			await fireEvent.click(box(coordinated));
			titles(1, 0);
			expect(within(attention()).getByText('CDR: coordinate')).toBeInTheDocument();
		});

		it('returns a CDR to the ADAR route, and accepts it again', async () => {
			show({ scope: all, flights: [], valid: [onCdr()] });
			await fireEvent.click(button('Assign ADAR route')!);
			titles(1, 0);
			expect(within(attention()).getByText('Amend route to SMPAA SMPAB')).toBeInTheDocument();
			expect(screen.queryByRole('switch', { name: keep })).not.toBeInTheDocument();
			await fireEvent.click(button('Accept CDR SMPINDO2')!);
			titles(0, 1);
			expect(within(validPanel()).getByText('CDR SMPINDO2')).toBeInTheDocument();
		});

		it('offers no way back when no other route applies', () => {
			show({ scope: all, flights: [], valid: [onCdr(null)] });
			expect(within(validPanel()).getByText('CDR SMPINDO2')).toBeInTheDocument();
			expect(button('Assign ADAR route')).not.toBeInTheDocument();
		});

		it('keeps the choices over a reload, and drops one whose flight has gone', async () => {
			const watch = { scope: all, flights: [flagged] };
			const first = show(watch);
			await fireEvent.click(box(keep));
			first.unmount();
			const second = show(watch);
			await tick();
			titles(0, 1);
			await second.rerender(propsFor({ scope: all, flights: [] }));
			await tick();
			await second.rerender(propsFor(watch));
			await tick();
			titles(1, 0);
		});

		describe('the chime', () => {
			/** Past the delay of any chime a move set off. */
			const wait = async () => {
				await tick();
				vi.advanceTimersByTime(6000);
			};

			it.each([
				['a reroute', flagged, keep],
				['a coordination', coordinate, coordinated]
			])('stays silent as %s is ticked and unticked', async (_, flight, name) => {
				vi.useFakeTimers();
				show({ scope: all, flights: [flight] });
				await tick();
				await fireEvent.click(box(name));
				await wait();
				expect(chime).not.toHaveBeenCalled();
				expect(document.title).toMatch(/^Routing/);
				await fireEvent.click(box(name));
				await wait();
				expect(chime).not.toHaveBeenCalled();
				expect(document.title).toMatch(/^\(1\) Routing/);
			});

			it("doesn't sound for a flight ticked before its delay is up", async () => {
				vi.useFakeTimers();
				const page = show({ scope: all, flights: [] });
				await tick();
				await page.rerender(propsFor({ scope: all, flights: [flagged] }));
				await tick();
				await fireEvent.click(box(keep));
				await wait();
				expect(chime).not.toHaveBeenCalled();
			});

			it('stays silent on a return to the ADAR route, and on accepting the CDR', async () => {
				vi.useFakeTimers();
				show({ scope: all, flights: [], valid: [onCdr()] });
				await tick();
				await fireEvent.click(button('Assign ADAR route')!);
				await wait();
				expect(chime).not.toHaveBeenCalled();
				await fireEvent.click(button('Accept CDR SMPINDO2')!);
				await wait();
				expect(chime).not.toHaveBeenCalled();
			});

			it('stays silent for a returned flight when the page is loaded again', async () => {
				vi.useFakeTimers();
				const watch = { scope: all, flights: [], valid: [onCdr()] };
				const first = show(watch);
				await fireEvent.click(button('Assign ADAR route')!);
				first.unmount();
				show(watch);
				await wait();
				titles(1, 0);
				expect(chime).not.toHaveBeenCalled();
			});

			it('sounds, with the title flashing, when a refile drops the choice', async () => {
				vi.useFakeTimers();
				const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
				const page = show({ scope: all, flights: [flagged] });
				await tick();
				await fireEvent.click(box(keep));
				await page.rerender(
					propsFor({ scope: all, flights: [{ ...flagged, filedRoute: 'SMPYY' }] })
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
