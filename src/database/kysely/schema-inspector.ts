import { sql, type Kysely } from 'kysely';
import { resolveGtfsSchemaPlan } from '../schema-options.ts';
import { assertTodsDatabaseVersion } from '../tods-version-policy.ts';
import {
  groupPhysicalIndexes,
  type PhysicalIndexColumn,
} from '../index-metadata.ts';
import {
  SQLITE_INDEX_METADATA_SQL,
  groupSqliteColumns,
  sqliteColumnMetadataSql,
  type SqliteColumnMetadata,
} from '../sqlite/metadata.ts';

import type { GtfsSchemaInspection } from '../schema-lifecycle.ts';
import type { GtfsDatabaseDialect } from '../dialects.ts';
import type { GtfsExtensionSelection } from '../../schema/extensions.ts';
import type { GtfsStoragePlan } from '../storage/plan.ts';
import {
  compareGtfsStoragePlan,
  type GtfsPhysicalIndexMetadata,
  type GtfsPhysicalSchemaMetadata,
} from '../schema-metadata.ts';

async function getIndexes<DB>(
  database: Kysely<DB>,
  dialect: GtfsDatabaseDialect,
): Promise<GtfsPhysicalIndexMetadata[]> {
  const query =
    dialect === 'sqlite'
      ? sql.raw<PhysicalIndexColumn>(SQLITE_INDEX_METADATA_SQL)
      : dialect === 'postgres'
        ? sql<PhysicalIndexColumn>`select ix.relname as name, t.relname as table_name,
            a.attname as column_name, i.indisunique::int as is_unique,
            i.indisprimary::int as is_primary, (i.indpred is not null)::int as is_partial,
            (i.indoption[k.ordinality - 1] & 1)::int as descending, null as prefix_length
          from pg_index i join pg_class t on t.oid = i.indrelid
          join pg_namespace n on n.oid = t.relnamespace
          join pg_class ix on ix.oid = i.indexrelid
          cross join lateral unnest(i.indkey) with ordinality as k(attnum, ordinality)
          left join pg_attribute a on a.attrelid = t.oid and a.attnum = k.attnum
          where n.nspname = current_schema() and k.ordinality <= i.indnkeyatts
          order by t.relname, ix.relname, k.ordinality`
        : sql<PhysicalIndexColumn>`select index_name as name, table_name as table_name, column_name as column_name,
            1 - non_unique as is_unique, index_name = 'PRIMARY' as is_primary,
            0 as is_partial, collation = 'D' as descending, sub_part as prefix_length
          from information_schema.statistics where table_schema = database()
          order by table_name, index_name, seq_in_index`;
  const result = await query.execute(database);
  return groupPhysicalIndexes(result.rows);
}

interface CheckRow {
  table_name: string;
  expression: string;
}

async function getTableChecks<DB>(
  database: Kysely<DB>,
  dialect: 'mysql' | 'postgres',
): Promise<Map<string, string[]>> {
  const query =
    dialect === 'postgres'
      ? sql<CheckRow>`select t.relname as table_name, pg_get_expr(c.conbin, c.conrelid) as expression
        from pg_constraint c join pg_class t on t.oid = c.conrelid
        where c.contype = 'c' and t.relnamespace = current_schema()::regnamespace`
      : sql<CheckRow>`select t.table_name as table_name, c.check_clause as expression
        from information_schema.table_constraints t
        join information_schema.check_constraints c
          on c.constraint_schema = t.constraint_schema and c.constraint_name = t.constraint_name
        where t.table_schema = database() and t.constraint_type = 'CHECK' and t.enforced = 'YES'`;
  const checks = new Map<string, string[]>();
  for (const { table_name, expression } of (await query.execute(database))
    .rows) {
    const expressions = checks.get(table_name) ?? [];
    expressions.push(expression);
    checks.set(table_name, expressions);
  }
  return checks;
}

async function getColumnExpressions<DB>(
  database: Kysely<DB>,
  dialect: GtfsDatabaseDialect,
): Promise<
  ReadonlyMap<string, { defaultExpression: string | null; generated: boolean }>
> {
  const query = sql<{
    table_name: string;
    column_name: string;
    column_default: string | null;
    generation_expression: string | null;
  }>`
    select table_name as table_name, column_name as column_name,
           column_default as column_default, generation_expression as generation_expression
    from information_schema.columns
    where table_schema = ${dialect === 'postgres' ? sql`current_schema()` : sql`database()`}`;
  const result = await query.execute(database);
  return new Map(
    result.rows.map((column) => [
      `${column.table_name}\0${column.column_name}`,
      {
        defaultExpression: column.column_default,
        generated:
          column.generation_expression !== null &&
          column.generation_expression !== '',
      },
    ]),
  );
}

/** Compares a Kysely database to the manifest without modifying it. */
export async function inspectKyselyGtfsSchema<DB>(
  options: Readonly<{
    database: Kysely<DB>;
    includeIndexes?: boolean;
    extensions?: GtfsExtensionSelection;
  }>,
): Promise<GtfsSchemaInspection> {
  const plan = resolveGtfsSchemaPlan(options, {
    method: 'inspectKyselyGtfsSchema()',
    driver: 'kysely',
    inspection: true,
  });
  return inspectKyselyGtfsStoragePlan(options.database, plan, {
    includeIndexes: options.includeIndexes ?? false,
  });
}

/** @internal Compares Kysely metadata with an already-compiled storage plan. */
export async function inspectKyselyGtfsStoragePlan<DB>(
  database: Kysely<DB>,
  plan: GtfsStoragePlan,
  options: { readonly includeIndexes: boolean },
): Promise<GtfsSchemaInspection> {
  const metadata = await readKyselyPhysicalSchemaMetadata(
    database,
    plan.dialect,
    { columnTableNames: plan.tables.map(({ table }) => table.tableName) },
  );
  assertTodsDatabaseVersion(
    plan,
    metadata.tables.map(({ name }) => name),
  );
  return compareGtfsStoragePlan(plan, metadata, options);
}

export async function readKyselyPhysicalSchemaMetadata<DB>(
  database: Kysely<DB>,
  dialect: GtfsDatabaseDialect,
  options: {
    readonly includeIndexes?: boolean;
    readonly includeColumnExpressions?: boolean;
    /** SQLite: retain all table names, but inspect columns only for these tables. */
    readonly columnTableNames?: readonly string[];
  } = {},
): Promise<GtfsPhysicalSchemaMetadata> {
  if (dialect === 'sqlite') {
    const result = await sql
      .raw<SqliteColumnMetadata>(
        sqliteColumnMetadataSql(
          options.columnTableNames,
          options.includeColumnExpressions,
        ),
      )
      .execute(database);
    return {
      tables: groupSqliteColumns(result.rows),
      indexes:
        options.includeIndexes === false
          ? []
          : await getIndexes(database, dialect),
    };
  }

  const metadata = await database.introspection.getTables({
    withInternalKyselyTables: false,
  });
  const expressions =
    options.includeColumnExpressions === false
      ? undefined
      : await getColumnExpressions(database, dialect);
  const checks =
    options.includeColumnExpressions === false
      ? undefined
      : await getTableChecks(database, dialect);
  return {
    tables: metadata.map((table) => ({
      name: table.name,
      checks: checks?.get(table.name) ?? [],
      columns: table.columns.map((column) => ({
        name: column.name,
        dataType: column.dataType,
        nullable: column.isNullable,
        hasDefaultValue: column.hasDefaultValue,
        defaultExpression:
          expressions?.get(`${table.name}\0${column.name}`)
            ?.defaultExpression ?? null,
        generated:
          expressions?.get(`${table.name}\0${column.name}`)?.generated ?? false,
      })),
    })),
    indexes:
      options.includeIndexes === false
        ? []
        : await getIndexes(database, dialect),
  };
}
