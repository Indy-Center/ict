import { identityUrl } from '$lib/server/identity';
import { memberFromSession } from '$lib/server/member';

export function load({ locals, platform }) {
	return {
		member: memberFromSession(locals.session),
		identityUrl: identityUrl(platform),
		deployment: platform?.env.DEPLOYMENT ?? null
	};
}
