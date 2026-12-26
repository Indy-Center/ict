import { describe, expect, it } from 'vitest';
import { amendment } from '../src/lib/routing/remark';

// Invented airports, fixes and procedures.
const flight = (filedRoute: string) => ({ departure: 'KSMA', arrival: 'KSMB', filedRoute });

describe('the strip remark and the line to read', () => {
	it('names the fix where the amended route goes back to the filed one', () => {
		expect(amendment(flight('SMPAA SMPBB SMPCC'), 'SMPX1 SMPBB SMPCC')).toEqual({
			remark: 'FRC/SMPBB',
			read: 'Cleared to KSMB via SMPX1 SMPBB, then as filed.'
		});
	});

	it('gives FRC alone and the whole route when no tail is shared', () => {
		expect(amendment(flight('SMPAA SMPBB'), 'SMPX1 SMPYY SMPZZ')).toEqual({
			remark: 'FRC',
			read: 'Cleared to KSMB via SMPX1 SMPYY SMPZZ.'
		});
	});

	it("doesn't take an earlier point both name, with different routing after it", () => {
		expect(amendment(flight('SMPAA SMPBB SMPCC SMPDD'), 'SMPAA SMPXX SMPCC SMPDD').remark).toBe(
			'FRC/SMPCC'
		);
		expect(amendment(flight('SMPAA SMPBB SMPCC'), 'SMPAA SMPXX SMPYY').remark).toBe('FRC');
	});

	it("starts at the amended route's first point when all of it was filed", () => {
		expect(amendment(flight('SMPAA SMPBB SMPCC'), 'SMPBB SMPCC')).toEqual({
			remark: 'FRC/SMPBB',
			read: 'Cleared to KSMB via SMPBB, then as filed.'
		});
	});

	it('uses a procedure as the fix, as written', () => {
		expect(amendment(flight('SMPAA SMPST4'), 'SMPX1 SMPBB SMPST4').remark).toBe('FRC/SMPST4');
	});

	it('reads the filed route as the rest of the app does', () => {
		// The airports at the ends, DCT and a speed and level group aren't points.
		expect(
			amendment(flight('KSMA DCT SMPAA N0450F350 SMPBB DCT SMPCC KSMB'), 'SMPX1 SMPBB SMPCC').remark
		).toBe('FRC/SMPBB');
	});

	it('gives FRC alone when no route was filed', () => {
		expect(amendment(flight(''), 'SMPX1 SMPBB').remark).toBe('FRC');
	});
});
