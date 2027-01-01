/**
 * The adapter's build output, .svelte-kit/cloudflare/_worker.js, under the name wrangler.jsonc's
 * `alias` gives it. Typed here and not imported by its path so that TypeScript never reads the
 * bundle: it doesn't exist before a build, and after one it is code we didn't write.
 */
declare module 'sveltekit-worker' {
	const worker: {
		fetch(request: Request, env: unknown, ctx: unknown): Response | Promise<Response>;
	};
	export default worker;
}
