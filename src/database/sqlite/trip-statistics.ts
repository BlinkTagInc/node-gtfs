import type { DatabaseSync } from 'node:sqlite';
import { prepareSqliteRead } from './statement.ts';
import { withSyncDatabaseCleanup } from '../cleanup.ts';

/** Refresh only trips: approximate source cardinality can favor a full-source scan. */
export function refreshSqliteTripStatistics(database: DatabaseSync): void {
  const analysisLimit = prepareSqliteRead(
    database,
    'PRAGMA analysis_limit',
  ).get()?.analysis_limit as number;
  withSyncDatabaseCleanup(
    () => {
      database.exec('PRAGMA analysis_limit = 0');
      database.exec('ANALYZE "trips"');
    },
    () => {
      database.exec(`PRAGMA analysis_limit = ${analysisLimit}`);
    },
  );
}
