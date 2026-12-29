import type { FileBackedCompiledGtfsTable } from '../schema/table-registry.ts';
import {
  GtfsValidationNoticeCode,
  type GtfsValidationNotice,
} from '../diagnostics/errors.ts';
import { isEmptyGtfsValue } from '../values/empty.ts';
import { createValidationNotice } from './notice.ts';
import { formatGtfsSourcePosition } from '../diagnostics/position.ts';
import type {
  GtfsValidationSourceRecord,
  ValidateGtfsSourceOptions,
} from './types.ts';
import { matchesGtfsRowCondition } from './values.ts';
import type { GtfsPrimitiveParseResult } from '../values/parse.ts';

const fieldList = new Intl.ListFormat('en');

export function validateGtfsSemanticConstraints({
  options,
  table,
  record: { row, position },
  parsedValues,
}: {
  options: ValidateGtfsSourceOptions;
  table: FileBackedCompiledGtfsTable;
  record: GtfsValidationSourceRecord;
  parsedValues: ReadonlyMap<string, GtfsPrimitiveParseResult>;
}): readonly GtfsValidationNotice[] {
  if (options.mode === 'off') {
    return [];
  }

  const notices: GtfsValidationNotice[] = [];
  for (const constraint of table.constraints ?? []) {
    if ('fields' in constraint) {
      let count = 0;
      for (const field of constraint.fields) {
        if (!isEmptyGtfsValue(row[field])) {
          count += 1;
        }
      }
      const required = constraint.kind === 'exactly-one';
      if (count > 1 || (required && count === 0)) {
        notices.push(
          createValidationNotice(options, {
            code: GtfsValidationNoticeCode.CONDITIONAL_PRESENCE,
            severity: 'error',
            message: `${table.filename} ${formatGtfsSourcePosition(position)} must specify ${required ? 'exactly' : 'at most'} one of ${fieldList.format(constraint.fields)}`,
            filename: table.filename,
            position,
            details: { fields: constraint.fields },
          }),
        );
      }
      continue;
    }
    if (constraint.kind === 'conditional-presence') {
      if (!matchesGtfsRowCondition(row, constraint.when)) {
        continue;
      }
      const empty = isEmptyGtfsValue(row[constraint.field]);
      const invalid = constraint.presence === 'required' ? empty : !empty;
      if (invalid) {
        notices.push(
          createValidationNotice(options, {
            code: GtfsValidationNoticeCode.CONDITIONAL_PRESENCE,
            severity: 'error',
            message: `${table.filename} ${formatGtfsSourcePosition(position)} violates conditional presence for ${JSON.stringify(constraint.field)}`,
            filename: table.filename,
            position,
            field: constraint.field,
            details: { condition: constraint.when },
          }),
        );
      }
      continue;
    }

    const start = parsedValues.get(constraint.startField);
    const end = parsedValues.get(constraint.endField);
    if (!start?.valid || !end?.valid) {
      continue;
    }
    const startValue = start.serviceDaySeconds ?? Number(start.value);
    const endValue = end.serviceDaySeconds ?? Number(end.value);
    if (
      startValue > endValue ||
      (!constraint.allowEqual && startValue === endValue)
    ) {
      notices.push(
        createValidationNotice(options, {
          code: GtfsValidationNoticeCode.RANGE,
          severity: 'error',
          message: `${table.filename} ${formatGtfsSourcePosition(position)} has ${JSON.stringify(constraint.startField)} after ${JSON.stringify(constraint.endField)}`,
          filename: table.filename,
          position,
          field: constraint.endField,
          details: {
            startField: constraint.startField,
            start: row[constraint.startField],
            endField: constraint.endField,
            end: row[constraint.endField],
          },
        }),
      );
    }
  }

  return notices;
}
