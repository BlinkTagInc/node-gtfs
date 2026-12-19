import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as fc from 'fast-check';
import { sql } from 'kysely';
import { Gtfs } from '../../src/index.ts';
import { propertyOptions } from '../helpers/property-options.ts';

const service = fc.record({
  weekdays: fc.option(fc.integer({ min: 0, max: 127 })),
  start: fc.integer({ min: -7, max: 1 }),
  duration: fc.integer({ min: 0, max: 14 }),
  exception: fc.constantFrom(null, 1, 2),
  exceptionOffset: fc.constantFrom(-1, 0, 0, 1),
});

test('property: serviceDate matches weekly schedules and exceptions independently per source', async (t) => {
  const gtfs = new Gtfs({ database: {}, reporting: { level: 'silent' } });
  t.after(() => gtfs.close());
  await gtfs.schema.recreate();
  await fc.assert(
    fc.property(
      fc.integer({ min: 0, max: 1460 }),
      fc.array(fc.tuple(service, service), { minLength: 1, maxLength: 5 }),
      async (day, pairs) => {
        const date = (offset: number) =>
          new Date(Date.UTC(2024, 0, 1 + day + offset));
        const ymd = (offset: number) =>
          Number(date(offset).toISOString().slice(0, 10).replaceAll('-', ''));
        const weekday = date(0).getUTCDay();
        const expected: string[] = [];
        await gtfs.database.withKysely({
          callback: async (db) => {
            await db.deleteFrom('calendar_dates').execute();
            await db.deleteFrom('calendar').execute();
            await db.deleteFrom('trips').execute();
            for (const [index, pair] of pairs.entries()) {
              const id = String(index);
              for (const [source, schedule] of [
                ['north', pair[0]],
                ['south', pair[1]],
              ] as const) {
                const {
                  weekdays,
                  start,
                  duration,
                  exception,
                  exceptionOffset,
                } = schedule;
                await sql`insert into trips (source_id, route_id, service_id, trip_id)
                  values (${source}, 'red', ${id}, ${'trip-' + id})`.execute(
                  db,
                );
                if (weekdays !== null) {
                  const flag = (dayIndex: number) => (weekdays >> dayIndex) & 1;
                  await sql`insert into calendar (source_id, service_id, sunday, monday, tuesday, wednesday, thursday, friday, saturday, start_date, end_date)
                    values (${source}, ${id}, ${flag(0)}, ${flag(1)}, ${flag(2)}, ${flag(3)}, ${flag(4)}, ${flag(5)}, ${flag(6)}, ${ymd(start)}, ${ymd(start + duration)})`.execute(
                    db,
                  );
                }
                if (exception !== null) {
                  await sql`insert into calendar_dates (source_id, service_id, date, exception_type)
                    values (${source}, ${id}, ${ymd(exceptionOffset)}, ${exception})`.execute(
                    db,
                  );
                }
                const regular =
                  weekdays !== null &&
                  start <= 0 &&
                  start + duration >= 0 &&
                  (weekdays & (1 << weekday)) !== 0;
                const active =
                  exception !== null && exceptionOffset === 0
                    ? exception === 1
                    : regular;
                if (active) {
                  expected.push(`${source}/trip-${id}`);
                }
              }
            }
          },
        });
        const rows = await gtfs.schedule.trips
          .where({ serviceDate: ymd(0) })
          .select('source_id', 'trip_id')
          .all();
        assert.deepEqual(
          rows.map((row) => `${row.source_id}/${row.trip_id}`).sort(),
          expected.sort(),
        );
      },
    ),
    propertyOptions(13011, 60),
  );
});
