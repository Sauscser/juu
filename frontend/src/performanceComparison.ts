export type DateRange = { from: string; to: string }
export type ComparisonBucket = 'day' | 'week' | 'month' | 'quarter' | 'year'

export function previousPeriodRange(from: string, to: string): DateRange {
  const start = parseDate(from)
  const end = parseDate(to)
  if (start > end) throw new Error('The report start date must be before its end date.')
  const dayCount = Math.round((end.getTime() - start.getTime()) / 86400000) + 1
  return {
    from: formatDate(new Date(start.getTime() - dayCount * 86400000)),
    to: formatDate(new Date(start.getTime() - 86400000)),
  }
}

export function samePeriodLastYearRange(from: string, to: string): DateRange {
  const start = parseDate(from)
  const end = parseDate(to)
  if (start > end) throw new Error('The report start date must be before its end date.')
  return { from: shiftYear(start), to: shiftYear(end) }
}

export function compareValues(current: number | null, comparison: number | null): {
  difference?: number
  percentChange?: number
} {
  if (current === null || comparison === null) return {}
  const difference = current - comparison
  if (!Number.isFinite(difference)) return {}
  return {
    difference,
    ...(comparison === 0 || !Number.isFinite(difference / comparison * 100)
      ? {}
      : { percentChange: difference / comparison * 100 }),
  }
}

export function periodOffset(
  period: string,
  rangeStart: string,
  bucket: ComparisonBucket,
): number {
  return bucketIndex(period, bucket) - bucketIndex(rangeStart, bucket)
}

function bucketIndex(value: string, bucket: ComparisonBucket): number {
  if (bucket === 'year') return Number(value.slice(0, 4))
  if (bucket === 'quarter') {
    const match = /^(\d{4})-Q([1-4])$/.exec(value)
    if (match) return Number(match[1]) * 4 + Number(match[2]) - 1
    const date = parseDate(value.slice(0, 10))
    return date.getUTCFullYear() * 4 + Math.floor(date.getUTCMonth() / 3)
  }
  if (bucket === 'month') {
    const match = /^(\d{4})-(\d{2})/.exec(value)
    if (!match || Number(match[2]) < 1 || Number(match[2]) > 12) {
      throw new Error(`Invalid monthly reporting period: ${value}`)
    }
    return Number(match[1]) * 12 + Number(match[2]) - 1
  }
  const date = parseDate(value.slice(0, 10))
  const day = Math.floor(date.getTime() / 86400000)
  if (bucket === 'day') return day
  const monday = day - ((date.getUTCDay() + 6) % 7)
  return Math.floor(monday / 7)
}

function parseDate(value: string): Date {
  const date = new Date(`${value}T00:00:00.000Z`)
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new Error(`Invalid report date: ${value}`)
  }
  return date
}

function shiftYear(date: Date): string {
  const year = date.getUTCFullYear() - 1
  const month = date.getUTCMonth()
  const day = Math.min(date.getUTCDate(), new Date(Date.UTC(year, month + 1, 0)).getUTCDate())
  return formatDate(new Date(Date.UTC(year, month, day)))
}

function formatDate(date: Date): string {
  return date.toISOString().slice(0, 10)
}
