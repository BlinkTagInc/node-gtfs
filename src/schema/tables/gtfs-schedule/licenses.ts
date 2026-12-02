import { defineGtfsDomainTable } from '../../domain-table.ts';

export const licenses = defineGtfsDomainTable({
  filename: 'licenses.txt',
  tableName: 'licenses',
  specification: 'gtfs-schedule',
  presence: 'optional',
  primaryKey: ['licensed_table_name'],
  fields: {
    licensed_table_name: { kind: 'text' },
    license_spdx_id: { kind: 'text', presence: 'conditionally-forbidden' },
    custom_license_url: { kind: 'text', presence: 'conditionally-forbidden' },
  },
  constraints: [
    { kind: 'exactly-one', fields: ['license_spdx_id', 'custom_license_url'] },
  ],
});
