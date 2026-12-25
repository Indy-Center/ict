// @vitest-environment node
import type { Handle } from '@sveltejs/kit';
import { describe, expect, it, vi } from 'vitest';
import { handle } from '../src/hooks.server';

// SvelteKit's own needs its server round it; this runs the hooks in the same order.
vi.mock('@sveltejs/kit/hooks', () => ({
	sequence:
		(...hooks: Handle[]): Handle =>
		({ event, resolve }) =>
			hooks.reduceRight<typeof resolve>(
				(next, hook) => (e) => hook({ event: e, resolve: next }),
				resolve
			)(event)
}));

/** A request through every hook, with identity answering this way. */
async function visit(path: string, identity?: () => Promise<unknown>) {
	const url = new URL(path, 'https://tools.flyindycenter.com');
	const event = {
		url,
		request: new Request(url),
		cookies: { get: (name: string) => (identity && name === 'fic_session' ? 'token' : undefined) },
		locals: {},
		platform: {
			env: {
				PUBLIC_IDENTITY_URL: 'https://auth.example',
				IDENTITY: { getSessionContext: identity }
			}
		}
	};
	const resolve = vi.fn(async () => new Response('page'));
	try {
		await handle({ event, resolve } as never);
	} catch (thrown) {
		return { thrown, served: resolve.mock.calls.length > 0 };
	}
	return { served: resolve.mock.calls.length > 0 };
}

describe('the sign-in gate', () => {
	const signIn = {
		status: 303,
		location:
			'https://auth.example/login?return_url=https%3A%2F%2Ftools.flyindycenter.com%2Frouting'
	};

	it('sends a visitor who is signed out, or whose session ended, to sign in', async () => {
		expect(await visit('/routing')).toMatchObject({ thrown: signIn, served: false });
		expect(await visit('/routing', async () => null)).toMatchObject({
			thrown: signIn,
			served: false
		});
	});

	it('serves a signed-in member, and the landing page to anyone', async () => {
		expect(await visit('/routing', async () => ({ user: {} }))).toEqual({ served: true });
		expect(await visit('/')).toEqual({ served: true });
	});

	it("serves the page, without flights, while identity can't answer", async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		expect(await visit('/routing', () => Promise.reject(new Error('down')))).toEqual({
			served: true
		});
		vi.restoreAllMocks();
	});
});
