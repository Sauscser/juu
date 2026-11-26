import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { apiRequest } from './api'
import { BrandMark } from './BrandMark'
import { PerformanceWorkspace } from './PerformanceWorkspace'
import { GeoBoundaryPicker, type GeoBoundaryGeometry, type GeoBoundarySelection } from './GeoBoundaryPicker'
import { OrganizationDirectory } from './OrganizationDirectory'
import { ProductAssignmentPicker } from './ProductAssignmentPicker'
import { AllocatedAreaInput } from './AllocatedAreaInput'
import { eventHistoryForProduct } from './productContract'

type Resource = 'products' | 'locations' | 'metrics' | 'targets' | 'org-units'
type CaptureMode = 'disabled' | 'optional' | 'required'
type FieldType = 'string' | 'number' | 'boolean'
type FieldRole = 'dimension' | 'measure' | 'pseudonymous_id'
type Aggregation = 'sum' | 'count' | 'average' | 'min' | 'max'
type Formula =
  | { type: 'field'; key: string }
  | { type: 'constant'; value: number }
  | { type: 'operation'; operator: 'add' | 'subtract' | 'multiply' | 'divide'; operands: [Formula, Formula] }
type EventField = {
  key: string
  label: string
  description: string
  type: FieldType
  role: FieldRole
  required: boolean
  unit?: string
  aggregation?: Aggregation
}

function formatKes(value: number): string {
  return new Intl.NumberFormat('en-KE', {
    style: 'currency',
    currency: 'KES',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value)
}

function formatPresentationReads(value: number): string {
  return value.toLocaleString(undefined, { maximumFractionDigits: 3 })
}
type EventType = { key: string; label: string; description: string; productIds?: string[]; fields: EventField[] }
type EventContract = {
  version: number
  standardFields: { senderLocation: CaptureMode; reportingLocation: CaptureMode }
  eventTypes: EventType[]
}
type VersionedEventContract = { version: number; contract: EventContract }
type Product = {
  id: string
  name: string
  description?: string
  createdBy?: {
    subject: string
    email?: string
    name?: string
    hierarchyLevel: 'company' | 'organization-unit'
    orgUnitId?: string
  }
  active: boolean
}
type Location = {
  id: string
  name: string
  description?: string
  kind: 'region' | 'point'
  parentLocationId?: string
  latitude?: number
  longitude?: number
  active: boolean
}
type Metric = {
  id: string
  name: string
  description: string
  unit: string
  direction: 'higher' | 'lower'
  contractVersion?: number
  eventType?: string
  formula?: Formula
  calculation?: {
    operator: 'add' | 'subtract' | 'multiply' | 'divide'
    operands: [{ metricId: string; productId: string }, { metricId: string; productId: string }]
  }
  aggregation?: 'sum' | 'average' | 'min' | 'max' | 'count'
  active: boolean
}
type Target = {
  id: string
  metricId: string
  productId?: string
  locationId?: string
  orgUnitId?: string
  period: 'day' | 'week' | 'month' | 'quarter' | 'year'
  startDate: string
  endDate: string
  targetValue: number
  targetMode?: 'fixed' | 'percentage'
  referenceMetricId?: string
  referenceProductId?: string
  warningThreshold?: number
  createdBy?: {
    subject: string
    email?: string
    name?: string
    hierarchyLevel: 'company' | 'organization-unit'
    orgUnitId?: string
  }
  active: boolean
}
type OrganizationUnit = {
  id: string
  name: string
  type: string
  parentUnitId?: string
  jurisdiction?: GeoBoundarySelection
  leaders?: string[]
  leaderContacts?: Array<{ name?: string; email: string; phoneNumber?: string }>
  assignedProductIds?: string[]
  active: boolean
}
type PerformanceReport = {
  metric: { name: string; unit: string; direction?: 'higher' | 'lower'; aggregation?: string }
  range: { from: string; to: string; bucket: ReportBucket }
  summary: { value: number | null; matchedEvents: number; calculatedEvents: number; excludedEvents: number }
  timeSeries: Array<{ period: string; value: number; events: number }>
  products: Array<{ productId: string; value: number; events: number }>
  organizationUnits: Array<{ orgUnitId: string; value: number; events: number }>
  senderLocationCells: Array<{ id: string; latitude: number; longitude: number; value: number; events: number }>
  suppressedSenderLocationCellCount: number
  calculation?: {
    kind: 'metric-operation' | 'percentage-of-reference'
    zeroReferencePeriods?: number
    missingReferencePeriods?: number
  }
}
type ReportBucket = 'day' | 'week' | 'month' | 'quarter' | 'year'
type ConfigItem = (Product | Location | Metric | Target | OrganizationUnit) & { resource?: Resource }
type IntegrationKey = { integrationId: string; active: boolean; createdAt: string; revokedAt?: string }
type BillingSummary = {
  currency: 'KES'
  ratesConfigured: boolean
  paymentsConfigured: boolean
  billingEnabled: boolean
  rates?: { ingestionKesPer1000: number; presentationKesPer1000: number }
  nextRates?: {
    effectiveMonth: string
    ingestionKesPer1000: number
    presentationKesPer1000: number
  }
  currentMonth: {
    month: string
    ingestionCalls: number
    presentationCalls: number
    estimatedAmountKes: number | null
  }
  invoices: Array<{
    invoiceNumber: string
    month: string
    issuedAt: string
    dueAt: string
    ingestionCalls: number
    presentationCalls: number
    totalAmountKes: number
    paymentStatus: 'paid' | 'pending' | 'failed' | 'overdue' | 'unpaid' | 'no balance'
    paymentSource?: 'manual'
    paymentMethod?: string
    paymentReference?: string
    checkoutUrl?: string
  }>
}

const blankContract = (): EventContract => ({
  version: 0,
  standardFields: { senderLocation: 'optional', reportingLocation: 'disabled' },
  eventTypes: [],
})

const navigation: Array<{ id: string; label: string; group: string; disabled?: boolean }> = [
  { id: 'overview', label: 'Overview', group: 'Workspace' },
  { id: 'organization', label: 'Organization', group: 'Configure' },
  { id: 'products', label: 'Products', group: 'Configure' },
  { id: 'contract', label: 'Event contract', group: 'Configure' },
  { id: 'metrics', label: 'Metrics', group: 'Configure' },
  { id: 'targets', label: 'Targets', group: 'Configure' },
  { id: 'integrations', label: 'Integration keys', group: 'Connect' },
  { id: 'developer', label: 'Developer guide', group: 'Connect' },
  { id: 'performance', label: 'Performance', group: 'Workspace' },
  { id: 'billing', label: 'Billing', group: 'Workspace' },
]

export function AdminApp({
  apiUrl,
  email,
  onSignOut,
}: {
  apiUrl: string
  email: string
  onSignOut: () => void | Promise<void>
}) {
  const [page, setPage] = useState(() => {
    if (new URLSearchParams(window.location.search).get('billing') === 'return') return 'billing'
    const state: unknown = window.history.state
    return isAdminNavigationState(state) ? state.juuAdminPage : 'overview'
  })
  const [canGoBack, setCanGoBack] = useState(() => {
    const state: unknown = window.history.state
    return isAdminNavigationState(state) && state.juuAdminDepth > 0
  })
  const [contract, setContract] = useState<EventContract>(blankContract)
  const [contractAvailable, setContractAvailable] = useState(false)
  const [contractLoading, setContractLoading] = useState(true)
  const [contractError, setContractError] = useState('')
  const [companyName, setCompanyName] = useState('Loading company…')
  const [companyProfileError, setCompanyProfileError] = useState('')
  const [accountBilling, setAccountBilling] = useState<BillingSummary>()
  const [accountBillingError, setAccountBillingError] = useState('')
  const activePage = navigation.find((item) => item.id === page)
  const pendingInvoices = accountBilling?.invoices.filter((invoice) =>
    ['unpaid', 'pending', 'failed', 'overdue'].includes(invoice.paymentStatus) &&
    invoice.totalAmountKes > 0) ?? []
  const pendingInvoiceTotal = pendingInvoices.reduce(
    (total, invoice) => total + invoice.totalAmountKes,
    0,
  )

  const navigateTo = useCallback((nextPage: string) => {
    if (nextPage === page || !navigation.some((item) => item.id === nextPage)) return
    const state: unknown = window.history.state
    const depth = isAdminNavigationState(state) ? state.juuAdminDepth : 0
    window.history.pushState({ juuAdminPage: nextPage, juuAdminDepth: depth + 1 }, '')
    setPage(nextPage)
    setCanGoBack(true)
  }, [page])

  useEffect(() => {
    const state: unknown = window.history.state
    if (!isAdminNavigationState(state)) {
      window.history.replaceState({ juuAdminPage: page, juuAdminDepth: 0 }, '')
    }
    const handlePopState = (event: PopStateEvent) => {
      const nextState: unknown = event.state
      if (!isAdminNavigationState(nextState)) {
        setPage('overview')
        setCanGoBack(false)
        return
      }
      setPage(nextState.juuAdminPage)
      setCanGoBack(nextState.juuAdminDepth > 0)
    }
    window.addEventListener('popstate', handlePopState)
    return () => window.removeEventListener('popstate', handlePopState)
  }, [])

  useEffect(() => {
    let active = true
    void apiRequest<{ company: { name: string } }>(apiUrl, '/v1/admin/company-profile')
      .then(({ company }) => {
        if (!active) return
        setCompanyName(company.name)
        setCompanyProfileError('')
      })
      .catch((error: unknown) => {
        if (!active) return
        setCompanyProfileError(errorMessage(error))
        console.error('Unable to load the company profile', error)
      })
    return () => { active = false }
  }, [apiUrl])

  const loadAccountBilling = useCallback(async () => {
    try {
      const result = await apiRequest<BillingSummary>(apiUrl, '/v1/admin/billing')
      setAccountBilling(result)
      setAccountBillingError('')
    } catch (error) {
      setAccountBillingError(errorMessage(error))
      console.error('Unable to load the company billing summary', error)
    }
  }, [apiUrl])

  useEffect(() => {
    void loadAccountBilling()
  }, [page, loadAccountBilling])

  const loadContract = useCallback(async () => {
    setContractLoading(true)
    setContractError('')
    try {
      const result = await apiRequest<{ contract: EventContract }>(apiUrl, '/v1/admin/event-contract')
      setContract(result.contract)
      setContractAvailable(true)
      setContractError('')
    } catch (error) {
      if (error instanceof Error && 'status' in error && error.status === 404) {
        setContract(blankContract())
        setContractAvailable(false)
        setContractError('')
        return
      }
      setContractError(errorMessage(error))
      throw error
    } finally {
      setContractLoading(false)
    }
  }, [apiUrl])

  useEffect(() => {
    loadContract().catch((error: unknown) => {
      console.error('Unable to load the event contract', error)
    })
  }, [loadContract])

  async function logOut() {
    await onSignOut()
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="#" onClick={(event) => { event.preventDefault(); navigateTo('overview') }}>
          <BrandMark />
          <span>Juu<span className="brand-period">.</span></span>
        </a>
        <div className="workspace-switcher">
          <span className="workspace-icon">C</span>
          <span><small>COMPANY WORKSPACE</small><strong>{companyProfileError ? 'Company unavailable' : companyName}</strong></span>
          <span className="chevron">⌄</span>
        </div>
        <nav aria-label="Main navigation">
          {['Workspace', 'Configure', 'Connect'].map((group) => (
            <div className="nav-group" key={group}>
              <p className="nav-caption">{group}</p>
              {navigation.filter((item) => item.group === group).map((item) => (
                <button
                  key={item.id}
                  className={`nav-item ${page === item.id ? 'selected' : ''}`}
                  disabled={item.disabled}
                  onClick={() => navigateTo(item.id)}
                >
                  <span className="nav-glyph">{navGlyph(item.id)}</span>
                  <span>{item.label}</span>
                  {item.disabled && <span className="soon-tag">Soon</span>}
                  {item.id === 'billing' && pendingInvoices.length > 0 && (
                    <span className="billing-nav-badge">{pendingInvoices.length}</span>
                  )}
                </button>
              ))}
            </div>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="help-card">
            <span className="help-spark">✳</span>
            <strong>Need a hand?</strong>
            <span>Get started with the developer guide.</span>
            <button onClick={() => navigateTo('developer')}>View guide <span>↗</span></button>
          </div>
          <button
            className={`account-billing-summary${pendingInvoices.length ? ' has-pending-bills' : ''}`}
            onClick={() => navigateTo('billing')}
            title={accountBillingError ? `Billing summary unavailable: ${accountBillingError}` : 'Open company billing'}
          >
            <span className="account-billing-icon">$</span>
            <span>
              <strong>{accountBillingError
                ? 'Billing summary unavailable'
                : pendingInvoices.length
                  ? `${pendingInvoices.length} pending ${pendingInvoices.length === 1 ? 'bill' : 'bills'}`
                  : 'No pending bills'}</strong>
              <small>{accountBillingError
                ? 'Select to retry in Billing'
                : pendingInvoices.length
                  ? `KES ${formatKes(pendingInvoiceTotal)} outstanding`
                  : 'View usage and invoices'}</small>
            </span>
            {pendingInvoices.length > 0 && <span className="account-billing-count">{pendingInvoices.length}</span>}
          </button>
          <div className="account-row">
            <span className="avatar">{email.slice(0, 1).toUpperCase()}</span>
            <span className="account-email" title={email}>{email}</span>
            <button className="icon-button" aria-label="Sign out" title="Sign out" onClick={logOut}>↗</button>
          </div>
        </div>
      </aside>
      <main className="main-panel">
        <header className="topbar">
          <div className="topbar-navigation">
            {canGoBack && <button className="back-button" onClick={() => window.history.back()}><span aria-hidden="true">←</span> Back</button>}
            <div className="breadcrumbs"><span>Workspace</span><span>/</span><strong>{activePage?.label}</strong></div>
          </div>
          <div className="topbar-right"><span className="connection-dot" /> Secure company workspace</div>
        </header>
        <div className="page-content">
          {companyProfileError && <ErrorBanner message={`Unable to load the company profile: ${companyProfileError}`} />}
          {contractError && <ErrorBanner message={`Unable to load the event contract: ${contractError}`} />}
          {page === 'overview' && <Overview onNavigate={navigateTo} />}
          {page === 'products' && (
            <ProductsPage
              apiUrl={apiUrl}
              contract={contract}
              contractAvailable={contractAvailable}
              contractLoading={contractLoading}
              contractError={contractError}
              onRefreshContract={loadContract}
              onNavigate={navigateTo}
            />
          )}
          {page === 'organization' && <OrganizationPage apiUrl={apiUrl} companyName={companyName} />}
          {page === 'contract' && (
            <ContractPage
              apiUrl={apiUrl}
              contract={contract}
              available={contractAvailable}
              onSaved={loadContract}
            />
          )}
          {page === 'metrics' && <MetricsPage apiUrl={apiUrl} contract={contract} onNavigate={navigateTo} />}
          {page === 'targets' && <TargetsPage apiUrl={apiUrl} />}
          {page === 'integrations' && <IntegrationKeysPage apiUrl={apiUrl} />}
          {page === 'developer' && <DeveloperGuide apiUrl={apiUrl} contract={contract} />}
          {page === 'performance' && <PerformancePage apiUrl={apiUrl} />}
          {page === 'billing' && <BillingPage apiUrl={apiUrl} />}
        </div>
        <footer className="footer"><span>Juu</span><span>Securely configured for your company</span><span>Need help? <button onClick={() => navigateTo('developer')}>Developer guide</button></span></footer>
      </main>
    </div>
  )
}

function Overview({ onNavigate }: { onNavigate: (page: string) => void }) {
  const steps = [
    { number: '01', title: 'Build your organization', copy: 'Set jurisdictions and leadership structure first. Each leader can create the next level beneath them.', page: 'organization', status: 'Start here' },
    { number: '02', title: 'Set up your products', copy: 'Only the CEO adds products to the shared company catalog. Team leaders work with the products the CEO created.', page: 'products', status: 'Next' },
    { number: '03', title: 'Describe your events', copy: 'Choose the values partner systems should send.', page: 'contract', status: 'Configure' },
    { number: '04', title: 'Define meaningful metrics', copy: 'Turn declared measures into business performance indicators.', page: 'metrics', status: 'Configure' },
    { number: '05', title: 'Set company targets', copy: 'Set the company-wide targets first; leaders cascade targets for selected products down their teams.', page: 'targets', status: 'Team' },
  ]
  return (
    <>
      <div className="welcome-row">
        <div><p className="eyebrow">COMPANY WORKSPACE</p><h1>Good to have you here.</h1><p className="subheading">Build the picture behind your business performance.</p></div>
        <div className="date-chip"><span className="date-icon">◷</span> Setup in progress</div>
      </div>
      <div className="hero-card">
        <div className="hero-copy">
          <span className="hero-kicker"><span /> YOUR PERFORMANCE, IN CONTEXT</span>
          <h2>Build your organization<br />before setting targets.</h2>
          <p>Start with your jurisdictions and leadership levels. The CEO invites the first-level leaders; each leader can build the next level within their own area.</p>
          <button className="primary-button" onClick={() => onNavigate('organization')}>Build your organization <span>→</span></button>
        </div>
        <div className="hero-art" aria-hidden="true">
          <div className="art-ring ring-one" /><div className="art-ring ring-two" />
          <div className="art-orbit orbit-one" /><div className="art-orbit orbit-two" />
          <span className="art-dot dot-one" /><span className="art-dot dot-two" /><span className="art-dot dot-three" />
          <div className="art-center"><span>u</span></div>
          <div className="art-label label-top">LEADERS <span>↗</span></div>
          <div className="art-label label-bottom">JURISDICTIONS <span>↗</span></div>
        </div>
      </div>
      <section className="setup-section">
        <div className="section-heading"><div><p className="eyebrow">YOUR FIRST STEPS</p><h2>Build your foundation</h2></div><span className="progress-label">5 steps <span>·</span> to get started</span></div>
        <div className="setup-grid">
          {steps.map((step) => (
            <button className="setup-card" key={step.number} onClick={() => onNavigate(step.page)}>
              <span className="step-number">{step.number}</span><span className="step-status">{step.status} <span>↗</span></span>
              <strong>{step.title}</strong><span className="step-copy">{step.copy}</span>
            </button>
          ))}
        </div>
      </section>
      <div className="privacy-note"><span className="privacy-icon">◈</span><span><strong>Your data stays yours.</strong> Juu uses the events your partner sends to provide company-level performance insights. Direct personal identifiers are not needed for map analysis.</span><button onClick={() => onNavigate('developer')}>How integrations work →</button></div>
    </>
  )
}

function ProductsPage({
  apiUrl,
  contract,
  contractAvailable,
  contractLoading,
  contractError,
  onRefreshContract,
  onNavigate,
}: {
  apiUrl: string
  contract: EventContract
  contractAvailable: boolean
  contractLoading: boolean
  contractError: string
  onRefreshContract: () => Promise<void>
  onNavigate: (page: string) => void
}) {
  const collection = useCollection<Product>(apiUrl, 'products')
  const orgUnits = useCollection<OrganizationUnit>(apiUrl, 'org-units')
  const metrics = useCollection<Metric>(apiUrl, 'metrics')
  const targets = useCollection<Target>(apiUrl, 'targets')
  const organizationReady = orgUnits.items.some((unit) => unit.active)
  const allProducts = collection.items
  const [selectedProductId, setSelectedProductId] = useState('')
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [saving, setSaving] = useState(false)
  const [contractVersions, setContractVersions] = useState<VersionedEventContract[]>([])
  const [contractVersionsLoading, setContractVersionsLoading] = useState(true)
  const [contractVersionsError, setContractVersionsError] = useState('')
  const [deletingProductId, setDeletingProductId] = useState('')
  const [productDeletionMessage, setProductDeletionMessage] = useState('')

  const refreshContractVersions = useCallback(async () => {
    setContractVersionsLoading(true)
    setContractVersionsError('')
    try {
      let cursor: string | undefined
      const all: VersionedEventContract[] = []
      do {
        const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''
        const result = await apiRequest<{ items: VersionedEventContract[]; nextCursor?: string }>(
          apiUrl,
          `/v1/admin/event-contract/versions${query}`,
        )
        all.push(...result.items)
        cursor = result.nextCursor
      } while (cursor)
      all.sort((first, second) => first.version - second.version)
      setContractVersions(all)
    } catch (reason) {
      setContractVersionsError(errorMessage(reason))
      throw reason
    } finally {
      setContractVersionsLoading(false)
    }
  }, [apiUrl])

  useEffect(() => {
    onRefreshContract().catch((error: unknown) => {
      console.error('Unable to refresh the product event contract', error)
    })
    refreshContractVersions().catch((error: unknown) => {
      console.error('Unable to load event contract history', error)
    })
  }, [onRefreshContract, refreshContractVersions])

  useEffect(() => {
    if (!allProducts.some((product) => product.id === selectedProductId)) {
      setSelectedProductId(allProducts.find((product) => product.active)?.id ?? allProducts[0]?.id ?? '')
    }
  }, [allProducts, selectedProductId])

  const selectedProduct = allProducts.find((product) => product.id === selectedProductId)
  const selectedEventHistory = selectedProduct
    ? eventHistoryForProduct(
      contractVersions.map(({ version, contract: versionContract }) => ({
        version,
        eventTypes: versionContract.eventTypes,
      })),
      selectedProduct.id,
    )
    : []
  const selectedEventKeys = new Set(selectedEventHistory.map(({ event }) => event.key))
  const selectedMetrics = selectedProduct
    ? metrics.items.filter((metric) => metric.calculation
      ? metric.calculation.operands.some((operand) => operand.productId === selectedProduct.id)
      : Boolean(metric.eventType && selectedEventKeys.has(metric.eventType) &&
        (metric.contractVersion === undefined || selectedEventHistory.some(({ event, versions }) =>
          event.key === metric.eventType && versions.includes(metric.contractVersion!)))))
    : []
  const metricById = new Map(metrics.items.map((metric) => [metric.id, metric]))
  const selectedTargets = selectedProduct
    ? targets.items.filter((target) => {
      const metric = metricById.get(target.metricId)
      return target.productId === selectedProduct.id ||
        target.referenceProductId === selectedProduct.id ||
        metric?.calculation?.operands.some((operand) => operand.productId === selectedProduct.id)
    })
    : []

  async function submit(event: FormEvent) {
    event.preventDefault()
    setSaving(true)
    try {
      await apiRequest(apiUrl, '/v1/admin/config/products',  { method: 'POST', body: { name, description } })
      setName('')
      setDescription('')
      await collection.refresh()
    } catch (error) {
      collection.setError(errorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  async function permanentlyDeleteProduct(product: Product) {
    const confirmed = window.confirm(
      `Permanently delete “${product.name}” and its related metrics, targets and unit assignments? ` +
      'A new active contract version will remove its event links; historical contract versions and ingested events will be preserved. This cannot be undone.',
    )
    if (!confirmed) return
    setDeletingProductId(product.id)
    setProductDeletionMessage('')
    collection.setError('')
    try {
      const result = await apiRequest<{
        deletedProduct: string
        deletedMetrics: number
        deletedTargets: number
        updatedOrganizationUnits: number
        activeContractVersion?: number
        activeContractRemoved: boolean
      }>(
        apiUrl,
        `/v1/admin/config/products/${encodeURIComponent(product.id)}/permanent`,
        { method: 'DELETE' },
      )
      const deletionSummary =
        `${result.deletedProduct} was permanently deleted, along with ${result.deletedMetrics} metric(s) and ` +
        `${result.deletedTargets} target(s) and updated ${result.updatedOrganizationUnits} organization unit(s). ` +
        `Historical events and contract versions were preserved.` +
        (result.activeContractVersion ? ` Active contract is now v${result.activeContractVersion}.` : '') +
        (result.activeContractRemoved ? ' No active event contract remains; publish a new contract to accept events.' : '')
      setProductDeletionMessage(deletionSummary)
      setSelectedProductId('')
      try {
        await Promise.all([
          collection.refresh(),
          orgUnits.refresh(),
          metrics.refresh(),
          targets.refresh(),
          onRefreshContract(),
          refreshContractVersions(),
        ])
      } catch (reason) {
        console.error('Unable to refresh product configuration after permanent deletion', reason)
        setProductDeletionMessage(`${deletionSummary} Refresh the page to reload the updated configuration.`)
      }
    } catch (reason) {
      collection.setError(errorMessage(reason))
    } finally {
      setDeletingProductId('')
    }
  }

  return (
    <ResourceLayout eyebrow="CONFIGURE" title="Products" intro="Select any product to review its saved event and custom-field history across contract versions, along with related metrics and targets. Inactive products remain available for historical review." count={allProducts.length}>
      {!orgUnits.loading && !organizationReady && (
        <div className="callout-warning">
          <strong>Set up the organization first.</strong> Product entries are recorded against the signed-in CEO. Add at least one active unit before creating products. <button onClick={() => onNavigate('organization')}>Build your organization →</button>
        </div>
      )}
      <div className="resource-grid">
        <section className="surface form-surface">
          <SectionTitle title="Add a product" copy="The catalog is shared company-wide; the backend records your signed-in profile as the creator." />
          <form className="stack-form" onSubmit={submit}>
            <FormField label="Product name" required><input value={name} onChange={(event) => setName(event.target.value)} maxLength={128} placeholder="e.g. Money transfers" required /></FormField>
            <FormField label="Description"><textarea value={description} onChange={(event) => setDescription(event.target.value)} maxLength={512} rows={3} placeholder="What does this product do?" /></FormField>
            <button className="primary-button" disabled={saving || orgUnits.loading || !organizationReady}>{saving ? 'Adding…' : 'Add product'} <span>＋</span></button>
          </form>
        </section>
        <section className="surface list-surface">
          <SectionTitle title="Your products" copy="Select a product to review every saved event contract version, its metrics and targets." />
          {productDeletionMessage && <p className="success-message" role="status">{productDeletionMessage}</p>}
          <ResourceState loading={collection.loading || orgUnits.loading} error={collection.error || orgUnits.error} empty={!allProducts.length} emptyText="No products yet. Add your first one to get started." onRetry={() => { void collection.refresh(); void orgUnits.refresh() }} />
          <div className="resource-list">
            {allProducts.map((item) => (
              <div className={`resource-row ${item.active ? '' : 'is-inactive'}`} key={item.id}>
                <button
                  type="button"
                  className={`product-select-button${selectedProductId === item.id ? ' selected' : ''}`}
                  aria-pressed={selectedProductId === item.id}
                  onClick={() => setSelectedProductId(item.id)}
                >
                  <span className="resource-icon">{item.name.slice(0, 1).toUpperCase()}</span>
                  <span className="resource-copy">
                    <strong>{item.name}</strong>
                    <small>{[
                      item.description || 'No description',
                      item.createdBy
                        ? `Added by ${item.createdBy.name || item.createdBy.email || 'company officer'} · ${
                          item.createdBy.hierarchyLevel === 'organization-unit'
                            ? orgUnits.items.find((unit) => unit.id === item.createdBy?.orgUnitId)?.name ?? 'assigned unit'
                            : 'company level'
                        }`
                        : undefined,
                    ].filter(Boolean).join(' · ')}</small>
                    <code>{item.id}</code>
                  </span>
                  <span className={`status-pill ${item.active ? 'active' : 'inactive'}`}><span />{item.active ? 'Active' : 'Inactive'}</span>
                </button>
                <div className="product-row-actions">
                  <button className={item.active ? 'text-danger' : 'text-button'} onClick={() => collection.toggle(item)}>{item.active ? 'Deactivate' : 'Restore'}</button>
                  {!item.active && <button
                    className="text-danger"
                    onClick={() => { void permanentlyDeleteProduct(item) }}
                    disabled={deletingProductId === item.id}
                  >{deletingProductId === item.id ? 'Deleting…' : 'Delete permanently'}</button>}
                </div>
              </div>
            ))}
          </div>
          {selectedProduct && (
            <section className="product-detail" aria-live="polite">
              <div className="product-detail-heading">
                <div>
                  <p className="eyebrow">PRODUCT DETAILS</p>
                  <h3>{selectedProduct.name}</h3>
                  <code className="product-detail-id">{selectedProduct.id}</code>
                </div>
                <div className="product-detail-contract-actions">
                  <span className="version-pill">{contractVersionsLoading || contractLoading ? 'Loading contract history…' : `${contractVersions.length} saved version${contractVersions.length === 1 ? '' : 's'}${contractAvailable ? ` · active v${contract.version}` : ''}`}</span>
                  <button type="button" className="text-button" onClick={() => {
                    onRefreshContract().catch((error: unknown) => {
                      console.error('Unable to refresh the product event contract', error)
                    })
                    refreshContractVersions().catch((error: unknown) => {
                      console.error('Unable to refresh event contract history', error)
                    })
                  }} disabled={contractLoading || contractVersionsLoading}>Refresh</button>
                </div>
              </div>
              {contractError && <ErrorBanner message={`Unable to load active contract status: ${contractError}`} />}
              <div className="product-detail-section">
                <h4>Event types and custom fields across all versions</h4>
                {contractVersionsError
                  ? <div className="inline-error"><ErrorBanner message={`Unable to load event contract history: ${contractVersionsError}`} /><button className="text-button" onClick={() => {
                    refreshContractVersions().catch((error: unknown) => {
                      console.error('Unable to refresh event contract history', error)
                    })
                  }}>Try again</button></div>
                  : contractVersionsLoading
                    ? <p className="product-detail-empty">Loading all saved event contract versions…</p>
                    : selectedEventHistory.length === 0
                      ? <div className="product-detail-empty">
                        <p>{contractVersions.length ? 'No saved event definitions are linked to this product.' : 'No event contract versions have been published.'}</p>
                        {contractVersions.length > 0 && <p>Check product assignments in <button className="text-button" onClick={() => onNavigate('contract')}>Event contract</button>.</p>}
                      </div>
                      : selectedEventHistory.map(({ event, versions, linkedProductIds }) => (
                      <article className="product-detail-item" key={`${event.key}-${versions.join('-')}-${JSON.stringify(event.fields)}`}>
                        <strong>{event.label || event.key}</strong>
                        <small><code>{event.key}</code>{event.description ? ` · ${event.description}` : ''}</small>
                        <small>Contract version{versions.length === 1 ? '' : 's'}: {versions.map((version) => `v${version}${contractAvailable && version === contract.version ? ' (active)' : ''}`).join(', ')}</small>
                        <small>Linked product{linkedProductIds.length === 1 ? '' : 's'}: {linkedProductIds.map((productId) => allProducts.find((product) => product.id === productId)?.name ?? productId).join(', ')}</small>
                        {event.fields.length > 0
                          ? <ul className="product-detail-fields">{event.fields.map((field) => (
                            <li key={field.key}>
                              <span>{field.label || field.key}</span>
                              <code>{field.key}</code>
                              <small>{field.type} · {field.role}{field.required ? ' · required' : ' · optional'}{field.unit ? ` · ${field.unit}` : ''}{field.description ? ` · ${field.description}` : ''}</small>
                            </li>
                          ))}</ul>
                          : <p className="product-detail-empty">No custom fields.</p>}
                      </article>
                    ))}
              </div>
              <div className="product-detail-section">
                <h4>Metrics</h4>
                {metrics.loading
                  ? <p className="product-detail-empty">Loading metrics…</p>
                  : metrics.error
                    ? <div className="inline-error"><ErrorBanner message={`Unable to load metrics: ${metrics.error}`} /><button className="text-button" onClick={() => { void metrics.refresh() }}>Try again</button></div>
                    : selectedMetrics.length === 0
                      ? <p className="product-detail-empty">No metrics are defined for this product.</p>
                      : selectedMetrics.map((metric) => (
                        <div className="product-detail-line" key={metric.id}>
                          <span><strong>{metric.name}</strong><small>{metric.unit}{metric.contractVersion ? ` · Contract v${metric.contractVersion}` : ''}{metric.description ? ` · ${metric.description}` : metric.eventType ? ` · ${metric.eventType}` : ' · Calculated metric'}</small></span>
                          <span className={`status-pill ${metric.active ? 'active' : 'inactive'}`}><span />{metric.active ? 'Active' : 'Inactive'}</span>
                        </div>
                      ))}
              </div>
              <div className="product-detail-section">
                <h4>Targets</h4>
                {targets.loading
                  ? <p className="product-detail-empty">Loading targets…</p>
                  : targets.error
                    ? <div className="inline-error"><ErrorBanner message={`Unable to load targets: ${targets.error}`} /><button className="text-button" onClick={() => { void targets.refresh() }}>Try again</button></div>
                    : selectedTargets.length === 0
                      ? <p className="product-detail-empty">No targets have been set for this product.</p>
                      : selectedTargets.map((target) => {
                        const metric = metricById.get(target.metricId)
                        return (
                          <div className="product-detail-line" key={target.id}>
                            <span>
                              <strong>{metric?.name ?? 'Metric'} · {target.targetValue}{target.targetMode === 'percentage' ? '%' : ` ${metric?.unit ?? ''}`}</strong>
                              <small>{target.period} · {target.startDate} to {target.endDate}{target.orgUnitId ? ' · Organization unit' : ' · Company-wide'}</small>
                            </span>
                            <span className={`status-pill ${target.active ? 'active' : 'inactive'}`}><span />{target.active ? 'Active' : 'Inactive'}</span>
                          </div>
                        )
                      })}
              </div>
            </section>
          )}
        </section>
      </div>
    </ResourceLayout>
  )
}

function isEventTypeVisible(event: EventType, activeProductIds: Set<string>) {
  return !event.productIds?.length || event.productIds.some((id) => activeProductIds.has(id))
}

function ContractPage({ apiUrl, contract, available, onSaved }: { apiUrl: string; contract: EventContract; available: boolean; onSaved: () => Promise<void> }) {
  const products = useCollection<Product>(apiUrl, 'products')
  const [draft, setDraft] = useState<EventContract>(contract)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  useEffect(() => setDraft(contract), [contract])
  const activeProductIds = new Set(products.items.filter((product) => product.active).map((product) => product.id))
  const visibleEvents = draft.eventTypes
    .map((event, index) => ({ event, index }))
    .filter(({ event }) => products.loading || isEventTypeVisible(event, activeProductIds))

  function updateEvent(index: number, values: Partial<EventType>) {
    setDraft((current) => ({ ...current, eventTypes: current.eventTypes.map((event, position) => position === index ? { ...event, ...values } : event) }))
  }
  function updateField(eventIndex: number, fieldIndex: number, values: Partial<EventField>) {
    setDraft((current) => ({
      ...current,
      eventTypes: current.eventTypes.map((event, index) => index === eventIndex
        ? { ...event, fields: event.fields.map((field, position) => position === fieldIndex ? { ...field, ...values } : field) }
        : event),
    }))
  }
  function toggleProduct(eventIndex: number, productId: string) {
    const event = draft.eventTypes[eventIndex]
    const productIds = new Set(event.productIds ?? [])
    if (productIds.has(productId)) productIds.delete(productId)
    else productIds.add(productId)
    updateEvent(eventIndex, { productIds: [...productIds] })
  }
  function addEvent() {
    setDraft((current) => ({ ...current, eventTypes: [...current.eventTypes, { key: '', label: '', description: '', fields: [] }] }))
  }
  function addField(eventIndex: number) {
    setDraft((current) => ({
      ...current,
      eventTypes: current.eventTypes.map((event, index) => index === eventIndex
        ? { ...event, fields: [...event.fields, { key: '', label: '', description: '', type: 'string', role: 'dimension', required: false }] }
        : event),
    }))
  }
  async function publish() {
    setError('')
    setMessage('')
    const missingProductLinks = draft.eventTypes
      .map((event, index) => event.productIds?.length ? undefined : `Event type ${index + 1} (${event.label || event.key || 'unnamed'}) must be linked to at least one product`)
      .filter((issue): issue is string => issue !== undefined)
    if (missingProductLinks.length > 0) {
      setError(missingProductLinks.join('; '))
      return
    }
    if (products.error) {
      setError(`Cannot validate product links: ${products.error}`)
      return
    }
    // Event types that only served deactivated products are retired with the new version.
    const eventTypes = draft.eventTypes
      .filter((event) => isEventTypeVisible(event, activeProductIds))
      .map((event) => event.productIds ? { ...event, productIds: event.productIds.filter((id) => activeProductIds.has(id)) } : event)
    setSaving(true)
    try {
      const next = { ...draft, eventTypes, version: available ? contract.version + 1 : 1 }
      await apiRequest(apiUrl, '/v1/admin/event-contract', { method: 'PUT', body: next })
      await onSaved()
      setMessage(`Contract version ${next.version} is now active.`)
    } catch (reason) {
      setError(errorMessage(reason))
    } finally {
      setSaving(false)
    }
  }
  return (
    <ResourceLayout eyebrow="CONFIGURE" title="Event contract" intro="Tell your integration what business events and fields to send, and select which products can generate each event. Published versions are preserved so historical data keeps its meaning." count={visibleEvents.length} countLabel="event types">
      <div className="contract-notice"><span className="notice-icon">i</span><span><strong>Juu handles standard fields.</strong> Sender location is captured only when your partner app has permission. Your company does not receive sender names, phone numbers, or recipient identity in map views.</span></div>
      <section className="surface contract-surface">
        <div className="contract-heading"><div><SectionTitle title={available ? `Active version ${contract.version}` : 'Create your first contract'} copy="Define the values that give your performance reports meaning." /></div><span className="version-pill">{available ? `v${contract.version}` : 'Not published'}</span></div>
        <div className="capture-grid">
          <FormField label="Sender location"><select value={draft.standardFields.senderLocation} onChange={(event) => setDraft((current) => ({ ...current, standardFields: { ...current.standardFields, senderLocation: event.target.value as CaptureMode } }))}><option value="disabled">Disabled</option><option value="optional">Optional</option><option value="required">Required</option></select><small>GPS coordinates supplied by the partner app with user permission.</small></FormField>
          <FormField label="Reporting location"><select value={draft.standardFields.reportingLocation} onChange={(event) => setDraft((current) => ({ ...current, standardFields: { ...current.standardFields, reportingLocation: event.target.value as CaptureMode } }))}><option value="disabled">Disabled</option><option value="optional">Optional</option><option value="required">Required</option></select><small>Juu location ID assigned to the event by your partner.</small></FormField>
        </div>
        {visibleEvents.length === 0 && <div className="empty-inline">Add an event type to describe what the partner system should send.</div>}
        <div className="event-list">
          {visibleEvents.map(({ event, index: eventIndex }, position) => (
            <article className="event-card" key={`event-${eventIndex}`}>
              <div className="event-card-heading"><span className="event-index">{String(position + 1).padStart(2, '0')}</span><strong>Event type</strong><button className="text-danger" onClick={() => setDraft((current) => ({ ...current, eventTypes: current.eventTypes.filter((_, index) => index !== eventIndex) }))}>Remove</button></div>
              <div className="inline-fields three-fields">
                <FormField label="Stable key" required><input value={event.key} onChange={(change) => updateEvent(eventIndex, { key: change.target.value })} placeholder="money_transfer" /></FormField>
                <FormField label="Display name" required><input value={event.label} onChange={(change) => updateEvent(eventIndex, { label: change.target.value })} placeholder="Money transfer" /></FormField>
                <FormField label="Description" required><input value={event.description} onChange={(change) => updateEvent(eventIndex, { description: change.target.value })} placeholder="A completed money transfer" /></FormField>
              </div>
              <div className="event-product-links">
                <strong>Products that use this event</strong>
                {products.loading && <small>Loading company products…</small>}
                {products.error && <ErrorBanner message={`Unable to load products: ${products.error}`} />}
                {!products.loading && !products.error && products.items.length === 0 && <small>Add a company product before linking an event type.</small>}
                <div className="event-product-options">
                  {products.items.filter((product) => product.active).map((product) => {
                    const selected = event.productIds?.includes(product.id) ?? false
                    return (
                      <label key={product.id}>
                        <input
                          type="checkbox"
                          checked={selected}
                          onChange={() => toggleProduct(eventIndex, product.id)}
                        />
                        <span>{product.name}</span>
                      </label>
                    )
                  })}
                </div>
                <small>Select every product that can legitimately generate this event. At least one product is required.</small>
              </div>
              <div className="field-list-label"><span>Custom fields</span><span>Choose the type and display label your team will recognize.</span></div>
              {event.fields.map((field, fieldIndex) => (
                <div className="field-editor" key={`field-${fieldIndex}`}>
                  <input aria-label="Field stable key" value={field.key} onChange={(change) => updateField(eventIndex, fieldIndex, { key: change.target.value })} placeholder="API key (e.g. transfer_amount)" title="Stable field name sent by the integration" />
                  <input aria-label="Field display label" value={field.label} onChange={(change) => updateField(eventIndex, fieldIndex, { label: change.target.value })} placeholder="Display label (e.g. Transfer Amount)" title="Readable name shown to company users" />
                  <input aria-label="Field description" value={field.description} onChange={(change) => updateField(eventIndex, fieldIndex, { description: change.target.value })} placeholder="Describe this value" />
                  <select aria-label="Field type" value={field.type} onChange={(change) => {
                    const type = change.target.value as FieldType
                    updateField(eventIndex, fieldIndex, { type, role: type === 'number' ? 'measure' : type === 'string' ? 'dimension' : 'dimension', aggregation: type === 'number' ? 'sum' : undefined })
                  }}><option value="number">Number</option><option value="string">Text</option><option value="boolean">Yes / no</option></select>
                  <select aria-label="Field role" value={field.role} onChange={(change) => {
                    const role = change.target.value as FieldRole
                    let type = field.type
                    if (role === 'measure') type = 'number'
                    if (role === 'pseudonymous_id') type = 'string'
                    updateField(eventIndex, fieldIndex, { role, type, aggregation: role === 'measure' ? (field.aggregation ?? 'sum') : undefined })
                  }}><option value="measure">Measure</option><option value="dimension">Dimension</option><option value="pseudonymous_id">Pseudonymous ID</option></select>
                  <input aria-label="Unit or currency" value={field.unit ?? ''} onChange={(change) => updateField(eventIndex, fieldIndex, { unit: change.target.value || undefined })} placeholder="Unit" />
                  {field.role === 'measure' && <select aria-label="Aggregation" value={field.aggregation ?? 'sum'} onChange={(change) => updateField(eventIndex, fieldIndex, { aggregation: change.target.value as Aggregation })}><option value="sum">Sum</option><option value="count">Count</option><option value="average">Average</option><option value="min">Minimum</option><option value="max">Maximum</option></select>}
                  <label className="required-toggle"><input type="checkbox" checked={field.required} onChange={(change) => updateField(eventIndex, fieldIndex, { required: change.target.checked })} /> Required</label>
                  <button className="icon-button remove-field" aria-label="Remove field" title="Remove this custom field" onClick={() => updateEvent(eventIndex, { fields: event.fields.filter((_, index) => index !== fieldIndex) })}>×</button>
                </div>
              ))}
              <button className="small-outline" onClick={() => addField(eventIndex)}>＋ Add custom field</button>
            </article>
          ))}
        </div>
        <div className="contract-actions"><button className="secondary-button" onClick={addEvent}>＋ Add event type</button><button className="primary-button" onClick={publish} disabled={saving || products.loading || draft.eventTypes.length === 0 || products.items.filter((product) => product.active).length === 0}>{saving ? 'Publishing…' : 'Publish new version'} <span>→</span></button></div>
        {message && <p className="success-message" role="status">{message}</p>}
        {error && <ErrorBanner message={error} />}
      </section>
    </ResourceLayout>
  )
}

function MetricsPage({ apiUrl, contract, onNavigate }: { apiUrl: string; contract: EventContract; onNavigate: (page: string) => void }) {
  const collection = useCollection<Metric>(apiUrl, 'metrics')
  const products = useCollection<Product>(apiUrl, 'products')
  const activeProductIds = useMemo(() => new Set(products.items.filter((product) => product.active).map((product) => product.id)), [products.items])
  const visibleEventTypes = useMemo(() => contract.eventTypes.filter((event) => isEventTypeVisible(event, activeProductIds)), [contract.eventTypes, activeProductIds])
  const visibleMetrics = collection.items.filter((item) => item.calculation
    ? item.calculation.operands.every((operand) => activeProductIds.has(operand.productId))
    : !item.eventType || visibleEventTypes.some((event) => event.key === item.eventType) || !contract.eventTypes.some((event) => event.key === item.eventType))
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [unit, setUnit] = useState('')
  const [direction, setDirection] = useState<Metric['direction']>('higher')
  const [aggregation, setAggregation] = useState<NonNullable<Metric['aggregation']>>('sum')
  const [eventType, setEventType] = useState('')
  const [operator, setOperator] = useState<'field' | 'add' | 'subtract' | 'multiply' | 'divide'>('field')
  const [left, setLeft] = useState('')
  const [right, setRight] = useState('')
  const [saving, setSaving] = useState(false)
  const selectedEvent = visibleEventTypes.find((item) => item.key === eventType)
  const measures = selectedEvent?.fields.filter((field) => field.type === 'number' && field.role === 'measure') ?? []
  const contractReady = visibleEventTypes.length > 0
  useEffect(() => {
    if (!eventType && visibleEventTypes[0]) setEventType(visibleEventTypes[0].key)
  }, [visibleEventTypes, eventType])
  useEffect(() => {
    if (measures.length && !measures.some((field) => field.key === left)) setLeft(measures[0].key)
    if (measures.length && !measures.some((field) => field.key === right)) setRight(measures[Math.min(1, measures.length - 1)].key)
  }, [measures, left, right])
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!left || (operator !== 'field' && !right)) {
      collection.setError('Choose the numeric measure fields for this formula.')
      return
    }
    const formula: Formula = operator === 'field'
      ? { type: 'field', key: left }
      : { type: 'operation', operator, operands: [{ type: 'field', key: left }, { type: 'field', key: right }] }
    setSaving(true)
    try {
      await apiRequest(apiUrl, '/v1/admin/config/metrics', { method: 'POST', body: { name, description, unit, direction, eventType, formula, aggregation } })
      setName('')
      setDescription('')
      setUnit('')
      await collection.refresh()
    } catch (error) {
      collection.setError(errorMessage(error))
    } finally {
      setSaving(false)
    }
  }
  return (
    <ResourceLayout eyebrow="CONFIGURE" title="Metrics" intro="Define the event-based measures your company can use in targets and performance reports." count={visibleMetrics.length}>
      {!contractReady && <div className="callout-warning"><strong>Publish an event contract first.</strong> Metrics use its numeric measure fields. <button onClick={() => onNavigate('contract')}>Set up your contract →</button></div>}
      <div className="resource-grid">
        <section className="surface form-surface">
          <SectionTitle title="Define a metric" copy="Use a field directly or combine two fields." />
          <form className="stack-form" onSubmit={submit}>
            <FormField label="Metric name" required><input value={name} onChange={(event) => setName(event.target.value)} maxLength={128} placeholder="e.g. Net revenue" required /></FormField>
            <FormField label="What does it mean?" required><textarea value={description} onChange={(event) => setDescription(event.target.value)} maxLength={512} rows={2} placeholder="Explain what this metric tells your team." required /></FormField>
            <div className="inline-fields"><FormField label="Unit" required><input value={unit} onChange={(event) => setUnit(event.target.value)} maxLength={32} placeholder="KES, transactions…" required /></FormField><FormField label="Better when" required><select value={direction} onChange={(event) => setDirection(event.target.value as Metric['direction'])}><option value="higher">Higher</option><option value="lower">Lower</option></select></FormField></div>
            <FormField label="Aggregate event results" required><select value={aggregation} onChange={(event) => setAggregation(event.target.value as NonNullable<Metric['aggregation']>)}><option value="sum">Sum</option><option value="average">Average</option><option value="min">Minimum</option><option value="max">Maximum</option><option value="count">Count valid events</option></select></FormField>
            <FormField label="Event type" required><select value={eventType} onChange={(event) => setEventType(event.target.value)} disabled={!contractReady}><option value="">Select an event</option>{visibleEventTypes.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}</select></FormField>
            <div className="formula-block"><span className="formula-label">CALCULATION</span><div className="formula-fields"><select aria-label="Formula operation" value={operator} onChange={(event) => setOperator(event.target.value as typeof operator)}><option value="field">Use field</option><option value="add">Add</option><option value="subtract">Subtract</option><option value="multiply">Multiply</option><option value="divide">Divide</option></select><select aria-label="First measure field" value={left} onChange={(event) => setLeft(event.target.value)} disabled={!measures.length}><option value="">Choose a measure</option>{measures.map((field) => <option key={field.key} value={field.key}>{field.label}</option>)}</select>{operator !== 'field' && <><span className="formula-operator">{operatorSymbol(operator)}</span><select aria-label="Second measure field" value={right} onChange={(event) => setRight(event.target.value)} disabled={!measures.length}><option value="">Choose a measure</option>{measures.map((field) => <option key={field.key} value={field.key}>{field.label}</option>)}</select></>}</div><small>Only numeric fields marked as measures can be used.</small></div>
            <button className="primary-button" disabled={saving || !contractReady || !measures.length}>{saving ? 'Creating…' : 'Create metric'} <span>＋</span></button>
          </form>
        </section>
        <section className="surface list-surface">
          <SectionTitle title="Your metrics" copy="Metrics and their formula stay immutable after creation." />
          <ResourceState loading={collection.loading || products.loading} error={collection.error || products.error} empty={!visibleMetrics.length} emptyText="Your metric definitions will appear here." onRetry={() => { void collection.refresh(); void products.refresh() }} />
          <div className="resource-list">{visibleMetrics.map((item) => {
            const calculationDescription = item.calculation
              ? item.calculation.operands.map((operand) => {
                const component = collection.items.find((metric) => metric.id === operand.metricId)
                const product = products.items.find((entry) => entry.id === operand.productId)
                return `${product?.name ?? 'Product'} · ${component?.name ?? 'Metric'}`
              }).join(` ${operatorSymbol(item.calculation.operator)} `)
              : `${item.aggregation ?? 'sum'} · ${item.formula ? formulaLabel(item.formula, contract) : 'Event metric'}`
            return <ResourceRow key={item.id} title={item.name} subtitle={`${item.unit} · ${calculationDescription} · ${item.direction === 'higher' ? 'higher is better' : 'lower is better'}`} id={item.id} active={item.active} onToggle={() => collection.toggle(item)} />
          })}</div>
        </section>
      </div>
    </ResourceLayout>
  )
}

function OrganizationPage({ apiUrl, companyName }: { apiUrl: string; companyName: string }) {
  const collection = useCollection<OrganizationUnit>(apiUrl, 'org-units')
  const productCollection = useCollection<Product>(apiUrl, 'products')
  const activeProducts = productCollection.items.filter((product) => product.active)
  const [assignedProductIds, setAssignedProductIds] = useState<string[]>([])
  const [name, setName] = useState('')
  const [unitType, setUnitType] = useState('')
  const [parentUnitId, setParentUnitId] = useState('')
  const [jurisdiction, setJurisdiction] = useState<GeoBoundarySelection>()
  const [showJurisdictionPicker, setShowJurisdictionPicker] = useState(false)
  const [leaderEmail, setLeaderEmail] = useState('')
  const [leaderName, setLeaderName] = useState('')
  const [leaderPhoneNumber, setLeaderPhoneNumber] = useState('')
  const [leaderContactAttempted, setLeaderContactAttempted] = useState(false)
  const [leaderExistingUser, setLeaderExistingUser] = useState(false)
  const [leaderUnitId, setLeaderUnitId] = useState('')
  const [recentlyCreatedUnitId, setRecentlyCreatedUnitId] = useState('')
  const [recentlyInvitedLeaderEmail, setRecentlyInvitedLeaderEmail] = useState('')
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')

  useEffect(() => {
    const unassignedUnits = collection.items.filter((unit) =>
      unit.active && !unit.leaderContacts?.length && !unit.leaders?.length)
    if (!leaderUnitId && unassignedUnits.length) {
      setLeaderUnitId(unassignedUnits.find((unit) => unit.id === recentlyCreatedUnitId)?.id ?? unassignedUnits[0].id)
    } else if (leaderUnitId && !unassignedUnits.some((unit) => unit.id === leaderUnitId)) {
      setLeaderUnitId(unassignedUnits[0]?.id ?? '')
    }
  }, [collection.items, leaderUnitId, recentlyCreatedUnitId])

  async function createUnit(event: FormEvent) {
    event.preventDefault()
    setSaving(true)
    collection.setError('')
    setMessage('')
    try {
      const result = await apiRequest<{ item: OrganizationUnit }>(apiUrl, '/v1/admin/config/org-units', {
        method: 'POST',
        body: {
          name,
          type: unitType,
          ...(parentUnitId ? { parentUnitId } : {}),
          ...(jurisdiction ? { jurisdiction } : {}),
          assignedProductIds,
        },
      })
      setAssignedProductIds([])
      setName('')
      setUnitType('')
      setParentUnitId('')
      setJurisdiction(undefined)
      setShowJurisdictionPicker(false)
      await collection.refresh()
      setRecentlyCreatedUnitId(result.item.id)
      setLeaderUnitId(result.item.id)
      setMessage(`${result.item.name} created. It is selected below for a leader invitation.`)
    } catch (error) {
      collection.setError(errorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  const assignableForNewUnit = parentUnitId
    ? activeProducts.filter((product) => collection.items.find((unit) => unit.id === parentUnitId)?.assignedProductIds?.includes(product.id))
    : activeProducts
  const assignableProductsFor = (unit: OrganizationUnit) => {
    const parent = unit.parentUnitId ? collection.items.find((item) => item.id === unit.parentUnitId) : undefined
    return parent ? activeProducts.filter((product) => parent.assignedProductIds?.includes(product.id)) : activeProducts
  }

  async function saveUnitProducts(unit: OrganizationUnit, productIds: string[]) {
    collection.setError('')
    setMessage('')
    try {
      await apiRequest(apiUrl, `/v1/admin/config/org-units/${encodeURIComponent(unit.id)}`, {
        method: 'PUT',
        body: {
          name: unit.name,
          type: unit.type,
          ...(unit.parentUnitId ? { parentUnitId: unit.parentUnitId } : {}),
          ...(unit.jurisdiction ? { jurisdiction: unit.jurisdiction } : {}),
          assignedProductIds: productIds,
        },
      })
      await collection.refresh()
      setMessage(`Products updated for ${unit.name}. Units beneath it keep only the products it still holds.`)
    } catch (error) {
      collection.setError(errorMessage(error))
    }
  }

  async function removeLeader(unit: OrganizationUnit, email: string) {
    collection.setError('')
    setMessage('')
    try {
      await apiRequest(
        apiUrl,
        `/v1/admin/org-units/${encodeURIComponent(unit.id)}/leaders/${encodeURIComponent(email)}`,
        { method: 'DELETE' },
      )
      await collection.refresh()
      setMessage(`${email} was removed as leader of ${unit.name} and no longer has access to its products or jurisdiction.`)
    } catch (error) {
      collection.setError(errorMessage(error))
    }
  }

  async function inviteLeader(event: FormEvent) {
    event.preventDefault()
    setLeaderContactAttempted(true)
    setSaving(true)
    collection.setError('')
    setMessage('')
    try {
      const result = await apiRequest<{ invitedLeader: string; message: string }>(
        apiUrl,
        `/v1/admin/org-units/${encodeURIComponent(leaderUnitId)}/leaders`,
        { method: 'POST', body: { leaderEmail, leaderName, leaderPhoneNumber, existingUser: leaderExistingUser } },
      )
      setLeaderEmail('')
      setLeaderName('')
      setLeaderPhoneNumber('')
      setLeaderContactAttempted(false)
      setRecentlyInvitedLeaderEmail(result.invitedLeader.toLowerCase())
      setRecentlyCreatedUnitId('')
      await collection.refresh()
      setMessage(result.message)
    } catch (error) {
      collection.setError(errorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  return (
    <ResourceLayout eyebrow="CONFIGURE" title="Organization & jurisdictions" intro="Build nested team accountability for your company. Leaders sign in with their own account and can only report on their unit and its descendants." count={collection.items.length} countLabel="units">
      <div className="resource-grid">
        <section className="surface form-surface">
          <SectionTitle title="Add an organization unit" copy="Use as many levels of teams or regions as your company needs." />
          <form className="stack-form" onSubmit={createUnit}>
            <div className="optional-jurisdiction">
              <div className="optional-jurisdiction-heading">
                <span>
                  <strong>Geographical jurisdiction <small>Optional</small></strong>
                  <small>Add this only if the unit is responsible for a defined place. You can leave it blank for non-geographic teams.</small>
                </span>
                {jurisdiction ? (
                  <div className="optional-jurisdiction-actions">
                    <button type="button" className="text-button" onClick={() => setShowJurisdictionPicker((open) => !open)}>
                      {showJurisdictionPicker ? 'Close map' : 'Change'}
                    </button>
                    <button type="button" className="text-button" onClick={() => { setJurisdiction(undefined); setShowJurisdictionPicker(false) }}>
                      Remove
                    </button>
                  </div>
                ) : (
                  <button type="button" className="secondary-button" onClick={() => setShowJurisdictionPicker((open) => !open)}>
                    {showJurisdictionPicker ? 'Skip jurisdiction' : 'Add jurisdiction'}
                  </button>
                )}
              </div>
              {jurisdiction && (
                <p className="optional-jurisdiction-selection">
                  Selected: <strong>{jurisdiction.boundaryName}</strong>
                  <small>
                    {jurisdiction.boundaryLevel === 'CONTINENT'
                      ? 'Continent'
                      : jurisdiction.boundaryLevel === 'COUNTRY'
                        ? `Country${jurisdiction.continent ? ` · ${jurisdiction.continent}` : ''}`
                        : `${jurisdiction.boundaryCanonical ?? jurisdiction.boundaryLevel}${jurisdiction.countryName ? ` · ${jurisdiction.countryName}` : ''}`}
                  </small>
                </p>
              )}
              {showJurisdictionPicker && (
                <GeoBoundaryPicker
                  value={jurisdiction}
                  onChange={(selection) => {
                    setJurisdiction(selection)
                    if (selection) setShowJurisdictionPicker(false)
                  }}
                />
              )}
            </div>
            <FormField label="Unit name" required><input value={name} onChange={(event) => setName(event.target.value)} maxLength={128} placeholder="e.g. Mwea team" required /></FormField>
            <FormField label="Unit type" required><input value={unitType} onChange={(event) => setUnitType(event.target.value)} maxLength={64} placeholder="e.g. County director, sales team" required /></FormField>
            <FormField label="Parent unit"><select value={parentUnitId} onChange={(event) => { setParentUnitId(event.target.value); setAssignedProductIds([]) }}><option value="">Top-level unit</option>{collection.items.filter((unit) => unit.active).map((unit) => <option key={unit.id} value={unit.id}>{unit.name}</option>)}</select></FormField>
            <FormField label="Products assigned to this unit"><ProductAssignmentPicker products={assignableForNewUnit} value={assignedProductIds} onChange={setAssignedProductIds} emptyText={parentUnitId ? 'The parent unit has no products to hand down yet.' : 'Create products first, then assign them to units.'} /></FormField>
            <button className="primary-button" disabled={saving}>{saving ? 'Saving…' : 'Add unit'} <span>＋</span></button>
          </form>
        </section>
        <section className="surface list-surface">
          <SectionTitle title="Your organization" copy="Select a unit to see its reporting line, jurisdiction, and invited leader contact details." />
          <ResourceState loading={collection.loading} error={collection.error} empty={!collection.items.length} emptyText="No organization units yet. Add a top-level team or jurisdiction." onRetry={collection.refresh} />
          {!collection.loading && !collection.error && collection.items.length > 0 && (
            <OrganizationDirectory
              units={collection.items}
              initialUnitId={collection.items.find((unit) => !unit.parentUnitId)?.id}
              highlightedUnitId={recentlyCreatedUnitId}
              highlightedLeaderEmail={recentlyInvitedLeaderEmail}
              title="Company reporting tree"
              description="Choose any team at any level to view its details."
              products={productCollection.items}
              getAssignableProducts={assignableProductsFor}
              onSaveProducts={saveUnitProducts}
              onRemoveLeader={removeLeader}
            />
          )}
          {message && <p className="success-message" role="status">{message}</p>}
        </section>
      </div>
      <section className="surface invite-leader">
        <SectionTitle
          title="Invite a team leader"
          copy={`Invitations are for ${companyName} and are linked to this company automatically. The leader's email is required; name and phone number are optional contact details.`}
        />
        <form className="inline-fields" onSubmit={inviteLeader}>
          <FormField label="Organization unit without an invited leader" required><select value={leaderUnitId} onChange={(event) => setLeaderUnitId(event.target.value)} required><option value="">Choose an unassigned unit</option>{collection.items.filter((unit) => unit.active && !unit.leaderContacts?.length && !unit.leaders?.length).map((unit) => <option key={unit.id} value={unit.id}>{unit.name}{unit.id === recentlyCreatedUnitId ? ' · just created' : ''}</option>)}</select></FormField>
          <label className="existing-user-toggle"><input type="checkbox" checked={leaderExistingUser} onChange={(event) => setLeaderExistingUser(event.target.checked)} /> Existing Juu user — link their account without sending an invitation</label>
          <FormField label="Leader full name (optional)"><input value={leaderName} onChange={(event) => setLeaderName(event.target.value)} maxLength={128} autoComplete="name" disabled={leaderExistingUser} /></FormField>
          <FormField label="Leader email" required><input type="email" value={leaderEmail} onChange={(event) => setLeaderEmail(event.target.value)} maxLength={254} required /></FormField>
          <FormField label="Leader phone number (optional)"><input type="tel" value={leaderPhoneNumber} onChange={(event) => setLeaderPhoneNumber(event.target.value)} maxLength={16} pattern="[+][1-9][0-9]{1,14}" title="Use international format, for example +254711852707" placeholder="+254711852707" autoComplete="tel" disabled={leaderExistingUser} /></FormField>
          {!collection.items.some((unit) => unit.active && !unit.leaderContacts?.length && !unit.leaders?.length) && (
            <p className="form-hint invite-leader-empty">All active organization units already have an invited leader. Create another unit to invite a new leader.</p>
          )}
          <button className="primary-button" disabled={saving || !leaderUnitId}>{saving ? 'Working…' : leaderExistingUser ? 'Link existing user' : 'Send invitation'} <span>→</span></button>
          {leaderContactAttempted && !leaderExistingUser && (!leaderName.trim() || !leaderPhoneNumber.trim()) && (
            <div className="callout-warning invite-contact-warning" role="alert">
              <strong>Contact details missing.</strong> The invitation will still be sent by email, but any blank name or phone number will not be available in the organization list.
            </div>
          )}
        </form>
      </section>
    </ResourceLayout>
  )
}

function PerformancePage({ apiUrl }: { apiUrl: string }) {
  const metrics = useCollection<Metric>(apiUrl, 'metrics')
  const products = useCollection<Product>(apiUrl, 'products')
  const units = useCollection<OrganizationUnit>(apiUrl, 'org-units')
  const targets = useCollection<Target>(apiUrl, 'targets')
  const [eligibleProductIds, setEligibleProductIds] = useState<string[]>([])
  useEffect(() => {
    let active = true
    void apiRequest<{ eligibleProductIds: string[] }>(apiUrl, '/v1/admin/config/targets')
      .then((result) => { if (active) setEligibleProductIds(result.eligibleProductIds) })
      .catch(() => { if (active) setEligibleProductIds([]) })
    return () => { active = false }
  }, [apiUrl])
  const loadError = metrics.error || products.error || units.error || targets.error
  return (
    <ResourceLayout eyebrow="WORKSPACE" title="Performance" intro="Run a report on one product, a batch of products, or a pair of products combined with arithmetic." count={0} countLabel="">
      {loadError && <ErrorBanner message={loadError} />}
      <PerformanceWorkspace
        apiUrl={apiUrl}
        scope="admin"
        metrics={metrics.items}
        products={products.items}
        units={units.items}
        targets={targets.items}
        eligibleProductIds={eligibleProductIds}
        rootLabel="Whole company"
      />
    </ResourceLayout>
  )
}

function BillingPage({ apiUrl }: { apiUrl: string }) {
  const [billing, setBilling] = useState<BillingSummary>()
  const [loading, setLoading] = useState(true)
  const [downloading, setDownloading] = useState('')
  const [error, setError] = useState('')

  const refresh = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      setBilling(await apiRequest<BillingSummary>(apiUrl, '/v1/admin/billing'))
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setLoading(false)
    }
  }, [apiUrl])

  useEffect(() => { void refresh() }, [refresh])

  async function downloadInvoice(month: string) {
    setDownloading(month)
    setError('')
    try {
      const result = await apiRequest<{ filename: string; contentBase64: string }>(
        apiUrl,
        `/v1/admin/billing/invoices/${encodeURIComponent(month)}/pdf`,
      )
      const bytes = Uint8Array.from(atob(result.contentBase64), (character) => character.charCodeAt(0))
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }))
      const link = document.createElement('a')
      link.href = url
      link.download = result.filename
      link.click()
      URL.revokeObjectURL(url)
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setDownloading('')
    }
  }

  async function payInvoice(invoice: BillingSummary['invoices'][number]) {
    if (invoice.checkoutUrl) {
      window.location.assign(invoice.checkoutUrl)
      return
    }
    setDownloading(invoice.month)
    setError('')
    try {
      const result = await apiRequest<{ checkoutUrl: string }>(
        apiUrl,
        `/v1/admin/billing/invoices/${encodeURIComponent(invoice.month)}/checkout`,
        { method: 'POST' },
      )
      window.location.assign(result.checkoutUrl)
    } catch (cause) {
      setError(errorMessage(cause))
      setDownloading('')
    }
  }

  async function refreshPaymentStatus(month: string) {
    setDownloading(month)
    setError('')
    try {
      await apiRequest<{ paymentStatus: string }>(
        apiUrl,
        `/v1/admin/billing/invoices/${encodeURIComponent(month)}/payment-status`,
      )
      await refresh()
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setDownloading('')
    }
  }

  return (
    <ResourceLayout eyebrow="WORKSPACE" title="Billing & usage" intro="Review monthly charges for accepted partner data calls and successful performance presentation reads. Company setup and configuration are not billable. Invoices are due after a seven-day grace period; pay through Pesapal using the methods enabled for Juu's account." count={billing?.invoices.length ?? 0} countLabel="invoices">
      {error && <ErrorBanner message={error} />}
      {loading && <div className="surface executive-empty">Loading billing usage…</div>}
      {!loading && billing && (
        <>
          {!billing.ratesConfigured && (
            <div className="callout-warning">
              <strong>Billing rates are not active.</strong>
              Billable data ingestion and performance presentations are paused until Juu configures rates. No free allowance is applied.
            </div>
          )}
          {!billing.paymentsConfigured && (
            <div className="callout-warning">
              <strong>Online payment is not configured.</strong>
              Invoices can still be generated. Contact Juu to arrange payment by another method.
            </div>
          )}
          {!billing.billingEnabled && (
            <div className="callout-warning">
              <strong>Billing is not enabled.</strong>
              Rates may be saved, but usage is not yet being metered for invoices.
            </div>
          )}
          {billing.rates && (
            <div className="surface billing-rate-notice">
              <strong>Current rates</strong>
              <span>Accepted partner data: {formatKes(billing.rates.ingestionKesPer1000)} per 1,000 calls</span>
              <span>Performance presentations: {formatKes(billing.rates.presentationKesPer1000)} per 1,000 30-day-equivalent reads</span>
              {billing.nextRates && (
                <small>Rates change on {billing.nextRates.effectiveMonth}: data {formatKes(billing.nextRates.ingestionKesPer1000)} / 1,000; presentations {formatKes(billing.nextRates.presentationKesPer1000)} / 1,000 30-day-equivalent reads.</small>
              )}
            </div>
          )}
          {billing.invoices.some((invoice) => invoice.paymentStatus === 'overdue') && (
            <div className="callout-warning">
              <strong>Billable usage is paused.</strong>
              Settle overdue invoices to resume accepted data calls and performance presentations. Billing and setup remain available.
            </div>
          )}
          <section className="billing-summary-grid">
            <article className="surface billing-summary-card">
              <span className="eyebrow">CURRENT MONTH · {billing.currentMonth.month}</span>
              <strong>{billing.currentMonth.estimatedAmountKes === null
                ? 'Rates pending'
                : formatKes(billing.currentMonth.estimatedAmountKes)}</strong>
              <small>Estimated usage charges to date</small>
            </article>
            <article className="surface billing-summary-card">
              <span className="eyebrow">ACCEPTED PARTNER DATA</span>
              <strong>{billing.currentMonth.ingestionCalls.toLocaleString()}</strong>
              <small>Unique accepted event submissions</small>
            </article>
            <article className="surface billing-summary-card">
              <span className="eyebrow">30-DAY-EQUIVALENT PRESENTATIONS</span>
              <strong>{formatPresentationReads(billing.currentMonth.presentationCalls)}</strong>
              <small>Successful report reads, weighted by inclusive date range</small>
            </article>
          </section>
          <section className="surface key-table">
            <div className="table-title">
              <SectionTitle title="Monthly invoices" copy="Invoices become available after each calendar month closes. Usage rates are set by Juu and no free usage allowance applies." />
              <button className="secondary-button" onClick={() => { void refresh() }} disabled={loading}>Refresh</button>
            </div>
            {!billing.invoices.length
              ? <p className="muted-copy">No closed billing periods with billable usage yet.</p>
              : (
                <div className="table-wrap">
                  <table>
                    <thead><tr><th>PERIOD</th><th>DATA CALLS</th><th>PRESENTATION 30-DAY EQUIVALENTS</th><th>AMOUNT DUE</th><th>STATUS</th><th /></tr></thead>
                    <tbody>{billing.invoices.map((invoice) => (
                      <tr key={invoice.invoiceNumber}>
                        <td>{invoice.month}</td>
                        <td>{invoice.ingestionCalls.toLocaleString()}</td>
                        <td>{formatPresentationReads(invoice.presentationCalls)}</td>
                        <td>{formatKes(invoice.totalAmountKes)}</td>
                        <td><span className={`status-pill ${invoice.paymentStatus === 'paid' || invoice.paymentStatus === 'no balance' ? 'active' : 'inactive'}`}><span />{invoice.paymentStatus === 'no balance' ? 'No balance' : invoice.paymentStatus}</span>{invoice.paymentSource === 'manual' && <small className="billing-due-date">Recorded by Juu{invoice.paymentMethod ? ` · ${invoice.paymentMethod}` : ''}{invoice.paymentReference ? ` · ${invoice.paymentReference}` : ''}</small>}{invoice.paymentStatus !== 'paid' && invoice.paymentStatus !== 'no balance' && <small className="billing-due-date">Due {formatDate(invoice.dueAt)}</small>}</td>
                        <td className="billing-actions">
                          {invoice.paymentStatus !== 'paid' && invoice.paymentStatus !== 'no balance' && billing.paymentsConfigured && (
                            <button className="primary-button" disabled={downloading === invoice.month} onClick={() => { void payInvoice(invoice) }}>{downloading === invoice.month ? 'Opening…' : invoice.checkoutUrl ? 'Continue payment' : 'Pay invoice'}</button>
                          )}
                          {invoice.paymentStatus !== 'paid' && invoice.paymentStatus !== 'no balance' && !billing.paymentsConfigured && (
                            <span className="billing-contact-copy">Contact Juu to arrange payment.</span>
                          )}
                          {(invoice.paymentStatus === 'pending' || invoice.paymentStatus === 'failed') && (
                            <button className="secondary-button" disabled={downloading === invoice.month} onClick={() => { void refreshPaymentStatus(invoice.month) }}>Refresh status</button>
                          )}
                          <button className="secondary-button" disabled={downloading === invoice.month} onClick={() => { void downloadInvoice(invoice.month) }}>{downloading === invoice.month ? 'Preparing…' : 'Download PDF'}</button>
                        </td>
                      </tr>
                    ))}</tbody>
                  </table>
                </div>
              )}
          </section>
        </>
      )}
    </ResourceLayout>
  )
}

function TargetsPage({ apiUrl }: { apiUrl: string }) {
  const collection = useCollection<Target>(apiUrl, 'targets')
  const metrics = useCollection<Metric>(apiUrl, 'metrics')
  const products = useCollection<Product>(apiUrl, 'products')
  const locations = useCollection<Location>(apiUrl, 'locations')
  const orgUnits = useCollection<OrganizationUnit>(apiUrl, 'org-units')
  const [eligibleProductIds, setEligibleProductIds] = useState<string[]>([])
  const [eligibilityError, setEligibilityError] = useState('')
  useEffect(() => {
    let active = true
    void apiRequest<{ eligibleProductIds: string[] }>(apiUrl, '/v1/admin/config/targets')
      .then((result) => {
        if (active) {
          setEligibleProductIds(result.eligibleProductIds)
          setEligibilityError('')
        }
      })
      .catch((error: unknown) => {
        if (active) setEligibilityError(errorMessage(error))
      })
    return () => { active = false }
  }, [apiUrl])
  const lookupsLoading = metrics.loading || products.loading || locations.loading || orgUnits.loading
  const visibleTargets = collection.items.filter((item) => lookupsLoading || ![item.productId, item.referenceProductId].some((id) => {
    const product = id ? products.items.find((entry) => entry.id === id) : undefined
    return product !== undefined && !product.active
  }))
  return (
    <ResourceLayout eyebrow="WORKSPACE" title="Company targets" intro="Set the company-wide direction for products you created. Team leaders can set targets only for the products assigned to their unit." count={visibleTargets.length}>
      <section className="surface leader-team">
        <SectionTitle title="Set a company-wide target" copy="Targets you create here apply to the whole company and determine which products the top-level team leaders may target." />
        {eligibilityError && <ErrorBanner message={`Unable to load products available for company targets: ${eligibilityError}`} />}
        {!eligibleProductIds.length && !eligibilityError && !products.loading && (
          <div className="callout-warning" role="status">
            <strong>No eligible products yet.</strong> Create an active product in this company workspace before setting its company target.
          </div>
        )}
        <CompanyTargetForm
          apiUrl={apiUrl}
          metrics={metrics.items}
          products={products.items.filter((product) => product.active && eligibleProductIds.includes(product.id))}
          saving={collection.loading || lookupsLoading}
          onSaved={async () => { await collection.refresh() }}
          onError={(message) => collection.setError(message)}
        />
      </section>
      <section className="surface list-surface">
        <SectionTitle title="Company target register" copy="Targets are tied to their creator, product and metric, and the organization unit they apply to. Company-wide targets have no specific unit." />
        <ResourceState
          loading={collection.loading || lookupsLoading}
          error={collection.error || metrics.error || products.error || locations.error || orgUnits.error}
          empty={!visibleTargets.length}
          emptyText="No targets have been created yet. Start by setting company-wide product targets above."
          onRetry={() => { void collection.refresh(); void metrics.refresh(); void products.refresh(); void locations.refresh(); void orgUnits.refresh() }}
        />
        <div className="resource-list">{visibleTargets.map((item) => {
          const metric = metrics.items.find((entry) => entry.id === item.metricId)
          const referenceMetric = metrics.items.find((entry) => entry.id === item.referenceMetricId)
          const referenceProduct = products.items.find((entry) => entry.id === item.referenceProductId)
          const product = products.items.find((entry) => entry.id === item.productId)
          const location = locations.items.find((entry) => entry.id === item.locationId)
          const orgUnit = orgUnits.items.find((entry) => entry.id === item.orgUnitId)
          const creator = item.createdBy?.name || item.createdBy?.email || 'Officer'
          return (
            <div className={`resource-row ${item.active ? '' : 'is-inactive'}`} key={item.id}>
              <span className="resource-icon">◎</span>
              <span className="resource-copy">
                <strong>{item.productId ? product?.name ?? 'Product' : 'Combined products'} · {metric?.name ?? 'Metric'} · {item.targetValue}{item.targetMode === 'percentage' ? `% of ${referenceProduct?.name ?? 'reference product'} · ${referenceMetric?.name ?? 'reference metric'}` : ` ${metric?.unit ?? ''}`}</strong>
                <small>{orgUnit?.name ?? (item.createdBy?.hierarchyLevel === 'company' ? 'Company-wide' : 'Organization unit')} · {creator} · {item.period} · {item.startDate} to {item.endDate}{location ? ` · ${location.name}` : ''}</small>
                <code>{item.id}</code>
              </span>
              <span className={`status-pill ${item.active ? 'active' : 'inactive'}`}><span />{item.active ? 'Active' : 'Inactive'}</span>
            </div>
          )
        })}</div>
      </section>
    </ResourceLayout>
  )
}

function CompanyTargetForm({
  apiUrl,
  metrics,
  products,
  saving,
  onSaved,
  onError,
}: {
  apiUrl: string
  metrics: Metric[]
  products: Product[]
  saving: boolean
  onSaved: () => Promise<void>
  onError: (message: string) => void
}) {
  const [metricId, setMetricId] = useState('')
  const [productId, setProductId] = useState('')
  const [period, setPeriod] = useState<Target['period']>('month')
  const [targetMode, setTargetMode] = useState<'fixed' | 'percentage'>('fixed')
  const [referenceMetricId, setReferenceMetricId] = useState('')
  const [referenceProductId, setReferenceProductId] = useState('')
  const [targetValue, setTargetValue] = useState('')
  const [startDate, setStartDate] = useState(() => dateOffset(0))
  const [endDate, setEndDate] = useState(() => dateOffset(30))
  const [submitting, setSubmitting] = useState(false)
  const selectedMetric = metrics.find((metric) => metric.id === metricId)
  const selectedReferenceMetric = metrics.find((metric) => metric.id === referenceMetricId)
  const eligibleMetrics = metrics.filter((metric) => metric.active &&
    (metric.calculation
      ? metric.calculation.operands.every((operand) => products.some((product) => product.id === operand.productId))
      : true))

  useEffect(() => {
    if (!productId && products.length) setProductId(products[0].id)
    if (productId && !products.some((product) => product.id === productId)) {
      setProductId(products[0]?.id ?? '')
    }
  }, [productId, products])
  useEffect(() => {
    if (!eligibleMetrics.some((metric) => metric.id === metricId)) {
      setMetricId(eligibleMetrics[0]?.id ?? '')
    }
    if (!metrics.some((metric) => metric.id === referenceMetricId && metric.active && !metric.calculation)) {
      setReferenceMetricId(metrics.find((metric) => metric.active && !metric.calculation)?.id ?? '')
    }
    if (!products.some((product) => product.id === referenceProductId)) {
      setReferenceProductId(products[0]?.id ?? '')
    }
  }, [eligibleMetrics, metricId, metrics, products, referenceMetricId, referenceProductId])

  async function submit(event: FormEvent) {
    event.preventDefault()
    setSubmitting(true)
    onError('')
    try {
      await apiRequest(apiUrl, '/v1/admin/config/targets', {
        method: 'POST',
        body: {
          metricId,
          ...(!selectedMetric?.calculation ? { productId } : {}),
          period,
          startDate,
          endDate,
          targetValue: Number(targetValue),
          targetMode,
          ...(targetMode === 'percentage' ? { referenceMetricId, referenceProductId } : {}),
        },
      })
      setTargetValue('')
      await onSaved()
    } catch (error) {
      onError(errorMessage(error))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <form className="stack-form" onSubmit={(event) => { void submit(event) }}>
      <div className="inline-fields">
        {!selectedMetric?.calculation && <FormField label="Product" required><select value={productId} onChange={(event) => setProductId(event.target.value)} required><option value="">Select a product</option>{products.map((product) => <option key={product.id} value={product.id}>{product.name}</option>)}</select></FormField>}
        <FormField label="Metric" required><select value={metricId} onChange={(event) => setMetricId(event.target.value)} required><option value="">Select a metric</option>{eligibleMetrics.map((metric) => <option key={metric.id} value={metric.id}>{metric.name} ({metric.unit})</option>)}</select></FormField>
      </div>
      <FormField label="Target style"><select value={targetMode} onChange={(event) => setTargetMode(event.target.value as typeof targetMode)}><option value="fixed">Fixed value</option><option value="percentage">Percentage of another product metric</option></select></FormField>
      {targetMode === 'percentage' && <div className="inline-fields">
        <FormField label="Reference product" required><select value={referenceProductId} onChange={(event) => setReferenceProductId(event.target.value)} required><option value="">Select a product</option>{products.map((product) => <option key={product.id} value={product.id}>{product.name}</option>)}</select></FormField>
        <FormField label="Reference metric" required><select value={referenceMetricId} onChange={(event) => setReferenceMetricId(event.target.value)} required><option value="">Select a metric</option>{metrics.filter((metric) => metric.active && !metric.calculation).map((metric) => <option key={metric.id} value={metric.id}>{metric.name} ({metric.unit})</option>)}</select></FormField>
      </div>}
      <div className="inline-fields">
        <FormField label="Reporting period"><select value={period} onChange={(event) => setPeriod(event.target.value as Target['period'])}><option value="day">Day</option><option value="week">Week</option><option value="month">Month</option><option value="quarter">Quarter</option><option value="year">Year</option></select></FormField>
        <FormField label={targetMode === 'percentage' ? 'Minimum share target (%)' : `Target value (${selectedMetric?.unit ?? 'metric unit'})`} required><input type="number" min={targetMode === 'percentage' ? 0 : undefined} step="any" value={targetValue} onChange={(event) => setTargetValue(event.target.value)} required /></FormField>
      </div>
      <div className="inline-fields">
        <FormField label="Start date" required><input type="date" value={startDate} onChange={(event) => setStartDate(event.target.value)} required /></FormField>
        <FormField label="End date" required><input type="date" value={endDate} onChange={(event) => setEndDate(event.target.value)} required /></FormField>
      </div>
      {targetMode === 'percentage' && selectedMetric && selectedReferenceMetric && selectedMetric.unit !== selectedReferenceMetric.unit && (
        <div className="callout-warning" role="alert"><strong>Units must match.</strong> Percentage targets can only compare metrics with compatible units.</div>
      )}
      <button className="primary-button" disabled={saving || submitting || !products.length || !eligibleMetrics.length || targetMode === 'percentage' && (!referenceMetricId || !referenceProductId || selectedMetric?.unit !== selectedReferenceMetric?.unit)}>
        {submitting ? 'Saving…' : 'Set company target'} <span>＋</span>
      </button>
    </form>
  )
}

function IntegrationKeysPage({ apiUrl }: { apiUrl: string }) {
  const [keys, setKeys] = useState<IntegrationKey[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [newKey, setNewKey] = useState('')
  const [keyCopied, setKeyCopied] = useState(false)
  const [busy, setBusy] = useState(false)
  const refresh = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const result = await apiRequest<{ integrationKeys: IntegrationKey[] }>(apiUrl, '/v1/admin/integration-keys')
      setKeys(result.integrationKeys)
    } catch (reason) {
      setError(errorMessage(reason))
    } finally {
      setLoading(false)
    }
  }, [apiUrl])
  useEffect(() => { refresh().catch((reason: unknown) => setError(errorMessage(reason))) }, [refresh])
  async function createKey() {
    setBusy(true)
    setError('')
    setNewKey('')
    setKeyCopied(false)
    try {
      const result = await apiRequest<{ integrationId: string; key: string; warning: string }>(apiUrl, '/v1/admin/integration-keys', { method: 'POST' })
      setNewKey(result.key)
      await refresh()
    } catch (reason) {
      setError(errorMessage(reason))
    } finally {
      setBusy(false)
    }
  }
  async function copyKey() {
    setKeyCopied(false)
    setError('')
    try {
      await navigator.clipboard.writeText(newKey)
      setKeyCopied(true)
    } catch {
      setError('Clipboard access failed. Select and copy the key manually.')
    }
  }
  async function revoke(key: IntegrationKey) {
    if (!window.confirm('Revoke this integration key? Events sent with it will be rejected.')) return
    setBusy(true)
    setError('')
    try {
      await apiRequest(apiUrl, `/v1/admin/integration-keys/${encodeURIComponent(key.integrationId)}`, { method: 'DELETE' })
      await refresh()
    } catch (reason) {
      setError(errorMessage(reason))
    } finally {
      setBusy(false)
    }
  }
  return (
    <ResourceLayout eyebrow="CONNECT" title="Integration keys" intro="Create credentials for a trusted partner server to send events into your company workspace." count={keys.filter((key) => key.active).length} countLabel="active keys">
      <div className="key-warning"><span className="notice-icon">!</span><div><strong>Keep keys on trusted servers only.</strong><p>Never place an integration key in a browser, Android app, or iPhone app. The key is shown once when created. Use a server-side secret manager and revoke keys immediately if they may have been exposed.</p></div></div>
      {error && <ErrorBanner message={error} />}
      {newKey && <section className="surface one-time-key"><span className="eyebrow">COPY THIS KEY NOW · IT WILL NOT BE SHOWN AGAIN</span><code>{newKey}</code><button className="secondary-button" onClick={() => { void copyKey() }}>{keyCopied ? 'Copied!' : 'Copy key'}</button><span className="key-copy-status" role="status" aria-live="polite">{keyCopied ? 'Key copied to clipboard.' : ''}</span><button className="icon-button" aria-label="Dismiss key" onClick={() => { setNewKey(''); setKeyCopied(false) }}>×</button></section>}
      <section className="surface key-table">
        <div className="table-title"><SectionTitle title="Your credentials" copy="One key serves all of your company's products, metrics and contracts. Rotate credentials by creating a replacement, updating your partner server, then revoking the old key." /><button className="primary-button" onClick={createKey} disabled={busy}>{busy ? 'Working…' : 'Create integration key'} <span>＋</span></button></div>
        <ResourceState loading={loading} error={error} empty={!keys.length} emptyText="No integration keys yet." onRetry={refresh} />
        {!!keys.length && <div className="table-wrap"><table><thead><tr><th>STATUS</th><th>CREATED</th><th>INTEGRATION ID</th><th /></tr></thead><tbody>{keys.map((key) => <tr key={key.integrationId}><td><span className={`status-pill ${key.active ? 'active' : 'inactive'}`}><span />{key.active ? 'Active' : 'Revoked'}</span></td><td>{formatDate(key.createdAt)}</td><td><code>{key.integrationId}</code></td><td>{key.active && <button className="text-danger" disabled={busy} onClick={() => revoke(key)}>Revoke</button>}</td></tr>)}</tbody></table></div>}
      </section>
    </ResourceLayout>
  )
}

function DeveloperGuide({ apiUrl, contract }: { apiUrl: string; contract: EventContract }) {
  const [copyError, setCopyError] = useState('')
  const version = contract.version || 1
  const exampleEvent = (eventId: string, eventType: string, fields: Record<string, unknown>) => JSON.stringify({
    contractVersion: version,
    eventId,
    eventType,
    occurredAt: '2026-10-19T09:30:00Z',
    productId: '<product ID from Juu>',
    orgUnitId: '<team ID from Juu, optional>',
    location: { latitude: -1.2864, longitude: 36.8172 },
    fields,
  }, null, 2)
  const useCases = [
    { title: 'Money moved', product: 'Money transfer', eventType: 'money_transfer', fields: 'amount (number, sum, KES) · fee (number, sum, KES) · channel (text, dimension)', metric: 'Revenue = fee. Value moved = amount.', send: 'one event per completed transfer', payload: exampleEvent('transfer-88213', 'money_transfer', { amount: 1500, fee: 30, channel: 'mobile' }) },
    { title: 'Clients onboarded', product: 'Client onboarding', eventType: 'client_onboarded', fields: 'clients (number, sum, clients) · source (text, dimension)', metric: 'Clients onboarded = sum of clients, higher is better.', send: 'one event each time an agent signs someone up, with clients = 1', payload: exampleEvent('onboard-5521', 'client_onboarded', { clients: 1, source: 'field_agent' }) },
    { title: 'Stock received', product: 'Maize flour 2 kg', eventType: 'stock_received', fields: 'units (number, sum, units) · supplier (text, dimension)', metric: 'Units received = sum of units.', send: 'one event per delivery received at a depot', payload: exampleEvent('grn-3307', 'stock_received', { units: 240, supplier: 'Mill A' }) },
    { title: 'Stock sold or dispatched', product: 'Maize flour 2 kg', eventType: 'stock_dispatched', fields: 'units (number, sum, units)', metric: 'Units dispatched = sum of units. A second metric can subtract it from units received to show net stock movement.', send: 'one event per dispatch. Send movements, not a running balance', payload: exampleEvent('dsp-9102', 'stock_dispatched', { units: 60 }) },
    { title: 'Stock level check', product: 'Maize flour 2 kg', eventType: 'stock_count', fields: 'units_on_hand (number, average or min, units)', metric: 'Lowest stock on hand = min of units_on_hand, lower is worse.', send: 'one event per physical stock count', payload: exampleEvent('count-412', 'stock_count', { units_on_hand: 35 }) },
    { title: 'Field visits', product: 'Agent visits', eventType: 'visit_completed', fields: 'visits (number, sum, visits) · outcome (text, dimension)', metric: 'Visits completed = sum of visits.', send: 'one event per visit logged by a supervisor system', payload: exampleEvent('visit-7710', 'visit_completed', { visits: 1, outcome: 'follow_up_needed' }) },
    { title: 'Complaints and resolution time', product: 'Customer care', eventType: 'complaint_resolved', fields: 'hours_to_resolve (number, average, hours)', metric: 'Average resolution time = average of hours_to_resolve, lower is better.', send: 'one event when a complaint is closed', payload: exampleEvent('case-2204', 'complaint_resolved', { hours_to_resolve: 18 }) },
    { title: 'Training attendance', product: 'Community training', eventType: 'session_held', fields: 'attendees (number, sum, people) · topic (text, dimension)', metric: 'People trained = sum of attendees.', send: 'one event per session held', payload: exampleEvent('session-319', 'session_held', { attendees: 42, topic: 'Savings basics' }) },
    { title: 'Deliveries', product: 'Last-mile delivery', eventType: 'delivery_completed', fields: 'minutes_taken (number, average, minutes) · on_time (true/false)', metric: 'Average delivery time = average of minutes_taken, lower is better.', send: 'one event per delivery completed', payload: exampleEvent('del-6641', 'delivery_completed', { minutes_taken: 47, on_time: true }) },
  ]
  const sample = JSON.stringify({
    contractVersion: contract.version || 1,
    eventId: 'partner-transaction-123',
    eventType: contract.eventTypes[0]?.key ?? 'money_transfer',
    occurredAt: new Date().toISOString(),
    productId: '01234567-89ab-4cde-8fab-0123456789ab',
    orgUnitId: '11234567-89ab-4cde-8fab-0123456789ab',
    location: { latitude: -1.2864, longitude: 36.8172, accuracyMeters: 25 },
    fields: contract.eventTypes[0]?.fields.length
      ? Object.fromEntries(contract.eventTypes[0].fields.map((field) => [field.key, field.type === 'number' ? 1500 : field.type === 'boolean' ? true : 'example']))
      : { amount: 1500 },
  }, null, 2)
  return (
    <ResourceLayout eyebrow="CONNECT" title="Developer guide" intro="Connect your existing partner backend. Your users do not need to open Juu or change how they transact." count={contract.eventTypes.length} countLabel="event types configured">
      <div className="guide-grid">
        <section className="surface guide-main">
          <SectionTitle title="Send events from your server" copy="The API accepts partner-server requests authenticated with an integration key." />
          <div className="guide-step"><span>1</span><div><strong>Read the active contract</strong><p>Use the admin event-contract API to get the current version and declared fields.</p><code>GET {apiUrl}/v1/admin/event-contract</code></div></div>
          <div className="guide-step"><span>2</span><div><strong>Map existing values</strong><p>Juu-generated product, reporting-location, and organization-unit IDs come from your company admin. You integrate once for the whole company, so do not hard-code a team. Either send the event's GPS <code>location</code> and let Juu choose the team, or include <code>orgUnitId</code> yourself, looked up per event from something your system already knows (agent, till, branch or county code). Events that end up with no team appear only in company-wide reports. Use the stable custom-field keys from the contract.</p></div></div>
          <div className="guide-step"><span>3</span><div><strong>Add the sender location</strong><p>When the contract allows it, send <code>location</code> with <code>latitude</code> (−90 to 90), <code>longitude</code> (−180 to 180), and optional <code>accuracyMeters</code> as numbers. Use <code>locationId</code> separately for a branch or service point. The contract can make either location required, optional, or disabled.</p></div></div>
          <div className="guide-step"><span>4</span><div><strong>Submit each event</strong><p>Send completed business events from your trusted server—not a public mobile or browser client.</p><pre>{`POST ${apiUrl}/v1/events\nContent-Type: application/json\nx-uppy-api-key: <server-side secret>\n\n${sample}`}</pre></div></div>
          <div className="guide-step"><span>5</span><div><strong>Handle the response</strong><p>A successful event returns <code>202</code>. A repeated event ID returns <code>409</code>; invalid contract data returns <code>422</code>.</p></div></div>
          <div className="guide-step"><span>6</span><div><strong>See it in reports</strong><p>Performance reports can filter events to a selected map area by GPS. Map dots are grouped into cells of roughly 200 m and show the cell centre, never the exact coordinates, so events within about 200 m merge into one dot.</p></div></div>
        </section>
        <aside className="surface guide-side">
          <span className="guide-side-icon">◈</span><p className="eyebrow">PRIVACY BY DESIGN</p><h3>Only send what analysis needs.</h3><p>GPS is an optional standard field. The partner app must obtain permission and supply it. Even if you send names, phone numbers or other identifiers, they are never shown on the map, because of our data safety measures. They can only be obtained from the Juu database through legal means.</p>
          <div className="guide-divider" /><strong>SDKs are on the roadmap</strong><p>Android, iOS, and web SDKs will follow a secure short-lived credential design. This API key is only for trusted server integrations.</p>
        </aside>
      </div>
      <section className="surface guide-main guide-explain">
        <SectionTitle title="Step by step: from setup to reports" copy="Follow these in order. Each step depends on the one before it." />
        <div className="guide-step"><span>1</span><div><strong>Build the organization (CEO)</strong><p>Open Organization and create your first-level units, such as regions or branches. Give each a jurisdiction and tick the products it may work with (you can also do this after creating products), then invite one leader per unit. Each leader selects a direct child unit in their reporting tree and assigns it a subset of their own products and a jurisdiction. Each leader signs in with their own account, sees only their unit and its descendants, and can create only direct child units under their own unit and invite the next-level leader there.</p></div></div>
        <div className="guide-step"><span>2</span><div><strong>Create products (CEO only)</strong><p>Open Products and add each thing you track results for. Juu gives each product an ID. Team leaders cannot create products; they see only the products assigned to their unit through the cascade (the CEO assigns to first-level units in Organization; each leader sub-assigns to their direct children; a unit can never receive a product its parent does not hold, and unassigned products are visible only to the CEO). New events must use a product assigned to the event's organization unit. An active organization unit must exist first. If you deactivate a product, it disappears from the console together with its event types, metrics and targets, and new events for it are rejected. The stored data is kept for history.</p></div></div>
        <div className="guide-step"><span>3</span><div><strong>Add reporting locations (optional)</strong><p>Branches or regions can scope targets and group reports.</p></div></div>
        <div className="guide-step"><span>4</span><div><strong>Publish the event contract</strong><p>Open Event contract, define each event type and its fields, and link every event type to at least one product. Every publish creates a new version, so earlier events keep their meaning.</p></div></div>
        <div className="guide-step"><span>5</span><div><strong>Define metrics</strong><p>Open Metrics, pick an event type, a numeric measure field (or two combined), an aggregation, and whether higher or lower is better. Metrics cannot be edited later. Create a replacement instead.</p></div></div>
        <div className="guide-step"><span>6</span><div><strong>Set targets</strong><p>The CEO sets company-wide targets for products they created. Each leader can then target only products assigned to their own unit.</p></div></div>
        <div className="guide-step"><span>7</span><div><strong>Generate the secret key</strong><p>Open Integration keys and choose Create integration key. The secret is shown once, so copy it immediately. <b>One key serves your whole company.</b> It is not tied to any product, metric, event type or contract version, because each event names its own <code>productId</code>, <code>eventType</code> and <code>contractVersion</code>. You can create several keys, for example one per partner system, so each can be revoked or rotated separately, but you never need a key per product.</p></div></div>
        <div className="guide-step"><span>8</span><div><strong>Store the key in your backend</strong><p>Keep it in your server's secret store or environment variables and send it in the <code>x-uppy-api-key</code> header. Never put it in a web page or mobile app. To rotate, create a new key, deploy it, then revoke the old one.</p></div></div>
        <div className="guide-step"><span>9</span><div><strong>Integrate event creation</strong><p>From your server, send one <code>POST {apiUrl}/v1/events</code> for each completed activity, as explained above, using the product ID, event type, current contract version, a unique <code>eventId</code> and your contract fields.</p></div></div>
        <div className="guide-step"><span>10</span><div><strong>Send events and generate data</strong><p>A successful event returns <code>202</code>. A repeated <code>eventId</code> returns <code>409</code>, invalid data <code>422</code>, and an unknown or revoked key <code>401</code>. Ingestion also needs Juu billing to be active, and it pauses with <code>402</code> while an invoice is overdue.</p></div></div>
        <div className="guide-step"><span>11</span><div><strong>View reports</strong><p>Open Performance. The CEO sees company-wide results and can filter by unit. Each leader sees only their own unit and its descendants. Reports show trends, comparisons, map areas rounded to about 200 m, and actual versus target where an eligible target exists. Events sent without <code>orgUnitId</code> appear only in company-wide reports.</p></div></div>
      </section>
      <section className="surface guide-main guide-explain">
        <SectionTitle title="Juu is not just about money" copy="Any countable or measurable business activity can be tracked: clients onboarded, stock received, visits made, complaints resolved, training sessions held, delivery times and more." />
        <div className="guide-step"><span>A</span><div><strong>The four things you set up, in order</strong>
          <p><b>1. Product</b> is the thing you track results for. It can be a sold item, a service, a programme or an activity, such as “Money transfer”, “Client onboarding” or “Maize flour 2 kg”. Create it in Products and Juu gives it an ID.</p>
          <p><b>2. Event type and fields (the contract)</b> describe what one record of that activity looks like. An event type is a kind of happening, such as <code>client_onboarded</code>. A field is one value you record about it, such as <code>clients</code> or <code>amount</code>. Start small: one event type with one number field is enough.</p>
          <p><b>3. Metric</b> is the headline number Juu shows, such as “Clients onboarded this month”. You pick a field, a rule (sum, average, minimum, maximum or count) and whether higher or lower is better.</p>
          <p><b>4. Events</b> are the records your server sends each time the activity happens. Every event is one row of evidence that feeds a metric.</p></div></div>
        <div className="guide-step"><span>B</span><div><strong>Reading the request, bit by bit</strong>
          <p><code>POST {apiUrl}/v1/events</code> sends one new event to Juu. Use <code>POST</code> because you are creating a record.</p>
          <p><code>Content-Type: application/json</code> tells Juu the body is JSON.</p>
          <p><code>x-uppy-api-key</code> is your secret integration key, created under Integration keys. Keep it on your server only. Never put it in a mobile app or web page.</p>
          <p><code>contractVersion</code> is the version of your contract that the event follows. Use the current version, shown in the sample above. If you change the contract later, the version number goes up and older events keep their meaning.</p>
          <p><code>eventId</code> is your own unique ID for this event, such as your transaction or record number. If you send the same <code>eventId</code> twice, Juu rejects the second with <code>409</code>, so retries never double count.</p>
          <p><code>eventType</code> is the key of the event type from your contract, such as <code>client_onboarded</code>. It must match exactly.</p>
          <p><code>occurredAt</code> is when the activity actually happened, as an ISO 8601 time with a time zone, such as <code>2026-10-19T13:48:12Z</code>. Reports place the event on this date, not on the day you sent it.</p>
          <p><code>productId</code> is the Juu product the event belongs to. It must be linked to this event type.</p>
          <p><code>orgUnitId</code> (optional) is the team or region responsible. If you leave it out but send <code>location</code>, Juu places the event in the deepest team whose jurisdiction contains the point and which holds the product (Kenyan counties and sub-counties only). Without either, the event counts in company-wide reports but not in team reports. A supplied <code>orgUnitId</code> always wins over GPS.</p>
          <p><code>locationId</code> (optional) is an optional ID of a branch or service point already registered with Juu. Most integrations can omit it and use <code>orgUnitId</code> instead.</p>
          <p><code>location</code> (optional) is where the activity took place: <code>latitude</code>, <code>longitude</code> and optionally <code>accuracyMeters</code>. It powers the map. Juu shows only a dot rounded to about 200 m, never the exact point, and no personal details.</p>
          <p><code>fields</code> holds your own values, using the keys from your contract. Numbers are sent as numbers (<code>1500</code>), true or false as <code>true</code> or <code>false</code>, and text in quotes. Unknown or missing required keys are rejected with <code>422</code>.</p></div></div>
        <div className="guide-step"><span>C</span><div><strong>Rules of thumb that make setup easy</strong>
          <p>To count things, send a number field with the value <code>1</code> on each event, and use the sum rule.</p>
          <p>For a total, such as money or units, use sum. For a typical value, such as minutes taken, use average. For the lowest or highest, use minimum or maximum.</p>
          <p>For stock, send movements (units received, units dispatched) rather than a running balance. Juu can subtract one metric from another. If you do send a stock count, use minimum or average rather than sum.</p>
          <p>Use a text field (a dimension) for ways you want to split results, such as channel, supplier or source. Identifiers such as names or phone numbers are never shown on the map and can only be obtained from the Juu database through legal means.</p>
          <p>Keys use lowercase letters, digits and underscores, start with a letter, and are at most 64 characters, such as <code>units_on_hand</code>. Choose the display name and unit carefully, because that is what your users see on charts.</p>
          <p><b>Limits:</b> a contract can have up to 50 event types, each event type up to 50 fields, and up to 250 fields in total. One event can be at most 350 KB. Each field is a number, text or true/false value.</p>
          <p><b>Reserved names:</b> you cannot use <code>contract_version</code>, <code>event_id</code>, <code>event_type</code>, <code>occurred_at</code>, <code>product_id</code>, <code>location_id</code> or <code>location</code> as field keys.</p>
          <p><b>Strict matching:</b> an event must include every field the contract marks as required, and a key that is not in the contract is rejected with <code>422</code>. Adding or changing fields creates a new contract version, so send the new <code>contractVersion</code> after you publish it.</p></div></div>
      </section>
      <section className="surface guide-main guide-explain">
        <SectionTitle title="Where each value in the event comes from" copy="Some values you copy once from the Juu dashboard. Others your own company system produces for every event." />
        <div className="guide-step"><span>◇</span><div><strong>Copy from the Juu dashboard (once, then keep in your backend configuration)</strong>
          <p><code>productId</code>: open <b>Products</b>. The ID is printed under each product's name. Copy the ID of the product the event belongs to. Your system should keep a small lookup from its own product or service to this ID.</p>
          <p><code>orgUnitId</code> (optional): open <b>Organization</b> and select the team in the reporting tree. Its <b>Unit ID</b> is shown in the details. You integrate once for the whole company, not once per team. Either omit it and send <code>location</code> so Juu attributes the event by GPS (the response then returns <code>attributedOrgUnitId</code>), or look it up per event from your own agent, till, branch or county code. For example, one M-Pesa integration can serve Mombasa and Marsabit: a Mombasa transaction reaches the Mombasa county manager and a Marsabit one reaches Marsabit's. A supplied ID must belong to a team that holds the product, and it always wins over GPS. GPS attribution works for Kenyan county and sub-county jurisdictions; other jurisdictions need an explicit ID.</p>
          <p><code>eventType</code> and the field keys inside <code>fields</code>: open <b>Event contract</b>. Use each event type's key and its field keys exactly as written.</p>
          <p><code>contractVersion</code>: open <b>Event contract</b>. The active version is shown at the top, for example <b>v{version}</b>. Update the number in your backend whenever you publish a new contract. A server can also read it from <code>GET {apiUrl}/v1/admin/event-contract</code>, but that call needs a signed-in admin, not the integration key.</p>
          <p><code>x-uppy-api-key</code> header: open <b>Integration keys</b> and create a key. It is shown only once.</p></div></div>
        <div className="guide-step"><span>◇</span><div><strong>Generated by your own company system (new for every event)</strong>
          <p><code>eventId</code>: your own unique reference for this activity, such as the transaction, receipt or case number. Juu does not issue it. Reusing one returns <code>409</code>.</p>
          <p><code>occurredAt</code>: the time your system recorded the activity, as an ISO 8601 time with a time zone.</p>
          <p><code>fields</code> values (for example <code>amount</code>, <code>fee</code>, <code>channel</code>): the real values from your own record of the activity.</p>
          <p><code>location</code> (optional): the latitude and longitude your app or device captured at the time. Juu never works it out for you.</p>
          <p>The example payloads below use placeholders such as <code>&lt;product ID from Juu&gt;</code>. Replace each placeholder with the ID copied from the page named above.</p></div></div>
      </section>
      <section className="surface guide-main guide-explain">
        <SectionTitle title="Examples you can copy" copy="Each example shows what to create in Juu, then the event your server sends. Replace the placeholder IDs with the real ones from Products and Organization." />
        {useCases.map((useCase) => (
          <div className="guide-step guide-example" key={useCase.eventType}><span>◆</span><div>
            <strong>{useCase.title}</strong>
            <p><b>Product:</b> {useCase.product}<br /><b>Event type:</b> <code>{useCase.eventType}</code><br /><b>Fields:</b> {useCase.fields}<br /><b>Metric:</b> {useCase.metric}<br /><b>When to send:</b> {useCase.send}</p>
            <pre>{useCase.payload}</pre>
          </div></div>
        ))}
        <div className="guide-step"><span>✓</span><div><strong>Not sure where to start?</strong><p>Pick the one number your leadership asks about every week. Create one product, one event type with one field, and one metric. Send a few test events, check the chart, then add more fields and event types as you need them, within the limits above. Changes to a contract create a new version, so earlier results never change.</p></div></div>
      </section>
      <div className="api-url-card"><span className="api-url-mark">↗</span><span><strong>API base URL</strong><small>Use this base URL for your backend integration.</small></span><code>{apiUrl}</code><button className="secondary-button" onClick={() => navigator.clipboard.writeText(apiUrl).then(() => setCopyError('')).catch(() => setCopyError('Clipboard access failed. Select and copy the URL manually.'))}>Copy</button></div>
      {copyError && <p className="copy-error" role="alert">{copyError}</p>}
    </ResourceLayout>
  )
}

function ComingSoon() {
  return <div className="coming-soon"><span className="coming-icon">↗</span><p className="eyebrow">NEXT UP</p><h1>Performance reporting is in progress.</h1><p>Your company configuration is the foundation. Once the metric calculation and reporting APIs are ready, this is where you’ll explore product trends, target deviations, combined comparisons, clusters, and aggregated map views.</p><span className="status-pill inactive"><span /> Not available yet</span></div>
}

function ResourceLayout({ eyebrow, title, intro, count, countLabel = 'items', children }: { eyebrow: string; title: string; intro: string; count: number; countLabel?: string; children: ReactNode }) {
  return <><div className="resource-heading"><div><p className="eyebrow">{eyebrow}</p><h1>{title}</h1><p className="subheading">{intro}</p></div><div className="count-card"><strong>{count}</strong><span>{countLabel}</span></div></div>{children}</>
}

function useCollection<T extends ConfigItem>(apiUrl: string, resource: Resource) {
  const [items, setItems] = useState<T[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const refresh = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      let cursor: string | undefined
      const all: T[] = []
      do {
        const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''
        const result = await apiRequest<{ items: T[]; nextCursor?: string }>(apiUrl, `/v1/admin/config/${resource}${query}`)
        all.push(...result.items)
        cursor = result.nextCursor
      } while (cursor)
      setItems(all)
    } catch (reason) {
      setError(errorMessage(reason))
    } finally {
      setLoading(false)
    }
  }, [apiUrl, resource])
  useEffect(() => { refresh().catch((reason: unknown) => setError(errorMessage(reason))) }, [refresh])
  const toggle = useCallback(async (item: T) => {
    if (item.active && !window.confirm(`Deactivate “${itemName(item)}”? Existing data will be retained.`)) return
    setError('')
    try {
      if (!item.active) {
        let body: Record<string, unknown>
        if (resource === 'products' && 'description' in item) {
          body = { name: item.name, description: item.description, active: true }
        } else if (resource === 'locations' && 'kind' in item) {
          body = {
            name: item.name,
            description: item.description,
            kind: item.kind,
            parentLocationId: item.parentLocationId,
            latitude: item.latitude,
            longitude: item.longitude,
            active: true,
          }
        } else if (resource === 'org-units' && 'type' in item) {
          body = {
            name: item.name,
            type: item.type,
            parentUnitId: item.parentUnitId,
            jurisdiction: item.jurisdiction,
            active: true,
          }
        } else {
          throw new Error('Metrics and targets are immutable. Create a replacement definition instead.')
        }
        await apiRequest(apiUrl, `/v1/admin/config/${resource}/${encodeURIComponent(item.id)}`, { method: 'PUT', body })
      } else {
        await apiRequest(apiUrl, `/v1/admin/config/${resource}/${encodeURIComponent(item.id)}`, { method: 'DELETE' })
      }
      await refresh()
    } catch (reason) {
      setError(errorMessage(reason))
    }
  }, [apiUrl, refresh, resource])
  return { items, loading, error, setError, refresh, toggle }
}

function ResourceState({ loading, error, empty, emptyText, onRetry }: { loading: boolean; error: string; empty: boolean; emptyText: string; onRetry: () => void }) {
  if (loading) return <div className="loading-state"><span className="spinner" /> Loading your company data…</div>
  if (error) return <div className="inline-error"><ErrorBanner message={error} /><button className="text-button" onClick={onRetry}>Try again</button></div>
  if (empty) return <div className="empty-state"><span className="empty-mark">＋</span><p>{emptyText}</p></div>
  return null
}

function ResourceRow({ title, subtitle, id, active, allowRestore = false, onToggle }: { title: string; subtitle: string; id: string; active: boolean; allowRestore?: boolean; onToggle: () => void }) {
  return <div className={`resource-row ${active ? '' : 'is-inactive'}`}><span className="resource-icon">{title.slice(0, 1).toUpperCase()}</span><span className="resource-copy"><strong>{title}</strong><small>{subtitle}</small><code>{id}</code></span><span className={`status-pill ${active ? 'active' : 'inactive'}`}><span />{active ? 'Active' : 'Inactive'}</span>{(active || allowRestore) && <button className={active ? 'text-danger' : 'text-button'} onClick={onToggle}>{active ? 'Deactivate' : 'Restore'}</button>}</div>
}

function SectionTitle({ title, copy }: { title: string; copy: string }) {
  return <div className="section-title"><h2>{title}</h2><p>{copy}</p></div>
}

function FormField({ label, required, children }: { label: string; required?: boolean; children: ReactNode }) {
  return <label className="form-field"><span>{label}{required && <i> *</i>}</span>{children}</label>
}

function ErrorBanner({ message }: { message: string }) {
  return <div className="error-banner" role="alert"><span>!</span>{message}</div>
}

function operatorSymbol(operator: string) {
  return ({ add: '+', subtract: '−', multiply: '×', divide: '÷' } as Record<string, string>)[operator] ?? operator
}

function formulaLabel(formula: Formula, contract: EventContract): string {
  if (formula.type === 'field') {
    return contract.eventTypes.flatMap((event) => event.fields).find((field) => field.key === formula.key)?.label ?? formula.key
  }
  if (formula.type === 'constant') return String(formula.value)
  return `${formulaLabel(formula.operands[0], contract)} ${operatorSymbol(formula.operator)} ${formulaLabel(formula.operands[1], contract)}`
}

function itemName(item: ConfigItem): string {
  return 'name' in item ? item.name : 'Target'
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong. Please try again.'
}

function formatDate(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(date)
}

function dateOffset(days: number): string {
  const date = new Date()
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

function navGlyph(page: string): string {
  return ({
    overview: '⌂',
    products: '◫',
    locations: '⌖',
    organization: '⌂',
    contract: '⌘',
    metrics: '↗',
    targets: '◎',
    integrations: '⌁',
    developer: '</>',
    performance: '▤',
    billing: 'KSh',
  } as Record<string, string>)[page] ?? '·'
}

function isAdminNavigationState(value: unknown): value is { juuAdminPage: string; juuAdminDepth: number } {
  if (typeof value !== 'object' || value === null ||
    !('juuAdminPage' in value) || !('juuAdminDepth' in value)) return false
  return typeof value.juuAdminPage === 'string' &&
    navigation.some((item) => item.id === value.juuAdminPage) &&
    typeof value.juuAdminDepth === 'number' &&
    Number.isInteger(value.juuAdminDepth) &&
    value.juuAdminDepth >= 0
}
