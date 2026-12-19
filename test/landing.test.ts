import { render, screen } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import ToolCards from '../src/lib/landing/ToolCards.svelte';
import { TOOL_GROUPS, TOOLS } from '../src/lib/tools';

const labels = ['Airspace manager', 'Charts', 'Routing'];

describe('tools', () => {
	it('lists the three options in order', () => {
		expect(TOOLS.map((tool) => tool.label)).toEqual(labels);
	});

	it('keeps them in a Controller group, ready for a pilot group', () => {
		expect(TOOL_GROUPS.map((group) => group.label)).toEqual(['Controller']);
	});

	it('sends airspace to vNAS, charts to the charts app and routing to its page', () => {
		expect(TOOLS.map((tool) => tool.href)).toEqual([
			'https://airspace.virtualnas.net/',
			'https://charts.flyindycenter.com',
			'/routing'
		]);
	});
});

describe('landing page options', () => {
	it('puts the tools under a Controller heading', () => {
		render(ToolCards);
		expect(screen.getByRole('heading', { level: 2, name: 'Controller' })).toBeInTheDocument();
		const tools = screen.getAllByRole('heading', { level: 3 });
		expect(tools.map((tool) => tool.textContent)).toEqual(labels);
	});

	it('links each tool once, in order', () => {
		render(ToolCards);
		const links = screen.getAllByRole('link');
		expect(links.map((link) => link.textContent)).toEqual(labels);
		expect(links.map((link) => link.getAttribute('href'))).toEqual(TOOLS.map((tool) => tool.href));
	});
});
