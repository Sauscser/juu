import assert from 'node:assert/strict'
import test from 'node:test'
import { validateOrganizationUnit } from '../src/domain/configuration'
import type { OrganizationUnit } from '../src/domain/organization'
import { findUnassignableProducts, getEffectiveProductScope } from '../src/domain/product-scope'

const unit = (id: string, parentUnitId: string | undefined, assignedProductIds: string[], active = true): OrganizationUnit =>
  ({ id, name: id, type: 'unit', parentUnitId, assignedProductIds, active })

const allProducts = new Set('ABCDEFGHIJK'.split(''))
const units = [
  unit('m1', undefined, ['A', 'B', 'D', 'F']),
  unit('m2', undefined, ['C', 'E', 'G', 'H']),
  unit('nairobi', 'm1', ['A', 'B']),
  unit('mombasa', 'm1', ['D', 'F']),
  unit('machakos', 'm2', ['C', 'E', 'G']),
  unit('nakuru', 'm2', ['H']),
]
const scopeOf = (id: string, products = allProducts, list = units) =>
  [...getEffectiveProductScope(list, id, products)].sort()

test('each officer sees only the products cascaded to them', () => {
  assert.deepEqual(scopeOf('m1'), ['A', 'B', 'D', 'F'])
  assert.deepEqual(scopeOf('m2'), ['C', 'E', 'G', 'H'])
  assert.deepEqual(scopeOf('nairobi'), ['A', 'B'])
  assert.deepEqual(scopeOf('mombasa'), ['D', 'F'])
  assert.deepEqual(scopeOf('machakos'), ['C', 'E', 'G'])
  assert.deepEqual(scopeOf('nakuru'), ['H'])
})

test('unassigned products reach no one', () => {
  for (const id of ['m1', 'm2', 'nairobi', 'mombasa', 'machakos', 'nakuru']) {
    for (const product of ['I', 'J', 'K']) assert.equal(scopeOf(id).includes(product), false)
  }
})

test('shrinking a parent narrows its descendants without rewriting them', () => {
  const narrowed = units.map((item) => item.id === 'm1' ? { ...item, assignedProductIds: ['A', 'D'] } : item)
  assert.deepEqual(scopeOf('nairobi', allProducts, narrowed), ['A'])
  assert.deepEqual(scopeOf('mombasa', allProducts, narrowed), ['D'])
})

test('deactivated products and inactive units drop out of scope', () => {
  assert.deepEqual(scopeOf('nairobi', new Set(['B'])), ['B'])
  const inactive = units.map((item) => item.id === 'm1' ? { ...item, active: false } : item)
  assert.deepEqual(scopeOf('nairobi', allProducts, inactive), [])
})

test('units with no assignment have an empty scope', () => {
  assert.deepEqual(scopeOf('x', allProducts, [{ id: 'x', name: 'x', type: 't', active: true }]), [])
})

test('a child cannot be given products its parent does not hold', () => {
  assert.deepEqual(findUnassignableProducts(['A', 'C'], getEffectiveProductScope(units, 'm1', allProducts)), ['C'])
})

test('organization unit validation checks assignedProductIds', () => {
  const productA = '11111111-1111-4111-8111-111111111111'
  const base = { name: 'Nairobi', type: 'County manager', parentUnitId: '22222222-2222-4222-8222-222222222222' }
  assert.deepEqual(validateOrganizationUnit({ ...base, assignedProductIds: [productA] }), [])
  assert.notDeepEqual(validateOrganizationUnit({ ...base, assignedProductIds: [productA, productA] }), [])
  assert.notDeepEqual(validateOrganizationUnit({ ...base, assignedProductIds: productA }), [])
})
