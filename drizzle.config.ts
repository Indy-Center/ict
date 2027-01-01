import type { Config } from 'drizzle-kit';

/**
 * drizzle-kit only writes the migrations (`npm run db:generate`), into the folder wrangler reads
 * as `migrations_dir`; wrangler applies them. Never use drizzle-kit's `migrate` or `push` on D1.
 */
export default {
	schema: './src/lib/server/db/schema.ts',
	out: './drizzle/migrations',
	dialect: 'sqlite',
	verbose: true,
	strict: true
} satisfies Config;
