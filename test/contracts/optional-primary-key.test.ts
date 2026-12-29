import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { sql } from 'kysely';

import {
  Gtfs,
  GtfsErrorCode,
  importGtfs,
  type GtfsImportOptions,
} from '../../src/index.ts';
import type { GtfsScheduleValidationConfig } from '../../src/types/config.ts';
import { digestGtfsCanonicalKey } from '../../src/database/storage/key.ts';
import { databaseContract } from '../helpers/database-contract.ts';
import { recreateTestSchema } from '../helpers/recreate-schema.ts';

async function verifyOptionalAttributionIds(
  database: GtfsImportOptions['database'],
) {
  await recreateTestSchema({ database });
  const directory = await mkdtemp(path.join(tmpdir(), 'gtfs-attributions-'));
  const gtfs = new Gtfs({ database });
  const header = 'attribution_id,organization_name,is_producer';
  async function importRows(
    lines: string[],
    validation: GtfsScheduleValidationConfig = {},
    sourceId = 'north',
  ) {
    await writeFile(
      path.join(directory, 'attributions.txt'),
      [...lines, ''].join('\n'),
    );
    return importGtfs({
      database,
      sources: [
        { sourceId, schedule: { path: directory, import: { validation } } },
      ],
      reporting: { level: 'silent' },
    });
  }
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
    const mixed = [
      header,
      ',Producer,1',
      ',Operator,0',
      ',Operator,0',
      'id,Authority,0',
    ];
    for (const validation of [
      {},
      { mode: 'permissive' },
      { mode: 'off', onDuplicateKey: 'keep-first' },
      { mode: 'permissive', onDuplicateKey: 'keep-first' },
    ] as const) {
      const result = await importRows(mixed, validation);
      assert.equal(
        result.validation.countsByCode.GTFS_DUPLICATE_PRIMARY_KEY,
        undefined,
      );
      const [file] = result.sources[0]!.files;
      assert.equal(file?.recordsRead, 4);
      assert.equal(file.rowsInserted, 4);
      assert.equal(file.rowsSkipped, 0);
      assert.deepEqual(await organizations(), [
        [null, 'Operator'],
        [null, 'Operator'],
        [null, 'Producer'],
        ['id', 'Authority'],
      ]);
    }

    const withoutIdColumn = await importRows(
      [
        'organization_name,is_producer,is_operator',
        'Data Company,1,0',
        'Bus Company,0,1',
      ],
      { mode: 'permissive', onDuplicateKey: 'keep-first' },
    );
    assert.equal(
      withoutIdColumn.validation.countsByCode.GTFS_DUPLICATE_PRIMARY_KEY,
      undefined,
    );
    assert.deepEqual(await organizations(), [
      [null, 'Bus Company'],
      [null, 'Data Company'],
    ]);

    const duplicate = [header, 'id,First,1', 'id,Second,0', ',Third,0'];
    await assert.rejects(importRows(duplicate), {
      code: GtfsErrorCode.DATABASE_OPERATION_FAILED,
    });
    const { sources } = await importRows(duplicate, {
      onDuplicateKey: 'keep-first',
    });
    assert.equal(sources[0]!.files[0]!.rowsSkipped, 1);
    assert.deepEqual(await organizations(), [
      [null, 'Third'],
      ['id', 'First'],
    ]);

    await importRows([header, 'id,Fourth,1', ',Fifth,0'], {}, 'south');
    await gtfs.database.withKysely({
      callback: async (db) => {
        const rows = await db
          .selectFrom('attributions')
          .select([
            'source_id',
            'attribution_id',
            sql<string | null>`_node_gtfs_key`.as('digest'),
          ])
          .execute();
        for (const sourceId of ['north', 'south']) {
          const keys = rows
            .filter((row) => row.source_id === sourceId)
            .map((row) => [row.attribution_id, row.digest])
            .sort();
          assert.deepEqual(keys, [
            [null, null],
            ['id', digestGtfsCanonicalKey([sourceId, 'id'])],
          ]);
        }
      },
    });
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
