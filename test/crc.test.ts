import { describe, expect, it } from 'vitest';
import { amendCommand, loadCommand } from '../src/lib/routing/crc';

// Invented callsign and route.
describe('CRC commands', () => {
	it('loads the flight plan into the editor', () => {
		expect(loadCommand('TST123')).toBe('.fp TST123');
	});

	it('amends the loaded plan’s route', () => {
		expect(amendCommand('SMPAA SMPAB SMPAR1')).toBe('.am RTE SMPAA SMPAB SMPAR1');
	});

	it('trims stray spaces', () => {
		expect(loadCommand(' TST123 ')).toBe('.fp TST123');
		expect(amendCommand('  SMPAA SMPAB ')).toBe('.am RTE SMPAA SMPAB');
	});
});
