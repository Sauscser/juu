import { useEffect, useRef, useState } from 'react'
import { chartLinePath, chartPeriodKeys, groupAlignedChartPeriods, groupChartPeriods, type ChartPeriodGroup, type ChartRange } from './chartPresentation'
import { periodOffset } from './performanceComparison'

export type PerformanceReport = {
  metric: { name: string; unit: string; direction?: 'higher' | 'lower'; aggregation?: string }
  range?: ChartRange
  summary: { value: number | null; matchedEvents: number; calculatedEvents: number; excludedEvents: number }
  distribution?: {
    observationCount: number
    mean: number
    standardDeviation: number | null
    minimum: number
    firstQuartile: number
    median: number
    thirdQuartile: number
    maximum: number
    bins: Array<{ from: number; to: number; count: number }>
  }
  distributionUnavailableReason?: string
  timeSeries: Array<{ period: string; value: number; events: number }>
  products?: Array<{ productId: string; value: number; events: number }>
  organizationUnits?: Array<{ orgUnitId: string; value: number; events: number }>
  senderLocationCells?: Array<{ id: string; latitude: number; longitude: number; value: number; events: number }>
  suppressedSenderLocationCellCount?: number
  calculation?: {
    kind: 'metric-operation' | 'percentage-of-reference'
    zeroReferencePeriods?: number
    missingReferencePeriods?: number
    zeroReferenceTotal?: boolean
  }
}
type Product = { id: string; name: string }
export type TeamRow = { id: string; name: string; value: number; events: number }
export type TeamBreakdownData = { title: string; subtitle: string; rows: TeamRow[]; note?: string }
export type HistoricalComparison = {
  label: string
  value: number | null
  difference?: number
  percentChange?: number
  periods: Array<{ period: string; value: number; events: number }>
  range?: { from: string; to: string; bucket: 'day' | 'week' | 'month' | 'quarter' | 'year' }
}
export type PerformanceVisualization = 'auto' | 'cards' | 'line' | 'bars' | 'distribution'
export type ExactPeriodValue = {
  value: number | null
  matchedEvents: number
  calculatedEvents: number
  excludedEvents: number
}
export type ExactPeriodFetcher = (
  from: string,
  to: string,
  series: 'current' | 'comparison',
) => Promise<ExactPeriodValue>

const chartColors = ['#547b61', '#c1815c', '#647f9a', '#9a7aab', '#c4a24e', '#4d9993', '#b16e78', '#718b43', '#7883a9', '#b78a57']
const trendPlot = { left: 102, right: 970, top: 40, bottom: 452 }

// Charts only: the geographic map lives at the end of the workspace and drives these numbers.
export function PerformanceCharts({
  report,
  products,
  teams,
  visualization,
  comparison,
  gaussianOverlay,
  onGaussianOverlayChange,
  targetValue,
  targetLabel,
  targetUnavailableReason,
  onPeriodSelect,
}: {
  report: PerformanceReport
  products: Product[]
  teams?: TeamBreakdownData
  visualization: PerformanceVisualization
  comparison?: HistoricalComparison
  gaussianOverlay: boolean
  onGaussianOverlayChange: (enabled: boolean) => void
  targetValue?: number
  targetLabel?: string
  targetUnavailableReason?: string
  onPeriodSelect: ExactPeriodFetcher
}) {
  const actual = report.summary.value
  const periodCount = report.range ? countPeriods(report.range.from, report.range.to, report.range.bucket) : 1
  const rangeTarget = targetValue === undefined
    ? undefined
    : report.metric.aggregation === 'sum' || report.metric.aggregation === 'count'
      ? targetValue * periodCount
      : targetValue
  const variance = actual !== null && rangeTarget !== undefined ? actual - rangeTarget : undefined
  const attainment = actual !== null && rangeTarget !== undefined && rangeTarget !== 0
    ? actual / rangeTarget * 100
    : undefined
  const showProducts = (report.products ?? []).length > 1
  const showTargetComparison = !comparison || targetValue !== undefined || targetUnavailableReason !== undefined
  const showLine = visualization === 'auto' || visualization === 'line'
  const showBars = visualization === 'bars'

  return (
    <div className="performance-visualizations">
      <section className="performance-kpis" aria-label="Performance summary">
        <article className="performance-kpi">
          <span>ACTUAL</span>
          <strong>{formatValue(actual)} <small>{report.metric.unit}</small></strong>
          <small>{report.summary.calculatedEvents.toLocaleString()} calculated · {report.summary.matchedEvents.toLocaleString()} matched · {report.summary.excludedEvents.toLocaleString()} excluded</small>
        </article>
        {showTargetComparison && <>
          <article className="performance-kpi">
            <span>{targetLabel ?? 'TARGET'}</span>
            <strong>{rangeTarget === undefined ? '—' : <>{formatValue(rangeTarget)} <small>{report.metric.unit}</small></>}</strong>
            <small>{targetValue === undefined
              ? targetUnavailableReason ?? 'No matching target for this report range'
              : 'Configured target'}</small>
          </article>
          <article className="performance-kpi">
            <span>VARIANCE</span>
            <strong className={variance === undefined ? '' : favorableVariance(variance, report.metric.direction) ? 'variance-favorable' : 'variance-unfavorable'}>
              {variance === undefined ? '—' : `${variance > 0 ? '+' : ''}${formatValue(variance)}`}
              {variance !== undefined && <small> {report.metric.unit}</small>}
            </strong>
            <small>{attainment === undefined ? 'Target comparison unavailable' : `${formatValue(attainment)}% of target`}</small>
          </article>
        </>}
        {comparison && (
          <>
            <article className="performance-kpi">
              <span>COMPARISON · {comparison.label}</span>
              <strong>{formatValue(comparison.value)} <small>{report.metric.unit}</small></strong>
              <small>Value for the selected comparison range</small>
            </article>
            <article className="performance-kpi">
              <span>CHANGE VS COMPARISON</span>
              <strong className={comparison.difference === undefined ? '' : favorableVariance(comparison.difference, report.metric.direction) ? 'variance-favorable' : 'variance-unfavorable'}>
                {comparison.difference === undefined ? '—' : `${comparison.difference > 0 ? '+' : ''}${formatValue(comparison.difference)}`}
                {comparison.difference !== undefined && <small> {report.metric.unit}</small>}
              </strong>
              <small>{comparison.percentChange === undefined
                ? 'Percentage change unavailable'
                : `${comparison.percentChange > 0 ? '+' : ''}${formatValue(comparison.percentChange)}% vs comparison`}</small>
            </article>
          </>
        )}
      </section>

      {visualization === 'distribution'
        ? <DistributionChart report={report} gaussianOverlay={gaussianOverlay} onGaussianOverlayChange={onGaussianOverlayChange} />
        : visualization !== 'cards' && <>
        <div className="performance-chart-grid">
          {showLine
            ? <TrendChart report={report} targetValue={targetValue} comparison={comparison} onPeriodSelect={onPeriodSelect} />
            : showBars ? <PeriodBars report={report} comparison={comparison} onPeriodSelect={onPeriodSelect} /> : null}
          {teams ? <TeamBreakdown teams={teams} unit={report.metric.unit} /> : <ProductBreakdown report={report} products={products} />}
        </div>
      </>}
      {visualization === 'auto' && showProducts && (
        <div className="performance-chart-grid">
          {showProducts && <ProductShare report={report} products={products} />}
          {showProducts && teams && <ProductBreakdown report={report} products={products} />}
        </div>
      )}
    </div>
  )
}

function DistributionChart({ report, gaussianOverlay, onGaussianOverlayChange }: {
  report: PerformanceReport
  gaussianOverlay: boolean
  onGaussianOverlayChange: (enabled: boolean) => void
}) {
  const distribution = report.distribution
  const standardDeviation = distribution?.standardDeviation
  const canShowGaussian = Boolean(distribution &&
    distribution.observationCount >= 30 &&
    standardDeviation !== null && standardDeviation !== undefined && standardDeviation > 0 &&
    distribution.minimum < distribution.maximum)
  const min = distribution?.minimum ?? 0
  const max = distribution?.maximum ?? 1
  const range = max - min || 1
  const binWidth = distribution?.bins.length ? range / distribution.bins.length : 1
  const gaussianPoints = canShowGaussian && gaussianOverlay && distribution && standardDeviation
    ? Array.from({ length: 121 }, (_, index) => {
      const value = min + range * index / 120
      const z = (value - distribution.mean) / standardDeviation
      const expectedCount = distribution.observationCount * binWidth *
        Math.exp(-0.5 * z * z) / (standardDeviation * Math.sqrt(2 * Math.PI))
      return { value, count: expectedCount }
    })
    : []
  const maximumCount = Math.max(
    1,
    ...(distribution?.bins.map((bin) => bin.count) ?? []),
    ...gaussianPoints.map((point) => point.count),
  )
  const x = (value: number) => 102 + ((value - min) / range) * 868
  const y = (count: number) => 318 - (count / maximumCount) * 286
  const gaussianPath = gaussianPoints.map((point, index) =>
    `${index ? 'L' : 'M'}${x(point.value).toFixed(1)} ${y(point.count).toFixed(1)}`).join(' ')

  return (
    <section className="surface performance-chart-card performance-distribution-card">
      <div className="performance-chart-heading"><div>
        <h3>Observation distribution</h3>
        <p>Distribution of valid event-level metric values · {report.metric.unit}</p>
      </div></div>
      {!distribution
        ? <p className="form-hint">{report.distributionUnavailableReason ?? 'No valid event observations are available for this selection.'}</p>
        : <>
          <div className="distribution-statistics">
            <div><span>OBSERVATIONS</span><strong>{distribution.observationCount.toLocaleString()}</strong></div>
            <div><span>MEAN</span><strong>{formatValue(distribution.mean)} <small>{report.metric.unit}</small></strong></div>
            <div><span>MEDIAN</span><strong>{formatValue(distribution.median)} <small>{report.metric.unit}</small></strong></div>
            <div><span>SAMPLE SD</span><strong>{formatValue(distribution.standardDeviation)} <small>{report.metric.unit}</small></strong></div>
            <div><span>INTERQUARTILE RANGE</span><strong>{formatValue(distribution.firstQuartile)}–{formatValue(distribution.thirdQuartile)} <small>{report.metric.unit}</small></strong></div>
          </div>
          <svg className="performance-distribution-chart" viewBox="0 0 1000 410" role="img" aria-label={`${report.metric.name} observation distribution histogram`}>
            {Array.from({ length: 7 }, (_, tick) => {
              const count = maximumCount * tick / 6
              const tickY = y(count)
              return <g key={tick}><line x1="102" x2="970" y1={tickY} y2={tickY} className={tick % 2 === 0 ? 'chart-gridline' : 'chart-gridline minor'} /><text x="92" y={tickY + 4} textAnchor="end" className="chart-axis-label">{formatValue(count)}</text></g>
            })}
            {Array.from({ length: 13 }, (_, tick) => {
              const value = min + range * tick / 12
              const tickX = x(value)
              return <line key={tick} x1={tickX} x2={tickX} y1="32" y2="318" className={tick % 2 === 0 ? 'chart-gridline' : 'chart-gridline minor'} />
            })}
            {distribution.bins.map((bin, index) => {
              const start = x(bin.from)
              const end = x(bin.to)
              const width = distribution.bins.length === 1 ? 868 : Math.max(1, end - start - 2)
              return <rect
                key={index}
                x={distribution.bins.length === 1 ? 102 : start + 1}
                y={y(bin.count)}
                width={width}
                height={318 - y(bin.count)}
                className="distribution-histogram-bar"
              ><title>{`${formatValue(bin.from)} to ${formatValue(bin.to)} ${report.metric.unit}: ${bin.count} observations`}</title></rect>
            })}
            {gaussianPath && <path d={gaussianPath} className="distribution-gaussian-line" />}
            <line x1="102" x2="970" y1="318" y2="318" className="chart-axis-line" />
            <line x1="102" x2="102" y1="32" y2="318" className="chart-axis-line" />
            {Array.from({ length: 7 }, (_, tick) => {
              const value = min + range * tick / 6
              return <text key={tick} x={x(value)} y="344" textAnchor={tick === 0 ? 'start' : tick === 6 ? 'end' : 'middle'} className="chart-axis-label">{formatValue(value)}</text>
            })}
            <text x="536" y="390" textAnchor="middle" className="chart-axis-title">Event-level value ({report.metric.unit})</text>
            <text x="27" y="180" textAnchor="middle" transform="rotate(-90 27 180)" className="chart-axis-title">Observations</text>
          </svg>
          {canShowGaussian
            ? <label className="distribution-overlay-toggle"><input type="checkbox" checked={gaussianOverlay} onChange={(event) => onGaussianOverlayChange(event.target.checked)} /> Show Gaussian reference curve</label>
            : <p className="form-hint">A Gaussian reference curve needs at least 30 observations with non-zero variation. The curve is a comparison aid; normality is not tested.</p>}
          {gaussianOverlay && canShowGaussian && <p className="performance-chart-legend"><span><i className="distribution-legend-bars" /> Observations</span><span><i className="distribution-legend-gaussian" /> Gaussian reference · normality not tested</span></p>}
        </>}
    </section>
  )
}

function PeriodBars({ report, comparison, onPeriodSelect }: {
  report: PerformanceReport
  comparison?: HistoricalComparison
  onPeriodSelect: ExactPeriodFetcher
}) {
  const alignedComparison = comparison ? alignComparisonPeriods(report, comparison) : []
  const canComparePeriods = alignedComparison.some(Boolean)
  const range = chartRangeForReport(report)
  const currentGroups = groupChartPeriods(report.timeSeries, range, report.metric.aggregation)
  const comparisonGroups = comparison?.range
    ? groupAlignedChartPeriods(alignedComparison, comparison.range, report.metric.aggregation)
    : []
  const selection = useExactPeriodSelection(onPeriodSelect)
  useEffect(() => selection.reset(), [report])
  const isGrouped = chartPeriodKeys(range).length > currentGroups.length
  const rows = currentGroups.flatMap((period, index) => {
    const comparisonPoint = comparisonGroups[index]
    return [
      ...(period.value === null ? [] : [{
        id: `current-${period.period}-${index}`,
        name: canComparePeriods ? `${formatGroupLabel(period)} · current` : formatGroupLabel(period),
        value: period.value,
        period,
        series: 'current' as const,
      }]),
      ...(comparisonPoint && comparisonPoint.value !== null ? [{
        id: `comparison-${comparisonPoint.period}-${index}`,
        name: `${formatGroupLabel(comparisonPoint)} · comparison`,
        value: comparisonPoint.value,
        comparison: true,
        period: comparisonPoint,
        series: 'comparison' as const,
      }] : []),
    ]
  })
  return (
    <section className="surface performance-chart-card">
      <div className="performance-chart-heading"><div><h3>Results by period</h3><p>{canComparePeriods
        ? `${currentGroups.length} periods · paired by interval with ${comparison?.label}`
        : isGrouped ? `Grouped into ${currentGroups.length} periods` : 'Actual results by reporting period'} · ${report.metric.unit}. Select a bar for the exact value.</p></div></div>
      <BarList
        rows={rows}
        emptyMessage="No calculated results to chart for this selection."
        onSelect={(row) => { void selection.select(row.period, row.series) }}
        loadingId={selection.loadingId}
      />
      <ExactPeriodValuePanel selection={selection.value} unit={report.metric.unit} />
      {canComparePeriods && <div className="performance-chart-legend"><span><i className="chart-legend-actual" /> Current period</span><span><i className="chart-legend-comparison" /> Comparison period</span></div>}
      {comparison && !canComparePeriods && <p className="form-hint">Period bars show the current range; the comparison is summarized above because its reporting periods do not align.</p>}
    </section>
  )
}

function countPeriods(
  from: string,
  to: string,
  bucket: 'day' | 'week' | 'month' | 'quarter' | 'year',
): number {
  const start = new Date(`${from}T00:00:00.000Z`)
  const end = new Date(`${to}T00:00:00.000Z`)
  const index = (date: Date) => {
    const year = date.getUTCFullYear()
    const month = date.getUTCMonth()
    if (bucket === 'year') return year
    if (bucket === 'quarter') return year * 4 + Math.floor(month / 3)
    if (bucket === 'month') return year * 12 + month
    const day = Math.floor(date.getTime() / 86400000)
    if (bucket === 'day') return day
    const monday = day - ((date.getUTCDay() + 6) % 7)
    return Math.floor(monday / 7)
  }
  return from <= to ? index(end) - index(start) + 1 : 0
}

function chartRangeForReport(report: PerformanceReport): ChartRange {
  if (report.range) return report.range
  const firstPeriod = report.timeSeries[0]?.period ?? ''
  const lastPeriod = report.timeSeries[report.timeSeries.length - 1]?.period ?? firstPeriod
  const bucket = /^\d{4}$/.test(firstPeriod)
    ? 'year'
    : /^\d{4}-Q[1-4]$/.test(firstPeriod)
      ? 'quarter'
      : /^\d{4}-\d{2}$/.test(firstPeriod)
        ? 'month'
        : 'day'
  return {
    from: firstPeriod,
    to: lastPeriod,
    bucket,
  }
}

type PeriodSelection = {
  key: string
  label: string
  series: 'current' | 'comparison'
  status: 'loading' | 'loaded' | 'error'
  value?: ExactPeriodValue
  error?: string
}

function useExactPeriodSelection(fetcher: ExactPeriodFetcher) {
  const requestId = useRef(0)
  const [value, setValue] = useState<PeriodSelection>()
  async function select(period: ChartPeriodGroup, series: 'current' | 'comparison') {
    const request = ++requestId.current
    const key = `${series}:${period.from}:${period.to}`
    setValue({ key, label: formatGroupLabel(period), series, status: 'loading' })
    try {
      const result = await fetcher(period.from, period.to, series)
      if (request === requestId.current) setValue({ key, label: formatGroupLabel(period), series, status: 'loaded', value: result })
    } catch (reason) {
      if (request === requestId.current) {
        setValue({
          key,
          label: formatGroupLabel(period),
          series,
          status: 'error',
          error: reason instanceof Error ? reason.message : 'Could not load the exact value for this period.',
        })
      }
    }
  }
  return {
    value,
    loadingId: value?.status === 'loading' ? value.key : undefined,
    select,
    reset: () => {
      requestId.current += 1
      setValue(undefined)
    },
  }
}

function ExactPeriodValuePanel({ selection, unit }: { selection?: PeriodSelection; unit: string }) {
  if (!selection) return null
  const label = `${selection.label} · ${selection.series === 'current' ? 'current' : 'comparison'}`
  return (
    <div className="performance-period-detail" aria-live="polite">
      <span>{label}</span>
      {selection.status === 'loading'
        ? <p role="status"><i className="spinner" /> Loading exact value…</p>
        : selection.status === 'error'
          ? <p role="alert">{selection.error}</p>
          : <p role="status">
            Exact value: <strong>{formatValue(selection.value?.value)} {unit}</strong>
            {' · '}{selection.value?.calculatedEvents.toLocaleString()} calculated
            {' · '}{selection.value?.matchedEvents.toLocaleString()} matched
            {selection.value?.excludedEvents ? ` · ${selection.value.excludedEvents.toLocaleString()} excluded` : ''}
          </p>}
    </div>
  )
}

function TrendChart({ report, targetValue, comparison, onPeriodSelect }: {
  report: PerformanceReport
  targetValue?: number
  comparison?: HistoricalComparison
  onPeriodSelect: ExactPeriodFetcher
}) {
  const [expanded, setExpanded] = useState(false)
  const expandButtonRef = useRef<HTMLButtonElement>(null)
  const closeButtonRef = useRef<HTMLButtonElement>(null)
  const range = chartRangeForReport(report)
  const periods = groupChartPeriods(report.timeSeries, range, report.metric.aggregation)
  const isGrouped = chartPeriodKeys(range).length > periods.length
  const alignedComparison = comparison ? alignComparisonPeriods(report, comparison) : []
  const comparisonPeriods = comparison?.range
    ? groupAlignedChartPeriods(alignedComparison, comparison.range, report.metric.aggregation)
    : []
  const canComparePeriods = comparisonPeriods.some(Boolean)
  const selection = useExactPeriodSelection(onPeriodSelect)
  useEffect(() => selection.reset(), [report])
  const values = [
    ...periods.flatMap((item) => item.value === null ? [] : [item.value]),
    ...comparisonPeriods.flatMap((item) => item && item.value !== null ? [item.value] : []),
  ]
  const min = Math.min(...values, ...(targetValue === undefined ? [] : [targetValue]))
  const max = Math.max(...values, ...(targetValue === undefined ? [] : [targetValue]))
  const span = max - min || Math.abs(max) || 1
  const lowerBound = min - span * 0.1
  const chartSpan = span * 1.2
  const y = (value: number) => trendPlot.bottom - ((value - lowerBound) / chartSpan) * (trendPlot.bottom - trendPlot.top)
  const x = (index: number) => periods.length < 2
    ? trendPlot.left
    : trendPlot.left + index * ((trendPlot.right - trendPlot.left) / (periods.length - 1))
  const xTicks = periods.map((_, index) => index)
  const line = chartLinePath(periods, x, y)
  const comparisonLine = canComparePeriods
    ? chartLinePath(comparisonPeriods.map((point) => ({ value: point?.value ?? null })), x, y)
    : undefined

  useEffect(() => {
    if (!expanded) return
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    closeButtonRef.current?.focus()
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setExpanded(false)
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => {
      document.body.style.overflow = previousOverflow
      window.removeEventListener('keydown', closeOnEscape)
      expandButtonRef.current?.focus()
    }
  }, [expanded])

  function renderTrendSvg(isExpanded: boolean) {
    const yTickCount = isExpanded ? 10 : 6
    return (
      <svg className="performance-trend-chart" viewBox="0 0 1000 590" role="group" aria-label={`${report.metric.name} trend chart`}>
        {Array.from({ length: yTickCount + 1 }, (_, tick) => {
          const value = lowerBound + chartSpan * tick / yTickCount
          const tickY = y(value)
          return <g key={tick}>
            <line x1={trendPlot.left} x2={trendPlot.right} y1={tickY} y2={tickY} className={tick % 2 === 0 ? 'chart-gridline' : 'chart-gridline minor'} />
            <text x={trendPlot.left - 12} y={tickY + 5} textAnchor="end" className="chart-axis-label">{formatValue(value)}</text>
          </g>
        })}
        {xTicks.map((index, tick) => {
          const tickX = x(index)
          const point = periods[index]
          const label = formatGroupAxisLabel(point)
          const isLoading = selection.loadingId === `current:${point.from}:${point.to}`
          const labelY = trendPlot.bottom + 27
          const rotateLabel = periods.length > 12
          const hitWidth = Math.min(42, Math.max(
            28,
            (trendPlot.right - trendPlot.left) / Math.max(periods.length - 1, 1),
          ))
          return <g key={index}>
            <line x1={tickX} x2={tickX} y1={trendPlot.top} y2={trendPlot.bottom} className={tick % 2 === 0 ? 'chart-gridline' : 'chart-gridline minor'} />
            {point.value !== null
              ? <g
                className="chart-axis-period-control"
                role="button"
                tabIndex={0}
                aria-label={`Load exact value for ${formatGroupLabel(point)}`}
                aria-busy={isLoading}
                onClick={() => { void selection.select(point, 'current') }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    void selection.select(point, 'current')
                  }
                }}
              >
                <rect
                  x={tickX - hitWidth / 2}
                  y={trendPlot.bottom + 5}
                  width={hitWidth}
                  height="62"
                  className="chart-axis-period-hitarea"
                />
                <g transform={rotateLabel ? `rotate(-45 ${tickX} ${labelY})` : undefined}>
                  {isLoading
                    ? <circle cx={tickX} cy={labelY - 5} r="6" className="chart-date-loading-indicator" />
                    : <text
                      x={tickX}
                      y={labelY}
                      textAnchor={rotateLabel ? 'end' : tick === 0 ? 'start' : tick === xTicks.length - 1 ? 'end' : 'middle'}
                      className="chart-axis-label chart-axis-period-label"
                    >{label}</text>}
                </g>
                <title>{`Load exact value for ${formatGroupLabel(point)}`}</title>
              </g>
              : <text x={tickX} y={labelY} textAnchor="middle" className="chart-axis-label chart-axis-period-label">
                <title>{formatGroupLabel(point)}</title>
                {label}
              </text>}
          </g>
        })}
        <line x1={trendPlot.left} x2={trendPlot.right} y1={trendPlot.bottom} y2={trendPlot.bottom} className="chart-axis-line" />
        <line x1={trendPlot.left} x2={trendPlot.left} y1={trendPlot.top} y2={trendPlot.bottom} className="chart-axis-line" />
        {targetValue !== undefined && <><line x1={trendPlot.left} x2={trendPlot.right} y1={y(targetValue)} y2={y(targetValue)} className="chart-target-line" /><text x={trendPlot.right - 4} y={y(targetValue) - 8} textAnchor="end" className="chart-target-label">Target {formatValue(targetValue)}</text></>}
        {canComparePeriods && <path d={comparisonLine} className="chart-comparison-line" />}
        <path d={line} className="chart-actual-line" />
        {periods.map((point, index) => (
          <g key={`${point.period}-${index}`}>
            {canComparePeriods && comparisonPeriods[index] && comparisonPeriods[index].value !== null &&
              <circle cx={x(index)} cy={y(comparisonPeriods[index]!.value)} r={isExpanded ? 5 : 3} className="chart-comparison-point">
                <title>{`${formatGroupLabel(comparisonPeriods[index]!)}: ${formatValue(comparisonPeriods[index]!.value)} ${report.metric.unit} (${comparisonPeriods[index]!.events} events)`}</title>
              </circle>}
            {point.value !== null && <circle cx={x(index)} cy={y(point.value)} r={isExpanded ? 6 : 4} className="chart-actual-point">
                <title>{`${formatGroupLabel(point)}: ${formatValue(point.value)} ${report.metric.unit} (${point.events} events)`}</title>
              </circle>}
          </g>
        ))}
        <text x={(trendPlot.left + trendPlot.right) / 2} y="558" textAnchor="middle" className="chart-axis-title">Reporting period ({report.range?.bucket ?? 'period'})</text>
        <text x="25" y={(trendPlot.top + trendPlot.bottom) / 2} textAnchor="middle" transform={`rotate(-90 25 ${(trendPlot.top + trendPlot.bottom) / 2})`} className="chart-axis-title">Value ({report.metric.unit})</text>
      </svg>
    )
  }

  return (
    <section className="surface performance-chart-card">
      <div className="performance-chart-heading"><div><h3>Performance trend</h3><p>{canComparePeriods
        ? `Actual and comparison aligned by reporting interval · ${comparison?.label}`
        : comparison ? 'Current results; comparison is summarized above because its reporting periods do not align.' : 'Actual results over the selected reporting periods'}{isGrouped
          ? ` · Grouped into ${periods.length} points`
          : ''} · Select a date label for the exact value.</p></div>
        {report.timeSeries.length > 0 && <button ref={expandButtonRef} type="button" className="secondary-button performance-chart-expand" onClick={() => setExpanded(true)}>Expand chart</button>}
      </div>
      {!report.timeSeries.length
        ? <p className="form-hint">No calculated results to chart for this selection.</p>
        : renderTrendSvg(false)}
      <ExactPeriodValuePanel selection={selection.value} unit={report.metric.unit} />
      {canComparePeriods && <div className="performance-chart-legend"><span><i className="chart-legend-actual" /> Current period</span><span><i className="chart-legend-comparison" /> Comparison period</span></div>}
      {expanded && <div className="performance-chart-backdrop" onMouseDown={(event) => {
        if (event.target === event.currentTarget) setExpanded(false)
      }}>
        <section className="performance-chart-dialog" role="dialog" aria-modal="true" aria-label={`${report.metric.name} trend chart expanded view`}>
          <div className="performance-chart-dialog-heading">
            <div><h2>Performance trend</h2><p>{report.metric.name} · {report.metric.unit}</p></div>
            <button ref={closeButtonRef} type="button" className="secondary-button" onClick={() => setExpanded(false)}>Close chart</button>
          </div>
          {renderTrendSvg(true)}
          <ExactPeriodValuePanel selection={selection.value} unit={report.metric.unit} />
          {canComparePeriods && <div className="performance-chart-legend"><span><i className="chart-legend-actual" /> Current period</span><span><i className="chart-legend-comparison" /> Comparison period</span></div>}
        </section>
      </div>}
    </section>
  )
}

function formatPeriodAxisLabel(period: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(period)) return period.slice(5).replace('-', '/')
  if (/^\d{4}-\d{2}$/.test(period)) return period.slice(2).replace('-', '/')
  return period
}

function formatGroupAxisLabel(period: ChartPeriodGroup): string {
  const startPeriod = period.period.split('–')[0]
  return formatPeriodAxisLabel(startPeriod)
}

function alignComparisonPeriods(
  report: PerformanceReport,
  comparison: HistoricalComparison,
): Array<{ period: string; value: number; events: number } | undefined> {
  const reportRange = report.range
  const comparisonRange = comparison.range
  if (!reportRange || !comparisonRange || reportRange.bucket !== comparisonRange.bucket) return []
  const bucket = reportRange.bucket
  const comparisonByOffset = new Map(comparison.periods.map((point) => [
    periodOffset(point.period, comparisonRange.from, bucket),
    point,
  ]))
  return chartPeriodKeys(reportRange).map((period) =>
    comparisonByOffset.get(periodOffset(period, reportRange.from, bucket)))
}

function BarList({ rows, emptyMessage, onSelect, loadingId }: {
  rows: Array<{
    id: string
    name: string
    value: number
    comparison?: boolean
    period?: ChartPeriodGroup
    series?: 'current' | 'comparison'
  }>
  emptyMessage: string
  onSelect?: (row: { id: string; name: string; value: number; comparison?: boolean; period: ChartPeriodGroup; series: 'current' | 'comparison' }) => void
  loadingId?: string
}) {
  const maximum = Math.max(1, ...rows.map((row) => Math.abs(row.value)))
  if (!rows.length) return <p className="form-hint">{emptyMessage}</p>
  return (
    <div className="performance-bar-list">{rows.map((row) => {
      const period = row.period
      const series = row.series
      const contents = <>
        <span title={row.name}>{row.name}</span>
        <div className="performance-bar-track"><i className={`${row.value < 0 ? 'negative' : ''}${row.comparison ? ' comparison' : ''}`} style={{ width: `${Math.abs(row.value) / maximum * 100}%` }} /></div>
        <strong>{formatValue(row.value)}{loadingId === `${row.series}:${row.period?.from}:${row.period?.to}` && <i className="spinner" />}</strong>
      </>
      return onSelect && period && series
        ? <button
          type="button"
          className="performance-bar-row performance-bar-row-button"
          key={row.id}
          aria-label={`Load exact value for ${row.name}`}
          onClick={() => onSelect({ ...row, period, series })}
        >{contents}</button>
        : <div className="performance-bar-row" key={row.id}>{contents}</div>
    })}</div>
  )
}

function formatGroupLabel(period: Pick<ChartPeriodGroup, 'period'>): string {
  return period.period.includes('–')
    ? period.period.split('–').map(formatPeriodAxisLabel).join('–')
    : formatPeriodAxisLabel(period.period)
}

function TeamBreakdown({ teams, unit }: { teams: TeamBreakdownData; unit: string }) {
  return (
    <section className="surface performance-chart-card">
      <div className="performance-chart-heading"><div><h3>{teams.title}</h3><p>{teams.subtitle} · {unit}</p></div></div>
      <BarList rows={teams.rows.slice(0, 12)} emptyMessage="No teams below this scope have the selected product assigned." />
      {teams.note && <p className="form-hint">{teams.note}</p>}
    </section>
  )
}

function ProductBreakdown({ report, products }: { report: PerformanceReport; products: Product[] }) {
  const names = new Map(products.map((product) => [product.id, product.name]))
  const rows = [...(report.products ?? [])]
    .sort((left, right) => Math.abs(right.value) - Math.abs(left.value))
    .slice(0, 10)
    .map((row) => ({ id: row.productId, name: names.get(row.productId) ?? 'Product', value: row.value }))

  return (
    <section className="surface performance-chart-card">
      <div className="performance-chart-heading"><div><h3>Product comparison</h3><p>Ranked by metric value · top 10</p></div></div>
      <BarList rows={rows} emptyMessage="No product-level values for this selection." />
    </section>
  )
}

function ProductShare({ report, products }: { report: PerformanceReport; products: Product[] }) {
  const names = new Map(products.map((product) => [product.id, product.name]))
  const rows = (report.products ?? []).filter((row) => row.value > 0)
  const total = rows.reduce((sum, row) => sum + row.value, 0)
  let angle = -90
  const slices = rows.map((row, index) => {
    const start = angle
    angle += total ? row.value / total * 360 : 0
    return { ...row, start, end: angle, color: chartColors[index % chartColors.length] }
  })
  const canShowShare = (report.metric.aggregation === 'sum' || report.metric.aggregation === 'count') &&
    rows.length > 0 && rows.length === (report.products ?? []).length && total > 0

  return (
    <section className="surface performance-chart-card performance-share-card">
      <div className="performance-chart-heading"><div><h3>Product mix</h3><p>Share of positive product values</p></div></div>
      {!canShowShare
        ? <p className="form-hint">A share chart is only meaningful when all product values are non-negative totals. Use the comparison bars for averages, extremes or negative values.</p>
        : (
          <div className="performance-share-content">
            <svg viewBox="0 0 180 180" role="img" aria-label="Product contribution share chart">
              {slices.map((slice) => <path key={slice.productId} d={donutSlice(90, 90, 72, 43, slice.start, slice.end)} fill={slice.color}><title>{`${names.get(slice.productId) ?? 'Product'}: ${formatValue(slice.value / total * 100)}%`}</title></path>)}
              <text x="90" y="86" textAnchor="middle" className="donut-total-label">TOTAL</text>
              <text x="90" y="105" textAnchor="middle" className="donut-total-value">{formatValue(total)}</text>
            </svg>
            <div className="performance-share-legend">{slices.slice(0, 10).map((slice) => (
              <div key={slice.productId}><i style={{ background: slice.color }} /><span>{names.get(slice.productId) ?? 'Product'}</span><strong>{formatValue(slice.value / total * 100)}%</strong></div>
            ))}</div>
          </div>
        )}
    </section>
  )
}

function donutSlice(cx: number, cy: number, outer: number, inner: number, start: number, end: number): string {
  if (end - start >= 359.99) {
    return `M ${cx} ${cy - outer} A ${outer} ${outer} 0 1 1 ${cx} ${cy + outer} A ${outer} ${outer} 0 1 1 ${cx} ${cy - outer} M ${cx} ${cy - inner} A ${inner} ${inner} 0 1 0 ${cx} ${cy + inner} A ${inner} ${inner} 0 1 0 ${cx} ${cy - inner}`
  }
  const point = (radius: number, degrees: number) => {
    const radians = degrees * Math.PI / 180
    return [cx + Math.cos(radians) * radius, cy + Math.sin(radians) * radius]
  }
  const [x1, y1] = point(outer, start)
  const [x2, y2] = point(outer, end)
  const [x3, y3] = point(inner, end)
  const [x4, y4] = point(inner, start)
  const largeArc = end - start > 180 ? 1 : 0
  return `M ${x1} ${y1} A ${outer} ${outer} 0 ${largeArc} 1 ${x2} ${y2} L ${x3} ${y3} A ${inner} ${inner} 0 ${largeArc} 0 ${x4} ${y4} Z`
}

function favorableVariance(variance: number, direction?: 'higher' | 'lower'): boolean {
  return direction === 'lower' ? variance <= 0 : variance >= 0
}

export function formatValue(value: number | null | undefined): string {
  if (value === null || value === undefined) return '—'
  return new Intl.NumberFormat('en', { maximumFractionDigits: 2 }).format(value)
}
