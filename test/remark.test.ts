import { describe, expect, it } from 'vitest';
import { remark } from '../src/lib/routing/remark';
import { flight as aFlight } from './fixtures/routes';

// Invented airports, fixes and procedures.
const flight = (route: string) => aFlight({ departure: 'KSMA', arrival: 'KSMB', route });

describe('the strip remark', () => {
	it('names the fix where the amended route goes back to the filed one', () => {
		expect(remark(flight('SMPAA SMPBB SMPCC'), 'SMPX1 SMPBB SMPCC')).toBe('FRC/SMPBB');
	});

	it('is FRC alone when no tail is shared', () => {
		expect(remark(flight('SMPAA SMPBB'), 'SMPX1 SMPYY SMPZZ')).toBe('FRC');
	});

	it("doesn't take an earlier point both name, with different routing after it", () => {
		expect(remark(flight('SMPAA SMPBB SMPCC SMPDD'), 'SMPAA SMPXX SMPCC SMPDD')).toBe('FRC/SMPCC');
		expect(remark(flight('SMPAA SMPBB SMPCC'), 'SMPAA SMPXX SMPYY')).toBe('FRC');
	});

	it("starts at the amended route's first point when all of it was filed", () => {
		expect(remark(flight('SMPAA SMPBB SMPCC'), 'SMPBB SMPCC')).toBe('FRC/SMPBB');
	});

	it('uses a procedure as the fix, as written', () => {
		expect(remark(flight('SMPAA SMPST4'), 'SMPX1 SMPBB SMPST4')).toBe('FRC/SMPST4');
	});

	it('names the fix the amended route joins an airway at, not the airway', () => {
		expect(remark(flight('SMPAA J99 SMPZZ'), 'SMPX1 SMPBB J99 SMPZZ')).toBe('FRC/SMPBB');
		// With no fix before the airway, there's nothing better to name.
		expect(remark(flight('SMPAA J99 SMPZZ'), 'J99 SMPZZ')).toBe('FRC/J99');
	});

	it('reads the filed route as the rest of the app does', () => {
		// The airports at the ends, DCT and a speed and level group aren't points.
		expect(
			remark(flight('KSMA DCT SMPAA N0450F350 SMPBB DCT SMPCC KSMB'), 'SMPX1 SMPBB SMPCC')
		).toBe('FRC/SMPBB');
	});

	it('is FRC alone when no route was filed', () => {
		expect(remark(flight(''), 'SMPX1 SMPBB')).toBe('FRC');
	});

	it('is FRC alone when the route given is direct, with no fix', () => {
		expect(remark(flight('SMPAA SMPBB'), '')).toBe('FRC');
	});
});
