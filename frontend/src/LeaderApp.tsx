import { useEffect, useState, type FormEvent } from 'react'
import { apiRequest } from './api'
import { BrandMark } from './BrandMark'
import { PerformanceWorkspace } from './PerformanceWorkspace'
import { GeoBoundaryPicker, type GeoBoundaryGeometry, type GeoBoundarySelection } from './GeoBoundaryPicker'
import { OrganizationDirectory } from './OrganizationDirectory'
import { ProductAssignmentPicker } from './ProductAssignmentPicker'
import { AllocatedAreaInput } from './AllocatedAreaInput'

type LeaderMetric = {
  id: string
  name: string
  unit: string
  direction?: 'higher' | 'lower'
  active: boolean
  calculation?: {
    operator: 'add' | 'subtract' | 'multiply' | 'divide'
    operands: [{ metricId: string; productId: string }, { metricId: string; productId: string }]
  }
}
type LeaderUnit = {
  id: string
  name: string
  type: string
  parentUnitId?: string
  jurisdiction?: GeoBoundarySelection
  assignedProductIds?: string[]
  active: boolean
  leaderContacts?: Array<{ name?: string; email: string; phoneNumber?: string }>
}
type LeaderProduct = {
  id: string
  name: string
  description?: string
  active: boolean
}
type LeaderTarget = {
  id: string
  metricId: string
  productId?: string
  orgUnitId: string
  period: 'day' | 'week' | 'month' | 'quarter' | 'year'
  startDate: string
  endDate: string
  targetValue: number
  targetMode?: 'fixed' | 'percentage'
  referenceMetricId?: string
  referenceProductId?: string
  active: boolean
}

export function LeaderApp({
  apiUrl,
  email,
  onSignOut,
}: {
  apiUrl: string
  email: string
  onSignOut: () => void | Promise<void>
}) {
  const [metrics, setMetrics] = useState<LeaderMetric[]>([])
  const [products, setProducts] = useState<LeaderProduct[]>([])
  const [targets, setTargets] = useState<LeaderTarget[]>([])
  const [eligibleProductIds, setEligibleProductIds] = useState<string[]>([])
  const [units, setUnits] = useState<LeaderUnit[]>([])
  const [assignedUnitId, setAssignedUnitId] = useState('')
  const [childName, setChildName] = useState('')
  const [childType, setChildType] = useState('')
  const [childJurisdiction, setChildJurisdiction] = useState<GeoBoundarySelection>()
  const [childProductIds, setChildProductIds] = useState<string[]>([])
  const [inviteUnitId, setInviteUnitId] = useState('')
  const [leaderEmail, setLeaderEmail] = useState('')
  const [leaderName, setLeaderName] = useState('')
  const [leaderPhoneNumber, setLeaderPhoneNumber] = useState('')
  const [leaderContactAttempted, setLeaderContactAttempted] = useState(false)
  const [leaderExistingUser, setLeaderExistingUser] = useState(false)
  const [teamMessage, setTeamMessage] = useState('')
  const [teamSaving, setTeamSaving] = useState(false)
  const [metricId, setMetricId] = useState('')
  const [productId, setProductId] = useState('')
  const [targetPeriod, setTargetPeriod] = useState<LeaderTarget['period']>('month')
  const [targetMode, setTargetMode] = useState<'fixed' | 'percentage'>('fixed')
  const [referenceMetricId, setReferenceMetricId] = useState('')
  const [referenceProductId, setReferenceProductId] = useState('')
  const [targetStartDate, setTargetStartDate] = useState(() => dateOffset(0))
  const [targetEndDate, setTargetEndDate] = useState(() => dateOffset(30))
  const [targetValue, setTargetValue] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true
    void Promise.all([
      apiRequest<{ items: LeaderMetric[] }>(apiUrl, '/v1/leader/metrics'),
      apiRequest<{ assignedUnitId: string; items: LeaderUnit[] }>(apiUrl, '/v1/leader/org-units'),
      apiRequest<{ items: LeaderProduct[] }>(apiUrl, '/v1/leader/products'),
      apiRequest<{ items: LeaderTarget[]; eligibleProductIds: string[] }>(apiUrl, '/v1/leader/targets'),
    ]).then(([metricResult, unitResult, productResult, targetResult]) => {
      if (!active) return
      setMetrics(metricResult.items)
      setUnits(unitResult.items)
      setProducts(productResult.items)
      setTargets(targetResult.items)
      setEligibleProductIds(targetResult.eligibleProductIds)
      setAssignedUnitId(unitResult.assignedUnitId)
      setInviteUnitId(unitResult.items.find((unit) => unit.parentUnitId === unitResult.assignedUnitId)?.id ?? '')
      const firstActiveProduct = productResult.items.find((product) =>
        product.active && targetResult.eligibleProductIds.includes(product.id))
      const firstTargetableMetric = metricResult.items.find((metric) => metric.active &&
        (metric.calculation
          ? metric.calculation.operands.every((operand) => targetResult.eligibleProductIds.includes(operand.productId))
          : Boolean(firstActiveProduct)))
      setMetricId(firstTargetableMetric?.id ?? '')
      setProductId(firstActiveProduct?.id ?? '')
      setReferenceProductId(firstActiveProduct?.id ?? '')
      setReferenceMetricId(metricResult.items.find((metric) => metric.active && !metric.calculation)?.id ?? '')
      setError('')
    }).catch((reason: unknown) => {
      if (!active) return
      setError(errorMessage(reason))
    }).finally(() => {
      if (active) setLoading(false)
    })
    return () => { active = false }
  }, [apiUrl])

  const childUnits = units.filter((unit) => unit.parentUnitId === assignedUnitId)
  const targetableProducts = products.filter((product) =>
    product.active && eligibleProductIds.includes(product.id))
  const targetableMetrics = metrics.filter((metric) => metric.active &&
    (metric.calculation
      ? metric.calculation.operands.every((operand) => eligibleProductIds.includes(operand.productId))
      : targetableProducts.length > 0))


  async function setTarget(event: FormEvent) {
    event.preventDefault()
    setTeamSaving(true)
    setError('')
    setTeamMessage('')
    try {
      const result = await apiRequest<{ item: LeaderTarget }>(apiUrl, '/v1/leader/targets', {
        method: 'POST',
        body: {
          metricId,
          ...(!metrics.find((metric) => metric.id === metricId)?.calculation ? { productId } : {}),
          period: targetPeriod,
          startDate: targetStartDate,
          endDate: targetEndDate,
          targetValue: Number(targetValue),
          targetMode,
          ...(targetMode === 'percentage' ? { referenceMetricId, referenceProductId } : {}),
        },
      })
      setTargets((current) => [...current, result.item])
      setTargetValue('')
      setTeamMessage('Target saved for your assigned organization unit.')
    } catch (reason) {
      setError(errorMessage(reason))
    } finally {
      setTeamSaving(false)
    }
  }

  async function createChildUnit(event: FormEvent) {
    event.preventDefault()
    setTeamSaving(true)
    setError('')
    setTeamMessage('')
    try {
      const result = await apiRequest<{ item: LeaderUnit }>(apiUrl, '/v1/leader/org-units', {
        method: 'POST',
        body: {
          name: childName,
          type: childType,
          ...(childJurisdiction ? { jurisdiction: childJurisdiction } : {}),
          assignedProductIds: childProductIds,
        },
      })
      setUnits((current) => [...current, result.item])
      setChildProductIds([])
      setInviteUnitId(result.item.id)
      setChildName('')
      setChildType('')
      setChildJurisdiction(undefined)
      setTeamMessage(`${result.item.name} added beneath your assigned unit.`)
    } catch (reason) {
      setError(errorMessage(reason))
    } finally {
      setTeamSaving(false)
    }
  }

  async function saveChildProducts(unit: LeaderUnit, productIds: string[]) {
    setError('')
    setTeamMessage('')
    try {
      const result = await apiRequest<{ item: { assignedProductIds?: string[] } }>(
        apiUrl,
        `/v1/leader/org-units/${encodeURIComponent(unit.id)}/products`,
        { method: 'PUT', body: { assignedProductIds: productIds } },
      )
      setUnits((current) => current.map((item) => item.id === unit.id
        ? { ...item, assignedProductIds: result.item.assignedProductIds ?? productIds }
        : item))
      setTeamMessage(`Products updated for ${unit.name}.`)
    } catch (reason) {
      setError(errorMessage(reason))
    }
  }

  async function inviteChildLeader(event: FormEvent) {
    event.preventDefault()
    setLeaderContactAttempted(true)
    setTeamSaving(true)
    setError('')
    setTeamMessage('')
    try {
      const result = await apiRequest<{ invitedLeader: string; message: string }>(
        apiUrl,
        `/v1/leader/org-units/${encodeURIComponent(inviteUnitId)}/leaders`,
        { method: 'POST', body: { leaderEmail, leaderName, leaderPhoneNumber, existingUser: leaderExistingUser } },
      )
      setUnits((current) => current.map((unit) => unit.id === inviteUnitId
        ? {
            ...unit,
            leaderContacts: [
              ...(unit.leaderContacts ?? []).filter((leader) =>
                leader.email.toLowerCase() !== result.invitedLeader.toLowerCase()),
              {
                email: result.invitedLeader,
                ...(leaderName.trim() ? { name: leaderName.trim() } : {}),
                ...(leaderPhoneNumber.trim() ? { phoneNumber: leaderPhoneNumber.trim() } : {}),
              },
            ],
          }
        : unit))
      setLeaderEmail('')
      setLeaderName('')
      setLeaderPhoneNumber('')
      setLeaderContactAttempted(false)
      setTeamMessage(result.message)
    } catch (reason) {
      setError(errorMessage(reason))
    } finally {
      setTeamSaving(false)
    }
  }

  async function removeChildLeader(unit: LeaderUnit, leaderEmailToRemove: string) {
    setError('')
    setTeamMessage('')
    try {
      await apiRequest(
        apiUrl,
        `/v1/leader/org-units/${encodeURIComponent(unit.id)}/leaders/${encodeURIComponent(leaderEmailToRemove)}`,
        { method: 'DELETE' },
      )
      const removed = leaderEmailToRemove.toLowerCase()
      setUnits((current) => current.map((item) => item.id === unit.id
        ? {
            ...item,
            leaderContacts: (item.leaderContacts ?? []).filter((leader) => leader.email.toLowerCase() !== removed),
          }
        : item))
      setTeamMessage(`${leaderEmailToRemove} was removed as leader of ${unit.name}.`)
    } catch (reason) {
      setError(errorMessage(reason))
    }
  }

  const selectedMetric = metrics.find((metric) => metric.id === metricId)
  const selectedReferenceMetric = metrics.find((metric) => metric.id === referenceMetricId)
  const assignedUnit = units.find((unit) => unit.id === assignedUnitId)
  const assignedUnitName = assignedUnit?.name ?? 'your assigned unit'
  const assignedJurisdiction = assignedUnit?.jurisdiction?.boundaryName
  return (
    <main className="leader-workspace">
      <header className="leader-topbar">
        <a className="brand" href="#" onClick={(event) => event.preventDefault()}><BrandMark /><span>Juu<span className="brand-period">.</span></span></a>
        <div><span className="connection-dot" /> Team leader workspace <button className="secondary-button" onClick={() => { void onSignOut() }}>Sign out</button></div>
      </header>
      <div className="leader-content">
        <p className="eyebrow">TEAM LEADER · {email}</p>
        <h1>Your team workspace</h1>
        <p className="subheading">Manage the next level beneath your assigned jurisdiction, set your own product targets, and review performance within your reporting scope.</p>
        {(error || teamMessage) && (
          <div className="leader-feedback" role={error ? 'alert' : 'status'}>
            {error
              ? <div className="error-banner"><span>!</span>{error}</div>
              : <p className="success-message">{teamMessage}</p>}
          </div>
        )}
        <section className="surface leader-team">
          <p className="eyebrow">YOUR ASSIGNED JURISDICTION</p>
          <h2>{assignedUnitName}</h2>
          <p>{assignedUnit?.type}{assignedJurisdiction ? ` · ${assignedJurisdiction}` : ' · No geographic boundary assigned'} ·           Your targets are automatically tied to this unit.</p>
                   {loading
                     ? null
                     : products.length > 0
                       ? <p><strong>Products assigned to this unit:</strong> {products.map((product) => product.name).join(', ')}</p>
                       : <div className="callout-warning"><strong>No products are assigned to {assignedUnitName} yet.</strong> The company admin (or the leader of the unit above) must assign products to it before you can set targets or hand products to your team. If you lead more than one team, use the <b>Team</b> selector at the top of the page to switch.</div>}
                 </section>
        <section className="surface leader-team">
          <OrganizationDirectory
            units={units}
            initialUnitId={assignedUnitId}
            title="Your reporting tree"
            description="Select your unit or a team beneath you to view its details. Only your assigned unit and its descendants are shown."
            products={products}
            getAssignableProducts={(unit) => unit.parentUnitId === assignedUnitId ? products.filter((product) => product.active) : undefined}
            onSaveProducts={saveChildProducts}
            onRemoveLeader={removeChildLeader}
            canRemoveLeaders={(unit) => unit.parentUnitId === assignedUnitId}
          />
        </section>
        <section className="surface leader-team">
          <p className="eyebrow">GROW YOUR TEAM</p>
          <h2>Create the next level beneath your unit</h2>
          <p>You can add direct child units under your assigned area and invite the leader for each one. That leader can build the next level beneath their unit. You cannot create or assign units elsewhere in the company.</p>
          <form className="stack-form" onSubmit={createChildUnit}>
            <div className="inline-fields">
              <label className="form-field"><span>Team or jurisdiction name</span><input value={childName} onChange={(event) => setChildName(event.target.value)} maxLength={128} placeholder="e.g. Mwea branch" required /></label>
              <label className="form-field"><span>Unit type</span><input value={childType} onChange={(event) => setChildType(event.target.value)} maxLength={64} placeholder="e.g. Branch team" required /></label>
            </div>
            <GeoBoundaryPicker value={childJurisdiction} onChange={setChildJurisdiction} />
            <div className="form-field"><span>Products assigned to this unit (from your own assignment)</span><ProductAssignmentPicker products={products.filter((product) => product.active)} value={childProductIds} onChange={setChildProductIds} emptyText="No products have been assigned to you yet." /></div>
            <button className="primary-button" disabled={teamSaving || loading || !assignedUnitId}>{teamSaving ? 'Saving…' : 'Add direct child unit'} <span>＋</span></button>
          </form>
          <form className="inline-fields leader-invite-form" onSubmit={inviteChildLeader}>
            <label className="form-field"><span>Unit to lead</span><select value={inviteUnitId} onChange={(event) => setInviteUnitId(event.target.value)} required><option value="">Choose one of your direct child units</option>{childUnits.map((unit) => <option key={unit.id} value={unit.id}>{unit.name}</option>)}</select></label>
            <label className="existing-user-toggle"><input type="checkbox" checked={leaderExistingUser} onChange={(event) => setLeaderExistingUser(event.target.checked)} /> Existing Juu user — link without sending an invitation</label>
            <label className="form-field"><span>Leader full name (optional)</span><input value={leaderName} onChange={(event) => setLeaderName(event.target.value)} maxLength={128} autoComplete="name" disabled={leaderExistingUser} /></label>
            <label className="form-field"><span>Next-level leader email</span><input type="email" value={leaderEmail} onChange={(event) => setLeaderEmail(event.target.value)} maxLength={254} required /></label>
            <label className="form-field"><span>Leader phone number (optional)</span><input type="tel" value={leaderPhoneNumber} onChange={(event) => setLeaderPhoneNumber(event.target.value)} maxLength={16} pattern="[+][1-9][0-9]{1,14}" title="Use international format, for example +254711852707" placeholder="+254711852707" autoComplete="tel" /></label>
            <button className="secondary-button" disabled={teamSaving || childUnits.length === 0}>{teamSaving ? 'Sending…' : 'Invite next-level leader'} <span>→</span></button>
            {leaderContactAttempted && (!leaderName.trim() || !leaderPhoneNumber.trim()) && (
              <div className="callout-warning invite-contact-warning" role="alert">
                <strong>Contact details missing.</strong> The invitation will still be sent by email, but any blank name or phone number will not be available in the organization list.
              </div>
            )}
          </form>
        </section>
        <section className="surface leader-team">
          <p className="eyebrow">YOUR UNIT TARGETS</p>
          <h2>Set a target for {assignedUnitName}</h2>
          <p>Choose from the products assigned to you. Juu ties your target to your signed-in profile and assigned unit; the units beneath you can only work with the products you assign to them.</p>
          {targetableProducts.length === 0 && (
            <div className="callout-warning" role="status">
              <strong>No products are assigned to you yet.</strong> The leader above you must assign products to your unit first.
            </div>
          )}
          <form className="stack-form" onSubmit={setTarget}>
            <div className="inline-fields">
              {!selectedMetric?.calculation
                ? <label className="form-field"><span>Product assigned to you</span><select value={productId} onChange={(event) => { setProductId(event.target.value) }} required><option value="">Select a product</option>{targetableProducts.map((product) => <option key={product.id} value={product.id}>{product.name}</option>)}</select></label>
                : <div className="callout-warning"><strong>Product scope is built in.</strong> This calculated metric already specifies its component products.</div>}
              <label className="form-field"><span>Company metric</span><select value={metricId} onChange={(event) => { setMetricId(event.target.value) }} required><option value="">Select a metric</option>{targetableMetrics.map((metric) => <option key={metric.id} value={metric.id}>{metric.name} ({metric.unit})</option>)}</select></label>
            </div>
            <label className="form-field"><span>Target style</span><select value={targetMode} onChange={(event) => { setTargetMode(event.target.value as typeof targetMode) }}><option value="fixed">Fixed value</option><option value="percentage">Percentage of another product metric</option></select></label>
            {targetMode === 'percentage' && <div className="inline-fields">
              <label className="form-field"><span>Reference product</span><select value={referenceProductId} onChange={(event) => { setReferenceProductId(event.target.value) }} required><option value="">Select a product</option>{targetableProducts.map((product) => <option key={product.id} value={product.id}>{product.name}</option>)}</select></label>
              <label className="form-field"><span>Reference metric</span><select value={referenceMetricId} onChange={(event) => { setReferenceMetricId(event.target.value) }} required><option value="">Select a metric</option>{metrics.filter((metric) => metric.active && !metric.calculation).map((metric) => <option key={metric.id} value={metric.id}>{metric.name} ({metric.unit})</option>)}</select></label>
            </div>}
            <div className="inline-fields">
              <label className="form-field"><span>Reporting period</span><select value={targetPeriod} onChange={(event) => setTargetPeriod(event.target.value as LeaderTarget['period'])}><option value="day">Day</option><option value="week">Week</option><option value="month">Month</option><option value="quarter">Quarter</option><option value="year">Year</option></select></label>
              <label className="form-field"><span>{targetMode === 'percentage' ? 'Minimum share target (%)' : `Target value (${selectedMetric?.unit ?? 'metric unit'})`}</span><input type="number" min={targetMode === 'percentage' ? 0 : undefined} step="any" value={targetValue} onChange={(event) => { setTargetValue(event.target.value) }} required /></label>
            </div>
            {targetMode === 'percentage' && selectedMetric && selectedReferenceMetric && selectedMetric.unit !== selectedReferenceMetric.unit && <div className="callout-warning" role="alert"><strong>Units must match.</strong> Percentage targets can only compare metrics with compatible units.</div>}
            <div className="inline-fields">
              <label className="form-field"><span>Start date</span><input type="date" value={targetStartDate} onChange={(event) => { setTargetStartDate(event.target.value) }} required /></label>
              <label className="form-field"><span>End date</span><input type="date" value={targetEndDate} onChange={(event) => { setTargetEndDate(event.target.value) }} required /></label>
            </div>
            <button className="primary-button" disabled={teamSaving || loading || !assignedUnitId || targetableProducts.length === 0 || targetableMetrics.length === 0 || targetMode === 'percentage' && (!referenceMetricId || !referenceProductId || selectedMetric?.unit !== selectedReferenceMetric?.unit)}>{teamSaving ? 'Saving…' : 'Set target for my unit'} <span>＋</span></button>
          </form>
          {targets.length > 0 && (
            <div className="resource-list">
              {targets.map((target) => {
                const product = products.find((entry) => entry.id === target.productId)
                const metric = metrics.find((entry) => entry.id === target.metricId)
                const referenceMetric = metrics.find((entry) => entry.id === target.referenceMetricId)
                const referenceProduct = products.find((entry) => entry.id === target.referenceProductId)
                return <div className="resource-row" key={target.id}>
                  <span className="resource-icon">◎</span>
                  <span className="resource-copy">
                    <strong>{target.productId ? product?.name ?? 'Product' : 'Combined products'} · {metric?.name ?? 'Metric'}: {target.targetValue}{target.targetMode === 'percentage' ? `% of ${referenceProduct?.name ?? 'reference product'} · ${referenceMetric?.name ?? 'reference metric'}` : ` ${metric?.unit ?? ''}`}</strong>
                    <small>{target.period} · {target.startDate} to {target.endDate} · {assignedUnitName}</small>
                    <code>{target.id}</code>
                  </span>
                </div>
              })}
            </div>
          )}
        </section>
        <PerformanceWorkspace
          apiUrl={apiUrl}
          scope="leader"
          metrics={metrics}
          products={products}
          units={units}
          targets={targets}
          eligibleProductIds={eligibleProductIds}
          rootUnitId={assignedUnitId}
          rootLabel={assignedUnitName}
        />
      </div>
    </main>
  )
}

function dateOffset(days: number): string {
  const date = new Date()
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong. Please try again.'
}
