import { defineGtfsDomainTable } from '../../domain-table.ts';

// Stop-wide assignments are a node-GTFS extension to GTFS Schedule.
const tableNames = ['routes', 'trips', 'trip_segments', 'stops'] as const;
const targets = {
  routes: 'route_id',
  trips: 'trip_id',
  trip_segments: 'trip_segment_id',
  stops: 'stop_id',
} as const;

export const noticeAssignments = defineGtfsDomainTable({
  filename: 'notice_assignments.txt',
  tableName: 'notice_assignments',
  specification: 'gtfs-schedule',
  presence: 'conditionally-required',
  primaryKey: ['notice_id', 'table_name', 'record_id'],
  fields: {
    notice_id: {
      kind: 'id',
      presence: 'required',
      references: [
        {
          targetFilename: 'notices.txt',
          targetField: 'notice_id',
          relationship: 'unambiguous',
        },
      ],
    },
    table_name: {
      kind: 'enumeration',
      presence: 'required',
      closed: true,
      values: tableNames,
    },
    record_id: {
      kind: 'id',
      presence: 'required',
      references: tableNames.map((tableName) => ({
        targetFilename: `${tableName}.txt`,
        targetField: targets[tableName],
        relationship: 'polymorphic' as const,
        when: { field: 'table_name', equals: tableName },
      })),
    },
  },
});
