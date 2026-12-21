import type { DatabaseSync } from 'node:sqlite';
import { createDatabaseCleanupError } from '../cleanup.ts';

let savepointOrdinal = 0;

/** Keep an existing caller transaction open on both success and failure. */
function beginTransaction(database: DatabaseSync) {
  const savepoint = database.isTransaction
    ? `node_gtfs_${savepointOrdinal++}`
    : undefined;
  database.exec(savepoint ? `SAVEPOINT ${savepoint}` : 'BEGIN');
  return {
    commit() {
      database.exec(savepoint ? `RELEASE SAVEPOINT ${savepoint}` : 'COMMIT');
    },
    rollback(error: unknown): never {
      try {
        if (database.isTransaction) {
          database.exec(
            savepoint
              ? `ROLLBACK TO SAVEPOINT ${savepoint}; RELEASE SAVEPOINT ${savepoint}`
              : 'ROLLBACK',
          );
        }
      } catch (cleanupError) {
        throw createDatabaseCleanupError(error, cleanupError);
      }
      throw error;
    },
  };
}

export function runSyncSqliteTransaction<Result>(
  database: DatabaseSync,
  operation: () => Result,
): Result {
  const transaction = beginTransaction(database);
  try {
    const result = operation();
    transaction.commit();
    return result;
  } catch (error) {
    return transaction.rollback(error);
  }
}

export async function runSqliteTransaction<Result>(
  database: DatabaseSync,
  operation: () => Promise<Result>,
): Promise<Result> {
  const transaction = beginTransaction(database);
  try {
    const result = await operation();
    transaction.commit();
    return result;
  } catch (error) {
    return transaction.rollback(error);
  }
}
