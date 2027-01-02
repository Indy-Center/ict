// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { database } from '$lib/server/db';
import { flights } from '$lib/server/db/schema';
import { runScheduled, type Job } from '$lib/server/scheduled';
import { fakeFetch } from './fixtures/feed';
import { flight, localD1 } from './local-d1';

const CLEAN_UP_TIME = new Date('2026-12-27T07:00:00Z');
const ELEVEN_MONTHS_AGO = new Date('2026-01-27T07:00:00Z');
const THIRTEEN_MONTHS_AGO = new Date('2025-11-27T07:00:00Z');

const environment = (changes: Partial<App.Platform['env']> = {}): App.Platform['env'] => ({
	DB: localD1(),
	...changes
});

const callsigns = async (env: App.Platform['env']) =>
	(await database(env.DB).select().from(flights)).map((row) => row.callsign);

const log = vi.spyOn(console, 'log');
const error = vi.spyOn(console, 'error');

/** VATSIM's feed as the job that records departures reads it: nobody flying, unless a test says. */
let prefiles: object[];

beforeEach(() => {
	log.mockImplementation(() => {});
	error.mockImplementation(() => {});
	prefiles = [];
	const answer = fakeFetch({
		vatsim: () => Response.json({ pilots: [], prefiles }),
		vnas: () => Response.json({ updatedAt: new Date().toISOString(), controllers: [] }),
		cms: () => new Response('', { status: 404 })
	});
	vi.stubGlobal('fetch', vi.fn(answer));
});
afterEach(() => {
	vi.unstubAllGlobals();
	vi.resetAllMocks();
});

describe('the clean-up', () => {
	it('deletes live flights first seen more than 12 months ago, and logs how many', async () => {
		const env = environment();
		await database(env.DB)
			.insert(flights)
			.values([
				flight({ callsign: 'DEMO1', firstSeenAt: THIRTEEN_MONTHS_AGO }),
				flight({ callsign: 'DEMO2', firstSeenAt: ELEVEN_MONTHS_AGO })
			]);

		await runScheduled(env, CLEAN_UP_TIME);

		expect(await callsigns(env)).toEqual(['DEMO2']);
		expect(log).toHaveBeenCalledTimes(1);
		expect(log.mock.calls[0][0]).toMatch(/\b1 deleted\b/);
		expect(error).not.toHaveBeenCalled();
	});

	it('keeps a flight first seen exactly 12 months ago', async () => {
		const env = environment();
		await database(env.DB)
			.insert(flights)
			.values([
				flight({ callsign: 'DEMO1', firstSeenAt: new Date('2025-12-27T06:59:59Z') }),
				flight({ callsign: 'DEMO2', firstSeenAt: new Date('2025-12-27T07:00:00Z') })
			]);

		await runScheduled(env, CLEAN_UP_TIME);

		expect(await callsigns(env)).toEqual(['DEMO2']);
	});

	it('leaves sweatbox flights alone', async () => {
		const env = environment();
		await database(env.DB)
			.insert(flights)
			.values(flight({ universe: 'sweatbox1', firstSeenAt: THIRTEEN_MONTHS_AGO }));

		await runScheduled(env, CLEAN_UP_TIME);

		expect(await callsigns(env)).toEqual(['DEMO1']);
	});

	it.each(['06:59', '07:01', '08:00', '19:00'])('does nothing at %s UTC', async (time) => {
		const env = environment();
		await database(env.DB)
			.insert(flights)
			.values(flight({ firstSeenAt: THIRTEEN_MONTHS_AGO }));

		await runScheduled(env, new Date(`2026-12-27T${time}:00Z`));

		expect(await callsigns(env)).toEqual(['DEMO1']);
		expect(log).not.toHaveBeenCalled();
	});
});

describe('the sweatbox clean-up', () => {
	const NOW = new Date('2026-12-27T14:30:00Z');
	const hoursAgo = (hours: number) => new Date(NOW.getTime() - hours * 60 * 60 * 1000);

	it('deletes sweatbox flights filed more than 12 hours ago, and logs how many', async () => {
		const env = environment();
		const old = { firstSeenAt: hoursAgo(13) };
		await database(env.DB)
			.insert(flights)
			.values([
				flight({ ...old, callsign: 'OLD1', universe: 'sweatbox1', origin: 'typed' }),
				flight({ ...old, callsign: 'OLD2', universe: 'sweatbox2', departedAt: hoursAgo(11) }),
				flight({ callsign: 'NEW1', universe: 'sweatbox1', firstSeenAt: hoursAgo(11) }),
				flight({ callsign: 'NEW2', universe: 'sweatbox2', firstSeenAt: hoursAgo(12) }),
				flight({ ...old, callsign: 'LIVE1', departedAt: hoursAgo(12) })
			]);

		await runScheduled(env, NOW);

		expect((await callsigns(env)).sort()).toEqual(['LIVE1', 'NEW1', 'NEW2']);
		expect(log).toHaveBeenCalledTimes(1);
		expect(log.mock.calls[0][0]).toMatch(/\b2 deleted\b/);
		expect(error).not.toHaveBeenCalled();
	});

	it('runs once an hour, every hour', async () => {
		const env = environment();
		for (let minute = 0; minute < 24 * 60; minute++) {
			// The day's other clean-up logs too, at 07:00.
			if (minute === 7 * 60) continue;
			await runScheduled(env, new Date(Date.UTC(2026, 11, 27, 0, minute)));
		}
		expect(log).toHaveBeenCalledTimes(24);
	}, 30_000);
});

describe('the scheduled jobs', () => {
	const failing = (message: string): Job => ({
		name: 'failing job',
		run: async () => {
			throw new Error(message);
		}
	});

	it('record the departures at any minute', async () => {
		const flight_plan = {
			flight_rules: 'I',
			aircraft: 'B738/M-SDGIRW/LB1',
			aircraft_faa: 'B738/L',
			aircraft_short: 'B738',
			departure: 'KIND',
			arrival: 'KORD',
			altitude: '24000',
			route: 'SMPXX SMPYY',
			remarks: 'PBN/D1 /V/'
		};
		prefiles = [{ callsign: 'SMP1', flight_plan }];
		const env = environment();

		await runScheduled(env, new Date('2026-12-27T14:23:00Z'));

		expect(await callsigns(env)).toEqual(['SMP1']);
		expect(error).not.toHaveBeenCalled();
	});

	it('logs a job that throws, and still runs the next', async () => {
		const next = vi.fn(async () => {});
		const env = environment();

		await runScheduled(env, CLEAN_UP_TIME, [failing('no answer'), { name: 'next', run: next }]);

		expect(next).toHaveBeenCalledWith(env, CLEAN_UP_TIME);
		expect(error).toHaveBeenCalledTimes(1);
		expect(error.mock.calls[0].join(' ')).toMatch(/failing job.*no answer/s);
	});

	it('never logs the CMS token, even when an error carries it', async () => {
		const env = environment({ CMS_API_TOKEN: 'invented-token' });

		await runScheduled(env, CLEAN_UP_TIME, [failing('bad header: Bearer invented-token')]);

		const logged = error.mock.calls.flat().join(' ');
		expect(logged).toContain('bad header');
		expect(logged).not.toContain('invented-token');
	});
});
