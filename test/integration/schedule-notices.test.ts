import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import { GtfsValidationNoticeCode as Code } from '../../src/diagnostics/errors.ts';
import { stageGtfsSource } from '../../src/schedule/import/process-source.ts';
import { compiledTableRegistry as tables } from '../../src/schema/table-registry.ts';

const feed = {
  'stops.txt':
    'stop_id,stop_name,stop_lat,stop_lon\nplatform,North Gate,37,-122',
  'routes.txt': 'route_id,route_type\nr,3',
  'trips.txt': 'route_id,service_id,trip_id\nr,s,a\nr,s,b',
  'stop_times.txt':
    'trip_id,stop_sequence,stop_id\na,00,platform\na,5,platform\nb,9,platform',
  'notices.txt': 'notice_id,display_text\nn,Bike reservations recommended.',
  'notice_assignments.txt':
    'notice_id,table_name,record_id\nn,routes,r\nn,trips,b\nn,trip_segments,x\nn,trip_segments,y\nn,stops,platform',
  'trip_segments.txt':
    'trip_segment_id,trip_id,from_stop_sequence,to_stop_sequence\nx,a,0,05\ny,b,9,9',
  'translations.txt':
    'table_name,field_name,language,translation,record_id\nnotices,display_text,fr,Réservation vélo conseillée.,n',
};

async function validate(
  t: TestContext,
  changes: Partial<Record<keyof typeof feed, string | null>> = {},
  excludeFiles: string[] = [],
) {
  const directory = await mkdtemp(path.join(tmpdir(), 'gtfs-notices-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  for (const [filename, csv] of Object.entries({ ...feed, ...changes })) {
    if (csv !== null) {
      await writeFile(path.join(directory, filename), csv);
    }
  }
  const staged = await stageGtfsSource({
    directory,
    sourceId: 'riders',
    tables: [
      tables.stops,
      tables.routes,
      tables.trips,
      tables.stopTimes,
      tables.notices,
      tables.noticeAssignments,
      tables.tripSegments,
      tables.translations,
    ],
    mode: 'strict',
    onUnknownField: 'discard',
    excludeFiles: ['calendar.txt', 'calendar_dates.txt', ...excludeFiles],
  });
  t.after(() => staged.close());
  return staged.validation;
}

test('accepts all assignment targets, inclusive segments and notice translations', async (t) => {
  assert.deepEqual((await validate(t)).samples, []);
});

test('requires assignments with notices and respects file exclusions', async (t) => {
  const missing = { 'notice_assignments.txt': null };
  const result = await validate(t, missing);
  assert.equal(result.shouldReject, true);
  assert.deepEqual(
    result.samples.map(({ code, filename }) => [code, filename]),
    [[Code.REQUIRED_FILE_MISSING, 'notice_assignments.txt']],
  );
  assert.deepEqual(
    (await validate(t, missing, ['notice_assignments.txt'])).samples,
    [],
  );
  assert.deepEqual((await validate(t, {}, ['trip_segments.txt'])).samples, []);
});

test('checks both segment endpoints within the specified trip and rejects reversed ranges', async (t) => {
  const result = await validate(t, {
    'trip_segments.txt':
      'trip_segment_id,trip_id,from_stop_sequence,to_stop_sequence\nx,a,5,9\ny,b,5,9\nz,a,5,0',
  });
  assert.equal(result.shouldReject, true);
  assert.deepEqual(
    result.samples.map(({ code, field }) => [code, field]),
    [
      [Code.RANGE, 'to_stop_sequence'],
      [Code.REFERENCE_NOT_FOUND, 'from_stop_sequence'],
      [Code.REFERENCE_NOT_FOUND, 'to_stop_sequence'],
    ],
  );
});

test('checks notice IDs, target types and record IDs against the selected table', async (t) => {
  const result = await validate(t, {
    'notice_assignments.txt':
      'notice_id,table_name,record_id\nmissing,trips,a\nn,unknown,r\nn,stops,r\nn,routes,a\nn,trips,r\nn,trip_segments,b',
    'translations.txt': feed['translations.txt'].replace(/,n$/, ',missing'),
  });
  assert.equal(result.shouldReject, true);
  assert.deepEqual(
    result.samples.map(({ code, field, details }) => [
      code,
      field,
      details?.targetFilename,
    ]),
    [
      [Code.INVALID_VALUE, 'table_name', undefined],
      [Code.REFERENCE_NOT_FOUND, 'notice_id', 'notices.txt'],
      [Code.REFERENCE_NOT_FOUND, 'record_id', 'stops.txt'],
      [Code.REFERENCE_NOT_FOUND, 'record_id', 'routes.txt'],
      [Code.REFERENCE_NOT_FOUND, 'record_id', 'trips.txt'],
      [Code.REFERENCE_NOT_FOUND, 'record_id', 'trip_segments.txt'],
      [Code.REFERENCE_NOT_FOUND, 'record_id', 'notices.txt'],
    ],
  );
});

test('rejects assignments to missing optional files', async (t) => {
  const result = await validate(t, {
    'notices.txt': null,
    'trip_segments.txt': null,
    'notice_assignments.txt':
      'notice_id,table_name,record_id\nn,trip_segments,x',
  });
  assert.equal(result.shouldReject, true);
  assert.deepEqual(
    result.samples.map(({ field }) => field),
    ['notice_id', 'record_id'],
  );
});
