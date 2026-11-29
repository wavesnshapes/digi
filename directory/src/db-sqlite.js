// The local and test backend of the database interface in db.js. Not part of the Cloudflare build.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';

export async function sqliteDatabase(path = ':memory:') {
  const db = new DatabaseSync(path);
  db.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
  return {
    first: async (sql, ...p) => db.prepare(sql).get(...p) ?? null,
    all: async (sql, ...p) => db.prepare(sql).all(...p),
    run: async (sql, ...p) => ({ changes: Number(db.prepare(sql).run(...p).changes) }),
    close: () => db.close(),
  };
}
