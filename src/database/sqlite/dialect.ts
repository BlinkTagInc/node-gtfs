import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import { SqliteDialect } from 'kysely';

import { prepareSqliteRead } from './statement.ts';
/** Adapt Node's variadic statements and transaction state to Kysely's SQLite interface. */
export function createSqliteDialect(database: DatabaseSync): SqliteDialect {
  return new SqliteDialect({
    database: {
      close() {
        if (database.isOpen) {
          database.close();
        }
      },
      get inTransaction() {
        return database.isTransaction;
      },
      prepare(sql) {
        const statement = prepareSqliteRead(database, sql, 'array');
        const names = statement.columns().map(({ name }) => name);
        // Build ordinary records from arrays instead of copying an entire
        // result set of null-prototype objects on large Schedule queries.
        function toRow(values: Record<number, unknown>) {
          const row: Record<string, unknown> = {};
          let index = 0;
          for (const name of names) {
            const value = values[index++];
            if (name === '__proto__') {
              Object.defineProperty(row, name, {
                value,
                enumerable: true,
                configurable: true,
                writable: true,
              });
            } else {
              row[name] = value;
            }
          }
          return row;
        }
        return {
          reader: names.length > 0,
          all(parameters) {
            const rows: Record<string, unknown>[] = statement.all(
              ...(parameters as SQLInputValue[]),
            );
            for (const [index, values] of rows.entries()) {
              rows[index] = toRow(values);
            }
            return rows;
          },
          run(parameters) {
            return statement.run(...(parameters as SQLInputValue[]));
          },
          *iterate(parameters) {
            for (const values of statement.iterate(
              ...(parameters as SQLInputValue[]),
            )) {
              yield toRow(values);
            }
          },
        };
      },
    },
  });
}
