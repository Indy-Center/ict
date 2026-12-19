import type { Handle } from '@sveltejs/kit';
import { sequence } from '@sveltejs/kit/hooks';
import { colorSchemeHandle } from '@indy-center/centerline-svelte/hooks';
import { getSessionContext } from '$lib/server/identity';

const session: Handle = async ({ event, resolve }) => {
	event.locals.session = await getSessionContext(event);
	return resolve(event);
};

// Centerline types its hook against SvelteKit 3, where `resolve` always returns
// a promise. This app is on SvelteKit 2 (adapter-cloudflare 7, as the tech docs
// say), where it may not, so the types differ though the hook awaits either.
const colorScheme = colorSchemeHandle({ fallback: 'dark' }) as Handle;

export const handle = sequence(colorScheme, session);
