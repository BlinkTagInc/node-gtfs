import type { DatabaseSync } from 'node:sqlite';

/** Keep caller defaults local to their own statements. Money is read as text. */
export function prepareSqliteRead(
  database: DatabaseSync,
  sql: string,
  format: 'object' | 'array' = 'object',
) {
  const statement = database.prepare(sql);
  statement.setReturnArrays(format === 'array');
  statement.setReadBigInts(false);
  return statement;
}
