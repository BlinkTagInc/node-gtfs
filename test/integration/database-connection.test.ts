import assert from 'node:assert/strict';
import { cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, test } from 'node:test';

import { DatabaseSync } from 'node:sqlite';
import {
  Kysely,
  MysqlDialect,
  PostgresDialect,
  MssqlAdapter,
  SqliteDialect,
  sql,
} from 'kysely';

import { createSqliteDialect } from '../../src/database/sqlite/dialect.ts';
import {
  Gtfs,
  GtfsErrorCategory,
  GtfsErrorCode,
  importGtfs,
} from '../../src/index.ts';
import { initializeGtfsConnection } from '../../src/database/connection.ts';
import { resolveGtfsConfig } from '../../src/config/resolver.ts';
import { createFeedFixture } from '../helpers/test-utils.ts';

const configError = {
  code: GtfsErrorCode.CONFIG_INVALID,
  category: GtfsErrorCategory.CONFIG,
};

describe('database connection initialization', () => {
  test('rejects invalid clients before instance setup or automatic import', async () => {
    for (const client of [
      {},
      [],
      new Date(),
      null,
      false,
      'postgres',
      { prepare() {} },
      { selectFrom() {} },
      { getExecutor() {} },
    ]) {
      const database = { client } as never;
      assert.throws(() => resolveGtfsConfig({ database }), configError);
      assert.throws(() => new Gtfs({ database }), configError);
      await assert.rejects(
        importGtfs({
          database,
          extensions: 'auto',
          sources: [{ schedule: { path: 'not-read-for-an-invalid-client' } }],
        }),
        configError,
      );
    }
  });

  test('configuration failures leave a supplied client usable and untouched', async (t) => {
    const client = new DatabaseSync(':memory:');
    t.after(() => client.close());
    const prepare = t.mock.method(client, 'prepare', () => {
      throw new Error('Invalid configuration must not reach SQL');
    });
    try {
      for (const extra of [{ path: ':memory:' }, { durability: 'safe' }]) {
        const database = { client, ...extra } as never;
        assert.throws(() => new Gtfs({ database }), configError);
        await assert.rejects(
          importGtfs({
            database,
            extensions: 'auto',
            sources: [{ schedule: { path: 'not-read-for-invalid-config' } }],
          }),
          configError,
        );
        assert.equal(client.isOpen, true);
      }
    } finally {
      prepare.mock.restore();
    }
    assert.equal(prepare.mock.callCount(), 0);
    assert.deepEqual(
      { ...client.prepare('SELECT 1 AS value').get() },
      { value: 1 },
    );
    assert.deepEqual(
      client
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all()
        .map((row) => ({ ...row })),
      [],
    );
  });

  test('derives the native SQLite dialect from a borrowed client', () => {
    const client = new DatabaseSync(':memory:');
    try {
      const config = resolveGtfsConfig({ database: { client } });
      assert.equal(config.database.dialect, 'sqlite');
      assert.equal(config.database.client, client);
    } finally {
      client.close();
    }
  });

  test('derives every supported Kysely dialect without opening a connection', async () => {
    const pool = async (): Promise<never> => {
      assert.fail('Connection validation must not access the pool');
    };
    const dialects = {
      sqlite: new SqliteDialect({
        database: async () =>
          assert.fail('Connection validation must not open SQLite'),
      }),
      postgres: new PostgresDialect({ pool }),
      mysql: new MysqlDialect({ pool }),
    };
    for (const clientDialect of ['sqlite', 'postgres', 'mysql'] as const) {
      const client = new Kysely({ dialect: dialects[clientDialect] });
      try {
        const database = { client };
        const connection = initializeGtfsConnection(
          resolveGtfsConfig({ database }).database,
        );
        assert.equal(connection.database, client);
        assert.equal(connection.ownership, 'borrowed');
        assert.equal(connection.sqlite, null);
        assert.equal(
          resolveGtfsConfig({ database }).database.dialect,
          clientDialect,
        );
        const gtfs = new Gtfs({ database });
        assert.equal(gtfs.database.dialect, clientDialect);
        assert.equal(gtfs.database.ownership, 'borrowed');
        await gtfs.close();
      } finally {
        await client.destroy();
      }
    }
  });

  test('borrows clients and transactions from a separate Kysely installation', async (t) => {
    const directory = await mkdtemp(join(tmpdir(), 'gtfs-kysely-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const entry = new URL(import.meta.resolve('kysely'));
    await cp(new URL('.', entry), directory, { recursive: true });
    const other: typeof import('kysely') = await import(
      pathToFileURL(join(directory, 'index.js')).href
    );
    assert.notEqual(other.Kysely, Kysely);
    const pool = async (): Promise<never> => {
      assert.fail('Dialect detection must not open a connection');
    };
    for (const [dialect, implementation] of [
      ['postgres', new other.PostgresDialect({ pool })],
      ['mysql', new other.MysqlDialect({ pool })],
    ] as const) {
      const client = new other.Kysely({ dialect: implementation });
      t.after(() => client.destroy());
      const gtfs = new Gtfs({ database: { client } });
      assert.equal(gtfs.database.dialect, dialect);
      await gtfs.close();
    }

    const sqlite = new DatabaseSync(':memory:');
    const dialect = createSqliteDialect(sqlite);
    dialect.createAdapter = () => new other.SqliteAdapter();
    const client = new other.Kysely({ dialect });
    t.after(() => client.destroy());
    const gtfs = new Gtfs({ database: { client } });
    assert.equal(gtfs.database.ownership, 'borrowed');
    assert.equal((await gtfs.schema.ensure()).compatible, true);
    await gtfs.close();
    await client.transaction().execute(async (transaction) => {
      const borrowed = new Gtfs({ database: { client: transaction } });
      assert.equal(await borrowed.schedule.agency.count(), 0);
      await borrowed.close();
    });
    assert.equal(sqlite.isOpen, true);
  });

  test('rejects unsupported Kysely adapters without opening a connection', async () => {
    const sqliteDialect = new SqliteDialect({
      database: async () => assert.fail('Must not connect'),
    });
    const client = new Kysely({
      dialect: {
        createAdapter: () => new MssqlAdapter(),
        createDriver: () => sqliteDialect.createDriver(),
        createIntrospector: (database) =>
          sqliteDialect.createIntrospector(database),
        createQueryCompiler: () => sqliteDialect.createQueryCompiler(),
      },
    });
    try {
      assert.throws(() => new Gtfs({ database: { client } }), configError);
      await assert.rejects(
        importGtfs({
          database: { client },
          extensions: 'auto',
          sources: [
            { schedule: { path: 'not-read-for-an-unsupported-client' } },
          ],
        }),
        configError,
      );
    } finally {
      await client.destroy();
    }
  });

  test('rejects closed native SQLite clients', async () => {
    const client = new DatabaseSync(':memory:');
    client.close();
    const database = { client } as const;
    assert.throws(() => new Gtfs({ database }), configError);
    await assert.rejects(
      importGtfs({
        database,
        extensions: 'auto',
        sources: [{ schedule: { path: 'not-read-for-a-closed-client' } }],
      }),
      configError,
    );
  });

  test('automatic import closes owned SQLite connections on success and failure', async (t) => {
    const closed: DatabaseSync[] = [];
    const close = DatabaseSync.prototype.close;
    t.mock.method(
      DatabaseSync.prototype,
      'close',
      function (this: DatabaseSync) {
        closed.push(this);
        return close.call(this);
      },
    );
    const fixture = await createFeedFixture({ base: 'complete' });
    try {
      const result = await importGtfs({
        database: { path: ':memory:' },
        extensions: 'auto',
        sources: [{ schedule: { path: fixture.path } }],
      });
      assert.equal(result.success, true);
      assert.equal(closed.length, 2);
      assert.equal(
        closed.every((database) => !database.isOpen),
        true,
      );

      await assert.rejects(
        importGtfs({
          database: { path: ':memory:' },
          extensions: 'auto',
          sources: [{ schedule: { path: `${fixture.path}/missing` } }],
        }),
      );
      assert.equal(closed.length, 3);
      assert.equal(
        closed.every((database) => !database.isOpen),
        true,
      );
    } finally {
      await fixture.cleanup();
    }
  });

  for (const adapter of ['native', 'kysely'] as const) {
    test(`automatic import preserves borrowed ${adapter} connections on success and failure`, async () => {
      const sqlite = new DatabaseSync(':memory:');
      const kysely = new Kysely({
        dialect: createSqliteDialect(sqlite),
      });
      const database = {
        client: adapter === 'native' ? sqlite : kysely,
      } as const;
      const fixture = await createFeedFixture({ base: 'complete' });
      try {
        const result = await importGtfs({
          database,
          extensions: 'auto',
          sources: [{ schedule: { path: fixture.path } }],
        });
        assert.equal(result.success, true);
        assert.equal(sqlite.isOpen, true);
        await assert.rejects(
          importGtfs({
            database,
            extensions: 'auto',
            sources: [{ schedule: { path: `${fixture.path}/missing` } }],
          }),
        );
        assert.equal(sqlite.isOpen, true);
        assert.equal(
          (await sql`select 1 as value`.execute(kysely)).rows.length,
          1,
        );
      } finally {
        await kysely.destroy();
        if (sqlite.isOpen) {
          sqlite.close();
        }
        await fixture.cleanup();
      }
    });
  }
});

test('SQLite Kysely queries preserve aliases, bindings and rows returned by writes', async (t) => {
  const gtfs = new Gtfs({ database: {} });
  t.after(() => gtfs.close());
  await gtfs.database.withKysely({
    callback: async (db) => {
      await sql`create table example(id integer primary key, name text)`.execute(
        db,
      );
      const { rows } =
        await sql`insert into example(name) values (${'North'}) returning id, name as "__proto__", ${'South'} as "constructor"`.execute(
          db,
        );
      assert.deepEqual(rows, [
        { id: 1, ['__proto__']: 'North', constructor: 'South' },
      ]);
      const update =
        await sql`update example set name = ${'Other'} where id = ${1}`.execute(
          db,
        );
      assert.equal(update.numAffectedRows, 1n);
    },
  });
});
