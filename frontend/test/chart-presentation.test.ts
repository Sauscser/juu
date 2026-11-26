import assert from 'node:assert/strict'
import test from 'node:test'
import { chartLinePath, chartPeriodKeys, groupChartPeriods, partitionChartPoints } from '../src/chartPresentation'

function dailyPoints(count: number) {
  return Array.from({ length: count }, (_, index) => {
    const date = new Date(Date.UTC(2026, 0, index + 1)).toISOString().slice(0, 10)
    return { period: date, value: index + 1, events: 1 }
  })
}

test('limits displayed periods to 30 while retaining all input points', () => {
  for (const [inputCount, expectedCount] of [[30, 30], [31, 30], [60, 30], [90, 30]] as const) {
    const groups = partitionChartPoints(inputCount)
    assert.equal(groups.length, expectedCount)
    assert.equal(groups[0].startIndex, 0)
    assert.equal(groups.at(-1)?.endIndex, inputCount)
    assert.equal(groups.reduce((total, group) => total + group.endIndex - group.startIndex, 0), inputCount)
  }
})

test('joins available line-chart values across empty periods', () => {
  const points = [
    { value: 10 },
    { value: null },
    { value: 20 },
    { value: null },
    { value: 15 },
  ]

  assert.equal(
    chartLinePath(points, (index) => index * 10, (value) => value * 2),
    'M0.0 20.0 L20.0 40.0 L40.0 30.0',
  )
})

test('groups daily totals into date ranges and preserves exact sum and event-weighted average', () => {
  const points = dailyPoints(60)
  const range = { from: points[0].period, to: points.at(-1)!.period, bucket: 'day' as const }

  const totals = groupChartPeriods(points, range, 'sum')
  assert.equal(totals.length, 30)
  assert.equal(totals[0].period, '2026-01-01–2026-01-02')
  assert.equal(totals[0].from, '2026-01-01')
  assert.equal(totals[0].to, '2026-01-02')
  assert.equal(totals[0].value, 3)
  assert.equal(totals[0].events, 2)

  const averages = groupChartPeriods(points, range, 'average')
  assert.equal(averages[0].value, 1.5)

  const ninetyDays = dailyPoints(90)
  const ninetyDayGroups = groupChartPeriods(ninetyDays, {
    from: ninetyDays[0].period,
    to: ninetyDays.at(-1)!.period,
    bucket: 'day',
  }, 'sum')
  assert.equal(ninetyDayGroups.length, 30)
  assert.deepEqual([ninetyDayGroups[0].from, ninetyDayGroups[0].to], ['2026-01-01', '2026-01-03'])
  assert.equal(ninetyDayGroups[0].value, 6)
})

test('batches calendar periods even when some dates have no observations', () => {
  const activeEveryOtherDay = dailyPoints(60).filter((_, index) => index % 2 === 0)
  const range = { from: '2026-01-01', to: '2026-03-01', bucket: 'day' as const }

  const groups = groupChartPeriods(activeEveryOtherDay, range, 'sum')
  assert.equal(chartPeriodKeys(range).length, 60)
  assert.equal(groups.length, 30)
  assert.deepEqual([groups[0].from, groups[0].to], ['2026-01-01', '2026-01-02'])
  assert.deepEqual([groups[1].from, groups[1].to], ['2026-01-03', '2026-01-04'])
  assert.equal(groups[0].value, 1)
  assert.equal(groups[0].events, 1)
})

test('uses grouped minima and maxima and clips partial reporting buckets to the selected range', () => {
  const points = dailyPoints(60)
  const range = { from: '2026-01-01', to: '2026-03-01', bucket: 'day' as const }

  assert.equal(groupChartPeriods(points, range, 'min')[0].value, 1)
  assert.equal(groupChartPeriods(points, range, 'max')[0].value, 2)

  const monthly = groupChartPeriods([
    { period: '2026-01', value: 10, events: 2 },
    { period: '2026-02', value: 20, events: 3 },
  ], { from: '2026-01-15', to: '2026-02-10', bucket: 'month' }, 'sum')
  assert.deepEqual([monthly[0].from, monthly[0].to], ['2026-01-15', '2026-01-31'])
  assert.deepEqual([monthly[1].from, monthly[1].to], ['2026-02-01', '2026-02-10'])
})
