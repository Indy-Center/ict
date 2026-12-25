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
	// `?demo=IND_APP` shows them as that position sees them, `?demo=none` as someone on no position does.
	if (dev && url.searchParams.has('demo')) {
		return {
			signedIn: true,
			sample: true,
			watch: await demoWatch(fetch, url.searchParams.get('demo') ?? ''),
			openAll: url.searchParams.has('open')
		};
	}
	const source = platform?.env.ROUTES_SOURCE;
	// The hook sends members who are signed out away; this is identity failing to answer.
	if (!locals.session) return { signedIn: false, openAll: false, sample: false, watch: null };
	return {
		signedIn: true,
		openAll: false,
		// Without the CMS, the routes are invented and the page says so.
		sample: source !== 'cms',
		watch: await watchOrNull(fetch, source, locals.session, new Date())
	};
};
