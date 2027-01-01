import { readTimeZone } from '@indy-center/centerline-svelte/server';
import { identityUrl } from '$lib/server/identity';
import { memberFromSession } from '$lib/server/member';

export function load({ cookies, locals, platform }) {
	return {
		timeZone: readTimeZone(cookies),
		member: memberFromSession(locals.session),
		identityUrl: identityUrl(platform),
		deployment: platform?.env.DEPLOYMENT ?? null
	};
}
