import type { OrganizationUnit } from './organization'

export const maximumAssignedProducts = 200

/**
 * Products a unit may work with. Each unit holds an explicit assignment, and
 * its effective scope is that assignment narrowed by every ancestor's scope
 * and by which products are still active. A missing assignment means none.
 */
export function getEffectiveProductScope(
  units: OrganizationUnit[],
  unitId: string,
  activeProductIds: ReadonlySet<string>,
): Set<string> {
  const byId = new Map(units.map((unit) => [unit.id, unit]))
  let scope: Set<string> = new Set(activeProductIds)
  const visited = new Set<string>()
  let current = byId.get(unitId)
  while (current) {
    if (!current.active || visited.has(current.id)) return new Set()
    visited.add(current.id)
    const assigned = new Set(current.assignedProductIds ?? [])
    scope = new Set([...scope].filter((productId) => assigned.has(productId)))
    current = current.parentUnitId ? byId.get(current.parentUnitId) : undefined
  }
  return scope
}

/** Returns the product IDs that may not be assigned because they are outside the allowed set. */
export function findUnassignableProducts(
  requestedProductIds: readonly string[],
  allowedProductIds: ReadonlySet<string>,
): string[] {
  return requestedProductIds.filter((productId) => !allowedProductIds.has(productId))
}
