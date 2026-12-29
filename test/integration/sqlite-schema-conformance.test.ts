import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

import { DatabaseSync } from 'node:sqlite';
import { Kysely } from 'kysely';
import { createSqliteDialect } from '../../src/database/sqlite/dialect.ts';
import {
  createKyselyGtfsTables,
  createKyselyGtfsIndexes,
} from '../../src/kysely.ts';
import { fixtureExtensions } from '../fixtures/extensions.ts';

import { gtfsScheduleReferenceRevision } from '../../src/schema/index.ts';
import {
  createSqliteGtfsIndexes,
  createSqliteGtfsTables,
} from '../../src/database/sqlite/schema-writer.ts';

interface SqliteSchemaStatement {
  type: string;
  name: string;
  tableName: string;
  sql: string;
}

interface SqliteSchemaSnapshot {
  formatVersion: number;
  scheduleReferenceRevision: string;
  statements: SqliteSchemaStatement[];
}

function normalizeSql(sql: string): string {
  return sql.replaceAll(/\s+/g, ' ').trim();
}

function readStatements(db: DatabaseSync) {
  const statements = db
    .prepare(
      `SELECT type, name, tbl_name AS tableName, sql
         FROM sqlite_master
         WHERE type IN ('table', 'index') AND sql IS NOT NULL
         ORDER BY tbl_name, type, name`,
    )
    .all() as unknown as Array<SqliteSchemaStatement>;

  return statements.map((statement) => ({
    ...statement,
    sql: normalizeSql(statement.sql),
  }));
}

function currentSnapshot(): SqliteSchemaSnapshot {
  const db = new DatabaseSync(':memory:');
  try {
    createSqliteGtfsTables({
      database: db,
      mode: 'recreate',
      extensions: fixtureExtensions,
    });
    createSqliteGtfsIndexes({
      database: db,
      mode: 'recreate',
      extensions: fixtureExtensions,
    });
    return {
      formatVersion: 1,
      scheduleReferenceRevision: gtfsScheduleReferenceRevision,
      statements: readStatements(db),
    };
  } finally {
    db.close();
  }
}

test('generated SQLite DDL matches the checked-in v5 snapshot', async () => {
  const expected = JSON.parse(
    await readFile('test/fixtures/sqlite-schema.json', 'utf8'),
  ) as SqliteSchemaSnapshot;

  assert.deepEqual(currentSnapshot(), expected);
});

test('no registered Schedule, extension, or Realtime table imposes hard foreign keys', () => {
  const db = new DatabaseSync(':memory:');
  try {
    createSqliteGtfsTables({
      database: db,
      mode: 'recreate',
      extensions: fixtureExtensions,
    });
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all()
      .map((row) => row.name) as string[];
    assert.ok(tables.includes('alerts'));
    assert.ok(tables.includes('vehicles'));
    for (const table of tables) {
      assert.deepEqual(
        db
          .prepare(`PRAGMA foreign_key_list("${table}")`)
          .all()
          .map((row) => ({ ...row })),
        [],
        table,
      );
    }
  } finally {
    db.close();
  }
});

test('optional SQLite foreign keys enforce source-scoped references and cascade deletes', () => {
  const db = new DatabaseSync(':memory:');
  try {
    createSqliteGtfsTables({
      database: db,
      mode: 'recreate',
      foreignKeys: true,
    });
    const routeForeignKeys = db
      .prepare(`PRAGMA foreign_key_list('trips')`)
      .all()
      .map((row) => ({ ...row }))
      .filter((row) => row.table === 'routes') as Array<
      Record<string, unknown>
    >;
    assert.equal(routeForeignKeys.length, 2);
    assert.equal(new Set(routeForeignKeys.map((row) => row.id)).size, 1);
    assert.ok(routeForeignKeys.every((row) => row.table === 'routes'));
    assert.ok(routeForeignKeys.every((row) => row.on_delete === 'CASCADE'));

    db.exec(`
      INSERT INTO routes (source_id, route_id, route_type)
      VALUES ('metro', 'route-1', 3);
      INSERT INTO trips (source_id, route_id, service_id, trip_id)
      VALUES ('metro', 'route-1', 'service-1', 'trip-1');
    `);
    db.prepare(`DELETE FROM routes WHERE source_id = ? AND route_id = ?`).run(
      'metro',
      'route-1',
    );
    assert.equal(
      db
        .prepare(
          `SELECT COUNT(*) AS count FROM trips WHERE source_id = 'metro'`,
        )
        .get()?.count,
      0,
    );
  } finally {
    db.close();
  }
});

test('storage-key strategies enforce distinct table cardinalities', () => {
  const db = new DatabaseSync(':memory:');
  try {
    createSqliteGtfsTables({
      database: db,
      mode: 'recreate',
      extensions: fixtureExtensions,
    });

    const insertBoardAlight = db.prepare(
      `INSERT INTO board_alight
        (source_id, trip_id, stop_id, stop_sequence, record_use)
       VALUES (?, ?, ?, ?, ?)`,
    );
    insertBoardAlight.run('source', 'trip-1', 'stop', 1, 0);
    insertBoardAlight.run('source', 'trip-2', 'stop', 1, 0);
    assert.deepEqual(
      { ...db.prepare('SELECT COUNT(*) AS count FROM board_alight').get() },
      { count: 2 },
    );

    const insertFeedInfo = db.prepare(
      `INSERT INTO feed_info
        (source_id, feed_publisher_name, feed_publisher_url, feed_lang)
       VALUES (?, ?, ?, ?)`,
    );
    insertFeedInfo.run('source', 'Publisher', 'https://example.com', 'en');
    assert.throws(() =>
      insertFeedInfo.run(
        'source',
        'Other publisher',
        'https://other.example.com',
        'en',
      ),
    );

    const insertAgency = db.prepare(
      `INSERT INTO agency
        (source_id, agency_id, agency_name, agency_url, agency_timezone,
         _node_gtfs_key)
       VALUES (?, ?, ?, ?, ?, ?)`,
    );
    insertAgency.run(
      'source',
      null,
      'Agency',
      'https://example.com',
      'Etc/UTC',
      'a'.repeat(64),
    );
    assert.throws(() =>
      insertAgency.run(
        'source',
        null,
        'Other agency',
        'https://other.example.com',
        'Etc/UTC',
        'a'.repeat(64),
      ),
    );
  } finally {
    db.close();
  }
});

for (const extensions of [fixtureExtensions, ['tods-v1'] as const]) {
  test(`SQLite schema and indexes match across adapters with ${extensions.join(', ')}`, async (t) => {
    const native = new DatabaseSync(':memory:');
    const database = new Kysely({ dialect: createSqliteDialect(native) });
    t.after(() => database.destroy());
    const options = { extensions, mode: 'recreate' } as const;
    createSqliteGtfsTables({ database: native, ...options });
    createSqliteGtfsIndexes({ database: native, ...options });
    const expected = readStatements(native);
    assert.ok(
      (await createKyselyGtfsTables({ database, ...options })).compatible,
    );
    assert.ok(
      (await createKyselyGtfsIndexes({ database, ...options })).compatible,
    );
    assert.deepEqual(readStatements(native), expected);
  });
}
