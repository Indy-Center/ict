import sv from 'sveltekit-worker';

/**
 * The Worker's entry.
 *
 * SvelteKit answers every request. This file exists so the Worker can have handlers SvelteKit
 * doesn't generate, such as `scheduled` for a cron trigger: add them here. It is why the app
 * uses @indy-center/adapter-cloudflare and not the upstream adapter, which writes its build
 * over whatever `main` names in wrangler.jsonc.
 */
export default {
	fetch: sv.fetch
};
