// Gives Node's built-in SQLite the same exec(query, ...params) shape as a Durable Object's ctx.storage.sql.
import { DatabaseSync } from 'node:sqlite';

export function sqliteForTests(path = ':memory:') {
  const db = new DatabaseSync(path);
  return {
    db,
    exec(query, ...params) {
      const stmt = db.prepare(query);
      return /^\s*select/i.test(query) ? stmt.all(...params) : (stmt.run(...params), []);
    },
  };
}
