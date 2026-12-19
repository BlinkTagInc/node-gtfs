import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as fc from 'fast-check';
import { inspectRealtimeAlertPeriods } from '../../src/realtime/alert-time-ranges.ts';
import { propertyOptions } from '../helpers/property-options.ts';

// Enumerate a small timeline with one tick beyond either possible bound
// so open periods are distinguishable from every bounded period.
const bound = fc.constantFrom(undefined, 0, 1, 2, 3, 4, 5);
const ranges = fc.array(fc.record({ start: bound, end: bound }), {
  maxLength: 6,
});
function ticks({
  start,
  end,
}: {
  start: number | undefined;
  end: number | undefined;
}) {
  return [-1, 0, 1, 2, 3, 4, 5, 6].filter(
    (tick) => tick >= (start ?? -Infinity) && tick < (end ?? Infinity),
  );
}

test('property: each impact period must fit within a single communication period when supplied', async () => {
  await fc.assert(
    fc.property(ranges, ranges, (communicationPeriod, impactPeriod) => {
      const { periods } = inspectRealtimeAlertPeriods(
        { communicationPeriod, impactPeriod },
        () => {},
      );
      const communication = communicationPeriod.map(ticks);
      const expected = [
        ...communication.map((window) => window.length > 0),
        ...impactPeriod
          .map(ticks)
          .map(
            (impact) =>
              impact.length > 0 &&
              (communication.length === 0 ||
                communication.some((outer) =>
                  impact.every((tick) => outer.includes(tick)),
                )),
          ),
      ];
      assert.deepEqual(
        periods.map((period) => period.isValid),
        expected,
      );
    }),
    propertyOptions(13009, 300),
  );
});
