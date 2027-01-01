import { describe, expect, it } from 'vitest';
import { indexFeed } from '../src/lib/server/vatsim';

describe('indexFeed', () => {
	it('prefers a connected pilot over a prefile, and keeps pilots who have not filed', () => {
		const plan = (arrival: string) => ({ arrival }) as never;
		const flights = indexFeed({
			prefiles: [
				{ callsign: 'tst1', flight_plan: plan('KMDW') },
				{ callsign: 'TST3', flight_plan: plan('KORD') }
			],
			pilots: [
				{ callsign: 'TST1', flight_plan: plan('KORD'), groundspeed: 0 },
				{ callsign: 'TST2', flight_plan: null, groundspeed: 250 }
			]
		});
		expect(flights.get('TST1')).toEqual({
			callsign: 'TST1',
			plan: { arrival: 'KORD' },
			groundspeed: 0
		});
		expect(flights.get('TST2')?.plan).toBeNull();
		expect(flights.get('TST3')?.groundspeed).toBeNull();
	});
});
