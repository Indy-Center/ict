import { describe, expect, it } from 'vitest';
import { isOnRoute, routeTokens, shownRoute } from '../src/lib/routing/route-text';

describe('isOnRoute', () => {
	const route = ['SMPAA', 'SMPAB'];
	const longer = ['SMPDP1', 'SMPAA', 'SMPAB'];

	it('has a flight with an extra fix on an ADAR route, and not on a CDR', () => {
		expect(isOnRoute(longer, route, 'adar')).toBe(true);
		expect(isOnRoute(longer, route, 'cdr')).toBe(false);
		expect(isOnRoute(route, route, 'cdr')).toBe(true);
	});

	it('has only a flight that filed no fix on a route that names none', () => {
		expect(isOnRoute([], [], 'adar')).toBe(true);
		expect(isOnRoute(['SMPXX'], [], 'adar')).toBe(false);
	});
});

describe('shownRoute', () => {
	it('drops DCT and speed and level groups, alone or after a fix', () => {
		expect(shownRoute('N0450F350 SMPAA DCT SMPAB DCT SMPAC/N0450F370 DCT SMPAD SMPAR1')).toBe(
			'SMPAA SMPAB SMPAC SMPAD SMPAR1'
		);
		expect(shownRoute('m078f350 dct smpaa')).toBe('SMPAA');
	});

	it('leaves the rest as the pilot filed it', () => {
		expect(shownRoute('KIND SMPDP1.SMPAA J99 SMPAB KORD/28L')).toBe(
			'KIND SMPDP1.SMPAA J99 SMPAB KORD/28L'
		);
		expect(shownRoute('')).toBe('');
	});
});

describe('routeTokens', () => {
	it('reads a route with DCT and speed and level groups as the same path without them', () => {
		const plain = routeTokens('SMPAA SMPAB SMPAC SMPAR1', 'KIND', 'KORD');
		expect(
			routeTokens('N0450F350 SMPAA DCT SMPAB DCT SMPAC/N0450F370 DCT SMPAR1', 'KIND', 'KORD')
		).toEqual(plain);
	});
});
