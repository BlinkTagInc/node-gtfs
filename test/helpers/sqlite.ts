import { channel } from 'node:diagnostics_channel';
import type { DatabaseSync } from 'node:sqlite';
import { after } from 'node:test';

const traces = new WeakMap<DatabaseSync, string[]>();
const queries = channel('sqlite.db.query');

function record(message: unknown) {
  const { database, sql } = message as { database: DatabaseSync; sql: string };
  traces.get(database)?.push(sql);
}

queries.subscribe(record);
after(() => {
  queries.unsubscribe(record);
});

export function recordSqliteStatements(database: DatabaseSync): string[] {
  const statements: string[] = [];
  traces.set(database, statements);
  return statements;
}
