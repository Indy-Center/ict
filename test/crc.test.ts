import { describe, expect, it } from 'vitest';
import { amendCommand } from '../src/lib/routing/crc';

// Invented route.
describe('amendCommand', () => {
	it('builds the dot command that amends the selected aircraft', () => {
		expect(amendCommand('SMPAA SMPAB SMPAR1')).toBe('.am RTE SMPAA SMPAB SMPAR1');
	});

	it('trims stray spaces', () => {
		expect(amendCommand('  SMPAA SMPAB ')).toBe('.am RTE SMPAA SMPAB');
	});
});
