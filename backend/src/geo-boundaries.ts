import { createGeometryFilter, type PerformanceGeometry } from './domain/performance'
import type { PointInJurisdiction } from './domain/geo-attribution'

type BoundaryFeature = { properties: { shapeID: string }; geometry: PerformanceGeometry }
type BoundaryCollection = { features: BoundaryFeature[] }
type Contains = (longitude: number, latitude: number) => boolean

// Kenya's county (ADM1) and sub-county (ADM2) boundaries are the only ones bundled for server-side attribution.
const datasets = {
  ADM1: () => require('../../frontend/public/data/kenya-adm1.geojson') as BoundaryCollection,
  ADM2: () => require('../../frontend/public/data/kenya-adm2.geojson') as BoundaryCollection,
} as const

const filters = new Map<string, Contains | null>()

function boundaryFilter(level: keyof typeof datasets, shapeId: string): Contains | null {
  const key = `${level}:${shapeId}`
  if (!filters.has(key)) {
    const feature = datasets[level]().features.find((item) => item.properties.shapeID === shapeId)
    filters.set(key, feature ? createGeometryFilter(feature.geometry) : null)
  }
  return filters.get(key) ?? null
}

export const kenyaContainsPoint: PointInJurisdiction = (jurisdiction, longitude, latitude) => {
  if (jurisdiction.provider !== 'geoBoundaries') {
    if (jurisdiction.boundaryLevel === 'COUNTRY' && jurisdiction.countryCode === 'KEN') {
      return datasets.ADM1().features.some((feature) =>
        boundaryFilter('ADM1', feature.properties.shapeID)?.(longitude, latitude))
    }
    return false
  }
  if (jurisdiction.boundaryLevel !== 'ADM1' && jurisdiction.boundaryLevel !== 'ADM2') return false
  return boundaryFilter(jurisdiction.boundaryLevel, jurisdiction.boundaryId)?.(longitude, latitude) ?? false
}
