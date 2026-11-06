import type { EventContract, EventTypeDefinition } from './event-contract'

type DeletableMetric = {
  id: string
  contractVersion?: number
  eventType?: string
  calculation?: {
    operands: Array<{ metricId: string; productId: string }>
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function isDeletableMetric(value: unknown): value is DeletableMetric {
  if (!isRecord(value) || typeof value.id !== 'string' ||
    value.contractVersion !== undefined && typeof value.contractVersion !== 'number' ||
    value.eventType !== undefined && typeof value.eventType !== 'string') {
    return false
  }
  if (value.calculation === undefined) return true
  if (!isRecord(value.calculation) || !Array.isArray(value.calculation.operands)) return false
  return value.calculation.operands.every((operand) =>
    isRecord(operand) && typeof operand.metricId === 'string' && typeof operand.productId === 'string')
}

export function metricsToDeleteWithProduct(
  productId: string,
  existingProductIds: Set<string>,
  metrics: DeletableMetric[],
  contracts: EventContract[],
): Set<string> {
  const deletedMetricIds = new Set<string>()
  const contractsByVersion = new Map(contracts.map((contract) => [contract.version, contract]))

  for (const metric of metrics) {
    if (metric.calculation?.operands.some((operand) => operand.productId === productId)) {
      deletedMetricIds.add(metric.id)
      continue
    }
    if (!metric.eventType) continue
    const contract = metric.contractVersion === undefined
      ? undefined
      : contractsByVersion.get(metric.contractVersion)
    const eventType = contract?.eventTypes.find((event) => event.key === metric.eventType)
    const linkedProductIds = eventType?.productIds
    if (linkedProductIds?.includes(productId) &&
      !linkedProductIds.some((linkedProductId) =>
        linkedProductId !== productId && existingProductIds.has(linkedProductId))) {
      deletedMetricIds.add(metric.id)
    }
  }

  let changed = true
  while (changed) {
    changed = false
    for (const metric of metrics) {
      if (deletedMetricIds.has(metric.id) ||
        !metric.calculation?.operands.some((operand) => deletedMetricIds.has(operand.metricId))) {
        continue
      }
      deletedMetricIds.add(metric.id)
      changed = true
    }
  }
  return deletedMetricIds
}

export function contractAfterProductDeletion(
  contract: EventContract,
  productId: string,
  existingProductIds: Set<string>,
): EventContract | undefined {
  const eventTypes = contract.eventTypes.flatMap((eventType): EventTypeDefinition[] => {
    if (!eventType.productIds?.includes(productId)) return [eventType]
    const productIds = eventType.productIds.filter((id) =>
      id !== productId && existingProductIds.has(id))
    return productIds.length ? [{ ...eventType, productIds }] : []
  })
  return eventTypes.length ? { ...contract, eventTypes } : undefined
}
