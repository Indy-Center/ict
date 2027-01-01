import { setEnv } from '@indy-center/adapter-cloudflare/env-shim';
import { runScheduled } from '$lib/server/scheduled';
import sv from 'sveltekit-worker';

/**
 * The Worker's entry.
 *
 * SvelteKit answers every request. This file exists so the Worker can have handlers SvelteKit
 * doesn't generate: `scheduled`, for the cron trigger, whose jobs are listed in
 * `$lib/server/scheduled.ts`. It is why the app uses @indy-center/adapter-cloudflare and not the
 * upstream adapter, which writes its build over whatever `main` names in wrangler.jsonc.
 */
export default {
	fetch: sv.fetch,

	async scheduled(event, env) {
		// Wrangler bundles this file, not Vite, so `$env/dynamic/*` is the adapter's stand-in here
		// (`alias` in wrangler.jsonc), which has to be given the environment.
		setEnv(env as unknown as Record<string, string | undefined>);
		await runScheduled(env, new Date(event.scheduledTime));
	}
} satisfies ExportedHandler<App.Platform['env']>;
