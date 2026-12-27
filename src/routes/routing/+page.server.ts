import { dev } from '$app/environment';
import { isAuditor } from '$lib/server/auditor';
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
	// `&universe=sweatbox1` (or `sweatbox2`) puts the position on that sweatbox, and `&instructor`
	// makes the member an instructor there.
	if (dev && url.searchParams.has('demo')) {
		const universe = url.searchParams.get('universe');
		return {
			signedIn: true,
			sample: true,
			watch: await demoWatch(
				fetch,
				url.searchParams.get('demo') ?? '',
				universe === 'sweatbox1' || universe === 'sweatbox2' ? universe : 'live',
				url.searchParams.has('instructor')
			),
			openAll: url.searchParams.has('open'),
			// `&auditor` stands in for the audit's role, here and on the audit itself.
			auditLink: isAuditor({ locals, url }) ? '/routing/audit?demo&auditor' : undefined
		};
	}
	const env = platform?.env;
	// The hook sends members who are signed out away; this is identity failing to answer.
	if (!locals.session) return { signedIn: false, openAll: false, sample: false, watch: null };
	return {
		signedIn: true,
		openAll: false,
		// Without the CMS, the routes are invented and the page says so.
		sample: env?.ROUTES_SOURCE !== 'cms',
		watch: await watchOrNull(fetch, env, locals.session, new Date()),
		auditLink: isAuditor({ locals, url }) ? '/routing/audit' : undefined
	};
};
