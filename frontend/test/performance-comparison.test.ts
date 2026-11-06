import assert from 'node:assert/strict'
import test from 'node:test'
import { compareValues, periodOffset, previousPeriodRange, samePeriodLastYearRange } from '../src/performanceComparison'

test('calculates an immediately preceding period with the same inclusive day count', () => {
  assert.deepEqual(previousPeriodRange('2025-03-01', '2025-03-31'), {
    from: '2025-01-29',
    to: '2025-02-28',
  })
})

test('shifts the same period back one year and clamps leap days', () => {
  assert.deepEqual(samePeriodLastYearRange('2024-02-29', '2024-03-31'), {
    from: '2023-02-28',
    to: '2023-03-31',
  })
})

test('rejects reversed date ranges', () => {
  assert.throws(() => previousPeriodRange('2025-03-02', '2025-03-01'), /start date/)
  assert.throws(() => samePeriodLastYearRange('not-a-date', '2025-03-01'), /Invalid report date/)
})

test('computes absolute and relative change when the comparison allows it', () => {
  assert.deepEqual(compareValues(125, 100), { difference: 25, percentChange: 25 })
  assert.deepEqual(compareValues(75, 0), { difference: 75 })
  assert.deepEqual(compareValues(null, 100), {})
})

test('aligns all supported period labels relative to their range start', () => {
  assert.equal(periodOffset('2025-03-01', '2025-03-01', 'day'), 0)
  assert.equal(periodOffset('2025-03-10', '2025-03-03', 'week'), 1)
  assert.equal(periodOffset('2025-06', '2025-03-01', 'month'), 3)
  assert.equal(periodOffset('2025-Q3', '2025-01-01', 'quarter'), 2)
  assert.equal(periodOffset('2025', '2023-01-01', 'year'), 2)
})
