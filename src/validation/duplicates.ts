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
  ParsedGtfsSourceFile,
  ValidateGtfsSourceOptions,
} from './types.ts';
import type { GtfsValidationKeyTracker } from '../schedule/import/staging/key-store.ts';

export function encodeRowPrimaryKey(
  row: Readonly<Record<string, string>>,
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
  source,
  primaryKeys,
}: {
  options: ValidateGtfsSourceOptions;
  table: FileBackedCompiledGtfsTable;
  source: ParsedGtfsSourceFile;
  primaryKeys: GtfsValidationKeyTracker;
}): readonly GtfsValidationNotice[] {
  if (options.mode === 'off' || table.primaryKey.length === 0) {
    return [];
  }

  const notices: GtfsValidationNotice[] = [];
  for (const { row, position } of source.records) {
    if (shouldSkipGtfsDuplicateCheck(table, row)) {
      continue;
    }
    const key = encodeRowPrimaryKey(row, table);
    const firstPosition = primaryKeys.register(key, position);
    if (firstPosition === undefined) {
      continue;
    }
    notices.push(
      createValidationNotice(options, {
        code: GtfsValidationNoticeCode.DUPLICATE_PRIMARY_KEY,
        severity: options.onDuplicateKey === 'keep-first' ? 'warn' : 'error',
        message: `${table.filename} ${formatGtfsSourcePosition(position)} duplicates a primary key from ${formatGtfsSourcePosition(firstPosition)}`,
        filename: table.filename,
        position,
        firstPosition,
        details: {
          fields: table.primaryKey,
        },
      }),
    );
  }

  return notices;
}
