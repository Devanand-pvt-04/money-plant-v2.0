import { sql } from 'drizzle-orm';
import { getDb } from './db';

/** Where supabase-js keeps the session in the kv table ("sb-<project>-auth-token"). */
const AUTH_KEYS = 'sb-%';

/**
 * Empties this phone's database. Every table is found by name rather than
 * listed, so a table added later is cleared too. With `keepSession` the user
 * stays signed in (clear my data, ACC-7); otherwise the stored session goes
 * too (sign out, ACC-4).
 */
export async function wipeLocal(options: { keepSession: boolean }): Promise<void> {
  const db = await getDb();
  const tables = db.all<{ name: string }>(
    sql`select name from sqlite_master where type = 'table' and name not like 'sqlite_%'`,
  );
  db.transaction((t) => {
    // Tables go in any order, so check foreign keys only once all are empty.
    t.run(sql`pragma defer_foreign_keys = on`);
    for (const { name } of tables) {
      if (name === 'kv') continue;
      t.run(sql`delete from ${sql.identifier(name)}`);
    }
    if (options.keepSession) t.run(sql`delete from kv where key not like ${AUTH_KEYS}`);
    else t.run(sql`delete from kv`);
  });
}
