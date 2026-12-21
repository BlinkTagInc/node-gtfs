import type { InitializedGtfsConnection } from './connection.ts';
import { inspectSqliteGtfsStoragePlan } from './sqlite/schema-inspector.ts';
import { inspectKyselyGtfsStoragePlan } from './kysely/schema-inspector.ts';
import {
  applyKyselyGtfsIndexPlan,
  applyKyselyGtfsTablePlan,
} from './kysely/schema-writer.ts';
import {
  assertCompatibleGtfsSchema,
  type GtfsSchemaInspection,
} from './schema-lifecycle.ts';
import {
  applySqliteGtfsIndexPlan,
  applySqliteGtfsTablePlan,
} from './sqlite/schema-writer.ts';
import type { GtfsStoragePlan } from './storage/plan.ts';

export async function executeGtfsSchemaPlan<DB>(
  connection: InitializedGtfsConnection<DB>,
  plan: GtfsStoragePlan,
  { requireCompatible = false } = {},
): Promise<GtfsSchemaInspection> {
  const { database, sqlite, dialect } = connection;
  const context = { database: sqlite ?? database, dialect };
  // Check the complete schema once on the common no-op path. Importers
  // still run the table and index phases separately around bulk writes.
  if (plan.mode !== 'recreate') {
    const inspection =
      sqlite === null
        ? await inspectKyselyGtfsStoragePlan(database, plan, {
            includeIndexes: true,
          })
        : inspectSqliteGtfsStoragePlan(sqlite, plan, { includeIndexes: true });
    if (plan.mode === 'validate' || inspection.compatible) {
      if (requireCompatible) {
        await assertCompatibleGtfsSchema(inspection, context);
      }
      return inspection;
    }
  }
  const tables =
    sqlite === null
      ? await applyKyselyGtfsTablePlan(database, plan)
      : applySqliteGtfsTablePlan(sqlite, plan);
  if (plan.mode === 'ensure') {
    await assertCompatibleGtfsSchema(tables, context);
  }
  const inspection =
    sqlite === null
      ? await applyKyselyGtfsIndexPlan(database, plan)
      : applySqliteGtfsIndexPlan(sqlite, plan);
  if (plan.mode === 'ensure') {
    await assertCompatibleGtfsSchema(inspection, context);
  }
  return inspection;
}
