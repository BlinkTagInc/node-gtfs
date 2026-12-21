import { DatabaseSync } from 'node:sqlite';
import { Kysely, MysqlAdapter, PostgresAdapter, SqliteAdapter } from 'kysely';
import { createGtfsConfigError } from '../diagnostics/errors.ts';
import type { GtfsDatabaseDialect } from './dialects.ts';

export type GtfsDynamicDatabase = Record<string, Record<string, unknown>>;
export type GtfsDynamicKysely = Kysely<GtfsDynamicDatabase>;

export function asDynamicKysely<DB>(database: Kysely<DB>): GtfsDynamicKysely {
  return database as unknown as GtfsDynamicKysely;
}

// Separate Kysely installations have different constructor identities. Walk
// the prototype chain so transactions and adapter subclasses also work.
function hasKyselyClass(
  value: unknown,
  type:
    | typeof Kysely
    | typeof SqliteAdapter
    | typeof PostgresAdapter
    | typeof MysqlAdapter,
): boolean {
  if (value instanceof type) {
    return true;
  }
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  for (
    let prototype: object | null = Object.getPrototypeOf(value);
    prototype;
    prototype = Object.getPrototypeOf(prototype)
  ) {
    if (prototype.constructor?.name === type.name) {
      return true;
    }
  }
  return false;
}

export function isKyselyDatabase<DB>(value: unknown): value is Kysely<DB> {
  return (
    typeof value === 'object' &&
    value !== null &&
    'getExecutor' in value &&
    typeof value.getExecutor === 'function' &&
    'selectFrom' in value &&
    typeof value.selectFrom === 'function' &&
    hasKyselyClass(value, Kysely)
  );
}

export function isNativeSqliteDatabase(value: unknown): value is DatabaseSync {
  return value instanceof DatabaseSync;
}

export function getDatabaseClientDialect(client: unknown): GtfsDatabaseDialect {
  if (isKyselyDatabase(client)) {
    const adapter = client.getExecutor().adapter;
    if (hasKyselyClass(adapter, SqliteAdapter)) {
      return 'sqlite';
    }
    if (hasKyselyClass(adapter, PostgresAdapter)) {
      return 'postgres';
    }
    if (hasKyselyClass(adapter, MysqlAdapter)) {
      return 'mysql';
    }
    throw createGtfsConfigError(
      'JavaScript configuration option `database.client` must use a supported SQLite, PostgreSQL, or MySQL Kysely adapter',
      { path: 'database.client' },
    );
  }
  if (isNativeSqliteDatabase(client)) {
    if (!client.isOpen) {
      throw createGtfsConfigError(
        'JavaScript configuration option `database.client` is closed; provide an open SQLite connection',
        { path: 'database.client' },
      );
    }
    return 'sqlite';
  }
  throw createGtfsConfigError(
    'JavaScript configuration option `database.client` must be a Kysely instance or an open node:sqlite DatabaseSync connection',
    { path: 'database.client' },
  );
}
