import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';

import { runSyncSqliteTransaction } from '../../src/database/sqlite/transaction.ts';
import { deleteSqliteSourceData } from '../../src/database/sqlite/source-data.ts';

for (const schema of [
  'CREATE TABLE rows (source_id TEXT, id INTEGER, PRIMARY KEY(source_id, id))',
  'CREATE TABLE rows (source_id TEXT, id INTEGER, PRIMARY KEY(source_id, id)) WITHOUT ROWID',
  'CREATE TABLE rows (source_id TEXT, id INTEGER, rowid TEXT)',
]) {
  test(`deletion yields within one transaction and preserves other sources: ${schema}`, async (t) => {
    const database = new DatabaseSync(':memory:');
    t.after(() => database.close());
    database.exec(schema);
    const insert = database.prepare(
      'INSERT INTO rows (source_id, id) VALUES (?, ?)',
    );
    runSyncSqliteTransaction(database, () => {
      for (let index = 0; index < 2500; index++) {
        insert.run('target', index);
        insert.run('other', index);
      }
    });
    const count = database.prepare(
      'SELECT COUNT(*) AS total FROM rows WHERE source_id = ?',
    );
    let observed: unknown;
    let wasInTransaction = false;
    const observation = setImmediate().then(() => {
      observed = count.get('target')?.total;
      wasInTransaction = database.isTransaction;
    });
    await deleteSqliteSourceData({
      database,
      sourceId: 'target',
      tableNames: ['rows'],
    });
    await observation;
    assert.equal(typeof observed, 'number');
    assert.ok(typeof observed === 'number' && observed > 0 && observed < 2500);
    assert.equal(wasInTransaction, true);
    assert.equal(database.isTransaction, false);
    assert.equal(count.get('target')?.total, 0);
    assert.equal(count.get('other')?.total, 2500);
  });
}

test('a later deletion batch failure rolls back earlier batches', async (t) => {
  const database = new DatabaseSync(':memory:');
  t.after(() => database.close());
  database.exec('CREATE TABLE rows (source_id TEXT, id INTEGER PRIMARY KEY)');
  const insert = database.prepare('INSERT INTO rows VALUES (?, ?)');
  runSyncSqliteTransaction(database, () => {
    for (let index = 0; index < 2500; index++) {
      insert.run('target', index);
    }
  });
  database.exec(
    "CREATE TRIGGER fail_delete BEFORE DELETE ON rows WHEN OLD.id = 1500 BEGIN SELECT RAISE(ABORT, 'injected batch failure'); END",
  );
  await assert.rejects(
    deleteSqliteSourceData({
      database,
      sourceId: 'target',
      tableNames: ['rows'],
    }),
    /injected batch failure/u,
  );
  assert.equal(database.isTransaction, false);
  assert.equal(
    database.prepare('SELECT COUNT(*) AS total FROM rows').get()?.total,
    2500,
  );
});
