import { dev } from '$app/environment';
import { redirect, type Handle } from '@sveltejs/kit';
import { sequence } from '@sveltejs/kit/hooks';
import { colorSchemeHandle } from '@indy-center/centerline-svelte/hooks';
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

const session: Handle = async ({ event, resolve }) => {
	event.locals.session = await getSessionContext(event);
	return resolve(event);
};

// Sends anyone signed out to sign in. While identity can't answer, the page loads without its
// data instead, so a member mid-session isn't bounced to a sign-in that can't work either.
const gate: Handle = ({ event, resolve }) => {
	const { url, locals, platform } = event;
	const demo = dev && url.searchParams.has('demo');
	if (isLocked(url) && !locals.session && !locals.sessionFailed && !demo) {
		redirect(303, signInUrl(identityUrl(platform), url));
	}
	return resolve(event);
};

// Centerline types its hook against SvelteKit 3, where `resolve` always returns
// a promise. This app is on SvelteKit 2 (adapter-cloudflare 7, as the tech docs
// say), where it may not, so the types differ though the hook awaits either.
const colorScheme = colorSchemeHandle({ fallback: 'dark' }) as Handle;

export const handle = sequence(redirects, colorScheme, session, gate);
