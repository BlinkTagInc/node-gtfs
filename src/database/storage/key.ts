import { createHash } from 'node:crypto';

import { getStorageKeyColumnNames } from '../../schema/compile-table.ts';
import type { CompiledGtfsTable } from '../../schema/compile-table.ts';
import {
  encodeGtfsCanonicalKey,
  shouldSkipGtfsDuplicateCheck,
} from '../../values/key.ts';
import type { NormalizedGtfsValue } from '../../values/normalize-row.ts';

/** Returns the fixed-width canonical digest stored and uniquely indexed. */
export function digestGtfsCanonicalKey(
  values: readonly NormalizedGtfsValue[],
): string {
  return createHash('sha256')
    .update(encodeGtfsCanonicalKey(values))
    .digest('hex');
}

/** A missing optional key yields SQL NULL. Non-canonical tables have no digest column. */
export function getGtfsCanonicalKeyDigest(
  table: CompiledGtfsTable,
  row: Readonly<Record<string, unknown>>,
): string | null | undefined {
  if (table.keyStrategy !== 'canonical') {
    return undefined;
  }
  if (shouldSkipGtfsDuplicateCheck(table, row)) {
    return null;
  }
  return digestGtfsCanonicalKey(
    getStorageKeyColumnNames(table).map((column) => {
      const value = row[column];
      if (value === undefined || value === null) {
        return null;
      }
      if (
        typeof value !== 'string' &&
        typeof value !== 'number' &&
        typeof value !== 'bigint'
      ) {
        throw new TypeError(
          `Canonical GTFS key field ${column} must contain a scalar value`,
        );
      }
      return value;
    }),
  );
}
