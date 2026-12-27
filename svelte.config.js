// The org's fork, not the upstream adapter: it leaves `main` in wrangler.jsonc free for our own
// entry (src/worker.ts), which a scheduled handler needs.
import adapter from '@indy-center/adapter-cloudflare';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';

const config = {
	compilerOptions: {
		runes: ({ filename }) => (filename.split(/[/\\]/).includes('node_modules') ? undefined : true)
	},
	preprocess: vitePreprocess(),
	kit: {
		adapter: adapter()
	}
};

export default config;
