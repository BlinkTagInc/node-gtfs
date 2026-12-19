import { defineGtfsDomainTable } from '../../domain-table.ts';

const stopSequence = {
  kind: 'integer',
  presence: 'required',
  minimum: 0,
  references: [
    {
      targetFilename: 'stop_times.txt',
      targetField: 'stop_sequence',
      scopeField: 'trip_id',
      relationship: 'unambiguous',
    },
  ],
} as const;

export const tripSegments = defineGtfsDomainTable({
  filename: 'trip_segments.txt',
  tableName: 'trip_segments',
  specification: 'gtfs-schedule',
  presence: 'optional',
  primaryKey: ['trip_segment_id'],
  fields: {
    trip_segment_id: { kind: 'id', presence: 'required' },
    trip_id: {
      kind: 'id',
      presence: 'required',
      references: [
        {
          targetFilename: 'trips.txt',
          targetField: 'trip_id',
          relationship: 'unambiguous',
        },
      ],
    },
    from_stop_sequence: stopSequence,
    to_stop_sequence: stopSequence,
  },
  constraints: [
    {
      kind: 'range',
      startField: 'from_stop_sequence',
      endField: 'to_stop_sequence',
      allowEqual: true,
    },
  ],
});
