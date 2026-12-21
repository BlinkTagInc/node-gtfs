import { sql } from 'kysely';

import { asDynamicKysely } from '../../clients.ts';
import {
  createGtfsQueryError,
  GtfsError,
  GtfsErrorCode,
  isGtfsError,
} from '../../../diagnostics/errors.ts';
import { getComparisonStorageName } from './plan.ts';
import {
  applyPortableQueryPredicates,
  compilePortableQueryPredicates,
} from './predicates.ts';
import { minorUnitsToDecimalString } from '../../../values/money.ts';
import {
  compilePortableQuerySelection,
  type PortableQuerySelection,
} from './selection.ts';
import type { PortableQueryPlan, PortableReadContext } from './types.ts';

export type {
  PortableFindManyOptions,
  PortableQueryOrderBy,
  PortableReadContext,
} from './types.ts';

function isOrdinaryRow(row: Record<string, unknown>): boolean {
  return Object.getPrototypeOf(row) === Object.prototype;
}

function materializePortableQueryRow(
  storageRow: Record<string, unknown>,
  { monetaryFields, hiddenCurrencies }: PortableQuerySelection,
): Record<string, unknown> {
  // A borrowed Kysely client can supply rows with a different prototype.
  if (monetaryFields.length === 0 && isOrdinaryRow(storageRow)) {
    return storageRow;
  }
  const row = { ...storageRow };
  for (const { name, currencyKey } of monetaryFields) {
    if (row[name] !== null) {
      row[name] = minorUnitsToDecimalString(
        row[name] as string,
        row[currencyKey],
      );
    }
  }
  for (const alias of hiddenCurrencies.values()) {
    delete row[alias];
  }
  return row;
}

function createSelectedQuery<DB>(
  context: PortableReadContext<DB>,
  plan: PortableQueryPlan,
) {
  const selection = compilePortableQuerySelection(
    context.dialect,
    plan.selectedFields,
  );
  const query = createPortableReadQuery(context, plan).select(
    selection.expressions,
  );
  return { selection, query };
}

/** Returns materialized rows, not a Kysely builder. */
export async function executePortableFindMany<DB>(
  context: PortableReadContext<DB>,
  plan: PortableQueryPlan,
): Promise<Record<string, unknown>[]> {
  const { selection, query } = createSelectedQuery(context, plan);
  const rows = (await query.execute()) as Record<string, unknown>[];
  if (selection.monetaryFields.length === 0 && rows.every(isOrdinaryRow)) {
    return rows;
  }
  return rows.map((row) => materializePortableQueryRow(row, selection));
}

export async function* streamPortableQueryRows<DB>(
  context: PortableReadContext<DB>,
  plan: PortableQueryPlan,
): AsyncIterableIterator<Record<string, unknown>> {
  const { selection, query } = createSelectedQuery(context, plan);
  try {
    for await (const row of query.stream(1000)) {
      yield materializePortableQueryRow(row, selection);
    }
  } catch (cause: unknown) {
    if (isGtfsError(cause)) {
      throw cause;
    }
    if (
      context.dialect === 'postgres' &&
      cause instanceof Error &&
      cause.message.includes('`cursor` is not present')
    ) {
      throw createGtfsQueryError(
        'PostgreSQL streaming requires pg-cursor in the Kysely PostgresDialect configuration',
        {
          table: context.table.tableName,
          reason: 'STREAMING_NOT_CONFIGURED',
          dialect: context.dialect,
        },
      );
    }
    throw new GtfsError('Could not stream query results', {
      code: GtfsErrorCode.DATABASE_OPERATION_FAILED,
      details: { table: context.table.tableName, dialect: context.dialect },
      cause,
    });
  }
}

export function createPortableReadQuery<DB>(
  context: PortableReadContext<DB>,
  plan: PortableQueryPlan,
) {
  const predicates = compilePortableQueryPredicates({
    context,
    where: plan.where,
  });
  const database = asDynamicKysely(context.database);
  let query = applyPortableQueryPredicates(
    database.selectFrom(context.table.tableName),
    predicates,
  );

  for (const order of plan.orderBy) {
    query = query.orderBy(
      sql.ref(getComparisonStorageName(order.field)),
      order.direction,
    );
  }
  if (plan.limit !== undefined) {
    query = query.limit(plan.limit);
  } else if (plan.offset !== undefined && context.dialect !== 'postgres') {
    query = query.limit(
      sql.raw<number>(
        context.dialect === 'sqlite' ? '-1' : '18446744073709551615',
      ),
    );
  }
  if (plan.offset !== undefined) {
    query = query.offset(plan.offset);
  }

  return query;
}
