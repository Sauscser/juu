export type ProductAssociatedEvent = {
  productIds?: string[]
}

export type VersionedProductEvents<T extends ProductAssociatedEvent> = {
  version: number
  eventTypes: T[]
}

export type ProductEventHistory<T> = {
  event: T
  versions: number[]
  linkedProductIds: string[]
}

export function eventHistoryForProduct<T extends ProductAssociatedEvent>(
  contracts: VersionedProductEvents<T>[],
  productId: string,
): ProductEventHistory<T>[] {
  const history = new Map<string, ProductEventHistory<T>>()
  for (const contract of contracts) {
    for (const event of contract.eventTypes) {
      if (!event.productIds?.includes(productId)) continue
      const { productIds: _productIds, ...definition } = event
      const signature = JSON.stringify(definition)
      const existing = history.get(signature)
      if (existing) {
        existing.versions.push(contract.version)
        for (const linkedProductId of event.productIds ?? []) {
          if (!existing.linkedProductIds.includes(linkedProductId)) {
            existing.linkedProductIds.push(linkedProductId)
          }
        }
      } else {
        history.set(signature, {
          event,
          versions: [contract.version],
          linkedProductIds: [...(event.productIds ?? [])],
        })
      }
    }
  }
  return [...history.values()]
}
