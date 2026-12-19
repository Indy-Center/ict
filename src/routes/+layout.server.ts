import { memberFromSession } from '$lib/server/member';

export function load({ locals, platform }) {
	return {
		member: memberFromSession(locals.session),
		// wrangler.jsonc sets this; without it, a locally running identity.
		identityUrl: platform?.env.PUBLIC_IDENTITY_URL || 'http://localhost:8787'
	};
}
