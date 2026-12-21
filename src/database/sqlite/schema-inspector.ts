import type { DatabaseSync } from 'node:sqlite';
import { resolveGtfsSchemaPlan } from '../schema-options.ts';
import { assertTodsDatabaseVersion } from '../tods-version-policy.ts';
import { prepareSqliteRead } from './statement.ts';
import {
  groupPhysicalIndexes,
  type PhysicalIndexColumn,
} from '../index-metadata.ts';
import {
  SQLITE_INDEX_METADATA_SQL,
  groupSqliteColumns,
  sqliteColumnMetadataSql,
  type SqliteColumnMetadata,
} from './metadata.ts';

import type { GtfsExtensionSelection } from '../../schema/extensions.ts';
import type { GtfsSchemaInspection } from '../schema-lifecycle.ts';
import type { GtfsStoragePlan } from '../storage/plan.ts';
import { compareGtfsStoragePlan } from '../schema-metadata.ts';

/** Compares a SQLite database to the manifest without modifying it. */
export function inspectSqliteGtfsSchema(
  options: Readonly<{
    database: DatabaseSync;
    includeIndexes?: boolean;
    extensions?: GtfsExtensionSelection;
  }>,
): GtfsSchemaInspection {
  const plan = resolveGtfsSchemaPlan(options, {
    method: 'inspectSqliteGtfsSchema()',
    driver: 'sqlite',
    inspection: true,
  });
  return inspectSqliteGtfsStoragePlan(options.database, plan, {
    includeIndexes: options.includeIndexes ?? false,
  });
}

/** @internal Compares SQLite with an already-compiled storage plan. */
export function inspectSqliteGtfsStoragePlan(
  database: DatabaseSync,
  plan: GtfsStoragePlan,
  options: { readonly includeIndexes: boolean },
): GtfsSchemaInspection {
  const columns = prepareSqliteRead(
    database,
    sqliteColumnMetadataSql(plan.tables.map(({ table }) => table.tableName)),
  ).all() as unknown as SqliteColumnMetadata[];
  const tables = groupSqliteColumns(columns);
  assertTodsDatabaseVersion(
    plan,
    tables.map(({ name }) => name),
  );
  const indexes = groupPhysicalIndexes(
    prepareSqliteRead(
      database,
      SQLITE_INDEX_METADATA_SQL,
    ).all() as unknown as PhysicalIndexColumn[],
  );
  return compareGtfsStoragePlan(plan, { tables, indexes }, options);
}
