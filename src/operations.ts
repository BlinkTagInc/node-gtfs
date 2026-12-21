import {
  readOperationSignal,
  throwIfOperationAborted,
  withOperationCancellation,
} from './cancellation.ts';
import { existsSync } from 'node:fs';

import type { GtfsDatabase } from './schema/database.ts';
import type {
  GtfsExportOptions,
  GtfsImportOptions,
  GtfsRealtimeRefreshOptions,
} from './types/config.ts';
import {
  GtfsError,
  GtfsErrorCategory,
  GtfsErrorCode,
} from './diagnostics/errors.ts';
import type { GtfsImportResult } from './schedule/import/result.ts';
import type { GtfsExportResult } from './types/export.ts';
import { expandHomeDirectory } from './io/paths.ts';
import { exportGtfsOnConnection } from './schedule/export/export.ts';
import { refreshGtfsRealtimeOnConnection } from './realtime/refresh.ts';
import {
  resolveInstanceExportOptions,
  resolveInstanceRefreshOptions,
} from './config/operation-options.ts';
import { importGtfsOnConnection } from './schedule/import/import.ts';
import {
  initializeGtfsConnection,
  type InitializedGtfsConnection,
  closeOwnedGtfsConnection,
} from './database/connection.ts';
import { withDatabaseCleanup } from './database/cleanup.ts';
import {
  resolveGtfsImportConfig,
  resolveGtfsExportConfig,
  resolveGtfsInstanceConfig,
  type ResolvedGtfsConfig,
} from './config/resolver.ts';

function standaloneOptions<T extends { readonly signal?: AbortSignal }>(
  options: T,
) {
  const signal = readOperationSignal(options);
  if (signal !== undefined) {
    throwIfOperationAborted(signal);
  }
  const { signal: _signal, ...config } = options;
  return { signal, config };
}

function withStandaloneConnection<DB, Result>(
  resolved: ResolvedGtfsConfig<DB>,
  signal: AbortSignal | undefined,
  operation: (connection: InitializedGtfsConnection<DB>) => Promise<Result>,
): Promise<Result> {
  return withOperationCancellation(signal, resolved.reporting, () => {
    const connection = initializeGtfsConnection(resolved.database);
    return withDatabaseCleanup(
      () => operation(connection),
      () => closeOwnedGtfsConnection(connection),
    );
  });
}

/** Requires an explicit SQLite path or caller-owned client, which is left open. */
export async function importGtfs<DB = GtfsDatabase>(
  options: GtfsImportOptions<DB>,
): Promise<GtfsImportResult> {
  const { signal, config } = standaloneOptions(options);
  const resolved = resolveGtfsImportConfig<DB>(config);
  return withStandaloneConnection(resolved, signal, (connection) =>
    importGtfsOnConnection(resolved, connection),
  );
}

export async function exportGtfs<DB = GtfsDatabase>(
  options: GtfsExportOptions<DB>,
): Promise<GtfsExportResult> {
  const { signal, config } = standaloneOptions(options);
  const defaults = resolveGtfsExportConfig<DB>(config);
  const { database, sources } = defaults;
  if (
    database.dialect === 'sqlite' &&
    'path' in database &&
    database.path !== undefined &&
    database.path !== ':memory:' &&
    !existsSync(expandHomeDirectory(database.path))
  ) {
    throw new GtfsError(
      `SQLite database ${JSON.stringify(database.path)} does not exist; import data before exporting`,
      {
        code: GtfsErrorCode.DATABASE_NOT_FOUND,
        category: GtfsErrorCategory.DATABASE,
        details: {
          path: database.path,
          operation: 'export',
        },
      },
    );
  }
  const resolved = resolveInstanceExportOptions(
    defaults,
    sources.length ? sources.map((source) => source.sourceId) : null,
    [],
  );
  return withStandaloneConnection(resolved, signal, (connection) =>
    exportGtfsOnConnection(resolved, connection),
  );
}

export async function refreshGtfsRealtime<DB = GtfsDatabase>(
  options: GtfsRealtimeRefreshOptions<DB>,
): Promise<GtfsImportResult> {
  const { signal, config } = standaloneOptions(options);
  const defaults = resolveGtfsInstanceConfig<DB>(config);
  const resolved = resolveInstanceRefreshOptions(defaults, null, []);
  return withStandaloneConnection(resolved, signal, (connection) =>
    refreshGtfsRealtimeOnConnection({ resolved, connection }),
  );
}
