import { Fragment, useEffect, useRef, useState, type FormEvent } from 'react'
import { apiRequest } from './api'
import { applyCombinedOperation, combineReportGroups, type CombinedOperator, type CombinedResult } from './combinedAnalysis'
import { chartLinePath, chartPeriodKeys, groupChartPeriods, type ChartPeriodGroup, type ChartRange } from './chartPresentation'
import type { GeoBoundaryGeometry, GeoBoundarySelection } from './GeoBoundaryPicker'
import { createCombinedPerformancePdf, downloadPdf, sharePdf } from './performancePdf'

type Metric = {
  id: string
  name: string
  unit: string
  active: boolean
  calculation?: unknown
}
type Product = { id: string; name: string; active: boolean }
type Target = {
  id: string
  metricId: string
  productId?: string
  orgUnitId?: string
  period?: 'day' | 'week' | 'month' | 'quarter' | 'year'
  startDate: string
  endDate: string
  targetValue: number
  targetMode?: 'fixed' | 'percentage'
  active: boolean
}
type OrganizationUnit = { id: string; name: string; jurisdiction?: GeoBoundarySelection; active: boolean }
type Report = {
  metric: { unit: string }
  summary: { value: number | null }
  timeSeries: Array<{ period: string; value: number }>
}
type Part = { metricId: string; productId: string; targetId: string }
type Operator = CombinedOperator

const newPart = (): Part => ({ metricId: '', productId: '', targetId: '' })
const maxSelectionsPerGroup = 20

function partTargets(
  targets: Target[],
  part: Part,
  from: string,
  to: string,
  orgUnitId: string,
): Target[] {
  if (!orgUnitId) return []
  return targets.filter((target) =>
    target.active &&
    target.targetMode !== 'percentage' &&
    target.metricId === part.metricId &&
    target.productId === part.productId &&
    target.orgUnitId === orgUnitId &&
    target.startDate === from &&
    target.endDate === to,
  )
}

export function CombinedProductAnalysis({
  apiUrl,
  endpoint,
  metrics,
  products,
  targets,
  organizationUnits,
  fixedOrgUnitId,
  fixedOrgUnitName,
  selectedOrgUnitId,
  onOrgUnitChange,
  locationGeometry,
  geographySelection,
  geographyFilterValid = true,
}: {
  apiUrl: string
  endpoint: '/v1/admin/performance/combined' | '/v1/leader/performance/combined'
  metrics: Metric[]
  products: Product[]
  targets: Target[]
  organizationUnits?: OrganizationUnit[]
  fixedOrgUnitId?: string
  fixedOrgUnitName?: string
  selectedOrgUnitId?: string
  onOrgUnitChange?: (orgUnitId: string) => void
  locationGeometry?: GeoBoundaryGeometry
  geographySelection?: GeoBoundarySelection
  geographyFilterValid?: boolean
}) {
  const eventMetrics = metrics.filter((metric) => metric.active && !metric.calculation)
  const activeProducts = products.filter((product) => product.active)
  const defaultMetricId = eventMetrics[0]?.id ?? ''
  const defaultProductId = activeProducts[0]?.id ?? ''
  const [localOrgUnitId, setLocalOrgUnitId] = useState(fixedOrgUnitId ?? '')
  const orgUnitId = selectedOrgUnitId ?? localOrgUnitId
  const [bucket, setBucket] = useState<'day' | 'week' | 'month' | 'quarter' | 'year'>('day')
  const [from, setFrom] = useState(() => dateOffset(-29))
  const [to, setTo] = useState(() => dateOffset(0))
  const [operator, setOperator] = useState<Operator>('subtract')
  const [left, setLeft] = useState<Part[]>([newPart()])
  const [right, setRight] = useState<Part[]>([newPart()])
  const [result, setResult] = useState<CombinedResult>()
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [analysisPresentation, setAnalysisPresentation] = useState<{ range: ChartRange; operator: Operator }>()
  const lastAnalysisRequest = useRef<{
    body: Record<string, unknown>
    leftCount: number
    reportCount: number
    operator: Operator
  }>()
  const selectedOrganizationUnit = organizationUnits?.find((unit) => unit.id === orgUnitId)
  const targetGeographyMatches = !locationGeometry ||
    Boolean(selectedOrganizationUnit?.jurisdiction?.boundaryId === geographySelection?.boundaryId)

  useEffect(() => {
    if (selectedOrgUnitId !== undefined || !fixedOrgUnitId) return
    setLocalOrgUnitId(fixedOrgUnitId)
  }, [fixedOrgUnitId, selectedOrgUnitId])

  useEffect(() => {
    setLeft((parts) => parts.map((part) => ({ ...part, targetId: '' })))
    setRight((parts) => parts.map((part) => ({ ...part, targetId: '' })))
    setResult(undefined)
  }, [orgUnitId, geographySelection?.boundaryId])

  function changeOrgUnit(id: string) {
    if (onOrgUnitChange) onOrgUnitChange(id)
    else setLocalOrgUnitId(id)
    setLeft((parts) => parts.map((part) => ({ ...part, targetId: '' })))
    setRight((parts) => parts.map((part) => ({ ...part, targetId: '' })))
    setResult(undefined)
  }

  useEffect(() => {
    if (!defaultMetricId || !defaultProductId) return
    const defaults = { metricId: defaultMetricId, productId: defaultProductId, targetId: '' }
    setLeft((parts) => parts.map((part) => ({
      ...part,
      metricId: part.metricId || defaults.metricId,
      productId: part.productId || defaults.productId,
    })))
    setRight((parts) => parts.map((part) => ({
      ...part,
      metricId: part.metricId || defaults.metricId,
      productId: part.productId || defaults.productId,
    })))
  }, [defaultMetricId, defaultProductId])

  const updatePart = (side: 'left' | 'right', index: number, update: Partial<Part>) => {
    const setParts = side === 'left' ? setLeft : setRight
    setParts((parts) => parts.map((part, itemIndex) =>
      itemIndex === index
        ? { ...part, ...update, ...('metricId' in update || 'productId' in update ? { targetId: '' } : {}) }
        : part,
    ))
  }

  async function runAnalysis(event: FormEvent) {
    event.preventDefault()
    if (!geographyFilterValid) {
      setError('Choose a listed geography or clear the location filter before running combined analysis.')
      return
    }
    setLoading(true)
    setError('')
    setResult(undefined)
    setAnalysisPresentation(undefined)
    lastAnalysisRequest.current = undefined
    try {
      const allParts = [...left, ...right]
      if (allParts.some((part) => !part.metricId || !part.productId)) {
        throw new Error('Choose a metric and product for every item in both groups.')
      }
      const selectedMetrics = allParts.map((part) => eventMetrics.find((metric) => metric.id === part.metricId))
      if (selectedMetrics.some((metric) => !metric)) {
        throw new Error('One or more selected metrics are no longer available.')
      }
      const leftUnits = new Set(selectedMetrics.slice(0, left.length).map((metric) => metric?.unit))
      const rightUnits = new Set(selectedMetrics.slice(left.length).map((metric) => metric?.unit))
      if (leftUnits.size !== 1 || rightUnits.size !== 1) {
        throw new Error('Metrics within each group must use the same unit because the group adds its selected values.')
      }
      if ((operator === 'add' || operator === 'subtract') && [...leftUnits][0] !== [...rightUnits][0]) {
        throw new Error('Addition and subtraction require all selected metrics to use the same unit.')
      }
      const requestBody = {
        from,
        to,
        bucket,
        operator,
        left: left.map(({ metricId, productId }) => ({ metricId, productId })),
        right: right.map(({ metricId, productId }) => ({ metricId, productId })),
        ...(orgUnitId ? { orgUnitId } : {}),
        ...(locationGeometry ? { locationGeometry } : {}),
      }
      const response = await apiRequest<{ reports: Report[] }>(apiUrl, endpoint, {
        method: 'POST',
        body: requestBody,
      })
      const reports = response.reports
      if (reports.length !== allParts.length) {
        throw new Error('The combined report returned an incomplete set of metric results.')
      }
      const splitIndex = left.length
      const leftReports = reports.slice(0, splitIndex)
      const rightReports = reports.slice(splitIndex)
      const combined = combineReportGroups(
        leftReports,
        rightReports,
        operator,
      )
      setResult(combined)
      lastAnalysisRequest.current = { body: requestBody, leftCount: left.length, reportCount: allParts.length, operator }
      setAnalysisPresentation({ range: { from, to, bucket }, operator })
    } catch (reason) {
      setError(errorMessage(reason))
    } finally {
      setLoading(false)
    }

  }

  async function loadExactPeriod(from: string, to: string) {
    const savedRequest = lastAnalysisRequest.current
    if (!savedRequest) throw new Error('No matching combined report is available for this period.')
    const response = await apiRequest<{ reports: Report[] }>(apiUrl, endpoint, {
      method: 'POST',
      body: { ...savedRequest.body, from, to },
    })
    if (response.reports.length !== savedRequest.reportCount) {
      throw new Error('The exact combined report returned an incomplete set of metric results.')
    }
    return combineReportGroups(
      response.reports.slice(0, savedRequest.leftCount),
      response.reports.slice(savedRequest.leftCount),
      savedRequest.operator,
    )
  }

  function selectedTargetTotal(parts: Part[]): number | undefined {
    if (!targetGeographyMatches) return undefined
    const selectedTargets = parts.map((part) =>
      partTargets(targets, part, from, to, orgUnitId).find((target) => target.id === part.targetId),
    )
    if (selectedTargets.some((target) => !target)) return undefined
    const total = selectedTargets.reduce((sum, target) => sum + (target?.targetValue ?? 0), 0)
    return Number.isFinite(total) ? total : undefined
  }

  const leftTarget = selectedTargetTotal(left)
  const rightTarget = selectedTargetTotal(right)
  const combinedTarget = leftTarget !== undefined && rightTarget !== undefined
    ? applyCombinedOperation(operator, leftTarget, rightTarget)
    : undefined
  const leftUnits = new Set(left.map((part) => eventMetrics.find((metric) => metric.id === part.metricId)?.unit).filter(Boolean))
  const rightUnits = new Set(right.map((part) => eventMetrics.find((metric) => metric.id === part.metricId)?.unit).filter(Boolean))
  const incompatibleUnits = leftUnits.size > 1 || rightUnits.size > 1 ||
    ((operator === 'add' || operator === 'subtract') && leftUnits.size === 1 && rightUnits.size === 1 && [...leftUnits][0] !== [...rightUnits][0])
  const targetVariance = result?.value !== null && result?.value !== undefined && combinedTarget !== undefined
    ? result.value - combinedTarget
    : undefined

  async function exportCombinedReport(share: boolean) {
    if (!result) return
    try {
      const metricLabel = (part: Part) => {
        const metric = eventMetrics.find((item) => item.id === part.metricId)
        const product = activeProducts.find((item) => item.id === part.productId)
        return `${metric?.name ?? 'Metric'} · ${product?.name ?? 'Product'}`
      }
      const filename = `juu-combined-performance-${from}-to-${to}.pdf`
      const blob = createCombinedPerformancePdf({
        scope: selectedOrganizationUnit?.name ?? fixedOrgUnitName ?? 'All teams',
        geography: geographySelection?.boundaryName ?? 'All locations',
        from,
        to,
        bucket,
        operator: operator === 'add' ? 'plus' : operator === 'subtract' ? 'minus'
          : operator === 'multiply' ? 'times' : 'divided by',
        showChart: operator !== 'multiply' && operator !== 'divide' &&
          leftUnits.size === 1 && rightUnits.size === 1 && [...leftUnits][0] === [...rightUnits][0],
        ...((operator === 'multiply' || operator === 'divide' ||
          leftUnits.size !== 1 || rightUnits.size !== 1 || [...leftUnits][0] !== [...rightUnits][0])
          ? { chartUnavailableReason: 'A shared-scale comparison chart is hidden because the selected operation combines values that are not directly comparable on one scale. The period table keeps the original values and units.' }
          : {}),
        result: result.value,
        resultUnit: result.unit,
        left: {
          value: result.left.value,
          unit: result.left.unit,
          items: left.map(metricLabel),
        },
        right: {
          value: result.right.value,
          unit: result.right.unit,
          items: right.map(metricLabel),
        },
        ...(combinedTarget !== undefined
          ? { target: { value: combinedTarget, ...(targetVariance !== undefined ? { variance: targetVariance } : {}) } }
          : {}),
        periods: result.timeSeries,
      })
      if (share) await sharePdf(blob, filename)
      else downloadPdf(blob, filename)
      setError('')
    } catch (reason) {
      setError(errorMessage(reason))
    }
  }

  return (
    <section className="surface combined-analysis">
      <div className="section-title"><div><h2>Pair products</h2><p>Pick products on the left side and others on the right, then choose add, subtract, multiply or divide between them, for example revenue from products A, B and C minus expenses from products G, K and P gives profit. This is an ad hoc view; it does not create or change targets. Each side supports up to 20 selections.</p></div></div>
      <form className="stack-form" onSubmit={runAnalysis}>
        <div className="inline-fields">
          {organizationUnits && (fixedOrgUnitId && !onOrgUnitChange && selectedOrgUnitId === undefined
            ? <div className="form-field"><span>Organization unit</span><input value={fixedOrgUnitName ?? 'Your assigned unit'} readOnly /></div>
            : <label className="form-field"><span>Assigned team jurisdiction</span><select value={orgUnitId} onChange={(event) => changeOrgUnit(event.target.value)}>{!fixedOrgUnitId && <option value="">All teams and unassigned events</option>}{organizationUnits.filter((unit) => unit.active).map((unit) => <option key={unit.id} value={unit.id}>{unit.name}</option>)}</select></label>)}
          <label className="form-field"><span>Reporting interval</span><select value={bucket} onChange={(event) => { setBucket(event.target.value as typeof bucket); setResult(undefined) }}><option value="day">Daily · up to 90 days</option><option value="week">Weekly · up to 10 years</option><option value="month">Monthly · up to 10 years</option><option value="quarter">Quarterly · up to 10 years</option><option value="year">Annually · up to 10 years</option></select></label>
          {locationGeometry && <p className="form-hint">The selected GPS geography filter is applied to every metric in both groups.</p>}
          <label className="form-field"><span>From</span><input type="date" value={from} onChange={(event) => { setFrom(event.target.value); setLeft((parts) => parts.map((part) => ({ ...part, targetId: '' }))); setRight((parts) => parts.map((part) => ({ ...part, targetId: '' }))); setResult(undefined) }} required /></label>
          <label className="form-field"><span>To</span><input type="date" value={to} onChange={(event) => { setTo(event.target.value); setLeft((parts) => parts.map((part) => ({ ...part, targetId: '' }))); setRight((parts) => parts.map((part) => ({ ...part, targetId: '' }))); setResult(undefined) }} required /></label>
        </div>
        <div className="combined-groups">
          {([
            { name: 'left' as const, title: 'First group', parts: left, setParts: setLeft },
            { name: 'right' as const, title: 'Second group', parts: right, setParts: setRight },
          ]).map(({ name, title, parts, setParts }) => (
            <Fragment key={name}>
              {name === 'right' && (
                <div className="combined-operator-picker" role="group" aria-label="Operation between the two groups">
                  {([['add', '+', 'Add'], ['subtract', '−', 'Subtract'], ['multiply', '×', 'Multiply'], ['divide', '÷', 'Divide']] as const).map(([value, symbol, label]) => (
                    <button
                      type="button"
                      key={value}
                      className={operator === value ? 'selected' : ''}
                      aria-pressed={operator === value}
                      title={label}
                      onClick={() => { setOperator(value); setResult(undefined) }}
                    >{symbol}<small>{label}</small></button>
                  ))}
                </div>
              )}
            <div className="combined-group">
              <h3>{title}</h3>
              {parts.map((part, index) => (
                <div className="combined-part" key={`${name}-${index}`}>
                  <label className="form-field"><span>Metric</span><select value={part.metricId} onChange={(event) => updatePart(name, index, { metricId: event.target.value })} required><option value="">Choose metric</option>{eventMetrics.map((metric) => <option key={metric.id} value={metric.id}>{metric.name} ({metric.unit})</option>)}</select></label>
                  <label className="form-field"><span>Product</span><select value={part.productId} onChange={(event) => updatePart(name, index, { productId: event.target.value })} required><option value="">Choose product</option>{activeProducts.map((product) => <option key={product.id} value={product.id}>{product.name}</option>)}</select></label>
                  <label className="form-field"><span>Saved fixed target (optional)</span><select value={part.targetId} onChange={(event) => updatePart(name, index, { targetId: event.target.value })}><option value="">No target selected</option>{(targetGeographyMatches ? partTargets(targets, part, from, to, orgUnitId) : []).map((target) => <option key={target.id} value={target.id}>{target.targetValue} · {target.period ?? 'target'}</option>)}</select></label>
                  <button className="text-danger" type="button" disabled={parts.length === 1} onClick={() => setParts((current) => current.filter((_, itemIndex) => itemIndex !== index))}>Remove</button>
                </div>
              ))}
              <button className="secondary-button" type="button" disabled={parts.length >= maxSelectionsPerGroup} onClick={() => setParts((current) => [...current, newPart()])}>Add metric and product</button>
            </div>
            </Fragment>
          ))}
        </div>
        {incompatibleUnits &&  <p className="callout-warning" role="alert">Each group must use one unit. Addition and subtraction also require the two groups to use the same unit.</p>}
        {locationGeometry && !targetGeographyMatches && <p className="form-hint">Saved targets are not compared because they are not allocated to the selected GPS geography.</p>}
        {!geographyFilterValid && <p className="form-hint" role="status">Choose a listed geography or clear the location filter before running.</p>}
        {!orgUnitId && !fixedOrgUnitId && <p className="form-hint">Select an organization unit to compare against its saved fixed targets. Percentage targets remain available in the existing saved-target report flow.</p>}
        <button className="primary-button" disabled={loading || !eventMetrics.length || !activeProducts.length || from > to || !geographyFilterValid}>{loading ? 'Calculating…' : 'Run combined analysis'} <span>↗</span></button>
      </form>
      {error && <div className="error-banner" role="alert"><span>!</span>{error}</div>}
      {result && (
        <div className="combined-results">
          <div className="performance-export-actions">
            <span>Export this view</span>
            <button type="button" className="secondary-button" disabled={loading} onClick={() => { void exportCombinedReport(false) }}>Download PDF</button>
            {typeof navigator.share === 'function' && <button type="button" className="secondary-button" disabled={loading} onClick={() => { void exportCombinedReport(true) }}>Share PDF</button>}
          </div>
          <div className="combined-total"><span>COMBINED RESULT</span><strong>{result.value ?? '—'} <small>{result.unit}</small></strong><p>{result.left.value} {result.left.unit} {operatorSymbol(operator)} {result.right.value} {result.right.unit}</p></div>
          {combinedTarget !== undefined && result.value !== null && <div className="combined-total"><span>SAVED TARGET COMPARISON</span><strong>{targetVariance === undefined ? '—' : targetVariance} <small>{result.unit} variance</small></strong><p>Combined target: {combinedTarget} {result.unit}. A positive or negative variance is shown without changing your target.</p></div>}
          {combinedTarget === undefined && (left.some((part) => part.targetId) || right.some((part) => part.targetId)) && <p className="form-hint">Select a matching fixed target for every item on both sides to calculate a combined target variance.</p>}
          {result.timeSeries.length > 0 && analysisPresentation && operator !== 'multiply' && operator !== 'divide' && leftUnits.size === 1 && rightUnits.size === 1 && [...leftUnits][0] === [...rightUnits][0] && (
            <CombinedTrendChart
              result={result}
              range={analysisPresentation.range}
              operator={analysisPresentation.operator}
              onPeriodSelect={loadExactPeriod}
            />
          )}
          {(operator === 'multiply' || operator === 'divide' || leftUnits.size !== 1 || rightUnits.size !== 1 || [...leftUnits][0] !== [...rightUnits][0]) && (
            <p className="form-hint">A shared-scale comparison chart is hidden because the selected operation combines values that are not directly comparable on one scale. The period table keeps the original values and units.</p>
          )}
          <div className="table-wrap"><table><thead><tr><th>PERIOD</th><th>FIRST GROUP</th><th>SECOND GROUP</th><th>RESULT</th></tr></thead><tbody>{result.timeSeries.map((period) => <tr key={period.period}><td>{period.period}</td><td>{period.left}</td><td>{period.right}</td><td>{period.value ?? '—'}</td></tr>)}</tbody></table></div>
          {result.timeSeries.length === 0 && <p className="form-hint">No activity matched these selections and dates.</p>}
        </div>
      )}
    </section>
  )
}

type ExactCombinedPeriod = { left: number; right: number; value: number | null }
type CombinedPeriodGroup = Omit<ChartPeriodGroup, 'value'> & {
  left: number | null
  right: number | null
  value: number | null
}
type CombinedSelection = {
  label: string
  series: string
  from: string
  to: string
  status: 'loading' | 'loaded' | 'error'
  exact?: ExactCombinedPeriod
  error?: string
}

function CombinedTrendChart({ result, range, operator, onPeriodSelect }: {
  result: CombinedResult
  range: ChartRange
  operator: Operator
  onPeriodSelect: (from: string, to: string) => Promise<CombinedResult>
}) {
  const [selection, setSelection] = useState<CombinedSelection>()
  const selectionRequest = useRef(0)
  const leftGroups = groupChartPeriods(
    result.timeSeries.map((period) => ({ period: period.period, value: period.left, events: 1 })),
    range,
    'sum',
  )
  const periodByKey = new Map(result.timeSeries.map((period) => [period.period, period]))
  const periodKeys = chartPeriodKeys(range)
  const isGrouped = periodKeys.length > leftGroups.length
  const periods: CombinedPeriodGroup[] = leftGroups.map((group) => {
    const sourcePeriods = periodKeys.slice(group.startIndex, group.endIndex).flatMap((key) => {
      const period = periodByKey.get(key)
      return period ? [period] : []
    })
    return {
      ...group,
      left: sourcePeriods.length ? sourcePeriods.reduce((total, period) => total + period.left, 0) : null,
      right: sourcePeriods.length ? sourcePeriods.reduce((total, period) => total + period.right, 0) : null,
      value: sourcePeriods.some((period) => period.value !== null)
        ? sourcePeriods.reduce((total, period) => total + (period.value ?? 0), 0)
        : null,
    }
  })
  const values = periods.flatMap((period) => [
    ...(period.left === null ? [] : [period.left]),
    ...(period.right === null ? [] : [period.right]),
    ...(period.value === null ? [] : [period.value]),
  ])
  const minimum = Math.min(...values)
  const maximum = Math.max(...values)
  const span = maximum - minimum || Math.abs(maximum) || 1
  const x = (index: number) => periods.length < 2
    ? 46
    : 46 + index * (668 / (periods.length - 1))
  const y = (value: number) => 204 - ((value - (minimum - span * 0.1)) / (span * 1.2)) * 170
  const path = (select: (period: CombinedPeriodGroup) => number | null) => {
    return chartLinePath(periods.map((period) => ({ value: select(period) })), x, y)
  }
  async function selectPeriod(period: CombinedPeriodGroup, series: string) {
    const request = ++selectionRequest.current
    setSelection({
      label: combinedPeriodLabel(period),
      series,
      from: period.from,
      to: period.to,
      status: 'loading',
    })
    try {
      const exact = await onPeriodSelect(period.from, period.to)
      if (request === selectionRequest.current) {
        setSelection({
          label: combinedPeriodLabel(period),
          series,
          from: period.from,
          to: period.to,
          status: 'loaded',
          exact: { left: exact.left.value, right: exact.right.value, value: exact.value },
        })
      }
    } catch (reason) {
      if (request === selectionRequest.current) {
        setSelection({
          label: combinedPeriodLabel(period),
          series,
          from: period.from,
          to: period.to,
          status: 'error',
          error: reason instanceof Error ? reason.message : 'Could not load the exact values for this period.',
        })
      }
    }
  }

  useEffect(() => {
    selectionRequest.current += 1
    setSelection(undefined)
  }, [result, range.from, range.to, range.bucket, operator])

  return (
    <section className="combined-trend-card">
      <div className="performance-chart-heading"><div><h3>Group comparison over time</h3><p>Actual values use the same {result.left.unit} scale. {isGrouped ? `Grouped into ${periods.length} points. ` : ''}Select a date label for exact values.</p></div></div>
      <div className="combined-trend-legend"><span><i className="combined-line-left" /> First group</span><span><i className="combined-line-right" /> Second group</span><span><i className="combined-line-result" /> Result</span></div>
      <svg className="performance-trend-chart" viewBox="0 0 760 280" role="group" aria-label="Combined product group comparison over time">
        {[0, 1, 2, 3].map((tick) => {
          const value = minimum - span * 0.1 + span * 1.2 * tick / 3
          const tickY = y(value)
          return <g key={tick}><line x1="46" x2="714" y1={tickY} y2={tickY} className="chart-gridline" /><text x="40" y={tickY - 5} textAnchor="end" className="chart-axis-label">{value.toFixed(1)}</text></g>
        })}
        <path d={path((period) => period.left)} className="combined-series-left" />
        <path d={path((period) => period.right)} className="combined-series-right" />
        <path d={path((period) => period.value)} className="combined-series-result" />
        {periods.map((period, index) => (
          <g key={`${period.period}-${index}`}>
            {period.left !== null && <circle cx={x(index)} cy={y(period.left)} r="3.5" className="combined-point-left"><title>{`${combinedPeriodLabel(period)}: first group ${period.left} ${result.left.unit}`}</title></circle>}
            {period.right !== null && <circle cx={x(index)} cy={y(period.right)} r="3.5" className="combined-point-right"><title>{`${combinedPeriodLabel(period)}: second group ${period.right} ${result.right.unit}`}</title></circle>}
            {period.value !== null && <circle cx={x(index)} cy={y(period.value)} r="3.5" className="combined-point-result"><title>{`${combinedPeriodLabel(period)}: result ${period.value} ${result.unit}`}</title></circle>}
          </g>
        ))}
        {periods.map((period, index) => {
          const tickX = x(index)
          const labelY = 232
          const hasValue = period.left !== null || period.right !== null || period.value !== null
          const isLoading = selection?.status === 'loading' &&
            selection.from === period.from && selection.to === period.to
          const rotateLabel = periods.length > 10
          const label = combinedAxisLabel(period)
          const hitWidth = periods.length < 2 ? 32 : 668 / (periods.length - 1)
          return <g key={period.period}>
            {hasValue
              ? <g
                className="chart-axis-period-control"
                role="button"
                tabIndex={0}
                aria-label={`Load exact values for ${combinedPeriodLabel(period)}`}
                aria-busy={isLoading}
                onClick={() => { void selectPeriod(period, 'combined groups') }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    void selectPeriod(period, 'combined groups')
                  }
                }}
              >
                <rect
                  x={tickX - hitWidth / 2}
                  y="208"
                  width={hitWidth}
                  height="68"
                  className="chart-axis-period-hitarea"
                />
                <g transform={rotateLabel ? `rotate(-45 ${tickX} ${labelY})` : undefined}>
                  {isLoading
                    ? <circle cx={tickX} cy={labelY - 5} r="6" className="chart-date-loading-indicator" />
                    : <text
                      x={tickX}
                      y={labelY}
                      textAnchor={rotateLabel ? 'end' : index === 0 ? 'start' : index === periods.length - 1 ? 'end' : 'middle'}
                      className="chart-axis-label chart-axis-period-label"
                    >{label}</text>}
                </g>
                <title>{`Load exact values for ${combinedPeriodLabel(period)}`}</title>
              </g>
              : <text x={tickX} y={labelY} textAnchor="middle" className="chart-axis-label chart-axis-period-label">
                <title>{combinedPeriodLabel(period)}</title>
                {label}
              </text>}
          </g>
        })}
      </svg>
      {selection && <div className="performance-period-detail" aria-live="polite">
        <span>{selection.label} · {selection.series}</span>
        {selection.status === 'loading'
          ? <p role="status"><i className="spinner" /> Loading exact values…</p>
          : selection.status === 'error'
            ? <p role="alert">{selection.error}</p>
            : <p role="status">
              Exact values: first group <strong>{selection.exact?.left} {result.left.unit}</strong>
              {' · '}second group <strong>{selection.exact?.right} {result.right.unit}</strong>
              {' · '}result <strong>{selection.exact?.value ?? '—'} {result.unit}</strong>
            </p>}
      </div>}
    </section>
  )
}

function combinedPeriodLabel(period: Pick<ChartPeriodGroup, 'period'>): string {
  const format = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? value.slice(5).replace('-', '/')
    : value
  const labels = period.period.split('–').map(format)
  return labels.join('–')
}

function combinedAxisLabel(period: Pick<ChartPeriodGroup, 'period'>): string {
  const start = period.period.split('–')[0]
  return /^\d{4}-\d{2}-\d{2}$/.test(start)
    ? start.slice(5).replace('-', '/')
    : start
}

function operatorSymbol(operator: Operator): string {
  return operator === 'add' ? '+' : operator === 'subtract' ? '−' : operator === 'multiply' ? '×' : '÷'
}

function dateOffset(days: number): string {
  const date = new Date()
  date.setDate(date.getDate() + days)
  return date.toISOString().slice(0, 10)
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'An unexpected error occurred.'
}
