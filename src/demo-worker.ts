import { demoFeeds, isDemoSky } from '$lib/server/demo';
import { recordDepartures } from '$lib/server/record';
import { runScheduled } from '$lib/server/scheduled';

/**
 * Dev only: a Worker whose cron records the demo's flights in the local database, to try the job
 * by hand. README's Local development has the commands. It is a second entry, run by naming it to
 * `wrangler dev`: `main` in wrangler.jsonc is src/worker.ts, which never imports this file, so no
 * deploy has it.
 *
 * The cron it is called with names what the flights are doing.
 */
export default {
	async scheduled({ cron, scheduledTime }, env) {
		if (!isDemoSky(cron)) throw new Error(`The cron must be ground, moving or failing: ${cron}`);
		const now = new Date(scheduledTime);
		const feeds = demoFeeds(fetch, cron, now);
		// The sample routes, not the CMS's.
		await runScheduled({ ...env, ROUTES_SOURCE: undefined }, now, [
			{ name: 'departures', run: (env, now) => recordDepartures(env, now, feeds) }
		]);
	}
} satisfies {
	scheduled(
		event: Pick<ScheduledController, 'cron' | 'scheduledTime'>,
		env: App.Platform['env']
	): Promise<void>;
};
