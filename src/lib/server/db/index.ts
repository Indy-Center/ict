import { drizzle } from 'drizzle-orm/d1';
import * as schema from './schema';

/** ICT's database, from the Worker's `DB` binding. */
export const database = (d1: D1Database) => drizzle(d1, { schema });

export type Database = ReturnType<typeof database>;
