import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { Kysely } from 'kysely';
import { Gtfs } from '../../src/index.ts';
import { createSqliteDialect } from '../../src/database/sqlite/dialect.ts';
import { openSqliteDatabase } from '../../src/sqlite.ts';

test('the SQLite factory defaults to a native in-memory connection', () => {
  const database = openSqliteDatabase();
  try {
    assert.ok(database instanceof DatabaseSync);
    assert.equal(database.location(), null);
  } finally {
    database.close();
  }
});

test('borrowed SQLite settings stay local to the caller and imports report the file path', async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), 'gtfs-borrowed-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const client = new DatabaseSync(path.join(directory, 'feed.sqlite'), {
    returnArrays: true,
    readBigInts: true,
  });
  const descriptions: string[] = [];
  const gtfs = new Gtfs({
    database: { client },
    sources: [{ schedule: { path: 'test/fixtures/complete' } }],
    reporting: {
      reporter(event) {
        if (
          'databaseDescription' in event &&
          event.databaseDescription &&
          (event.type === 'operation:start' ||
            event.type === 'operation:complete') &&
          event.operation === 'import'
        ) {
          descriptions.push(event.databaseDescription);
        }
      },
    },
  });
  t.after(async () => {
    await gtfs.close();
    client.close();
  });
  assert.ok((await gtfs.schema.ensure()).compatible);
  assert.ok((await gtfs.import()).success);
  const description = `SQLite database at ${client.location()}`;
  assert.deepEqual(descriptions, [description, description]);
  assert.ok((await gtfs.schema.validate()).compatible);
  assert.deepEqual(
    await gtfs.schedule.routes.select('route_type').first({ route_id: 'FR1' }),
    { route_type: 2 },
  );
  const outputDirectory = path.join(directory, 'export');
  await gtfs.export({ outputDirectory });
  assert.match(
    await readFile(path.join(outputDirectory, 'routes.txt'), 'utf8'),
    /Red Line/,
  );
  await gtfs.close();
  assert.deepEqual(
    client.prepare("select route_type from routes where route_id='FR1'").get(),
    [2n],
  );
});

for (const first of ['native', 'kysely'] as const) {
  test(`SQLite imported through ${first} supports validation and replacement through the other adapter`, async (t) => {
    const native = new DatabaseSync(':memory:');
    const kysely = new Kysely({ dialect: createSqliteDialect(native) });
    const clients =
      first === 'native'
        ? ([native, kysely] as const)
        : ([kysely, native] as const);
    t.after(() => kysely.destroy());
    for (const client of clients) {
      const gtfs = new Gtfs({
        database: { client },
        sources: [{ schedule: { path: 'test/fixtures/complete' } }],
        reporting: { level: 'silent' },
      });
      try {
        if (client === clients[1]) {
          assert.deepEqual(await gtfs.schema.validate(), {
            compatible: true,
            tableIssues: [],
          });
          assert.ok((await gtfs.schema.ensure()).compatible);
        }
        assert.ok((await gtfs.import()).success);
        assert.deepEqual(
          await gtfs.schedule.stopTimes
            .select('arrival_service_day_seconds')
            .first({ trip_id: 'FT1', stop_sequence: 1 }),
          { arrival_service_day_seconds: 28800 },
        );
      } finally {
        await gtfs.close();
      }
    }
  });
}
