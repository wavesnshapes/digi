// The local and test backend of the database interface in db.js. Not part of the Cloudflare build.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';

export async function sqliteDatabase(path = ':memory:', schema = new URL('../schema.sql', import.meta.url)) {
  const db = new DatabaseSync(path);
  db.exec(readFileSync(schema, 'utf8'));
  return {
    first: async (sql, ...p) => db.prepare(sql).get(...p) ?? null,
    all: async (sql, ...p) => db.prepare(sql).all(...p),
    run: async (sql, ...p) => ({ changes: Number(db.prepare(sql).run(...p).changes) }),
    close: () => db.close(),
  };
}
