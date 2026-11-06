import assert from 'node:assert/strict'
import test from 'node:test'
import {
  contractAfterProductDeletion,
  isDeletableMetric,
  metricsToDeleteWithProduct,
} from '../src/domain/product-deletion'
import type { EventContract } from '../src/domain/event-contract'

test('validates stored metrics before deriving product dependencies', () => {
  assert.equal(isDeletableMetric({
    id: 'metric-a',
    eventType: 'event-a',
    contractVersion: 1,
  }), true)
  assert.equal(isDeletableMetric({
    id: 'metric-b',
    calculation: { operands: [{ metricId: 'metric-a', productId: 'product-a' }] },
  }), true)
  assert.equal(isDeletableMetric({ eventType: 'event-a' }), false)
  assert.equal(isDeletableMetric({
    id: 'metric-b',
    calculation: { operands: [{ metricId: 'metric-a' }] },
  }), false)
})

test('deletes product-exclusive metrics and calculated dependants but retains shared metrics', () => {
  const metrics = [
    { id: 'exclusive', eventType: 'exclusive_event', contractVersion: 2 },
    { id: 'shared', eventType: 'shared_event', contractVersion: 2 },
    { id: 'product-calculation', calculation: { operands: [
      { metricId: 'shared', productId: 'product-a' },
      { metricId: 'shared', productId: 'product-c' },
    ] as [{ metricId: string; productId: string }, { metricId: string; productId: string }] } },
    { id: 'dependent-calculation', calculation: { operands: [
      { metricId: 'product-calculation', productId: 'product-c' },
      { metricId: 'shared', productId: 'product-b' },
    ] as [{ metricId: string; productId: string }, { metricId: string; productId: string }] } },
  ]
  const contracts: EventContract[] = [{
    version: 2,
    eventTypes: [
      { key: 'exclusive_event', label: 'Exclusive', description: '', productIds: ['product-a'], fields: [] },
      { key: 'shared_event', label: 'Shared', description: '', productIds: ['product-a', 'product-b'], fields: [] },
    ],
  }]

  assert.deepEqual(
    [...metricsToDeleteWithProduct('product-a', new Set(['product-a', 'product-b', 'product-c']), metrics, contracts)].sort(),
    ['dependent-calculation', 'exclusive', 'product-calculation'],
  )
})

test('creates a new active contract without a deleted product while retaining old snapshots', () => {
  const active: EventContract = {
    version: 4,
    eventTypes: [
      { key: 'exclusive', label: 'Exclusive', description: '', productIds: ['product-a'], fields: [] },
      { key: 'shared', label: 'Shared', description: '', productIds: ['product-a', 'product-b'], fields: [] },
      { key: 'unrelated', label: 'Unrelated', description: '', productIds: ['product-b'], fields: [] },
    ],
  }

  assert.deepEqual(
    contractAfterProductDeletion(active, 'product-a', new Set(['product-a', 'product-b'])),
    {
      version: 4,
      eventTypes: [
        { key: 'shared', label: 'Shared', description: '', productIds: ['product-b'], fields: [] },
        { key: 'unrelated', label: 'Unrelated', description: '', productIds: ['product-b'], fields: [] },
      ],
    },
  )
  assert.equal(active.eventTypes[0].productIds?.[0], 'product-a')
})
