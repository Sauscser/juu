export type ChartBucket = 'day' | 'week' | 'month' | 'quarter' | 'year'
export type ChartRange = { from: string; to: string; bucket: ChartBucket }
export type ChartTimePoint = { period: string; value: number; events: number }
export type ChartPeriodGroup = {
  period: string
  from: string
  to: string
  value: number | null
  events: number
  startIndex: number
  endIndex: number
}

export function partitionChartPoints(length: number, maximumPoints = 30): Array<{ startIndex: number; endIndex: number }> {
  if (length <= 0) return []
  const groupCount = Math.min(length, maximumPoints)
  return Array.from({ length: groupCount }, (_, index) => ({
    startIndex: Math.floor(index * length / groupCount),
    endIndex: Math.floor((index + 1) * length / groupCount),
  }))
}

export function chartLinePath(
  points: Array<{ value: number | null }>,
  x: (index: number) => number,
  y: (value: number) => number,
): string {
  let hasPoint = false
  return points.map((point, index) => {
    if (point.value === null) return ''
    const command = hasPoint ? 'L' : 'M'
    hasPoint = true
    return `${command}${x(index).toFixed(1)} ${y(point.value).toFixed(1)}`
  }).filter(Boolean).join(' ')
}

export function groupChartPeriods(
  periods: ChartTimePoint[],
  range: ChartRange,
  aggregation?: string,
): ChartPeriodGroup[] {
  if (!periods.length) return []
  const keys = chartPeriodKeys(range)
  const pointsByPeriod = new Map(periods.map((point) => [point.period, point]))
  return partitionChartPoints(keys.length).map(({ startIndex, endIndex }) => {
    const groupKeys = keys.slice(startIndex, endIndex)
    const points = groupKeys.flatMap((period) => {
      const point = pointsByPeriod.get(period)
      return point ? [point] : []
    })
    return {
      period: formatPeriodGroup(groupKeys),
      ...groupInterval(groupKeys, range),
      value: points.length ? aggregateGroup(points, aggregation) : null,
      events: points.reduce((total, point) => total + point.events, 0),
      startIndex,
      endIndex,
    }
  })
}

export function groupAlignedChartPeriods(
  periods: Array<ChartTimePoint | undefined>,
  range: ChartRange,
  aggregation?: string,
): Array<ChartPeriodGroup | undefined> {
  if (!periods.length) return []
  const keys = chartPeriodKeys(range)
  return partitionChartPoints(periods.length).map(({ startIndex, endIndex }) => {
    const groupKeys = keys.slice(startIndex, endIndex)
    if (!groupKeys.length) return undefined
    const points = periods.slice(startIndex, endIndex).filter((point): point is ChartTimePoint => point !== undefined)
    if (!points.length) return undefined
    return {
      period: formatPeriodGroup(groupKeys),
      ...groupInterval(groupKeys, range),
      value: aggregateGroup(points, aggregation),
      events: points.reduce((total, point) => total + point.events, 0),
      startIndex,
      endIndex,
    }
  })
}

export function chartPeriodKeys(range: ChartRange): string[] {
  const keys: string[] = []
  let period = periodKeyForDate(range.from, range.bucket)
  while (periodInterval(period, range.bucket).from <= range.to) {
    keys.push(period)
    period = nextPeriod(period, range.bucket)
  }
  return keys
}

function aggregateGroup(points: ChartTimePoint[], aggregation?: string): number {
  let value: number
  if (aggregation === 'min') value = Math.min(...points.map((point) => point.value))
  else if (aggregation === 'max') value = Math.max(...points.map((point) => point.value))
  else if (aggregation === 'sum' || aggregation === 'count') {
    value = points.reduce((total, point) => total + point.value, 0)
  } else {
    const eventCount = points.reduce((total, point) => total + point.events, 0)
    const weightedTotal = points.reduce((total, point) => total + point.value * point.events, 0)
    value = eventCount ? weightedTotal / eventCount : 0
  }
  if (!Number.isFinite(value)) throw new Error('Chart period aggregation exceeded the finite numeric range.')
  return value
}

function formatPeriodGroup(periods: string[]): string {
  return periods.length === 1 ? periods[0] : `${periods[0]}–${periods[periods.length - 1]}`
}

function groupInterval(periods: string[], range: ChartRange): { from: string; to: string } {
  const first = periodInterval(periods[0], range.bucket)
  const last = periodInterval(periods[periods.length - 1], range.bucket)
  return {
    from: first.from < range.from ? range.from : first.from,
    to: last.to > range.to ? range.to : last.to,
  }
}

function periodKeyForDate(value: string, bucket: ChartBucket): string {
  const date = new Date(`${value}T00:00:00.000Z`)
  if (!Number.isFinite(date.getTime())) throw new Error(`Invalid chart date: ${value}`)
  const year = date.getUTCFullYear()
  const month = date.getUTCMonth()
  if (bucket === 'year') return `${year}`
  if (bucket === 'quarter') return `${year}-Q${Math.floor(month / 3) + 1}`
  if (bucket === 'month') return `${year}-${String(month + 1).padStart(2, '0')}`
  if (bucket === 'week') {
    const day = date.getUTCDay() || 7
    date.setUTCDate(date.getUTCDate() - day + 1)
  }
  return date.toISOString().slice(0, 10)
}

function nextPeriod(period: string, bucket: ChartBucket): string {
  const start = new Date(`${periodInterval(period, bucket).from}T00:00:00.000Z`)
  if (bucket === 'day') start.setUTCDate(start.getUTCDate() + 1)
  else if (bucket === 'week') start.setUTCDate(start.getUTCDate() + 7)
  else if (bucket === 'month') start.setUTCMonth(start.getUTCMonth() + 1)
  else if (bucket === 'quarter') start.setUTCMonth(start.getUTCMonth() + 3)
  else start.setUTCFullYear(start.getUTCFullYear() + 1)
  return periodKeyForDate(start.toISOString().slice(0, 10), bucket)
}

function periodInterval(period: string, bucket: ChartBucket): { from: string; to: string } {
  if (bucket === 'year' && /^\d{4}$/.test(period)) {
    return { from: `${period}-01-01`, to: `${period}-12-31` }
  }
  if (bucket === 'quarter') {
    const quarter = /^(\d{4})-Q([1-4])$/.exec(period)
    if (quarter) {
      const month = (Number(quarter[2]) - 1) * 3
      return {
        from: dateString(Date.UTC(Number(quarter[1]), month, 1)),
        to: dateString(Date.UTC(Number(quarter[1]), month + 3, 0)),
      }
    }
  }
  if (bucket === 'month') {
    const month = /^(\d{4})-(\d{2})$/.exec(period)
    if (month) {
      const year = Number(month[1])
      const monthIndex = Number(month[2]) - 1
      return {
        from: dateString(Date.UTC(year, monthIndex, 1)),
        to: dateString(Date.UTC(year, monthIndex + 1, 0)),
      }
    }
  }
  const start = new Date(`${period}T00:00:00.000Z`)
  if (!Number.isFinite(start.getTime())) throw new Error(`Invalid chart period: ${period}`)
  const duration = bucket === 'week' ? 6 : 0
  const end = new Date(start)
  end.setUTCDate(end.getUTCDate() + duration)
  return { from: start.toISOString().slice(0, 10), to: end.toISOString().slice(0, 10) }
}

function dateString(timestamp: number): string {
  return new Date(timestamp).toISOString().slice(0, 10)
}
