import type { OrganizationUnit } from './organization'
import { getEffectiveProductScope } from './product-scope'

export type PointInJurisdiction = (
  jurisdiction: NonNullable<OrganizationUnit['jurisdiction']>,
  longitude: number,
  latitude: number,
) => boolean

function unitDepth(units: Map<string, OrganizationUnit>, unit: OrganizationUnit): number {
  let depth = 0
  const visited = new Set([unit.id])
  let current = unit
  while (current.parentUnitId) {
    const parent = units.get(current.parentUnitId)
    if (!parent || visited.has(parent.id)) break
    visited.add(parent.id)
    depth += 1
    current = parent
  }
  return depth
}

/**
 * Picks the unit an event belongs to from its GPS point: the deepest active unit
 * whose jurisdiction contains the point and which holds the event's product.
 * Returns undefined when no unit matches, so the event stays company-wide.
 */
export function attributeUnitByPoint(
  units: OrganizationUnit[],
  activeProductIds: ReadonlySet<string>,
  productId: string,
  location: { latitude: number; longitude: number },
  contains: PointInJurisdiction,
): string | undefined {
  const byId = new Map(units.map((unit) => [unit.id, unit]))
  let best: { id: string; depth: number } | undefined
  for (const unit of units) {
    if (!unit.active || !unit.jurisdiction) continue
    if (!contains(unit.jurisdiction, location.longitude, location.latitude)) continue
    if (!getEffectiveProductScope(units, unit.id, activeProductIds).has(productId)) continue
    const depth = unitDepth(byId, unit)
    if (!best || depth > best.depth || (depth === best.depth && unit.id < best.id)) {
      best = { id: unit.id, depth }
    }
  }
  return best?.id
}
