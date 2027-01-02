/**
 * An empty D1 in memory, over Node's own SQLite, with every migration applied: the `DB` binding
 * for tests. Nothing on Cloudflare is touched.
 *
 * It holds a query to D1's 100 bound parameters, which would otherwise only fail once deployed.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import type { NewFlight } from '$lib/server/db/schema';

// Not a value import: on Node 22 `builtinModules` leaves `node:sqlite` out, so under jsdom Vite
// tries to bundle it and fails.
const sqliteModule = process.getBuiltinModule('node:sqlite');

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

const FIRST_SEEN = new Date('2026-12-27T14:00:00Z');

/** An invented flight, as a row to insert: open, on the live network, with nothing settled. */
export const flight = (changes: Partial<NewFlight> = {}): NewFlight => ({
	universe: 'live',
	callsign: 'DEMO1',
	departure: 'KIND',
	arrival: 'KCVG',
	origin: 'feed',
	firstRoute: 'SMPXX1 SMPAA',
	lastRoute: 'SMPXX1 SMPAA',
	aircraft: 'B738/M-SDGR/L',
	aircraftFaa: 'B738/L',
	aircraftShort: 'B738',
	altitude: 'FL240',
	remarks: 'PBN/D1',
	firstSeenAt: FIRST_SEEN,
	lastSeenAt: FIRST_SEEN,
	...changes
});

const migrations = () =>
	readdirSync(MIGRATIONS)
		.filter((name) => name.endsWith('.sql'))
		.sort();
const sqlOf = (file: string) => readFileSync(join(MIGRATIONS, file), 'utf8');

/** Applies the migrations from this one on (`0004`), to a database made by `localD1` before it. */
export async function migrateFrom(d1: D1Database, from: string): Promise<void> {
	for (const file of migrations().filter((name) => name >= from)) {
		for (const sql of sqlOf(file).split('--> statement-breakpoint')) await d1.prepare(sql).run();
	}
}

/** With `before` (`0004`), only the migrations that come before that one are applied. */
export function localD1({ before }: { before?: string } = {}): D1Database {
	const sqlite = new sqliteModule.DatabaseSync(':memory:');
	const files = migrations().filter((name) => !before || name < before);
	for (const file of files) sqlite.exec(sqlOf(file));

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
