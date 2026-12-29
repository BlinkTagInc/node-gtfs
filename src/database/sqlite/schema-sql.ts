import type { GtfsSchemaMode } from '../schema-lifecycle.ts';
import type {
  GtfsStorageColumnPlan,
  GtfsStorageIndexPlan,
  GtfsTableStoragePlan,
} from '../storage/plan.ts';
import { columnCheckExpression } from '../storage/checks.ts';
import { sqliteServiceTimeExpression } from './expressions.ts';
import { quoteSqliteIdentifier, sqliteLiteral } from './identifier.ts';

type SingleColumnStorageIndexPlan = GtfsStorageIndexPlan & {
  readonly columns: readonly [string];
};

function isSingleColumnStorageIndex(
  index: GtfsStorageIndexPlan,
): index is SingleColumnStorageIndexPlan {
  return index.columns.length === 1;
}

function sqliteColumnDataType(column: GtfsStorageColumnPlan): string {
  if (column.role === 'manifest') {
    return column.dataType === 'bigint' ? 'integer' : column.dataType;
  }
  if (column.dataType === 'integer' || column.dataType === 'bigint') {
    return 'INTEGER';
  }
  if (column.dataType === 'json') {
    return 'JSON';
  }
  return 'TEXT';
}

function sqliteColumnDefinition(column: GtfsStorageColumnPlan): string {
  const columnName = quoteSqliteIdentifier(column.name);
  if (column.generatedValue?.kind === 'service-time-seconds') {
    return `${columnName} INTEGER GENERATED ALWAYS AS (${sqliteServiceTimeExpression(column.generatedValue.sourceColumnName)}) STORED`;
  }

  const check = columnCheckExpression(column, 'sqlite');
  const checkClause = check === '' ? '' : `CHECK(${check})`;
  const required = column.required ? 'NOT NULL' : '';
  const defaultClause =
    column.defaultValue === undefined
      ? ''
      : `DEFAULT ${sqliteLiteral(column.defaultValue)}`;
  const collation = column.binaryCollation ? 'COLLATE BINARY' : '';
  if (column.role === 'manifest') {
    return `${columnName} ${sqliteColumnDataType(column)} ${checkClause} ${required} ${defaultClause} ${collation}`;
  }
  const clauses =
    column.role === 'canonical-key'
      ? [columnName, sqliteColumnDataType(column), required, checkClause]
      : [
          columnName,
          sqliteColumnDataType(column),
          checkClause,
          required,
          defaultClause,
          collation,
        ];
  return clauses.filter(Boolean).join(' ');
}

export function sqliteTableStatements(
  tablePlan: GtfsTableStoragePlan,
  mode: Exclude<GtfsSchemaMode, 'validate'>,
): string[] {
  const sqlColumnCreateStatements = tablePlan.columns.map(
    sqliteColumnDefinition,
  );
  if (tablePlan.key.kind === 'unique') {
    sqlColumnCreateStatements.push(
      `UNIQUE (${tablePlan.key.columns.map(quoteSqliteIdentifier).join(', ')})`,
    );
  } else if (tablePlan.key.kind === 'primary-key') {
    sqlColumnCreateStatements.push(
      `PRIMARY KEY (${tablePlan.key.columns.map(quoteSqliteIdentifier).join(', ')})`,
    );
  }

  for (const foreignKey of tablePlan.foreignKeys) {
    sqlColumnCreateStatements.push(
      `FOREIGN KEY (${foreignKey.columns.map(quoteSqliteIdentifier).join(', ')}) REFERENCES ${quoteSqliteIdentifier(foreignKey.targetTableName)} (${foreignKey.targetColumns.map(quoteSqliteIdentifier).join(', ')}) ON DELETE ${foreignKey.onDelete.toUpperCase()}`,
    );
  }

  const tableName = quoteSqliteIdentifier(tablePlan.table.tableName);

  return [
    ...(mode === 'recreate' ? [`DROP TABLE IF EXISTS ${tableName};`] : []),
    `CREATE TABLE ${mode === 'ensure' ? 'IF NOT EXISTS ' : ''}${tableName} (${sqlColumnCreateStatements.join(', ')});`,
  ];
}

const SPARSE_COLUMN_MAX_DENSITY = 0.1;

/** A single density scan per table, limited to pending single-column indexes. */
export function planSqliteIndexes(
  tableName: string,
  indexes: readonly GtfsStorageIndexPlan[],
  ifNotExists: boolean,
) {
  const table = quoteSqliteIdentifier(tableName);
  const single = indexes.filter(isSingleColumnStorageIndex);
  const countsSql =
    single.length === 0
      ? undefined
      : `SELECT COUNT(*) AS rowCount, ${single
          .map(
            ({ columns }, index) =>
              `COUNT(${quoteSqliteIdentifier(columns[0])}) AS "c${index}"`,
          )
          .join(', ')} FROM ${table}`;
  function statements(counts?: Record<string, unknown>) {
    const sparse = new Set<string>();
    const total = Number(counts?.rowCount);
    for (const [position, index] of single.entries()) {
      const populated = counts?.[`c${position}`];
      if (populated === undefined) {
        throw new Error(
          `SQLite did not return an index density count for ${index.name}`,
        );
      }
      if (total > 0 && Number(populated) / total <= SPARSE_COLUMN_MAX_DENSITY) {
        sparse.add(index.name);
      }
    }
    return indexes.map(({ name, columns }) => {
      const fields = columns.map(quoteSqliteIdentifier).join(', ');
      const where = sparse.has(name) ? ` WHERE ${fields} IS NOT NULL` : '';
      return `CREATE INDEX ${ifNotExists ? 'IF NOT EXISTS ' : ''}${quoteSqliteIdentifier(name)} ON ${table} (${fields})${where};`;
    });
  }
  return { countsSql, statements };
}
