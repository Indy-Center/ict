import { describe, expect, it } from 'vitest';
import { moved } from '../src/lib/server/moved';

const at = (address: string) => moved(new URL(address));

describe('moved', () => {
	it('serves the pages this app has', () => {
		expect(at('https://tools.flyindycenter.com/')).toBeNull();
		expect(at('https://tools.flyindycenter.com/routing')).toBeNull();
		expect(at('http://localhost:5173/routing?demo')).toBeNull();
	});

	it('sends the preview address to the same page at the real one', () => {
		expect(at('https://next.tools.flyindycenter.com/routing?demo&open')).toEqual({
			status: 308,
			location: 'https://tools.flyindycenter.com/routing?demo&open'
		});
	});

	it("sends the old chart search to the airport's page in Charts", () => {
		expect(at('https://tools.flyindycenter.com/charts?airport=KIND')).toEqual({
			status: 302,
			location: 'https://charts.flyindycenter.com/KIND'
		});
		expect(at('https://tools.flyindycenter.com/charts')?.location).toBe(
			'https://charts.flyindycenter.com'
		);
	});

	it('sends the old airspace and restrictions pages to the airspace manager', () => {
		expect(at('https://tools.flyindycenter.com/airspace')).toEqual({
			status: 302,
			location: 'https://airspace.virtualnas.net/ZID'
		});
		expect(at('https://tools.flyindycenter.com/restrictions/')?.location).toBe(
			'https://airspace.virtualnas.net/ZID'
		);
	});
});
