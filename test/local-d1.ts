/**
 * An empty D1 in memory, over Node's own SQLite, with every migration applied: the `DB` binding
 * for tests. Nothing on Cloudflare is touched.
 *
 * It holds a query to D1's 100 bound parameters, which would otherwise only fail once deployed.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';

const MIGRATIONS = join(process.cwd(), 'drizzle', 'migrations');
const MAX_PARAMETERS = 100;

class Statement {
	constructor(
		private readonly sqlite: DatabaseSync,
		private readonly sql: string,
		private readonly parameters: SQLInputValue[] = []
	) {}

	bind(...parameters: SQLInputValue[]) {
		if (parameters.length > MAX_PARAMETERS) {
			throw new Error(`D1 binds ${MAX_PARAMETERS} parameters at most, not ${parameters.length}`);
		}
		return new Statement(this.sqlite, this.sql, parameters);
	}

	execute() {
		const statement = this.sqlite.prepare(this.sql);
		// Only a statement that answers rows has columns; `run` is what counts the rows changed.
		if (statement.columns().length > 0) {
			return { success: true, results: statement.all(...this.parameters), meta: { changes: 0 } };
		}
		const { changes } = statement.run(...this.parameters);
		return { success: true, results: [], meta: { changes: Number(changes) } };
	}

	async all() {
		return this.execute();
	}

	async run() {
		return this.execute();
	}

	async first() {
		return this.execute().results[0] ?? null;
	}

	async raw() {
		return this.execute().results.map((row) => Object.values(row));
	}
}

export function localD1(): D1Database {
	const sqlite = new DatabaseSync(':memory:');
	const files = readdirSync(MIGRATIONS).filter((name) => name.endsWith('.sql'));
	for (const file of files.sort()) sqlite.exec(readFileSync(join(MIGRATIONS, file), 'utf8'));

	const d1 = {
		prepare: (sql: string) => new Statement(sqlite, sql),
		// D1 runs a batch as one transaction.
		batch: async (statements: Statement[]) => {
			sqlite.exec('BEGIN');
			try {
				const results = statements.map((statement) => statement.execute());
				sqlite.exec('COMMIT');
				return results;
			} catch (error) {
				sqlite.exec('ROLLBACK');
				throw error;
			}
		}
	};
	return d1 as unknown as D1Database;
}
