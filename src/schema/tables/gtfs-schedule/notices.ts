import { defineGtfsDomainTable } from '../../domain-table.ts';

export const notices = defineGtfsDomainTable({
  filename: 'notices.txt',
  tableName: 'notices',
  specification: 'gtfs-schedule',
  presence: 'optional',
  primaryKey: ['notice_id'],
  fields: {
    notice_id: { kind: 'id', presence: 'required' },
    display_text: {
      kind: 'text',
      presence: 'required',
      supportsCaseInsensitiveComparison: true,
    },
  },
});
