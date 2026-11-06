import './register-geojson'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { attributeUnitByPoint, type PointInJurisdiction } from '../src/domain/geo-attribution'
import type { OrganizationUnit } from '../src/domain/organization'
import { kenyaContainsPoint } from '../src/geo-boundaries'

const jurisdiction = (boundaryId: string) => ({
  provider: 'geoBoundaries' as const,
  boundaryId,
  boundaryName: boundaryId,
  boundaryLevel: 'ADM1' as const,
  countryCode: 'KEN',
})
const unit = (id: string, parentUnitId: string | undefined, assignedProductIds: string[], boundaryId?: string): OrganizationUnit =>
  ({ id, name: id, type: 'unit', parentUnitId, assignedProductIds, active: true, ...(boundaryId ? { jurisdiction: jurisdiction(boundaryId) } : {}) })

const products = new Set(['A', 'B', 'D'])
// Pretend the point lies in whichever boundary IDs are listed.
const inside = (ids: string[]): PointInJurisdiction => (area) => ids.includes(area.boundaryId)
const point = { latitude: 0, longitude: 0 }

test('picks the deepest unit that contains the point and holds the product', () => {
  const units = [
    unit('national', undefined, ['A', 'B', 'D'], 'kenya'),
    unit('nairobi', 'national', ['A', 'B'], 'nairobi'),
    unit('westlands', 'nairobi', ['A'], 'westlands'),
  ]
  assert.equal(attributeUnitByPoint(units, products, 'A', point, inside(['kenya', 'nairobi', 'westlands'])), 'westlands')
  assert.equal(attributeUnitByPoint(units, products, 'B', point, inside(['kenya', 'nairobi', 'westlands'])), 'nairobi')
  assert.equal(attributeUnitByPoint(units, products, 'D', point, inside(['kenya', 'nairobi', 'westlands'])), 'national')
})

test('leaves the event company-wide when no unit matches', () => {
  const units = [unit('mombasa', undefined, ['A'], 'mombasa')]
  assert.equal(attributeUnitByPoint(units, products, 'A', point, inside(['nairobi'])), undefined)
  assert.equal(attributeUnitByPoint(units, products, 'D', point, inside(['mombasa'])), undefined)
  assert.equal(attributeUnitByPoint([unit('x', undefined, ['A'])], products, 'A', point, inside(['x'])), undefined)
})

test('bundled Kenya boundaries place real coordinates in the right county', () => {
  const counties = JSON.parse(readFileSync(join(__dirname, '../../frontend/public/data/kenya-adm1.geojson'), 'utf8')) as {
    features: Array<{ properties: { shapeName: string; shapeID: string } }>
  }
  const idOf = (name: string) => counties.features.find((feature) => feature.properties.shapeName === name)!.properties.shapeID
  assert.equal(kenyaContainsPoint(jurisdiction(idOf('Nairobi')), 36.8172, -1.2864), true)
  assert.equal(kenyaContainsPoint(jurisdiction(idOf('Mombasa')), 36.8172, -1.2864), false)
  assert.equal(kenyaContainsPoint(jurisdiction(idOf('Mombasa')), 39.6682, -4.0435), true)
  assert.equal(kenyaContainsPoint({ ...jurisdiction('x'), provider: 'naturalEarth', boundaryLevel: 'COUNTRY' }, 36.8172, -1.2864), true)
  assert.equal(kenyaContainsPoint({ ...jurisdiction('x'), provider: 'naturalEarth', boundaryLevel: 'COUNTRY' }, 3.38, 6.52), false)
})
