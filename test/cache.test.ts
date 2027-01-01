import { describe, expect, it, vi } from 'vitest';
import { cached } from '../src/lib/server/cache';

describe('cached', () => {
	it('keeps a value for its time, then refreshes', async () => {
		let clock = 0;
		const get = cached<number>(1000, () => clock);
		const load = vi.fn().mockResolvedValueOnce(1).mockResolvedValueOnce(2);
		expect(await get('k', load)).toBe(1);
		expect(await get('k', load)).toBe(1);
		clock = 1000;
		expect(await get('k', load)).toBe(2);
	});

	it('serves the last good value when a refresh fails', async () => {
		let clock = 0;
		const get = cached<number>(1000, () => clock);
		await get('k', async () => 1);
		clock = 5000;
		expect(await get('k', () => Promise.reject(new Error('down')))).toBe(1);
	});

	it('fails when there is nothing to fall back on', async () => {
		const get = cached<number>(1000);
		await expect(get('k', () => Promise.reject(new Error('down')))).rejects.toThrow('down');
	});
});
