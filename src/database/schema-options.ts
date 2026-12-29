import { assertConfigOptionKeys } from '../config/options.ts';
import { createGtfsConfigError } from '../diagnostics/errors.ts';
import {
  GTFS_SCHEMA_MODES,
  type GtfsSchemaLifecycleOptions,
} from './schema-lifecycle.ts';
import { createGtfsStoragePlan, type GtfsStoragePlan } from './storage/plan.ts';
import {
  getDatabaseClientDialect,
  isKyselyDatabase,
  isNativeSqliteDatabase,
} from './clients.ts';

export function resolveGtfsSchemaPlan(
  options: GtfsSchemaLifecycleOptions & {
    readonly database: unknown;
    readonly includeIndexes?: boolean;
  },
  {
    method,
    driver,
    inspection = false,
  }: {
    readonly method: string;
    readonly driver: 'sqlite' | 'kysely';
    readonly inspection?: boolean;
  },
): GtfsStoragePlan {
  assertConfigOptionKeys(options, {
    name: method,
    keys: [
      'database',
      'extensions',
      'foreignKeys',
      ...(inspection ? ['includeIndexes'] : ['mode']),
    ],
  });
  if (
    driver === 'sqlite'
      ? !isNativeSqliteDatabase(options.database) || !options.database.isOpen
      : !isKyselyDatabase(options.database)
  ) {
    throw createGtfsConfigError(
      driver === 'sqlite'
        ? `The \`${method}\` option \`database\` must be an open node:sqlite DatabaseSync connection`
        : `The \`${method}\` option \`database\` must be a Kysely instance`,
      { method, path: 'database' },
    );
  }
  if (
    options.includeIndexes !== undefined &&
    typeof options.includeIndexes !== 'boolean'
  ) {
    throw createGtfsConfigError(
      `The \`${method}\` option \`includeIndexes\` must be a boolean`,
      { method, path: 'includeIndexes' },
    );
  }
  if (
    options.foreignKeys !== undefined &&
    typeof options.foreignKeys !== 'boolean'
  ) {
    throw createGtfsConfigError(
      `The \`${method}\` option \`foreignKeys\` must be a boolean`,
      { method, path: 'foreignKeys' },
    );
  }
  if (
    options.mode !== undefined &&
    !GTFS_SCHEMA_MODES.some((mode) => mode === options.mode)
  ) {
    throw createGtfsConfigError(
      `The \`${method}\` option \`mode\` must be "ensure", "validate", or "recreate"`,
      { method, path: 'mode' },
    );
  }
  return createGtfsStoragePlan({
    dialect: getDatabaseClientDialect(options.database),
    ...(options.mode === undefined ? {} : { mode: options.mode }),
    ...(options.extensions === undefined
      ? {}
      : { extensions: options.extensions }),
    ...(options.foreignKeys === undefined
      ? {}
      : { foreignKeys: options.foreignKeys }),
  });
}
