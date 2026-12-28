import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';

import { Gtfs, importGtfs, type GtfsImportOptions } from '../../src/index.ts';
import type { GtfsScheduleValidationConfig } from '../../src/types/config.ts';
import { databaseContract } from '../helpers/database-contract.ts';
import { recreateTestSchema } from '../helpers/recreate-schema.ts';

async function importAttributions(
  options: Pick<GtfsImportOptions, 'database'> & {
    readonly directory: string;
    readonly lines: readonly string[];
    readonly validation?: GtfsScheduleValidationConfig;
  },
) {
  await writeFile(
    path.join(options.directory, 'attributions.txt'),
    ['attribution_id,organization_name,is_producer', ...options.lines, ''].join(
      '\n',
    ),
  );
  return importGtfs({
    database: options.database,
    sources: [
      {
        sourceId: 'attributions',
        schedule: {
          path: options.directory,
          import:
            options.validation === undefined
              ? {}
              : { validation: options.validation },
        },
      },
    ],
    reporting: { level: 'silent' },
  });
}

async function verifyOptionalAttributionIds(
  database: GtfsImportOptions['database'],
) {
  await recreateTestSchema({ database });
  const directory = await mkdtemp(path.join(tmpdir(), 'gtfs-attributions-'));
  const gtfs = new Gtfs({ database });
  const organizations = async () =>
    (
      await gtfs.schedule.attributions
        .select('attribution_id', 'organization_name')
        .all()
    )
      .map(({ attribution_id, organization_name }) => [
        attribution_id,
        organization_name,
      ])
      .sort();
  try {
    for (const validation of [
      undefined,
      { mode: 'permissive' },
      { mode: 'off', onDuplicateKey: 'keep-first' },
      { mode: 'permissive', onDuplicateKey: 'keep-first' },
    ] as const) {
      const result = await importAttributions({
        database,
        directory,
        lines: [',Producer,1', ',Operator,0', ',Operator,0', 'id,Authority,0'],
        ...(validation === undefined ? {} : { validation }),
      });
      assert.equal(
        result.validation.countsByCode.GTFS_DUPLICATE_PRIMARY_KEY,
        undefined,
      );
      assert.deepEqual(result.sources[0]!.files, [
        {
          filename: 'attributions.txt',
          recordsRead: 4,
          rowsInserted: 4,
          rowsSkipped: 0,
        },
      ]);
      assert.deepEqual(await organizations(), [
        [null, 'Operator'],
        [null, 'Operator'],
        [null, 'Producer'],
        ['id', 'Authority'],
      ]);
    }
    const duplicate = {
      database,
      directory,
      lines: ['id,First,1', 'id,Second,0', ',Third,0'],
    };
    await assert.rejects(importAttributions(duplicate));
    const { sources } = await importAttributions({
      ...duplicate,
      validation: { onDuplicateKey: 'keep-first' },
    });
    assert.equal(sources[0]!.files[0]!.rowsSkipped, 1);
    assert.deepEqual(await organizations(), [
      [null, 'Third'],
      ['id', 'First'],
    ]);
  } finally {
    await gtfs.close();
    await rm(directory, { recursive: true, force: true });
  }
}

databaseContract(
  'imports several attributions without an ID',
  async ({ db }) => {
    await verifyOptionalAttributionIds({ client: db });
  },
);
test('native SQLite imports several attributions without an ID', async () => {
  const db = new DatabaseSync(':memory:');
  try {
    await verifyOptionalAttributionIds({ client: db });
  } finally {
    db.close();
  }
});
