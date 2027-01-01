// @vitest-environment jsdom
import { render, screen } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import ToolCards from '../src/lib/landing/ToolCards.svelte';
import { TOOL_GROUPS, TOOLS } from '../src/lib/tools';

const labels = ['vStrips', 'vTDLS', 'Routing', 'Charts', 'Airspace manager', 'Library'];

/** The links' accessible names: the vNAS ones' icon says they open a new tab. */
const linkNames = [
	'vStrips opens in a new tab',
	'vTDLS opens in a new tab',
	'Routing',
	'Charts',
	'Airspace manager opens in a new tab',
	'Library'
];

describe('tools', () => {
	it('lists the six options in order', () => {
		expect(TOOLS.map((tool) => tool.label)).toEqual(labels);
	});

	it('keeps them in a Controller group, ready for a pilot group', () => {
		expect(TOOL_GROUPS.map((group) => group.label)).toEqual(['Controller']);
	});

	it('sends each tool to its own site and routing to its page', () => {
		expect(TOOLS.map((tool) => tool.href)).toEqual([
			'https://strips.virtualnas.net/',
			'https://tdls.virtualnas.net/',
			'/routing',
			'https://charts.flyindycenter.com',
			'https://airspace.virtualnas.net/ZID',
			'https://wiki.flyindycenter.com/docs/home'
		]);
	});
});

describe('landing page options', () => {
	it('puts the tools under a Controller heading', () => {
		render(ToolCards);
		expect(screen.getByRole('heading', { level: 2, name: 'Controller' })).toBeInTheDocument();
		const tools = screen.getAllByRole('heading', { level: 3 });
		expect(tools.map((tool) => tool.textContent?.trim())).toEqual(labels);
	});

	it('links each tool once, in order', () => {
		render(ToolCards);
		const links = screen.getAllByRole('link');
		expect(links).toHaveLength(linkNames.length);
		links.forEach((link, i) => expect(link).toHaveAccessibleName(linkNames[i]));
		expect(links.map((link) => link.getAttribute('href'))).toEqual(TOOLS.map((tool) => tool.href));
	});

	it('opens only the vNAS tools in a new tab', () => {
		render(ToolCards);
		const newTab = screen
			.getAllByRole('link')
			.filter((link) => link.getAttribute('target') === '_blank');
		expect(newTab.map((link) => link.getAttribute('href'))).toEqual([
			'https://strips.virtualnas.net/',
			'https://tdls.virtualnas.net/',
			'https://airspace.virtualnas.net/ZID'
		]);
	});
});
