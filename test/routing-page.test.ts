import { fireEvent, render, screen } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import Page from '../src/routes/routing/+page.svelte';

// Invented values throughout.
function show(watch: unknown = { scope: { kind: 'all' }, flights: [] }, sample = false) {
	render(Page, { props: { data: { sample, watch } as never } } as never);
}

const flagged = {
	callsign: 'TST9',
	departure: 'KIND',
	arrival: 'KORD',
	aircraftType: 'B738',
	altitude: 36000,
	filedRoute: 'SMPXX',
	status: 'ground',
	issues: [
		{ kind: 'reroute', summary: 'SMPAA SMPAB' },
		{ kind: 'altitude', summary: 'Westbound at FL350: use FL340 or FL360.' }
	],
	route: { id: 'T', text: 'SMPAA SMPAB' },
	rnavRoute: { id: 'R', text: 'SMPRA SMPRR1', needs: 'RNAV 1' },
	altitudeCheck: { status: 'wrong', course: 300, eastbound: false, suggestions: [35000, 37000] },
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
		expect(screen.getByText('Altitude', { selector: 'span' })).toBeInTheDocument();
		expect(screen.getByRole('button', { name: "Copy TST9's new route" })).toBeInTheDocument();
		expect(screen.getByText('Amend the route to')).toBeInTheDocument();
		expect(screen.getByText('Change the altitude to')).toBeInTheDocument();
		expect(
			screen.getByText('Amend route to SMPAA SMPAB · Altitude FL350 or FL370')
		).toBeInTheDocument();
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
		expect(
			screen.getByText('Amend route to SMPRA SMPRR1 · Altitude FL350 or FL370')
		).toBeInTheDocument();
		expect(screen.getByRole('switch', { name: 'Sound' })).toBeChecked();
	});

	it('says when nothing needs attention, and whose airports it watches', () => {
		show({ scope: { kind: 'session', callsigns: ['IND_TWR'], airports: ['KIND'] }, flights: [] });
		expect(screen.getByText('Nothing needs attention')).toBeInTheDocument();
		expect(screen.getByText(/as IND_TWR: KIND/)).toBeInTheDocument();
	});

	it('says it watches all of Indy Center when the member is not controlling', () => {
		show();
		expect(screen.getByText(/all of Indy Center/)).toBeInTheDocument();
	});

	it('warns that sample routes are invented', () => {
		show(undefined, true);
		expect(screen.getByText('Sample routes')).toBeInTheDocument();
	});

	it('says so when the list cannot load', () => {
		show(null);
		expect(screen.getByText(/couldn't load the flights to watch/)).toBeInTheDocument();
	});
});
