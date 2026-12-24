import { dev } from '$app/environment';
import { demoWatch } from '$lib/server/demo';
import { watch, type Watch } from '$lib/server/watch';
import type { PageServerLoad } from './$types';

async function watchOrNull(...args: Parameters<typeof watch>): Promise<Watch | null> {
	try {
		return await watch(...args);
	} catch (error) {
		console.error('Watch unavailable', error);
		return null;
	}
}

export const load: PageServerLoad = async ({ fetch, platform, locals, depends, url }) => {
	// The page re-runs this every 15 seconds to refresh the list.
	depends('app:watch');
	// Dev only: invented flights in every state, against the sample routes.
	if (dev && url.searchParams.has('demo')) {
		return { sample: true, watch: await demoWatch(fetch), openAll: url.searchParams.has('open') };
	}
	const source = platform?.env.ROUTES_SOURCE;
	return {
		openAll: false,
		// Without the CMS, the routes are invented and the page says so.
		sample: source !== 'cms',
		watch: await watchOrNull(fetch, source, locals.session, new Date())
	};
};
