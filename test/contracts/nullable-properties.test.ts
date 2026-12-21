import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { Kysely } from 'kysely';
import { createSqliteDialect } from '../../src/database/sqlite/dialect.ts';
import type { GtfsDatabase } from '../../src/schema/database.ts';
import { databaseContract } from '../helpers/database-contract.ts';
import { verifyNullableProperties } from './cases/nullable-properties.ts';

databaseContract(
  'property: nullable predicates match an independent row filter',
  async ({ db }) => {
    await verifyNullableProperties(db as unknown as Kysely<GtfsDatabase>);
  },
);
test('native SQLite property: nullable predicates match an independent row filter', async () => {
  const sqlite = new DatabaseSync(':memory:');
  const db = new Kysely<GtfsDatabase>({
    dialect: createSqliteDialect(sqlite),
  });
  try {
    await verifyNullableProperties(db, sqlite);
  } finally {
    await db.destroy();
  }
});
