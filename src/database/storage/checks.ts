import type { GtfsDatabaseDialect } from '../dialects.ts';
import { quoteSqliteIdentifier, sqliteLiteral } from '../sqlite/identifier.ts';
import { normalizeSqlExpression } from '../sqlite/expressions.ts';
import type {
  GtfsStorageColumnCheckPlan,
  GtfsStorageColumnPlan,
} from './plan.ts';

function checkExpression(
  columnName: string,
  check: GtfsStorageColumnCheckPlan,
): string {
  if (check.kind === 'allowed-values') {
    return `${columnName} IN (${check.values.map(sqliteLiteral).join(', ')})`;
  }
  if (check.kind === 'range') {
    if (check.minimum !== undefined && check.maximum !== undefined) {
      return `${columnName} >= ${check.minimum} AND ${columnName} <= ${check.maximum}`;
    }
    if (check.minimum !== undefined) {
      return `${columnName} >= ${check.minimum}`;
    }
    return `${columnName} <= ${check.maximum}`;
  }
  if (check.kind === 'storage-class') {
    return `(TYPEOF(${columnName}) = '${check.storageClass}' OR ${columnName} IS NULL)`;
  }
  return `length(${columnName}) = ${check.length}`;
}

export function columnCheckExpression(
  column: GtfsStorageColumnPlan,
  dialect: GtfsDatabaseDialect,
): string {
  const name = quoteSqliteIdentifier(column.name);
  return column.checks
    .filter((check) => dialect === 'sqlite' || check.kind !== 'storage-class')
    .map((check) => checkExpression(name, check))
    .join(' AND ');
}

export function normalizeCheck(
  expression: string,
  dialect: GtfsDatabaseDialect,
): string {
  if (dialect === 'sqlite') {
    return normalizeSqlExpression(expression);
  }
  // PostgreSQL rewrites IN as = ANY (ARRAY[...]) and inserts type casts.
  // MySQL adds character-set introducers and escapes quotes in CHECK_CLAUSE.
  const sql =
    dialect === 'postgres'
      ? expression
          .replace(/'(-?\d+)'::integer/gu, '$1')
          .replace(/::(?:double precision|integer|text)\b/gu, '')
          .replace(/=\s*any\s*\(\s*array\[/giu, ' IN (')
          .replace(/\]\s*\)/gu, ')')
      : expression.replaceAll("\\'", "'").replace(/_utf8mb[34](?=')/giu, '');
  // Server checks contain only conjunctions of ranges, lengths and value lists.
  // Ignore grouping and identifier quotes while preserving literal values.
  // Both servers simplify a single-value IN list to equality.
  const simplified = sql.replace(
    /\bin\s*\(\s*('(?:''|[^'])*'|-?\d+)\s*\)/giu,
    '=$1',
  );
  return normalizeSqlExpression(simplified).replace(
    /'(?:''|[^'])*'|[`"()]/gu,
    (token) => (token.startsWith("'") ? token : ''),
  );
}
