import type { GtfsPhysicalSchemaMetadata } from '../schema-metadata.ts';
import {
  readSqliteChecks,
  readSqliteGeneratedExpression,
} from './expressions.ts';
import { sqliteLiteral } from './identifier.ts';

export interface SqliteColumnMetadata {
  readonly table_name: string;
  readonly column_name: string | null;
  readonly data_type: string;
  readonly not_null: number;
  readonly default_value: unknown;
  readonly hidden: number;
  readonly ddl: string | null;
}

/** Keep all table names for extension checks, but only load columns for the requested tables. */
export function sqliteColumnMetadataSql(
  names?: readonly string[],
  includeExpressions = true,
): string {
  const table =
    names === undefined
      ? 'tables.name'
      : names.length === 0
        ? 'null'
        : `case when tables.name in (${names.map(sqliteLiteral).join(', ')}) then tables.name end`;
  return `select tables.name as table_name, columns.name as column_name,
    columns.type as data_type, columns."notnull" as not_null,
    columns.dflt_value as default_value, columns.hidden,
    ${includeExpressions ? 'case when columns.cid = 0 then tables.sql end' : 'null'} as ddl
    from sqlite_master as tables
    left join pragma_table_xinfo(${table}) as columns on true
    where tables.type = 'table'
    order by tables.name, columns.cid`;
}

export function groupSqliteColumns(
  rows: readonly SqliteColumnMetadata[],
): GtfsPhysicalSchemaMetadata['tables'] {
  type Column = GtfsPhysicalSchemaMetadata['tables'][number]['columns'][number];
  const tables = new Map<string, { columns: Column[]; ddl: string | null }>();
  // Rows are ordered by table and column id. Only the first row carries the DDL.
  for (const column of rows) {
    let table = tables.get(column.table_name);
    if (!table) {
      table = { columns: [], ddl: column.ddl };
      tables.set(column.table_name, table);
    }
    if (column.column_name === null) {
      continue;
    }
    const generated =
      Number(column.hidden) === 2 || Number(column.hidden) === 3;
    table.columns.push({
      name: column.column_name,
      dataType: column.data_type,
      nullable: Number(column.not_null) === 0,
      hasDefaultValue: column.default_value !== null,
      defaultExpression:
        column.default_value === null ? null : String(column.default_value),
      generated,
      generatedExpression: generated
        ? readSqliteGeneratedExpression(table.ddl ?? '', column.column_name)
        : null,
    });
  }
  return [...tables].map(([name, { columns, ddl }]) => ({
    name,
    columns,
    checks: ddl ? readSqliteChecks(ddl) : [],
  }));
}

export const SQLITE_INDEX_METADATA_SQL = `
  select indexes.name, tables.name as table_name, columns.name as column_name,
         indexes."unique" as is_unique, indexes.origin = 'pk' as is_primary,
         indexes.partial as is_partial, columns.desc as descending,
         null as prefix_length,
         case when indexes.partial = 1 then substr(definition.sql, instr(upper(definition.sql), ' WHERE ') + 7) else null end as predicate
  from sqlite_master as tables
  join pragma_index_list(tables.name) as indexes
  join pragma_index_xinfo(indexes.name) as columns
  left join sqlite_master as definition on definition.name = indexes.name and definition.type = 'index'
  where tables.type = 'table' and columns.key = 1
  order by tables.name, indexes.name, columns.seqno`;
