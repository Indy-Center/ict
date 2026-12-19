import type { RequestEvent } from '@sveltejs/kit';
import type { SessionContext } from '@indy-center/identity';

/**
 * The signed-in member's session from identity, as charts reads it: null with
 * no cookie, no IDENTITY binding (local dev), or an unknown or expired token.
 * Identity owns the cookie; this app only reads it.
 */
export async function getSessionContext(event: RequestEvent): Promise<SessionContext | null> {
	const token = event.cookies.get('fic_session');
	if (!token) {
		return null;
	}

	const identity = event.platform?.env.IDENTITY;
	if (!identity) {
		return null;
	}

	try {
		return await identity.getSessionContext(token);
	} catch (err) {
		console.error('[ict] identity.getSessionContext threw', err);
		return null;
	}
}
