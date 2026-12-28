import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vitest/config';

export default defineConfig({
	plugins: [sveltekit()],
	resolve: {
		conditions: ['browser']
	},
	test: {
		setupFiles: ['./test/setup.ts'],
		include: ['test/**/*.test.ts'],
		// A file that renders a component asks for jsdom itself: `// @vitest-environment jsdom`.
		environment: 'node'
	}
});
