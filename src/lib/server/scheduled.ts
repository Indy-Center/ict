import { inspect } from 'node:util';
import { and, eq, inArray, lt } from 'drizzle-orm';
import { database } from './db';
import { flights } from './db/schema';
import { recordDepartures } from './record';

type Env = App.Platform['env'];

export interface Job {
	/** Names the job in the log when it fails. */
	name: string;
	/** Called every minute with the minute it is for: a job that runs less often checks `now`. */
	run: (env: Env, now: Date) => Promise<void>;
}

/** What the cron trigger runs every minute, in this order. To add a job, add it here. */
const JOBS: Job[] = [
	{ name: 'record clean-up', run: cleanUpRecord },
	{ name: 'sweatbox clean-up', run: cleanUpSweatboxes },
	{ name: 'departures', run: (env, now) => recordDepartures(env, now) }
];

/**
 * Runs each job in turn. One that throws is logged and the rest still run, so a job must not
 * count on the one before it having worked.
 */
export async function runScheduled(env: Env, now: Date, jobs = JOBS): Promise<void> {
	for (const job of jobs) {
		try {
			await job.run(env, now);
		} catch (error) {
			console.error(`Scheduled job failed: ${job.name}`, withoutToken(error, env));
		}
	}
}

/** The error as text, its cause included. An error about a request can quote its headers. */
function withoutToken(error: unknown, env: Env): string {
	const text = inspect(error);
	return env.CMS_API_TOKEN ? text.replaceAll(env.CMS_API_TOKEN, '[token]') : text;
}

/**
 * Deletes live flights first seen more than 12 months ago (ict 0015), once a day at 07:00 UTC.
 * Should Cloudflare skip that minute, the next day's run deletes them.
 */
async function cleanUpRecord(env: Env, now: Date): Promise<void> {
	if (now.getUTCHours() !== 7 || now.getUTCMinutes() !== 0) return;

	const oldest = new Date(now);
	oldest.setUTCFullYear(oldest.getUTCFullYear() - 1);
	const { meta } = await database(env.DB)
		.delete(flights)
		.where(and(eq(flights.universe, 'live'), lt(flights.firstSeenAt, oldest)))
		.run();
	console.log(
		`Record clean-up: ${meta.changes} deleted, live flights first seen before ${oldest.toISOString()}`
	);
}

/** How long a sweatbox flight is kept after it was filed. */
const SWEATBOX_KEPT_FOR = 12 * 60 * 60 * 1000;

/**
 * Deletes sweatbox flights filed more than 12 hours ago, departed or not (the maintainer's ruling),
 * once an hour, at half past: never in the minute of the other clean-up.
 */
async function cleanUpSweatboxes(env: Env, now: Date): Promise<void> {
	if (now.getUTCMinutes() !== 30) return;

	const oldest = new Date(now.getTime() - SWEATBOX_KEPT_FOR);
	const { meta } = await database(env.DB)
		.delete(flights)
		.where(
			and(inArray(flights.universe, ['sweatbox1', 'sweatbox2']), lt(flights.firstSeenAt, oldest))
		)
		.run();
	console.log(
		`Sweatbox clean-up: ${meta.changes} deleted, sweatbox flights filed before ${oldest.toISOString()}`
	);
}
