// @vitest-environment jsdom
import { render, screen } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import TestBuildBanner from '../src/lib/TestBuildBanner.svelte';

describe('test build banner', () => {
	it('says so on the next deployment, with a link to the live tools', () => {
		render(TestBuildBanner, { deployment: 'next' });
		expect(screen.getByText(/Routing here includes unfinished work/)).toBeTruthy();
		expect(screen.getByRole('link', { name: 'tools.flyindycenter.com' }).getAttribute('href')).toBe(
			'https://tools.flyindycenter.com'
		);
	});

	it('shows nothing on the live deployment', () => {
		const { container } = render(TestBuildBanner, { deployment: null });
		expect(container.textContent?.trim()).toBe('');
	});
});
