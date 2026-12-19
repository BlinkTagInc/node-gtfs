import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as fc from 'fast-check';
import {
  decimalStringToMinorUnits,
  minorUnitsToDecimalString,
} from '../../src/values/money.ts';
import { propertyOptions } from '../helpers/property-options.ts';

test('property: each currency precision preserves signed 64-bit minor units', async () => {
  const min = -(2n ** 63n);
  const max = 2n ** 63n - 1n;
  await fc.assert(
    fc.property(
      fc.oneof(fc.bigInt({ min, max }), fc.constantFrom(min, -1n, 0n, 1n, max)),
      (amount) => {
        for (const [currency, precision] of [
          ['JPY', 0],
          ['USD', 2],
          ['BHD', 3],
          ['CLF', 4],
        ] as const) {
          const decimal = minorUnitsToDecimalString(amount, currency);
          assert.equal(decimal.split('.')[1]?.length ?? 0, precision);
          assert.equal(BigInt(decimal.replace('.', '')), amount);
          assert.equal(decimalStringToMinorUnits(decimal, currency), amount);
        }
      },
    ),
    propertyOptions(13008, 300),
  );
});
