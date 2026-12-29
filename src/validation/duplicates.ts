import type { CompiledGtfsTable } from '../schema/compile-table.ts';
import type { FileBackedCompiledGtfsTable } from '../schema/table-registry.ts';
import {
  GtfsValidationNoticeCode,
  type GtfsValidationNotice,
} from '../diagnostics/errors.ts';
import {
  encodeGtfsCanonicalKey,
  shouldSkipGtfsDuplicateCheck,
} from '../values/key.ts';
import { isEmptyGtfsValue } from '../values/empty.ts';
import { createValidationNotice } from './notice.ts';
import { formatGtfsSourcePosition } from '../diagnostics/position.ts';
import type {
  GtfsValidationSourceRecord,
  ValidateGtfsSourceOptions,
} from './types.ts';
import type { NormalizedImportRow } from '../values/normalize-row.ts';
import type { GtfsValidationKeyTracker } from '../schedule/import/staging/key-store.ts';

export function encodeRowPrimaryKey(
  row: NormalizedImportRow,
  table: CompiledGtfsTable,
): string {
  return encodeGtfsCanonicalKey(
    table.primaryKey.map((field) => {
      const value = row[field];
      if (isEmptyGtfsValue(value)) {
        return null;
      }
      // Segment endpoints and stop times may use different zero padding.
      if (
        table.filename === 'stop_times.txt' &&
        field === 'stop_sequence' &&
        Number.isSafeInteger(Number(value))
      ) {
        return Number(value);
      }
      return value;
    }),
  );
}

export function validateGtfsDuplicateKeys({
  options,
  table,
  row,
  position,
  primaryKeys,
}: {
  options: ValidateGtfsSourceOptions;
  table: FileBackedCompiledGtfsTable;
  row: NormalizedImportRow;
  position: GtfsValidationSourceRecord['position'];
  primaryKeys: GtfsValidationKeyTracker;
}): GtfsValidationNotice | undefined {
  if (
    table.primaryKey.length === 0 ||
    shouldSkipGtfsDuplicateCheck(table, row)
  ) {
    return undefined;
  }
  const firstPosition = primaryKeys.register(
    encodeRowPrimaryKey(row, table),
    position,
  );
  if (firstPosition === undefined) {
    return undefined;
  }
  return createValidationNotice(options, {
    code: GtfsValidationNoticeCode.DUPLICATE_PRIMARY_KEY,
    severity: options.onDuplicateKey === 'keep-first' ? 'warn' : 'error',
    message: `${table.filename} ${formatGtfsSourcePosition(position)} duplicates a primary key from ${formatGtfsSourcePosition(firstPosition)}`,
    filename: table.filename,
    position,
    firstPosition,
    details: { fields: table.primaryKey },
  });
}
