import type { DatabaseSync } from 'node:sqlite';
import { createGtfsConfigError } from '../../diagnostics/errors.ts';
import { quoteSqliteIdentifier } from './identifier.ts';
import {
  createDatabaseCleanupError,
  withSyncDatabaseCleanup,
} from '../cleanup.ts';

export const SQLITE_DURABILITY_MODES = ['safe', 'unsafe-bulk'] as const;

export type SqliteDurability = (typeof SQLITE_DURABILITY_MODES)[number];

interface SqlitePragmaSnapshot {
  readonly journalMode: string;
  readonly synchronous: number;
  readonly foreignKeys: number;
  readonly tempStore: number;
  readonly cacheSize: number;
  readonly lockingMode: string;
  readonly readUncommitted: number;
}

/** Reads the connection settings covered by the public durability contract. */
export function inspectSqlitePragmas(
  database: DatabaseSync,
): SqlitePragmaSnapshot {
  return {
    journalMode: database.prepare('PRAGMA journal_mode').get()
      ?.journal_mode as string,
    synchronous: database.prepare('PRAGMA synchronous').get()
      ?.synchronous as number,
    foreignKeys: database.prepare('PRAGMA foreign_keys').get()
      ?.foreign_keys as number,
    tempStore: database.prepare('PRAGMA temp_store').get()
      ?.temp_store as number,
    cacheSize: database.prepare('PRAGMA cache_size').get()
      ?.cache_size as number,
    lockingMode: database.prepare('PRAGMA locking_mode').get()
      ?.locking_mode as string,
    readUncommitted: database.prepare('PRAGMA read_uncommitted').get()
      ?.read_uncommitted as number,
  };
}

/** Applies the safe defaults only to a connection created by node-GTFS. */
export function configureOwnedSqliteConnection(
  database: DatabaseSync,
  path: string,
): void {
  if (path !== ':memory:') {
    database.exec('PRAGMA journal_mode = WAL');
    database.exec('PRAGMA synchronous = FULL');
  }

  database.exec('PRAGMA foreign_keys = ON');
  database.exec('PRAGMA locking_mode = NORMAL');
  database.exec('PRAGMA read_uncommitted = OFF');
}

function setJournalMode(database: DatabaseSync, journalMode: string): void {
  // SQLite defensive mode is enabled by default. Temporarily disabling that
  // guard is required for the explicitly requested journal_mode = OFF only.
  database.enableDefensive(false);
  withSyncDatabaseCleanup(
    () => database.exec(`PRAGMA journal_mode = ${journalMode}`),
    () => {
      database.enableDefensive(true);
    },
  );
}

/**
 * Enters the explicitly unsafe bulk-load policy and returns an idempotent
 * restoration callback. Callers must restrict this to disposable owned data.
 */
export function beginUnsafeBulkSqlite(database: DatabaseSync): () => void {
  // Check all user tables, not just enabled GTFS tables: disabling the journal
  // also removes recovery protection for unrelated data in this database.
  const schemas = database.prepare('PRAGMA database_list').all() as {
    name: string;
  }[];
  for (const { name } of schemas) {
    const schema = quoteSqliteIdentifier(name);
    const tables = database
      .prepare(
        `SELECT name FROM ${schema}.sqlite_schema WHERE type = 'table' AND name NOT GLOB 'sqlite_*'`,
      )
      .all() as { name: string }[];
    for (const table of tables) {
      const row = database
        .prepare(
          `SELECT 1 FROM ${schema}.${quoteSqliteIdentifier(table.name)} LIMIT 1`,
        )
        .get();
      if (row !== undefined) {
        throw createGtfsConfigError(
          'Configuration option `database.durability: "unsafe-bulk"` requires an empty database; use "safe" to preserve existing data or import into a new database',
          { schema: name, table: table.name },
        );
      }
    }
  }

  const previous = inspectSqlitePragmas(database);
  let restored = false;
  const restore = () => {
    if (restored) {
      return;
    }
    setJournalMode(database, previous.journalMode);
    database.exec(`PRAGMA synchronous = ${previous.synchronous}`);
    database.exec(
      `PRAGMA foreign_keys = ${previous.foreignKeys ? 'ON' : 'OFF'}`,
    );
    database.exec(`PRAGMA locking_mode = ${previous.lockingMode}`);
    database.exec(
      `PRAGMA read_uncommitted = ${previous.readUncommitted ? 'ON' : 'OFF'}`,
    );
    restored = true;
  };

  try {
    setJournalMode(database, 'OFF');
    database.exec('PRAGMA synchronous = OFF');
  } catch (error: unknown) {
    try {
      restore();
    } catch (cleanupError) {
      throw createDatabaseCleanupError(error, cleanupError);
    }
    throw error;
  }

  return restore;
}
