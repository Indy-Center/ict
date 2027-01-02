import { describe, expect, it } from 'vitest';
import {
	buildCoverage,
	coveredAirports,
	coveredBy,
	levelOf,
	staffedBelow,
	type Facility,
	type Level,
	type Staffing
} from '../src/lib/routing/coverage';
import { follows, routeTokens } from '../src/lib/routing/route-text';

// Invented routes and positions; real airport codes only.
describe('following a route', () => {
	it('reads the filed route without DCT, speeds, end airports or transition dots', () => {
		expect(routeTokens('KIND DCT SMPAA/N0450F350 SMPAB SMPAR1.SMPAB KORD', 'KIND', 'KORD')).toEqual(
			['SMPAA', 'SMPAB', 'SMPAR1', 'SMPAB']
		);
		expect(routeTokens('N0450F350 SMPAA')).toEqual(['SMPAA']);
	});

	it('finds the route inside the filed one, in order', () => {
		expect(follows(['SMPDP1', 'SMPAA', 'SMPAB', 'SMPAR1'], ['SMPAA', 'SMPAB', 'SMPAR1'])).toBe(
			true
		);
		expect(follows(['SMPAA', 'SMPXX', 'SMPAB'], ['SMPAA', 'SMPAB'])).toBe(false);
		expect(follows(['SMPAB', 'SMPAA'], ['SMPAA', 'SMPAB'])).toBe(false);
	});
});

describe('coverage', () => {
	// An invented center: two TRACONs, AAA with a tower under it that its own list leaves out, and a
	// tower under neither. Both TRACONs list X02.
	const facility = (id: string, airports: string[] = [], ...children: Facility[]): Facility => ({
		id,
		hasTower: true,
		airports,
		children
	});
	const center: Facility = {
		...facility(
			'ZYY',
			[],
			facility('AAA', ['AAA', 'X01', 'X02'], facility('BBB')),
			facility('DDD', ['DDD', 'X02', 'EEE', 'X03']),
			facility('CCC')
		),
		hasTower: false
	};
	// X02 has no ICAO code, EEE is outside the contiguous states, and X03 isn't held.
	const held = [
		...['AAA', 'BBB', 'CCC', 'DDD'].map((faa) => ({ faa, code: `K${faa}` })),
		{ faa: 'X01', code: 'X01' },
		{ faa: 'X02', code: 'X02' },
		{ faa: 'EEE', code: 'PEEE' },
		{ faa: null, code: 'KZZZ' }
	];
	const coverage = buildCoverage(center, held);
	const at = (callsign: string) => ({
		facilityId: callsign.endsWith('_CTR') ? 'ZYY' : callsign.split('_')[0],
		callsign
	});
	const work = (callsign: string) => coveredAirports([at(callsign)], coverage);
	const on = (...callsigns: string[]) => ({
		level: levelOf(at(callsigns[0])),
		primary: at(callsigns[0]),
		positions: callsigns.map(at)
	});
	const below = (level: Level | null, ...online: Staffing[]) =>
		[...staffedBelow(level, online, coverage)].sort();

	it("gives a center position every TRACON's and tower's airports, and nothing else", () => {
		expect(work('AAA_81_CTR')).toBeNull();
		expect([...coverage.all].sort()).toEqual([
			'KAAA',
			'KBBB',
			'KCCC',
			'KDDD',
			'PEEE',
			'X01',
			'X02',
			'X03'
		]);
	});

	it("doesn't treat a center's traffic management as center", () => {
		const tmu = { facilityId: 'ZYY', callsign: 'AAA_TMU' };
		expect(levelOf(tmu)).toBeNull();
		expect([...coveredAirports([tmu], coverage)!]).toEqual([]);
	});

	it("gives an approach the airports it lists and its towers'", () => {
		expect([...work('AAA_E_APP')!].sort()).toEqual(['KAAA', 'KBBB', 'X01', 'X02']);
	});

	it('uses the code of the airport vNAS names, and its own identifier when none is held', () => {
		expect([...work('DDD_APP')!].sort()).toEqual(['KDDD', 'PEEE', 'X02', 'X03']);
	});

	it("leaves out a TRACON's own id when it has no tower there", () => {
		const tracon = { ...facility('FFF', ['AAA']), hasTower: false };
		const { all } = buildCoverage({ ...center, children: [tracon] }, held);
		expect([...all]).toEqual(['KAAA']);
	});

	it('gives a tower its own airport, under a TRACON or not', () => {
		expect([...work('BBB_TWR')!]).toEqual(['KBBB']);
		expect([...work('AAA_GND')!]).toEqual(['KAAA']);
		expect([...work('CCC_TWR')!]).toEqual(['KCCC']);
	});

	it('has both TRACONs cover an airport each lists: either takes it from center', () => {
		for (const approach of ['AAA_APP', 'DDD_APP']) {
			expect(work(approach)).toContain('X02');
			expect(below('center', on(approach))).toContain('X02');
		}
	});

	it('takes an airport from the TRACON and center once any cab position is staffed', () => {
		for (const cab of ['BBB_DEL', 'BBB_GND', 'BBB_TWR']) {
			expect(below('tracon', on(cab))).toEqual(['KBBB']);
			expect(below('center', on(cab))).toEqual(['KBBB']);
			expect(below('cab', on(cab))).toEqual([]);
		}
	});

	it("takes a TRACON's airports from center only", () => {
		expect(below('center', on('AAA_APP'))).toEqual(['KAAA', 'KBBB', 'X01', 'X02']);
		expect(below('tracon', on('AAA_APP'))).toEqual([]);
		expect(below('cab', on('AAA_APP'))).toEqual([]);
	});

	it('counts a controller at the level they signed on to, not what they hold top-down', () => {
		expect(below('center', on('AAA_81_CTR', 'AAA_APP', 'BBB_TWR'))).toEqual([]);
		expect(below('tracon', on('AAA_81_CTR', 'BBB_TWR'))).toEqual([]);
	});

	it("doesn't count a ramp, or take anything from one", () => {
		expect(below('center', on('AAA_RMP'))).toEqual([]);
		expect(below(null, on('AAA_TWR'))).toEqual([]);
	});

	describe('who covers an airport, top-down', () => {
		const covers = (airport: string, ...online: Staffing[]) => {
			const found = coveredBy(airport, online, coverage);
			return found && [found.level, found.primary.callsign];
		};
		const center = on('AAA_81_CTR');
		const approach = on('AAA_APP');

		it('is the lowest level staffed there', () => {
			expect(covers('KBBB', center, approach, on('BBB_GND'))).toEqual(['cab', 'BBB_GND']);
			expect(covers('KBBB', center, approach, on('AAA_TWR'))).toEqual(['tracon', 'AAA_APP']);
			expect(covers('X01', center, approach, on('BBB_GND'))).toEqual(['tracon', 'AAA_APP']);
			expect(covers('KCCC', center, approach, on('BBB_GND'))).toEqual(['center', 'AAA_81_CTR']);
		});

		it('is a center that holds the tower itself, as center', () => {
			expect(covers('KBBB', on('AAA_81_CTR', 'BBB_TWR'))).toEqual(['center', 'AAA_81_CTR']);
		});

		it('is a tower that also holds its approach: the cab at its own airport, the TRACON at the rest', () => {
			const tower = on('BBB_TWR', 'AAA_APP');
			expect(covers('KBBB', tower)).toEqual(['cab', 'BBB_TWR']);
			expect(covers('KAAA', tower)).toEqual(['tracon', 'BBB_TWR']);
			expect(covers('X01', tower)).toEqual(['tracon', 'BBB_TWR']);
			expect(covers('KCCC', tower)).toBeNull();
			expect(covers('KAAA', tower, on('AAA_GND'))).toEqual(['cab', 'AAA_GND']);
		});

		it('is a tower that also holds a center position: the cab at its own airport, center elsewhere', () => {
			const tower = on('BBB_TWR', 'AAA_81_CTR');
			expect(covers('KBBB', tower)).toEqual(['cab', 'BBB_TWR']);
			expect(covers('KAAA', tower)).toEqual(['center', 'BBB_TWR']);
			expect(covers('KCCC', tower)).toEqual(['center', 'BBB_TWR']);
			expect(covers('KAAA', tower, approach)).toEqual(['tracon', 'AAA_APP']);
		});

		it('is an approach that also holds a center position: the TRACON at its airports, center elsewhere', () => {
			const holding = on('AAA_APP', 'AAA_81_CTR');
			expect(covers('KBBB', holding)).toEqual(['tracon', 'AAA_APP']);
			expect(covers('KCCC', holding)).toEqual(['center', 'AAA_APP']);
		});

		it('is an approach that also holds a tower, as the TRACON', () => {
			expect(covers('KBBB', on('AAA_APP', 'BBB_TWR'))).toEqual(['tracon', 'AAA_APP']);
		});

		it("isn't a tower at the airport of a ramp it also holds", () => {
			expect(covers('KCCC', on('BBB_TWR', 'CCC_RMP'))).toBeNull();
		});

		it('is nobody with only a ramp, traffic management or another airport staffed', () => {
			expect(covers('KBBB')).toBeNull();
			expect(covers('KBBB', on('BBB_RMP'), on('AAA_TMU'), on('CCC_TWR'))).toBeNull();
		});

		it('is the first by callsign of two at one level, however vNAS orders them', () => {
			expect(covers('KBBB', on('BBB_TWR'), on('BBB_DEL'))).toEqual(['cab', 'BBB_DEL']);
			expect(covers('KBBB', on('BBB_DEL'), on('BBB_TWR'))).toEqual(['cab', 'BBB_DEL']);
		});
	});
});
