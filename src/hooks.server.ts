import { dev } from '$app/environment';
import { redirect, type Handle } from '@sveltejs/kit';
import { sequence } from '@sveltejs/kit/hooks';
import { colorSchemeHandle } from '@indy-center/centerline-svelte/hooks';
import { requireAuditor } from '$lib/server/auditor';
import { isLocked, signInUrl } from '$lib/server/gate';
import { getSessionContext, identityUrl } from '$lib/server/identity';
import { moved } from '$lib/server/moved';

// First, so a moved address costs no call to identity.
const redirects: Handle = ({ event, resolve }) => {
	const move = moved(event.url);
	if (move) {
		return new Response(null, { status: move.status, headers: { location: move.location } });
	}
	return resolve(event);
};

// The root layout draws every page in the member's time zone, so shared caches mustn't keep one
// (Centerline's time zone guidance). A route's own header stands.
const privatePages: Handle = async ({ event, resolve }) => {
	const response = await resolve(event);
	const isPage = response.headers.get('content-type')?.startsWith('text/html');
	if (isPage && !response.headers.has('cache-control')) {
		response.headers.set('cache-control', 'private');
	}
	return response;
};

const session: Handle = async ({ event, resolve }) => {
	event.locals.session = await getSessionContext(event);
	return resolve(event);
};

const AUDIT = '/routing/audit';

// Sends anyone signed out to sign in. While identity can't answer, the page loads without its
// data instead, so a member mid-session isn't bounced to a sign-in that can't work either.
const gate: Handle = ({ event, resolve }) => {
	const { url, locals, platform } = event;
	const demo = dev && url.searchParams.has('demo');
	if (isLocked(url) && !locals.session && !locals.sessionFailed && !demo) {
		redirect(303, signInUrl(identityUrl(platform), url));
	}
	// Everything under the audit, so an address added there later can't be left open. The page
	// itself makes the same check in its load, where a refusal is drawn as the app's error page
	// (the user, 2026-12-28): one thrown here gets SvelteKit's bare one.
	if (url.pathname.startsWith(`${AUDIT}/`)) requireAuditor({ locals, url });
	return resolve(event);
};

// Centerline types its hook against SvelteKit 3, where `resolve` always returns
// a promise. This app is on SvelteKit 2 (adapter-cloudflare 7, as the tech docs
// say), where it may not, so the types differ though the hook awaits either.
const colorScheme = colorSchemeHandle({ fallback: 'dark' }) as Handle;

export const handle = sequence(redirects, privatePages, colorScheme, session, gate);
