// @vitest-environment node
import type { Handle } from '@sveltejs/kit';
import { describe, expect, it, vi } from 'vitest';
import { handle } from '../src/hooks.server';
import { isLocked, signInUrl } from '../src/lib/server/gate';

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

/** A request through every hook, with identity answering this way and the app with `response`. */
async function visit(
	path: string,
	identity?: () => Promise<unknown>,
	response = new Response('page')
) {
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
	const resolve = vi.fn(async () => response);
	try {
		await handle({ event, resolve } as never);
	} catch (thrown) {
		return { thrown, served: resolve.mock.calls.length > 0 };
	}
	return { served: resolve.mock.calls.length > 0 };
}

// Pages are drawn in the member's time zone, so no shared cache may hand one to someone else.
describe('caching pages', () => {
	const page = (headers: Record<string, string> = {}) =>
		new Response('page', { headers: { 'content-type': 'text/html', ...headers } });
	const cacheControl = async (response: Response) => {
		await visit('/', undefined, response);
		return response.headers.get('cache-control');
	};

	it('keeps a page out of shared caches', async () => {
		expect(await cacheControl(page())).toBe('private');
	});

	it('leaves a page that says how to cache it, and whatever is no page', async () => {
		expect(await cacheControl(page({ 'cache-control': 'no-store' }))).toBe('no-store');
		expect(await cacheControl(new Response('{}'))).toBeNull();
	});
});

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

	it.each(['/routing/audit', '/routing/audit/csv', '/routing/map'])('covers %s', async (path) => {
		const back = encodeURIComponent(`https://tools.flyindycenter.com${path}`);
		expect(await visit(path)).toMatchObject({
			thrown: { status: 303, location: `https://auth.example/login?return_url=${back}` },
			served: false
		});
	});

	it('refuses everything under the audit without the role, and leaves the page to its own check', async () => {
		const member = async () => ({ user: {}, roles: ['member'] });
		for (const path of ['/routing/audit/csv', '/routing/audit/anything-added-later']) {
			expect(await visit(path, member)).toMatchObject({ thrown: { status: 403 }, served: false });
		}
		// Its load refuses, so the refusal is drawn as the app's error page.
		expect(await visit('/routing/audit', member)).toEqual({ served: true });
		const auditor = async () => ({ user: {}, roles: ['training:admin'] });
		expect(await visit('/routing/audit/csv', auditor)).toEqual({ served: true });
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

// The gate's own two functions, without the hooks round them.
describe('sign-in gate', () => {
	const at = (path: string) => new URL(path, 'https://tools.flyindycenter.com');

	it('locks routing and nothing else', () => {
		expect(
			['/routing', '/routing/', '/routing/x', '/routing?a=1'].map((p) => isLocked(at(p)))
		).toEqual([true, true, true, true]);
		expect(['/', '/routings', '/charts'].map((p) => isLocked(at(p)))).toEqual([
			false,
			false,
			false
		]);
	});

	it('comes back to the page after signing in', () => {
		expect(signInUrl('https://auth.example', at('/routing?a=1'))).toBe(
			'https://auth.example/login?return_url=https%3A%2F%2Ftools.flyindycenter.com%2Frouting%3Fa%3D1'
		);
	});
});
