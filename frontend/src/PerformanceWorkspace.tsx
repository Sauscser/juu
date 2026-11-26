import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { apiRequest } from './api'
import { AllocatedAreaInput } from './AllocatedAreaInput'
import { CombinedProductAnalysis } from './CombinedProductAnalysis'
import { GeoBoundaryPicker, type GeoBoundaryGeometry, type GeoBoundarySelection } from './GeoBoundaryPicker'
import { PerformanceCharts, formatValue, type PerformanceReport, type PerformanceVisualization, type TeamBreakdownData } from './PerformanceCharts'
import { compareValues, previousPeriodRange, samePeriodLastYearRange, type DateRange } from './performanceComparison'
import { boundaryMapToPng, createPerformancePdf, downloadPdf, sharePdf } from './performancePdf'

type Mode = 'single' | 'batch' | 'pair'
type Bucket = 'day' | 'week' | 'month' | 'quarter' | 'year'
type ComparisonMode = 'none' | 'target' | 'previous' | 'year-ago' | 'custom'
type Metric = {
  id: string
  name: string
  unit: string
  direction?: 'higher' | 'lower'
  active: boolean
  calculation?: { operands: ReadonlyArray<{ productId: string }> }
}
type Product = { id: string; name: string; active: boolean }
type Unit = {
  id: string
  name: string
  type?: string
  parentUnitId?: string
  jurisdiction?: GeoBoundarySelection
  assignedProductIds?: string[]
  active: boolean
}
type Target = {
  id: string
  metricId: string
  productId?: string
  orgUnitId?: string
  period?: Bucket
  startDate: string
  endDate: string
  targetValue: number
  targetMode?: 'fixed' | 'percentage'
  referenceMetricId?: string
  referenceProductId?: string
  active: boolean
}
type ScopeUnit = { unit: Unit; depth: number }

const modes: Array<{ id: Mode; title: string; description: string }> = [
  { id: 'single', title: 'One product', description: 'Performance of a single product, from you down through every level of team that has it.' },
  { id: 'batch', title: 'Batch of products', description: 'Combine several of your products into one view, with each product compared.' },
  { id: 'pair', title: 'Pair products', description: 'Put products on the left and right and add, subtract, multiply or divide them.' },
]

export function PerformanceWorkspace({
  apiUrl,
  scope,
  metrics,
  products,
  units,
  targets,
  eligibleProductIds,
  rootUnitId,
  rootLabel,
}: {
  apiUrl: string
  scope: 'admin' | 'leader'
  metrics: Metric[]
  products: Product[]
  units: Unit[]
  targets: Target[]
  // Products the signed-in person may report on (the same set they may target).
  eligibleProductIds: string[]
  // The signed-in leader's own unit; undefined for the company administrator, whose scope is the whole company.
  rootUnitId?: string
  rootLabel: string
}) {
  const endpoint = scope === 'admin' ? '/v1/admin/performance' : '/v1/leader/performance'
  const combinedEndpoint = `${endpoint}/combined` as '/v1/admin/performance/combined' | '/v1/leader/performance/combined'
  const [mode, setMode] = useState<Mode>('single')
  const [metricId, setMetricId] = useState('')
  const [productId, setProductId] = useState('')
  const [batchIds, setBatchIds] = useState<string[]>([])
  const [levelDepth, setLevelDepth] = useState('')
  const [reportUnitId, setReportUnitId] = useState('')
  const [pairUnitId, setPairUnitId] = useState(rootUnitId ?? '')
  const [bucket, setBucket] = useState<Bucket>('day')
  const [from, setFrom] = useState(() => dateOffset(-29))
  const [to, setTo] = useState(() => dateOffset(0))
  const [comparisonMode, setComparisonMode] = useState<ComparisonMode>('none')
  const [customComparisonFrom, setCustomComparisonFrom] = useState(() => dateOffset(-59))
  const [customComparisonTo, setCustomComparisonTo] = useState(() => dateOffset(-30))
  const [visualization, setVisualization] = useState<PerformanceVisualization>('auto')
  const [gaussianOverlay, setGaussianOverlay] = useState(false)
  const [targetId, setTargetId] = useState('')
  const [geography, setGeography] = useState<GeoBoundarySelection>()
  const [locationGeometry, setLocationGeometry] = useState<GeoBoundaryGeometry>()
  const [geographyValid, setGeographyValid] = useState(true)
  const [report, setReport] = useState<PerformanceReport>()
  const [historicalComparison, setHistoricalComparison] = useState<{ report: PerformanceReport; label: string }>()
  const [hasRun, setHasRun] = useState(false)
  const [running, setRunning] = useState(false)
  const [error, setError] = useState('')
  const requestCounter = useRef(0)
  const performanceRequest = useRef<{
    body: Record<string, unknown>
    comparisonBody?: Record<string, unknown>
  }>()

  const eventMetrics = useMemo(() => metrics.filter((metric) => metric.active && !metric.calculation), [metrics])
  // When a specific unit is chosen, only the products assigned to that unit (through the cascade) are offered.
  const productScopeUnit = units.find((unit) => unit.id === (mode === 'pair' ? pairUnitId : reportUnitId))
  const assignedProducts = useMemo(
    () => products.filter((product) => product.active && eligibleProductIds.includes(product.id) &&
      (!productScopeUnit?.assignedProductIds || productScopeUnit.assignedProductIds.includes(product.id))),
    [products, eligibleProductIds, productScopeUnit],
  )

  useEffect(() => {
    if (!eventMetrics.some((metric) => metric.id === metricId)) setMetricId(eventMetrics[0]?.id ?? '')
  }, [eventMetrics, metricId])
  useEffect(() => {
    if (!assignedProducts.some((product) => product.id === productId)) setProductId(assignedProducts[0]?.id ?? '')
    setBatchIds((current) => {
      const kept = current.filter((id) => assignedProducts.some((product) => product.id === id))
      return kept.length === current.length ? current : kept
    })
  }, [assignedProducts, productId])
  useEffect(() => {
    if (rootUnitId && !pairUnitId) setPairUnitId(rootUnitId)
  }, [rootUnitId, pairUnitId])

  // The reporting tree beneath the signed-in person, with each unit's depth below them.
  const scopeUnits = useMemo<ScopeUnit[]>(() => {
    const active = units.filter((unit) => unit.active)
    const known = new Set(active.map((unit) => unit.id))
    const childrenOf = new Map<string, Unit[]>()
    const starts: Unit[] = []
    for (const unit of active) {
      if (unit.parentUnitId && known.has(unit.parentUnitId) && unit.id !== rootUnitId) {
        childrenOf.set(unit.parentUnitId, [...(childrenOf.get(unit.parentUnitId) ?? []), unit])
      } else if (rootUnitId ? unit.id === rootUnitId : true) {
        starts.push(unit)
      }
    }
    const result: ScopeUnit[] = []
    const seen = new Set<string>()
    const walk = (unit: Unit, depth: number) => {
      if (seen.has(unit.id)) return
      seen.add(unit.id)
      result.push({ unit, depth })
      for (const child of childrenOf.get(unit.id) ?? []) walk(child, depth + 1)
    }
    for (const start of starts) walk(start, rootUnitId ? 0 : 1)
    return result
  }, [units, rootUnitId])
  const depthById = useMemo(() => new Map(scopeUnits.map((item) => [item.unit.id, item.depth])), [scopeUnits])
  const childrenById = useMemo(() => {
    const map = new Map<string, Unit[]>()
    for (const { unit } of scopeUnits) {
      if (unit.parentUnitId && unit.id !== rootUnitId && depthById.has(unit.parentUnitId)) {
        map.set(unit.parentUnitId, [...(map.get(unit.parentUnitId) ?? []), unit])
      }
    }
    return map
  }, [scopeUnits, depthById, rootUnitId])
  function subtreeIds(unitId: string): Set<string> {
    const ids = new Set<string>()
    const visit = (id: string) => {
      if (ids.has(id)) return
      ids.add(id)
      for (const child of childrenById.get(id) ?? []) visit(child.id)
    }
    visit(unitId)
    return ids
  }

  // A unit "has" a product when a target for that product is set on it (the way products are assigned down the tree).
  const unitProducts = useMemo(() => {
    const metricById = new Map(metrics.map((metric) => [metric.id, metric]))
    const map = new Map<string, Set<string>>()
    for (const target of targets) {
      if (!target.active || !target.orgUnitId) continue
      const held = map.get(target.orgUnitId) ?? new Set<string>()
      for (const id of [
        target.productId,
        target.referenceProductId,
        ...(metricById.get(target.metricId)?.calculation?.operands.map((operand) => operand.productId) ?? []),
      ]) if (id) held.add(id)
      map.set(target.orgUnitId, held)
    }
    return map
  }, [targets, metrics])

  const selectedProductIds = mode === 'single' ? (productId ? [productId] : []) : batchIds
  const levels = useMemo(() => {
    const byDepth = new Map<number, Unit[]>()
    for (const { unit, depth } of scopeUnits) {
      if (rootUnitId && depth === 0) continue
      const held = unitProducts.get(unit.id)
      if (!held || !selectedProductIds.some((id) => held.has(id))) continue
      byDepth.set(depth, [...(byDepth.get(depth) ?? []), unit])
    }
    return [...byDepth.entries()].sort(([left], [right]) => left - right)
  }, [scopeUnits, unitProducts, selectedProductIds, rootUnitId])
  const levelKey = levels.map(([depth, list]) => `${depth}:${list.length}`).join('|')
  const levelUnits = levelDepth
    ? levels.find(([depth]) => depth === Number(levelDepth))?.[1] ?? []
    : levels.flatMap(([, list]) => list)

  useEffect(() => {
    if (levelDepth && !levels.some(([depth]) => depth === Number(levelDepth))) setLevelDepth('')
    if (reportUnitId && !levelUnits.some((unit) => unit.id === reportUnitId)) setReportUnitId('')
  }, [levelKey, levelDepth, reportUnitId]) // eslint-disable-line react-hooks/exhaustive-deps

  // Anything that changes what is being asked invalidates the figures on screen.
  useEffect(() => {
    requestCounter.current += 1
    performanceRequest.current = undefined
    setReport(undefined)
    setHistoricalComparison(undefined)
    setRunning(false)
  }, [mode, metricId, productId, batchIds, reportUnitId, levelDepth, bucket, from, to, targetId, comparisonMode, customComparisonFrom, customComparisonTo])

  function chooseMode(next: Mode) {
    setMode(next)
    setTargetId('')
    setComparisonMode('none')
    setReport(undefined)
    setHasRun(false)
    setError('')
    setGeography(undefined)
    setLocationGeometry(undefined)
    setGeographyValid(true)
  }

  const effectiveUnitId = reportUnitId || rootUnitId || undefined
  const effectiveUnit = units.find((unit) => unit.id === effectiveUnitId)
  const selectableTargets = targets.filter((target) =>
    target.active && target.productId === productId &&
    eventMetrics.some((metric) => metric.id === target.metricId) &&
    (target.orgUnitId ? depthById.has(target.orgUnitId) : scope === 'admin'))
  const selectedTarget = mode === 'single' ? targets.find((target) => target.id === targetId) : undefined
  const targetMatchesRequest = Boolean(selectedTarget && selectedTarget.active &&
    selectedTarget.period === bucket && selectedTarget.metricId === metricId &&
    selectedTarget.productId === productId && selectedTarget.orgUnitId === effectiveUnitId &&
    selectedTarget.startDate <= from && selectedTarget.endDate >= to)
  const targetGeographyMatches = !geography || effectiveUnit?.jurisdiction?.boundaryId === geography.boundaryId
  const reportTarget = targetMatchesRequest && targetGeographyMatches ? selectedTarget : undefined

  function chooseTarget(id: string) {
    setTargetId(id)
    setComparisonMode(id ? 'target' : 'none')
    const target = targets.find((item) => item.id === id)
    if (!target) return
    setMetricId(target.metricId)
    if (target.period) setBucket(target.period)
    setFrom(target.startDate)
    setTo(target.endDate)
    setLevelDepth('')
    setReportUnitId(target.orgUnitId && target.orgUnitId !== rootUnitId && depthById.has(target.orgUnitId) ? target.orgUnitId : '')
  }

  async function runReport(event?: FormEvent) {
    event?.preventDefault()
    if (!geographyValid) {
      setError('Choose a listed continent, country, or administrative area on the map, or clear it to return to the whole world.')
      return
    }
    if (!metricId || !selectedProductIds.length) {
      setError(mode === 'single' ? 'Choose a product and a metric.' : 'Choose at least one product and a metric.')
      return
    }
    if (from > to) {
      setError('The report start date must be before its end date.')
      return
    }
    if (comparisonMode === 'custom' && customComparisonFrom > customComparisonTo) {
      setError('The comparison start date must be before its end date.')
      return
    }
    if (comparisonMode === 'target' && !targetId) {
      setError('Choose a saved target to compare against.')
      return
    }
    const referenceTarget = targetMatchesRequest && selectedTarget?.targetMode === 'percentage' &&
      selectedTarget.referenceMetricId && selectedTarget.referenceProductId ? selectedTarget : undefined
    let comparisonRange: DateRange | undefined
    let comparisonLabel: string | undefined
    if (comparisonMode === 'previous') {
      comparisonRange = previousPeriodRange(from, to)
      comparisonLabel = `Previous period · ${comparisonRange.from} to ${comparisonRange.to}`
    } else if (comparisonMode === 'year-ago') {
      comparisonRange = samePeriodLastYearRange(from, to)
      comparisonLabel = `Same period last year · ${comparisonRange.from} to ${comparisonRange.to}`
    } else if (comparisonMode === 'custom') {
      comparisonRange = { from: customComparisonFrom, to: customComparisonTo }
      comparisonLabel = `Custom period · ${comparisonRange.from} to ${comparisonRange.to}`
    }
    const request = ++requestCounter.current
    setRunning(true)
    setHasRun(true)
    setError('')
    setHistoricalComparison(undefined)
    try {
      const requestBody = {
        metricId,
        from,
        to,
        bucket,
        ...(effectiveUnitId ? { orgUnitId: effectiveUnitId } : {}),
        ...(mode === 'single' ? { productId } : { productIds: batchIds }),
        ...(referenceTarget
          ? { referenceMetricId: referenceTarget.referenceMetricId, referenceProductId: referenceTarget.referenceProductId }
          : {}),
        ...(locationGeometry ? { locationGeometry } : {}),
      }
      const currentReportPromise = apiRequest<{ report: PerformanceReport }>(apiUrl, endpoint, {
        method: 'POST',
        body: requestBody,
      })
      const comparisonBody = comparisonRange ? { ...requestBody, ...comparisonRange } : undefined
      const comparisonReportPromise = comparisonBody
        ? apiRequest<{ report: PerformanceReport }>(apiUrl, endpoint, {
          method: 'POST',
          body: comparisonBody,
        })
        : undefined
      const [result, comparisonResult] = await Promise.all([
        currentReportPromise,
        comparisonReportPromise ?? Promise.resolve(undefined),
      ])
      if (request === requestCounter.current) {
        setReport(result.report)
        performanceRequest.current = { body: requestBody, comparisonBody }
        setHistoricalComparison(comparisonResult && comparisonLabel
          ? { report: comparisonResult.report, label: comparisonLabel }
          : undefined)
      }

    } catch (reason) {
      if (request === requestCounter.current) setError(errorMessage(reason))
    } finally {
      if (request === requestCounter.current) setRunning(false)
    }
  }

  async function loadExactPeriod(from: string, to: string, series: 'current' | 'comparison') {
    const savedRequest = performanceRequest.current
    const baseBody = series === 'comparison' ? savedRequest?.comparisonBody : savedRequest?.body
    if (!savedRequest || !baseBody) {
      throw new Error(series === 'comparison'
        ? 'No matching comparison report is available for this period.'
        : 'No matching report is available for this period.')
    }
    const result = await apiRequest<{ report: PerformanceReport }>(apiUrl, endpoint, {
      method: 'POST',
      body: { ...baseBody, from, to },
    })
    return result.report.summary
  }

  // Moving the map re-runs the report so every figure above follows the area on screen.
  const runLatest = useRef(runReport)
  runLatest.current = runReport
  useEffect(() => {
    if (!hasRun || !geographyValid || mode === 'pair') return
    const timer = window.setTimeout(() => { void runLatest.current() }, 450)
    return () => window.clearTimeout(timer)
  }, [geography?.boundaryId]) // eslint-disable-line react-hooks/exhaustive-deps

  const productNames = selectedProductIds.map((id) => products.find((product) => product.id === id)?.name ?? 'Product')
  const metric = eventMetrics.find((item) => item.id === metricId)
  const scopeUnit = reportUnitId ? units.find((unit) => unit.id === reportUnitId) : undefined
  const teams = report ? teamBreakdown({
    report,
    unitsToShow: reportUnitId
      ? (childrenById.get(reportUnitId) ?? []).filter((unit) => selectedProductIds.some((id) => unitProducts.get(unit.id)?.has(id)))
      : levelDepth ? levelUnits : levels[0]?.[1] ?? [],
    subtreeIds,
    scopeName: scopeUnit?.name ?? rootLabel,
    levelDepth: levelDepth ? Number(levelDepth) : reportUnitId ? undefined : levels[0]?.[0],
  }) : undefined

  async function exportPerformanceReport(share: boolean) {
    if (!report || !metric) return
    try {
      const mapSvg = document.querySelector<SVGSVGElement>('.performance-map-section .boundary-map svg')
      const mapImage = mapSvg ? await boundaryMapToPng(mapSvg) : undefined
      const comparisonReport = historicalComparison?.report
      const targetUnavailableReason = comparisonMode === 'target'
        ? geography && targetMatchesRequest && !targetGeographyMatches
          ? 'Targets are not assigned to this GPS geography'
          : targetId ? 'The selected target does not match these report settings' : 'Choose a saved target'
        : undefined
      const filename = `juu-performance-${from}-to-${to}.pdf`
      const blob = createPerformancePdf({
        metric: metric.name,
        scope: `${scopeUnit?.name ?? rootLabel}${levelDepth ? ` · ${levelLabel(Number(levelDepth), scope)}` : ''}`,
        products: productNames,
        productsById: Object.fromEntries(products.map((product) => [product.id, product.name])),
        geography: geography?.boundaryName ?? 'All locations',
        report,
        visualization,
        gaussianOverlay,
        ...(comparisonReport && historicalComparison
          ? { comparison: { label: historicalComparison.label, report: comparisonReport } }
          : {}),
        ...(comparisonMode === 'target'
          ? {
            target: {
              label: reportTarget?.period ? `Target · ${reportTarget.period}` : 'Target',
              ...(reportTarget ? { value: reportTarget.targetValue } : {}),
              ...(targetUnavailableReason ? { unavailableReason: targetUnavailableReason } : {}),
            },
          }
          : {}),
        ...(teams ? { teams } : {}),
        ...(mapImage ? { mapImage } : {}),
      })
      if (share) await sharePdf(blob, filename)
      else downloadPdf(blob, filename)
      setError('')
    } catch (reason) {
      setError(errorMessage(reason))
    }
  }

  return (
    <div className="performance-workspace">
      <section className="surface performance-modes" aria-label="How to run the report">
        <p className="eyebrow">CHOOSE HOW TO RUN THE REPORT</p>
        <div className="performance-mode-grid">
          {modes.map((item, index) => (
            <button
              type="button"
              key={item.id}
              className={`performance-mode-card${mode === item.id ? ' selected' : ''}`}
              aria-pressed={mode === item.id}
              onClick={() => chooseMode(item.id)}
            >
              <span>{index + 1}</span>
              <strong>{item.title}</strong>
              <small>{item.description}</small>
            </button>
          ))}
        </div>
      </section>

      {!assignedProducts.length && (
        <div className="callout-warning" role="status">
          <strong>No products are assigned to you yet.</strong> {scope === 'admin'
            ? 'Create an active product in this company workspace to report on it.'
            : 'Your direct manager must set an active target for a product before you can report on it.'}
        </div>
      )}

      {mode === 'pair' && assignedProducts.length > 0 && (
        <CombinedProductAnalysis
          apiUrl={apiUrl}
          endpoint={combinedEndpoint}
          metrics={metrics}
          products={assignedProducts}
          targets={targets}
          organizationUnits={units}
          fixedOrgUnitId={rootUnitId}
          fixedOrgUnitName={rootLabel}
          selectedOrgUnitId={pairUnitId}
          onOrgUnitChange={setPairUnitId}
        />
      )}

      {mode !== 'pair' && assignedProducts.length > 0 && (
        <>
          <form className="surface performance-filters" onSubmit={runReport}>
            <div className="inline-fields">
              {mode === 'single'
                ? <label className="form-field"><span>Product</span><select value={productId} onChange={(event) => { setProductId(event.target.value); setTargetId(''); setComparisonMode('none') }} required>{assignedProducts.map((product) => <option key={product.id} value={product.id}>{product.name}</option>)}</select></label>
                : (
                  <fieldset className="form-field performance-product-picker">
                    <legend>Products ({batchIds.length} of {assignedProducts.length} selected)</legend>
                    <div className="performance-product-actions">
                      <button type="button" className="text-button" onClick={() => setBatchIds(assignedProducts.map((product) => product.id))}>Select all</button>
                      <button type="button" className="text-button" onClick={() => setBatchIds([])}>Clear</button>
                    </div>
                    <div className="performance-product-options">
                      {assignedProducts.map((product) => (
                        <label key={product.id}>
                          <input
                            type="checkbox"
                            checked={batchIds.includes(product.id)}
                            onChange={(event) => setBatchIds((current) => event.target.checked
                              ? [...current, product.id].slice(0, 20)
                              : current.filter((id) => id !== product.id))}
                          />
                          {product.name}
                        </label>
                      ))}
                    </div>
                    {batchIds.length >= 20 && <small>A batch can include up to 20 products.</small>}
                  </fieldset>
                )}
              <label className="form-field"><span>Metric</span><select value={metricId} onChange={(event) => setMetricId(event.target.value)} required>{eventMetrics.map((item) => <option key={item.id} value={item.id}>{item.name} ({item.unit})</option>)}</select></label>
            </div>
            <div className="inline-fields">
              <label className="form-field"><span>Team level</span><select value={levelDepth} onChange={(event) => { setLevelDepth(event.target.value); setReportUnitId('') }} disabled={!levels.length}>
                <option value="">{levels.length ? `All levels beneath ${rootLabel}` : `${rootLabel} (no team below holds this selection)`}</option>
                {levels.map(([depth, list]) => <option key={depth} value={depth}>{levelLabel(depth, scope)} · {list.length} {list.length === 1 ? 'team' : 'teams'}</option>)}
              </select></label>
              <AllocatedAreaInput
                units={levelUnits}
                value={reportUnitId}
                geography={geography}
                emptyLabel={`Everyone in ${rootLabel}`}
                onChange={setReportUnitId}
              />
              <label className="form-field"><span>Reporting interval</span><select value={bucket} onChange={(event) => setBucket(event.target.value as Bucket)}><option value="day">Daily · up to 90 days</option><option value="week">Weekly · up to 10 years</option><option value="month">Monthly · up to 10 years</option><option value="quarter">Quarterly · up to 10 years</option><option value="year">Annually · up to 10 years</option></select></label>
              <label className="form-field"><span>From</span><input type="date" value={from} onChange={(event) => setFrom(event.target.value)} required /></label>
              <label className="form-field"><span>To</span><input type="date" value={to} onChange={(event) => setTo(event.target.value)} required /></label>
            </div>
            <div className="inline-fields">
              <label className="form-field"><span>Compare with</span><select value={comparisonMode} onChange={(event) => setComparisonMode(event.target.value as ComparisonMode)}>
                <option value="none">No comparison</option>
                {mode === 'single' && <option value="target">Saved target</option>}
                <option value="previous">Previous equivalent period</option>
                <option value="year-ago">Same period last year</option>
                <option value="custom">Custom dates</option>
              </select></label>
              {comparisonMode === 'target' && mode === 'single' && (
                <label className="form-field"><span>Saved target</span><select value={targetId} onChange={(event) => chooseTarget(event.target.value)}>
                  <option value="">Choose a target</option>
                  {selectableTargets.map((target) => {
                    const targetMetric = metrics.find((item) => item.id === target.metricId)
                    const targetUnit = units.find((unit) => unit.id === target.orgUnitId)
                    return <option key={target.id} value={target.id}>{targetUnit?.name ?? rootLabel} · {targetMetric?.name ?? 'Metric'} · {target.targetMode === 'percentage' ? `${target.targetValue}% share` : `${target.targetValue} ${targetMetric?.unit ?? ''}`}</option>
                  })}
                </select></label>
              )}
              {comparisonMode === 'custom' && <>
                <label className="form-field"><span>Compare from</span><input type="date" value={customComparisonFrom} onChange={(event) => setCustomComparisonFrom(event.target.value)} required /></label>
                <label className="form-field"><span>Compare to</span><input type="date" value={customComparisonTo} onChange={(event) => setCustomComparisonTo(event.target.value)} required /></label>
              </>}
              <label className="form-field"><span>View results as</span><select value={visualization} onChange={(event) => setVisualization(event.target.value as PerformanceVisualization)}>
                <option value="auto">Automatic (recommended)</option>
                <option value="cards">Summary cards</option>
                <option value="line">Line chart</option>
                <option value="bars">Bar charts</option>
                <option value="distribution">Distribution</option>
              </select></label>
            </div>
            {!levels.length && selectedProductIds.length > 0 && <p className="form-hint">No team beneath you has a target for {mode === 'single' ? 'this product' : 'these products'}, so only your own scope is available.</p>}
            <button className="primary-button" disabled={running || !metricId || !selectedProductIds.length || from > to || (comparisonMode === 'target' && !targetId)}>{running ? 'Loading…' : 'Run report'} <span>↗</span></button>
          </form>

          {error && <div className="error-banner" role="alert"><span>!</span>{error}</div>}

          {report && (
            <section className="surface performance-results">
              <div className="performance-export-actions">
                <span>Export this view</span>
                <button type="button" className="secondary-button" disabled={running} onClick={() => { void exportPerformanceReport(false) }}>Download PDF</button>
                {typeof navigator.share === 'function' && <button type="button" className="secondary-button" disabled={running} onClick={() => { void exportPerformanceReport(true) }}>Share PDF</button>}
              </div>
              <div className="performance-context" aria-live="polite">
                <strong>{productNames.length > 2 ? `${productNames.slice(0, 2).join(', ')} +${productNames.length - 2} more` : productNames.join(', ')}</strong>
                <span>{metric?.name}</span>
                <span>{scopeUnit?.name ?? rootLabel}{levelDepth ? ` · ${levelLabel(Number(levelDepth), scope)}` : ''}</span>
                <span>{geography ? geography.boundaryName : 'All locations'}</span>
                {running && <span className="performance-updating"><i className="spinner" /> Updating…</span>}
              </div>
              {report.calculation?.kind === 'percentage-of-reference' && (
                <p className="performance-calculation-note">
                  Target threshold: at least {reportTarget?.targetValue ?? selectedTarget?.targetValue ?? '—'}%. {report.summary.value === null
                    ? report.calculation.zeroReferenceTotal
                      ? 'The aggregate reference value is zero; no percentage can be calculated.'
                      : 'There are no comparable periods with reference data.'
                    : `${report.summary.calculatedEvents} periods compared; ${report.calculation.zeroReferencePeriods ?? 0} zero-reference and ${report.calculation.missingReferencePeriods ?? 0} no-reference periods excluded.`}
                </p>
              )}
              <PerformanceCharts
                report={report}
                products={products}
                teams={teams}
                visualization={visualization}
                gaussianOverlay={gaussianOverlay}
                onGaussianOverlayChange={setGaussianOverlay}
                comparison={historicalComparison
                  ? {
                    label: historicalComparison.label,
                    value: historicalComparison.report.summary.value,
                    periods: historicalComparison.report.timeSeries,
                    range: historicalComparison.report.range
                      ? {
                        from: historicalComparison.report.range.from,
                        to: historicalComparison.report.range.to,
                        bucket: historicalComparison.report.range.bucket,
                      }
                      : undefined,
                    ...compareValues(report.summary.value, historicalComparison.report.summary.value),
                  }
                  : undefined}
                targetValue={comparisonMode === 'target' ? reportTarget?.targetValue : undefined}
                targetLabel={reportTarget?.period ? `TARGET · ${reportTarget.period.toUpperCase()}` : undefined}
                targetUnavailableReason={comparisonMode === 'target'
                  ? geography && targetMatchesRequest && !targetGeographyMatches
                    ? 'Targets are not assigned to this GPS geography'
                    : targetId ? 'The selected target does not match these report settings' : 'Choose a saved target'
                  : undefined}
                onPeriodSelect={loadExactPeriod}
              />
              {report.timeSeries.length
                ? <div className="table-wrap"><table><thead><tr><th>PERIOD</th><th>VALUE</th><th>EVENTS</th></tr></thead><tbody>{report.timeSeries.map((period) => <tr key={period.period}><td>{period.period}</td><td>{period.value}</td><td>{period.events}</td></tr>)}</tbody></table></div>
                : <p className="form-hint">No calculated results to list for this selection.</p>}
            </section>
          )}
          {hasRun && !report && !running && !error && <p className="form-hint" role="status">Your selection changed. Press Run report to refresh the figures.</p>}

          {hasRun && (
            <section className="surface performance-map-section">
              <div className="performance-chart-heading"><div>
                <h3>Where it happened</h3>
                <p>The map only shows where events took place. Click an area to zoom in (or type a name) and every figure above re-organises to that area; use the path under the box to step back out toward the world.</p>
              </div></div>
              <GeoBoundaryPicker
                value={geography}
                purpose="filter"
                selectOnCountryClick
                overlay={(report?.senderLocationCells ?? []).map((cell) => ({
                  id: cell.id,
                  latitude: cell.latitude,
                  longitude: cell.longitude,
                  label: `${cell.events} events · ${formatValue(cell.value)} ${report?.metric.unit ?? ''}`,
                }))}
                onChange={(selection, geometry) => {
                  setGeography(selection)
                  setLocationGeometry(geometry)
                }}
                onValidityChange={setGeographyValid}
              />
              {report && !(report.senderLocationCells ?? []).length && (
                <p className="performance-map-note">No GPS points to show in this area. Events need latitude and longitude.</p>
              )}
            </section>
          )}
        </>
      )}
    </div>
  )

}

function teamBreakdown({
  report,
  unitsToShow,
  subtreeIds,
  scopeName,
  levelDepth,
}: {
  report: PerformanceReport
  unitsToShow: Unit[]
  subtreeIds: (unitId: string) => Set<string>
  scopeName: string
  levelDepth?: number
}): TeamBreakdownData | undefined {
  if (!unitsToShow.length) return undefined
  const subtitle = levelDepth ? `Teams at level ${levelDepth}` : `Teams directly beneath ${scopeName}`
  const additive = report.metric.aggregation === 'sum' || report.metric.aggregation === 'count' ||
    report.metric.aggregation === undefined
  if (!additive) {
    return {
      title: 'Team comparison',
      subtitle,
      rows: [],
      note: 'Team comparison is available for total and count metrics; averages and extremes cannot be added across teams.',
    }
  }
  const values = report.organizationUnits ?? []
  return {
    title: 'Team comparison',
    subtitle,
    rows: unitsToShow.map((unit) => {
      const ids = subtreeIds(unit.id)
      const matching = values.filter((item) => ids.has(item.orgUnitId))
      return {
        id: unit.id,
        name: unit.name,
        value: matching.reduce((sum, item) => sum + item.value, 0),
        events: matching.reduce((sum, item) => sum + item.events, 0),
      }
    }).sort((left, right) => Math.abs(right.value) - Math.abs(left.value)),
  }
}

function levelLabel(depth: number, scope: 'admin' | 'leader'): string {
  return scope === 'admin' ? `Level ${depth}` : `${depth} ${depth === 1 ? 'level' : 'levels'} below you`
}

function dateOffset(days: number): string {
  const date = new Date()
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong. Please try again.'
}
