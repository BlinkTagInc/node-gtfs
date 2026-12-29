import type { CompiledGtfsTable } from '../schema/compile-table.ts';
import { isEmptyGtfsValue } from './empty.ts';
import type { NormalizedGtfsValue } from './normalize-row.ts';

/** Partially filled composite keys still participate in duplicate checks. */
export function shouldSkipGtfsDuplicateCheck(
  table: CompiledGtfsTable,
  row: Readonly<Record<string, unknown>>,
): boolean {
  return (
    table.allowMultipleEmptyPrimaryKeys === true &&
    table.primaryKey.every((field) => isEmptyGtfsValue(row[field]))
  );
}

type CanonicalKeyPart =
  readonly [0] | readonly [1, string] | readonly [2, string];

/**
 * Encodes key values without sentinel values that can collide with
 * source data. The tuple tag distinguishes null, text, and numeric values;
 * JSON string escaping and array boundaries make the encoding unambiguous.
 */
export function encodeGtfsCanonicalKey(
  values: readonly NormalizedGtfsValue[],
): string {
  const parts: CanonicalKeyPart[] = values.map((value) => {
    if (value === null) {
      return [0];
    }
    if (typeof value === 'number' || typeof value === 'bigint') {
      if (typeof value === 'number' && !Number.isFinite(value)) {
        throw new TypeError(
          'Canonical GTFS keys require finite numeric values',
        );
      }
      return [2, String(value)];
    }
    return [1, value];
  });
  return JSON.stringify(parts);
}
