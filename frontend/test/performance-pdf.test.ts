import assert from 'node:assert/strict'
import test from 'node:test'
import { createCombinedPerformancePdf, createPerformancePdf } from '../src/performancePdf'
import type { PerformanceReport } from '../src/PerformanceCharts'

const report: PerformanceReport = {
  metric: { name: 'Orders', unit: 'orders', direction: 'higher', aggregation: 'sum' },
  range: { from: '2025-01-01', to: '2025-04-10', bucket: 'day' },
  summary: { value: 235, matchedEvents: 248, calculatedEvents: 100, excludedEvents: 13 },
  distribution: {
    observationCount: 100,
    mean: 2.35,
    standardDeviation: 1.2,
    minimum: 0,
    firstQuartile: 1,
    median: 2,
    thirdQuartile: 3,
    maximum: 7,
    bins: [{ from: 0, to: 7, count: 100 }],
  },
  timeSeries: Array.from({ length: 100 }, (_, index) => ({
    period: new Date(Date.UTC(2025, 0, index + 1)).toISOString().slice(0, 10),
    value: index,
    events: index + 1,
  })),
  products: [{ productId: 'product-a', value: 235, events: 100 }],
  senderLocationCells: [{ id: 'cell-a', latitude: -1.2, longitude: 36.8, value: 12, events: 5 }],
}

async function pdfText(blob: Blob): Promise<string> {
  return new TextDecoder().decode(await blob.arrayBuffer())
}

test('creates a detailed line-chart performance PDF with paginated period data', async () => {
  const blob = createPerformancePdf({
    metric: 'Orders',
    scope: 'North team',
    products: ['Online orders'],
    productsById: { 'product-a': 'Online orders' },
    geography: 'All locations',
    report,
    visualization: 'line',
    gaussianOverlay: false,
  })
  const output = await pdfText(blob)
  assert.match(output, /^%PDF-/)
  assert.ok(output.length > 10_000)
  assert.ok((output.match(/\/Type \/Page\b/g) ?? []).length >= 2)
})

test('creates the selected distribution view including its Gaussian overlay option', async () => {
  const blob = createPerformancePdf({
    metric: 'Orders',
    scope: 'North team',
    products: ['Online orders'],
    productsById: { 'product-a': 'Online orders' },
    geography: 'All locations',
    report,
    visualization: 'distribution',
    gaussianOverlay: true,
  })
  assert.match(await pdfText(blob), /^%PDF-/)
})

test('creates the automatic product-mix visualization for multiple additive products', async () => {
  const blob = createPerformancePdf({
    metric: 'Orders',
    scope: 'North team',
    products: ['Online orders', 'In-store orders'],
    productsById: { 'product-a': 'Online orders', 'product-b': 'In-store orders' },
    geography: 'All locations',
    report: {
      ...report,
      products: [
        { productId: 'product-a', value: 150, events: 70 },
        { productId: 'product-b', value: 85, events: 30 },
      ],
    },
    visualization: 'auto',
    gaussianOverlay: false,
  })
  assert.match(await pdfText(blob), /^%PDF-/)
})

test('creates a combined performance PDF with period-level group results', async () => {
  const blob = createCombinedPerformancePdf({
    scope: 'North team',
    geography: 'All locations',
    from: '2025-01-01',
    to: '2025-01-02',
    bucket: 'day',
    operator: '−',
    showChart: true,
    result: 3,
    resultUnit: 'orders',
    left: { value: 5, unit: 'orders', items: ['Orders · Online'] },
    right: { value: 2, unit: 'orders', items: ['Returns · Online'] },
    periods: [
      { period: '2025-01-01', left: 3, right: 1, value: 2 },
      { period: '2025-01-02', left: 2, right: 1, value: 1 },
    ],
  })
  assert.match(await pdfText(blob), /^%PDF-/)
})
