import { describe, expect, it } from 'vitest';
import { silentRecord, silentRules } from '../src/lib/routing/silent';

// All invented: the airports are KSMA and KSMB, and fixes start SMP.
const ends = { departure: 'KSMA', arrival: 'KSMB' };
const silent = (silentRouteString: string, clearanceSupportAlphas: string | null) => ({
	routeString: null,
	silentRouteString,
	clearanceSupportAlphas
});

describe('the route a silent record gives', () => {
	const given = (text: string | null) => silentRecord(silent('..SMPQQ..', text))?.given;

	it.each([
		['at the end', 'SMPQA V900 SMPQC DIRECT', 'SMPQA V900 SMPQC'],
		['at the start', 'DIRECT SMPQA SMPQC', 'SMPQA SMPQC'],
		['in the middle', 'SMPQA DIRECT SMPQC', 'SMPQA SMPQC'],
		['more than once', 'SMPQA DIRECT SMPQC DIRECT', 'SMPQA SMPQC'],
		['joined by a dot', 'SMPQP7.DIRECT', 'SMPQP7'],
		['between dots', '..SMPQA..DIRECT..SMPQC..', 'SMPQA SMPQC'],
		['in lower case', 'SMPQA direct', 'SMPQA'],
		['alone', 'DIRECT', ''],
		['alone between dots', ' ..DIRECT.. ', '']
	])('is its clearance text without DIRECT %s', (_, text, route) => {
		expect(given(text)).toBe(route);
	});

	it('keeps a word that only has DIRECT in it', () => {
		expect(given('DIRECTA SMPQC')).toBe('DIRECTA SMPQC');
	});

	it.each([
		['no clearance text', null],
		['an empty one', ''],
		['a blank one', '  ']
	])('is none with %s', (_, text) => {
		expect(given(text)).toBeNull();
	});

	it('is not asked of a record with a route string', () => {
		const ordinary = { ...silent('', 'SMPQA DIRECT'), routeString: '..SMPQC..' };
		expect(silentRecord(ordinary)).toBeNull();
		expect(silentRules(ordinary, ends)).toBeNull();
	});
});

describe('who filed a silent record with clearance text', () => {
	const filed = (silentRoute: string, route: string[]) =>
		silentRules(silent(silentRoute, 'SMPQA DIRECT'), ends)?.filedBy?.(route);

	it('is who follows its silent route, the airports taken out', () => {
		expect(filed('.KSMA..SMPQQ..SMPQR..KSMB..', ['SMPXX', 'SMPQQ', 'SMPQR'])).toBe(true);
		expect(filed('.KSMA..SMPQQ..SMPQR..KSMB..', ['SMPQQ', 'SMPXX', 'SMPQR'])).toBe(false);
		// Its clearance text isn't what is compared.
		expect(filed('..SMPQQ..', ['SMPQA'])).toBe(false);
	});

	it('is only who filed no fix, when the silent route is the airports alone', () => {
		expect(filed('..KSMB..', [])).toBe(true);
		expect(filed('..KSMB..', ['SMPXX'])).toBe(false);
	});
});
