import assert from 'node:assert/strict'
import test from 'node:test'
import { eventHistoryForProduct } from '../src/productContract'

test('shows historical event definitions linked to the selected product', () => {
  const contracts = [
    { version: 1, eventTypes: [
      { key: 'first', label: 'First', fields: [{ key: 'amount' }], productIds: ['product-a'] },
      { key: 'second', label: 'Second', fields: [{ key: 'total' }], productIds: ['product-b'] },
      { key: 'unlinked', label: 'Unlinked', fields: [], productIds: [] },
    ] },
    { version: 2, eventTypes: [
      { key: 'first', label: 'First', fields: [{ key: 'amount' }], productIds: ['product-a', 'product-b'] },
      { key: 'first', label: 'First', fields: [{ key: 'different_amount' }], productIds: ['product-a'] },
      { key: 'both', label: 'Shared', fields: [{ key: 'count' }], productIds: ['product-a', 'product-b'] },
    ] },
  ]

  assert.deepEqual(
    eventHistoryForProduct(contracts, 'product-a').map(({ event, versions, linkedProductIds }) => ({
      key: event.key,
      fields: event.fields.map((field) => field.key),
      versions,
      linkedProductIds,
    })),
    [
      { key: 'first', fields: ['amount'], versions: [1, 2], linkedProductIds: ['product-a', 'product-b'] },
      { key: 'first', fields: ['different_amount'], versions: [2], linkedProductIds: ['product-a'] },
      { key: 'both', fields: ['count'], versions: [2], linkedProductIds: ['product-a', 'product-b'] },
    ],
  )
  assert.deepEqual(
    eventHistoryForProduct(contracts, 'product-b').map(({ event, versions, linkedProductIds }) => ({
      key: event.key,
      versions,
      linkedProductIds,
    })),
    [
      { key: 'second', versions: [1], linkedProductIds: ['product-b'] },
      { key: 'first', versions: [2], linkedProductIds: ['product-a', 'product-b'] },
      { key: 'both', versions: [2], linkedProductIds: ['product-a', 'product-b'] },
    ],
  )
})
