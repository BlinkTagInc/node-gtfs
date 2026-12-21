import { DatabaseSync } from 'node:sqlite';

import { expandHomeDirectory } from '../../io/paths.ts';
import {
  GtfsError,
  GtfsErrorCategory,
  GtfsErrorCode,
  createGtfsConfigError,
} from '../../diagnostics/errors.ts';
import { assertConfigOptionKeys } from '../../config/options.ts';
import { configureOwnedSqliteConnection } from './durability.ts';
import { DEFAULT_GTFS_DATABASE_CONFIG } from '../../config/defaults.ts';
import { withSyncDatabaseCleanup } from '../cleanup.ts';

export function createOwnedSqliteDatabase(path: string): DatabaseSync {
  let database: DatabaseSync | undefined;
  try {
    database = new DatabaseSync(expandHomeDirectory(path), { timeout: 5000 });
    configureOwnedSqliteConnection(database, path);
    return database;
  } catch (error: unknown) {
    return withSyncDatabaseCleanup(
      () => {
        throw new GtfsError(
          `Could not open SQLite database ${JSON.stringify(path)}; ensure its parent directory exists and is writable`,
          {
            code: GtfsErrorCode.DATABASE_OPEN_FAILED,
            category: GtfsErrorCategory.DATABASE,
            details: {
              path,
              dbCode: (error as { code?: string } | null | undefined)?.code,
            },
            cause: error,
          },
        );
      },
      () => {
        if (database?.isOpen) {
          database.close();
        }
      },
    );
  }
}

export function openSqliteDatabase(
  options: Readonly<{
    path?: string;
  }> = {},
): DatabaseSync {
  assertConfigOptionKeys(options, {
    name: 'openSqliteDatabase()',
    keys: ['path'],
  });
  const { path = DEFAULT_GTFS_DATABASE_CONFIG.path } = options;
  if (typeof path !== 'string' || path.trim() === '') {
    throw createGtfsConfigError('The SQLite path must be a non-empty string', {
      path: 'path',
    });
  }
  return createOwnedSqliteDatabase(path);
}
