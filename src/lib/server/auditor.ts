import { dev } from '$app/environment';
import { error } from '@sveltejs/kit';

/**
 * The role that may open the routing audit, for now. The route map's crossing lines are for the
 * same members (the user, 2026-12-27).
 */
const AUDIT_ROLE = 'training:admin';

type Visitor = { locals: App.Locals; url: URL };

/**
 * Whether this member may open the routing audit. Dev only: with `?demo` in the address there is
 * no session, so `&auditor` stands in for the role and leaving it out for a member without it.
 */
export function isAuditor({ locals, url }: Visitor): boolean {
	if (dev && url.searchParams.has('demo')) return url.searchParams.has('auditor');
	return locals.session?.roles.includes(AUDIT_ROLE) ?? false;
}

/** Refuses anyone who may not. The gate has already sent visitors who are signed out away. */
export function requireAuditor(visitor: Visitor): void {
	if (isAuditor(visitor)) return;
	// Identity failing to answer says nothing about their access.
	if (visitor.locals.sessionFailed) error(503, "We couldn't check your sign-in.");
	error(403, "You don't have access to the routing audit.");
}
