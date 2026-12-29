import type { DatabaseSync } from 'node:sqlite';
import { runSyncSqliteTransaction } from './transaction.ts';
import { resolveGtfsSchemaPlan } from '../schema-options.ts';
import { sqliteTableStatements, planSqliteIndexes } from './schema-sql.ts';

import { inspectSqliteGtfsStoragePlan } from './schema-inspector.ts';
import type {
  GtfsSchemaInspection,
  GtfsSchemaLifecycleOptions,
} from '../schema-lifecycle.ts';
import { prepareSqliteRead } from './statement.ts';
import type { GtfsStoragePlan } from '../storage/plan.ts';

export interface GtfsSqliteSchemaOptions extends GtfsSchemaLifecycleOptions {
  readonly database: DatabaseSync;
}

export function createSqliteGtfsTables(
  options: GtfsSqliteSchemaOptions,
): GtfsSchemaInspection {
  const plan = resolveGtfsSchemaPlan(options, {
    method: 'createSqliteGtfsTables()',
    driver: 'sqlite',
  });
  return applySqliteGtfsTablePlan(options.database, plan);
}

/** @internal Applies the table phase of an already-compiled storage plan. */
export function applySqliteGtfsTablePlan(
  database: DatabaseSync,
  plan: GtfsStoragePlan,
): GtfsSchemaInspection {
  if (plan.dialect !== 'sqlite') {
    throw new Error('SQLite schema operations require a SQLite storage plan');
  }
  if (plan.tables.some(({ foreignKeys }) => foreignKeys.length > 0)) {
    database.exec('PRAGMA foreign_keys = ON');
  }
  if (plan.mode === 'ensure') {
    const preflight = inspectSqliteGtfsStoragePlan(database, plan, {
      includeIndexes: false,
    });
    if (
      preflight.compatible ||
      preflight.tableIssues.some(({ missingTable }) => !missingTable)
    ) {
      return preflight;
    }
  }
  if (
    plan.mode === 'recreate' &&
    plan.tables.some(
      ({ table }) =>
        table.specification === 'tods' || table.specification === 'tods-v1',
    )
  ) {
    inspectSqliteGtfsStoragePlan(database, plan, { includeIndexes: false });
  }
  if (plan.mode !== 'validate') {
    const mode = plan.mode;
    runSyncSqliteTransaction(database, () => {
      for (const tablePlan of plan.tables) {
        for (const statement of sqliteTableStatements(tablePlan, mode)) {
          database.prepare(statement).run();
        }
      }
    });
  }

  return inspectSqliteGtfsStoragePlan(database, plan, {
    includeIndexes: plan.mode === 'validate',
  });
}

export function createSqliteGtfsIndexes(
  options: GtfsSqliteSchemaOptions,
): GtfsSchemaInspection {
  const plan = resolveGtfsSchemaPlan(options, {
    method: 'createSqliteGtfsIndexes()',
    driver: 'sqlite',
  });
  return applySqliteGtfsIndexPlan(options.database, plan);
}

/** @internal Applies the index phase of an already-compiled storage plan. */
export function applySqliteGtfsIndexPlan(
  database: DatabaseSync,
  plan: GtfsStoragePlan,
  onCreateIndexes?: () => void,
): GtfsSchemaInspection {
  if (plan.dialect !== 'sqlite') {
    throw new Error('SQLite schema operations require a SQLite storage plan');
  }
  if (plan.mode !== 'validate') {
    const createdIndexes = runSyncSqliteTransaction(database, () => {
      let createdIndexes = false;
      const ifNotExists = plan.mode === 'ensure';
      const existingIndexes = new Set(
        ifNotExists
          ? (
              prepareSqliteRead(
                database,
                "SELECT name FROM sqlite_master WHERE type = 'index'",
              ).all() as Array<{ name: string }>
            ).map(({ name }) => name)
          : [],
      );
      for (const tablePlan of plan.tables) {
        const indexes = tablePlan.indexes.filter(
          ({ name }) => !existingIndexes.has(name),
        );
        if (indexes.length > 0 && !createdIndexes) {
          onCreateIndexes?.();
        }
        const { countsSql, statements } = planSqliteIndexes(
          tablePlan.table.tableName,
          indexes,
          ifNotExists,
        );
        const counts = countsSql
          ? prepareSqliteRead(database, countsSql).get()
          : undefined;
        for (const statement of statements(counts)) {
          database.prepare(statement).run();
        }
        createdIndexes ||= indexes.length > 0;
      }
      return createdIndexes;
    });
    if (createdIndexes) {
      database.exec('PRAGMA optimize');
    }
  }

  return inspectSqliteGtfsStoragePlan(database, plan, { includeIndexes: true });
}
