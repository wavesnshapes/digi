// One small async database interface with two backends: Cloudflare D1 here, node:sqlite in db-sqlite.js for local runs
// and tests. Both run the same SQL from schema.sql.
export function d1Database(d1) {
  return {
    first: (sql, ...p) => d1.prepare(sql).bind(...p).first(),
    all: async (sql, ...p) => (await d1.prepare(sql).bind(...p).all()).results,
    run: async (sql, ...p) => ({ changes: (await d1.prepare(sql).bind(...p).run()).meta.changes }),
  };
}
