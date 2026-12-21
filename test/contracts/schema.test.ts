import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { Kysely } from 'kysely';
import { createSqliteDialect } from '../../src/database/sqlite/dialect.ts';
import type { ConformanceDatabase } from './cases/database-types.ts';
import {
  createSqliteGtfsIndexes,
  createSqliteGtfsTables,
  inspectSqliteGtfsSchema,
} from '../../src/sqlite.ts';
import { databaseContract } from '../helpers/database-contract.ts';
import { verifySchemaDriftMatrix } from './cases/database-schema.ts';

databaseContract(
  'reports the complete schema drift matrix',
  async ({ db, dialect }) => {
    await verifySchemaDriftMatrix(db, dialect);
  },
);

test('native SQLite reports the complete schema drift matrix', async () => {
  const sqlite = new DatabaseSync(':memory:');
  const db = new Kysely<ConformanceDatabase>({
    dialect: createSqliteDialect(sqlite),
  });
  try {
    await verifySchemaDriftMatrix(db, 'sqlite', {
      recreate: () => {
        createSqliteGtfsTables({ database: sqlite, mode: 'recreate' });
        createSqliteGtfsIndexes({ database: sqlite, mode: 'ensure' });
      },
      inspect: () =>
        inspectSqliteGtfsSchema({ database: sqlite, includeIndexes: true }),
    });
  } finally {
    await db.destroy();
  }
});
