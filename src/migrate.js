// One-time copy of all data from the old database (DATABASE_URL) into the new one (NEON_DATABASE_URL).
// Runs at startup before the bot starts answering. Idempotent: rows that already exist are skipped, and once a copy
// has finished an app_meta marker stops it from running again. If the old database is unreachable (e.g. a paused
// Supabase project) the bot still starts on the new database, and the copy is retried on the next restart.
import { openPool } from './store.js';

// Parent tables before children (leads reference listings).
const TABLES = [
  ['sessions', ['phone', 'data', 'updated_at']],
  ['contacts', ['phone', 'name', 'last_inbound_at']],
  ['listings', ['slug', 'owner_phone', 'status', 'data', 'created_at', 'updated_at']],
  ['leads', ['id', 'slug', 'data', 'created_at']],
  ['photos', ['id', 'mime', 'size', 'bytes', 'created_at']],
  ['processed_messages', ['id', 'created_at']],
];

export async function migrateOnce(target, sourceUrl) {
  await target.query('create table if not exists app_meta (key text primary key, value text not null, updated_at timestamptz not null default now())');
  const done = (await target.query("select value from app_meta where key = 'migrated_from'")).rows[0];
  if (done) return { skipped: true, from: done.value };

  const source = await openPool(sourceUrl);
  try {
    const copied = {};
    for (const [table, cols] of TABLES) {
      const { rows } = await source.query(`select ${cols.join(', ')} from ${table}`);
      const placeholders = cols.map((c, i) => (c === 'data' ? `$${i + 1}::jsonb` : `$${i + 1}`)).join(', ');
      let inserted = 0;
      for (const row of rows) {
        // jsonb comes back as an object; send it as JSON text so arrays inside stay JSON arrays.
        const values = cols.map((c) => (c === 'data' ? JSON.stringify(row[c]) : row[c]));
        const r = await target.query(`insert into ${table} (${cols.join(', ')}) values (${placeholders}) on conflict do nothing`, values);
        inserted += r.rowCount;
      }
      copied[table] = `${inserted}/${rows.length}`;
    }
    const from = new URL(sourceUrl).hostname;
    await target.query(
      "insert into app_meta (key, value) values ('migrated_from', $1) on conflict (key) do update set value = excluded.value, updated_at = now()",
      [from],
    );
    return { copied, from };
  } finally {
    await source.end().catch(() => {});
  }
}
