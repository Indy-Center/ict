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
		environment: 'jsdom'
	}
});
