import type { DatabaseSync } from 'node:sqlite';
import { Kysely } from 'kysely';

import { createSqliteDialect } from './sqlite/dialect.ts';
import type { ResolvedGtfsDatabaseConfig } from '../config/resolved.ts';
import { DEFAULT_GTFS_DATABASE_CONFIG } from '../config/defaults.ts';
import { isKyselyDatabase } from './clients.ts';
import { createOwnedSqliteDatabase } from './sqlite/connection.ts';
import { withDatabaseCleanup } from './cleanup.ts';

export type GtfsConnectionOwnership = 'owned' | 'borrowed';

export type InitializedGtfsConnection<DB> = {
  readonly dialect: ResolvedGtfsDatabaseConfig<DB>['dialect'];
  readonly database: Kysely<DB>;
  readonly databaseDescription: string;
  readonly ownership: GtfsConnectionOwnership;
} & (
  | { readonly sqlite: DatabaseSync; readonly path: string }
  | { readonly sqlite: null; readonly path?: never }
);

export async function closeOwnedGtfsConnection<DB>(
  connection: InitializedGtfsConnection<DB>,
): Promise<void> {
  if (connection.ownership === 'owned') {
    await withDatabaseCleanup(
      () => connection.database.destroy(),
      () => {
        if (connection.sqlite?.isOpen) {
          connection.sqlite.close();
        }
      },
    );
  }
}

export function initializeGtfsConnection<DB>(
  config: ResolvedGtfsDatabaseConfig<DB>,
): InitializedGtfsConnection<DB> {
  const { dialect, client } = config;
  if (isKyselyDatabase<DB>(client)) {
    return Object.freeze({
      dialect,
      database: client,
      sqlite: null,
      databaseDescription: `Kysely ${dialect} database`,
      ownership: 'borrowed',
    });
  }

  const path =
    config.path ?? client?.location() ?? DEFAULT_GTFS_DATABASE_CONFIG.path;
  const sqlite = client ?? createOwnedSqliteDatabase(path);
  if (config.foreignKeys === true) {
    sqlite.exec('PRAGMA foreign_keys = ON');
  }
  return Object.freeze({
    dialect,
    database: new Kysely<DB>({ dialect: createSqliteDialect(sqlite) }),
    sqlite,
    path,
    databaseDescription: `SQLite database at ${path}`,
    ownership: client === undefined ? 'owned' : 'borrowed',
  });
}
