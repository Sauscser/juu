import { useEffect, useMemo, useRef, useState } from 'react'

type BoundaryLevel = `ADM${0 | 1 | 2 | 3 | 4 | 5}`
type Position = [number, number, ...number[]]
export type GeoBoundaryGeometry =
  | { type: 'Polygon'; coordinates: Position[][] }
  | { type: 'MultiPolygon'; coordinates: Position[][][] }
type BoundaryFeature = {
  properties: { shapeID: string; shapeName: string }
  geometry: GeoBoundaryGeometry
}
type BoundaryCollection = { features: BoundaryFeature[] }
type CountryFeature = {
  properties: {
    ADMIN: string
    ADM0_A3: string
    ADM0_A3_EH?: string
    CONTINENT: string
  }
  geometry: GeoBoundaryGeometry
}
type CountryCollection = { features: CountryFeature[] }
type BoundaryMetadata = {
  boundaryCanonical: string
  boundaryLicense?: string
  boundaryName: string
  boundaryISO: string
  boundaryType: BoundaryLevel
  simplifiedGeometryGeoJSON: string
  admUnitCount?: string | number
}
type AvailableLevel = {
  level: BoundaryLevel
  canonical: string
  boundaryLicense: string
  simplifiedGeometryGeoJSON: string
  unitCount: number
}
export type GeoBoundarySelection = {
  provider: 'geoBoundaries' | 'naturalEarth'
  boundaryId: string
  boundaryName: string
  boundaryLevel: 'CONTINENT' | 'COUNTRY' | BoundaryLevel
  boundaryCanonical?: string
  countryCode?: string
  countryName?: string
  continent?: string
}

const continents = [
  'Africa',
  'Antarctica',
  'Asia',
  'Europe',
  'North America',
  'Oceania',
  'South America',
]
const maximumAdministrativeLevel = 5
const confirmationBoundaryCount = 5000
const maximumInteractiveBoundaryCount = 50000
const geoBoundariesApi = 'https://www.geoboundaries.org/api/current/gbOpen'

type TrailNode = { selection: GeoBoundarySelection; geometry: GeoBoundaryGeometry }
type NavigationOption = { id: string; name: string; enter: () => void }
type MapShape = { key: string; label: string; geometry: GeoBoundaryGeometry; select?: () => void }

export function GeoBoundaryPicker({
  value,
  onChange,
  purpose = 'assignment',
  selectOnCountryClick = false,
  onValidityChange,
  overlay,
}: {
  value?: GeoBoundarySelection
  onChange: (selection: GeoBoundarySelection | undefined, geometry?: GeoBoundaryGeometry) => void
  purpose?: 'assignment' | 'filter'
  selectOnCountryClick?: boolean
  onValidityChange?: (valid: boolean) => void
  overlay?: Array<{ id: string; latitude: number; longitude: number; label: string }>
}) {
  // Filters apply as you navigate; assignments are only saved when confirmed.
  const autoSelect = purpose === 'filter' || selectOnCountryClick
  const restored = useRef(false)
  const [world, setWorld] = useState<CountryCollection>()
  const [worldError, setWorldError] = useState('')
  const [trail, setTrail] = useState<TrailNode[]>([])
  const [draft, setDraft] = useState<string | null>(null)
  const [levels, setLevels] = useState<AvailableLevel[]>([])
  const [loaded, setLoaded] = useState<{ key: string; collection: BoundaryCollection }>()
  const [confirmedLargeLevelKey, setConfirmedLargeLevelKey] = useState('')
  const [error, setError] = useState('')
  const [loadingLevels, setLoadingLevels] = useState(false)
  const [loadingBoundaries, setLoadingBoundaries] = useState(false)

  useEffect(() => {
    let current = true
    void fetch('/data/world-countries.geojson')
      .then(async (response) => {
        if (!response.ok) throw new Error(`World map request failed (${response.status})`)
        return await response.json() as CountryCollection
      })
      .then((collection) => {
        if (current) setWorld(collection)
      })
      .catch((reason: unknown) => {
        if (current) setWorldError(errorMessage(reason))
      })
    return () => { current = false }
  }, [])

  const countries = useMemo(() => (world?.features ?? [])
    .filter((feature) => isCountryFeature(feature))
    .sort((left, right) => left.properties.ADMIN.localeCompare(right.properties.ADMIN)), [world])
  const current = trail[trail.length - 1]
  const countryCode = current?.selection.countryCode
  const countryName = current?.selection.countryName
  const continentName = current?.selection.continent

  function continentNode(name: string): TrailNode | undefined {
    const geometry = combineCountryGeometries(countries.filter((feature) => feature.properties.CONTINENT === name))
    return geometry
      ? {
        selection: {
          provider: 'naturalEarth',
          boundaryId: `natural-earth:continent:${name}`,
          boundaryName: name,
          boundaryLevel: 'CONTINENT',
          continent: name,
        },
        geometry,
      }
      : undefined
  }

  function countryNode(feature: CountryFeature): TrailNode | undefined {
    const code = countryIso(feature)
    if (!code) return undefined
    return {
      selection: {
        provider: 'naturalEarth',
        boundaryId: `natural-earth:country:${code}`,
        boundaryName: feature.properties.ADMIN,
        boundaryLevel: 'COUNTRY',
        countryCode: code,
        countryName: feature.properties.ADMIN,
        continent: feature.properties.CONTINENT,
      },
      geometry: feature.geometry,
    }
  }

  // Reopen an existing selection at its continent or country; deeper levels are re-chosen on the map.
  useEffect(() => {
    if (restored.current || !countries.length || !value) return
    restored.current = true
    const nodes: TrailNode[] = []
    const continent = value.continent ? continentNode(value.continent) : undefined
    if (continent) nodes.push(continent)
    const feature = value.countryCode
      ? countries.find((item) => countryIso(item) === value.countryCode)
      : undefined
    const country = feature ? countryNode(feature) : undefined
    if (country) nodes.push(country)
    if (nodes.length) setTrail(nodes)
  }, [countries, value])

  useEffect(() => {
    if (!countryCode) {
      setLevels([])
      setLoaded(undefined)
      return
    }
    const controller = new AbortController()
    setLoadingLevels(true)
    setError('')
    setLevels([])
    void loadAvailableLevels(countryCode, controller.signal)
      .then((available) => {
        if (!controller.signal.aborted) setLevels(available)
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) setError(errorMessage(reason))
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingLevels(false)
      })
    return () => controller.abort()
  }, [countryCode])

  const nextLevel = useMemo(() => {
    if (!current || !countryCode || !levels.length) return undefined
    const level = current.selection.boundaryLevel
    if (level === 'COUNTRY') return levels.find((item) => item.level === 'ADM1') ?? levels[0]
    return isAdministrativeLevel(level)
      ? levels.find((item) => Number(item.level.slice(3)) > Number(level.slice(3)))
      : undefined
  }, [current, countryCode, levels])
  const childLevel = nextLevel && (!nextLevel.unitCount || nextLevel.unitCount <= maximumInteractiveBoundaryCount)
    ? nextLevel
    : undefined
  const noAdministrativeLevels = current?.selection.boundaryLevel === 'COUNTRY' &&
    !loadingLevels && !levels.length && !error
  const oversizedNextLevel = nextLevel && !childLevel ? nextLevel : undefined
  const childKey = countryCode && childLevel ? `${countryCode}:${childLevel.level}` : ''
  const needsLargeLevelConfirmation = Boolean(
    childLevel &&
    childLevel.unitCount > confirmationBoundaryCount &&
    confirmedLargeLevelKey !== childKey,
  )

  useEffect(() => {
    if (!childLevel || !childKey || needsLargeLevelConfirmation) {
      setLoaded(undefined)
      setLoadingBoundaries(false)
      return
    }
    const controller = new AbortController()
    setLoadingBoundaries(true)
    setError('')
    setLoaded(undefined)
    void fetch(childLevel.simplifiedGeometryGeoJSON, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(`Boundary data request failed (${response.status})`)
        const collection = await response.json() as BoundaryCollection
        if (!Array.isArray(collection.features) || !collection.features.length) {
          throw new Error(`No ${childLevel.canonical} boundaries were returned for ${countryCode}`)
        }
        return collection
      })
      .then((collection) => {
        if (!controller.signal.aborted) setLoaded({ key: childKey, collection })
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) setError(errorMessage(reason))
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingBoundaries(false)
      })
    return () => controller.abort()
  }, [childKey, needsLargeLevelConfirmation])

  function emit(node?: TrailNode) {
    if (autoSelect) onChange(node?.selection, node?.geometry)
    onValidityChange?.(true)
  }

  function push(node: TrailNode | undefined) {
    if (!node) return
    setTrail((existing) => [...existing, node])
    setDraft(null)
    emit(node)
  }

  function goTo(index: number) {
    const next = trail.slice(0, index + 1)
    setTrail(next)
    setDraft(null)
    emit(next[next.length - 1])
  }

  function enterBoundary(feature: BoundaryFeature) {
    if (!childLevel || !countryCode || !countryName || !continentName) return
    push({
      selection: {
        provider: 'geoBoundaries',
        boundaryId: feature.properties.shapeID,
        boundaryName: feature.properties.shapeName,
        boundaryLevel: childLevel.level,
        boundaryCanonical: childLevel.canonical,
        countryCode,
        countryName,
        continent: continentName,
      },
      geometry: feature.geometry,
    })
  }

  const loadedBoundaryFeatures = useMemo(() => {
    if (!childKey || loaded?.key !== childKey) return []
    return loaded.collection.features.filter((feature) =>
      typeof feature.properties?.shapeID === 'string' &&
      typeof feature.properties?.shapeName === 'string')
  }, [childKey, loaded])
  const matchedBoundaryChildren = useMemo(() => {
    if (!current) return []
    return current.selection.boundaryLevel === 'COUNTRY'
      ? loadedBoundaryFeatures
      : loadedBoundaryFeatures.filter((feature) => featureWithinGeometry(feature, current.geometry))
  }, [current, loadedBoundaryFeatures])
  const useUnrestrictedBoundaryFallback = Boolean(
    current &&
    isAdministrativeLevel(current.selection.boundaryLevel) &&
    loadedBoundaryFeatures.length &&
    !matchedBoundaryChildren.length,
  )
  const boundaryChildren = useUnrestrictedBoundaryFallback
    ? loadedBoundaryFeatures
    : matchedBoundaryChildren

  const shapes: MapShape[] = []
  const options: NavigationOption[] = []
  if (!current) {
    for (const feature of countries) {
      const name = feature.properties.CONTINENT
      shapes.push({
        key: countryIso(feature) ?? feature.properties.ADMIN,
        label: `${feature.properties.ADMIN} - ${name}`,
        geometry: feature.geometry,
        select: () => push(continentNode(name)),
      })
    }
    for (const name of continents) {
      if (countries.some((feature) => feature.properties.CONTINENT === name)) {
        options.push({ id: name, name, enter: () => push(continentNode(name)) })
      }
    }
  } else if (current.selection.boundaryLevel === 'CONTINENT') {
    for (const feature of countries.filter((item) => item.properties.CONTINENT === current.selection.continent)) {
      const code = countryIso(feature) ?? feature.properties.ADMIN
      const enter = () => push(countryNode(feature))
      shapes.push({ key: code, label: feature.properties.ADMIN, geometry: feature.geometry, select: enter })
      options.push({ id: code, name: feature.properties.ADMIN, enter })
    }
  } else {
    for (const feature of boundaryChildren) {
      const enter = () => enterBoundary(feature)
      shapes.push({
        key: feature.properties.shapeID,
        label: feature.properties.shapeName,
        geometry: feature.geometry,
        select: enter,
      })
      options.push({ id: feature.properties.shapeID, name: feature.properties.shapeName, enter })
    }
    if (!shapes.length) shapes.push({ key: current.selection.boundaryId, label: current.selection.boundaryName, geometry: current.geometry })
  }

  const projection = useMemo(() => createProjection(shapes), [world, trail, loaded])
  const noun = !current
    ? 'continent'
    : current.selection.boundaryLevel === 'CONTINENT'
      ? 'country'
      : childLevel ? administrativeAreaName(childLevel).toLowerCase() : ''
  const nounArticle = noun?.startsWith('administrative ') ? 'an' : 'a'
  const inputText = draft ?? current?.selection.boundaryName ?? ''
  const query = draft?.trim().toLocaleLowerCase() ?? ''
  const suggestions = options.filter((option) => !query || option.name.toLocaleLowerCase().includes(query)).slice(0, 40)
  const leaf = Boolean(current) && !loadingLevels && !loadingBoundaries &&
    !needsLargeLevelConfirmation && !options.length && !error
  const confirmable = !autoSelect && current && value?.boundaryId !== current.selection.boundaryId

  function typed(text: string) {
    const needle = text.trim().toLocaleLowerCase()
    const exact = options.filter((option) => option.name.toLocaleLowerCase() === needle)
    const longer = options.some((option) => option.name.toLocaleLowerCase() !== needle &&
      option.name.toLocaleLowerCase().startsWith(needle))
    if (needle && exact.length === 1 && !longer) {
      exact[0].enter()
      return
    }
    setDraft(text)
    onValidityChange?.(!needle)
  }

  return (
    <section className="boundary-picker">
      <p className="boundary-intro">{purpose === 'filter'
        ? 'Zoom the figures to an area. Type a name or click the map to move from the world to a continent, country and smaller areas; use the path below to go back.'
        : 'Type a name or click the map to move from the world to a continent, country and smaller areas, then confirm the area this leader is responsible for.'}</p>
      <label className="form-field boundary-main-input">
        <span>Geography{noun ? ` - choose ${nounArticle} ${noun}` : ''}</span>
        <input
          value={inputText}
          disabled={!world || leaf || needsLargeLevelConfirmation}
          placeholder={needsLargeLevelConfirmation
            ? 'Load the map to search this level'
            : leaf ? 'Final level reached' : noun ? `Search ${noun} by name` : 'Loading areas…'}
          aria-label="Geography"
          onFocus={(event) => event.target.select()}
          onChange={(event) => typed(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return
            event.preventDefault()
            const exact = options.find((option) => option.name.toLocaleLowerCase() === inputText.trim().toLocaleLowerCase())
            const target = exact ?? (suggestions.length === 1 || query ? suggestions[0] : undefined)
            target?.enter()
          }}
        />
      </label>
      <nav className="boundary-breadcrumbs" aria-label="Geography path">
        <button type="button" className="text-button" disabled={!current} onClick={() => goTo(-1)}>World</button>
        {trail.map((node, index) => (
          <span className="boundary-breadcrumb" key={node.selection.boundaryId}>
            <span aria-hidden="true">/</span>
            <button type="button" className="text-button" disabled={index === trail.length - 1} onClick={() => goTo(index)}>
              {node.selection.boundaryName}
            </button>
          </span>
        ))}
        {current && <button type="button" className="text-button" onClick={() => goTo(trail.length - 2)}>Back</button>}
      </nav>
      {worldError && <div className="inline-error" role="alert">{worldError}</div>}
      {!world && !worldError && <div className="loading-state"><span className="spinner" /> Loading world geography...</div>}
      {(loadingLevels || loadingBoundaries) && <div className="loading-state"><span className="spinner" /> Loading {countryName ?? 'area'} boundaries...</div>}
      {error && <div className="inline-error" role="alert">{error}</div>}
      {noAdministrativeLevels && (
        <p className="muted-copy">No open administrative boundaries are available for {countryName}. You can use the country as the jurisdiction.</p>
      )}
      {oversizedNextLevel && (
        <p className="form-hint" role="status">
          The next level, {oversizedNextLevel.canonical} ({oversizedNextLevel.unitCount.toLocaleString()} areas), is too large to load as an interactive map. Choose this area or a smaller-level parent instead.
        </p>
      )}
      {needsLargeLevelConfirmation && childLevel && (
        <>
          <p className="form-hint" role="status">
            This {childLevel.canonical} map contains {childLevel.unitCount.toLocaleString()} areas and may take longer to load.
          </p>
          <button type="button" className="secondary-button geography-capture" onClick={() => setConfirmedLargeLevelKey(childKey)}>
            Load {childLevel.canonical} map
          </button>
        </>
      )}
      {useUnrestrictedBoundaryFallback && childLevel && (
        <p className="form-hint" role="status">
          Boundary data does not identify areas inside {current?.selection.boundaryName} reliably. Showing all {countryName} {administrativeAreaName(childLevel)} areas so you can still select one.
        </p>
      )}
      {world && projection && (
        <div className="boundary-map" role="group" aria-label="Geography map">
          <svg viewBox="0 0 500 360" role="img" aria-label={current ? `${current.selection.boundaryName} map` : 'World map'}>
            {shapes.map((shape) => (
              <path
                key={shape.key}
                d={featurePath(shape, projection)}
                className={`boundary-shape${shape.select ? '' : ' selected'}`}
                tabIndex={shape.select ? 0 : -1}
                role={shape.select ? 'button' : undefined}
                aria-label={shape.label}
                onClick={shape.select}
                onKeyDown={(event) => {
                  if (shape.select && (event.key === 'Enter' || event.key === ' ')) {
                    event.preventDefault()
                    shape.select()
                  }
                }}
              >
                <title>{shape.label}</title>
              </path>
            ))}
            {overlay?.map((point) => {
              const [cx, cy] = projection(point.longitude, point.latitude)
              return (
                <circle key={point.id} cx={cx} cy={cy} r="3.5" className="map-location-dot" pointerEvents="none">
                  <title>{point.label}</title>
                </circle>
              )
            })}
          </svg>
        </div>
      )}
      {leaf && !noAdministrativeLevels && !oversizedNextLevel && <p className="muted-copy">{current?.selection.boundaryName} is the most detailed open boundary available here.</p>}
      {suggestions.length > 0 && (
        <div className="boundary-results" aria-label={`Matching ${noun}`}>
          {suggestions.map((option) => (
            <button type="button" key={option.id} className="boundary-result" onClick={option.enter}>{option.name}</button>
          ))}
        </div>
      )}
      {draft?.trim() && !suggestions.length && <span className="muted-copy">No matching {noun || 'area'}.</span>}
      {confirmable && (
        <button type="button" className="secondary-button geography-capture" onClick={() => onChange(current.selection, current.geometry)}>
          Use {current.selection.boundaryName} as the jurisdiction
        </button>
      )}
      {value && (
        <p className="boundary-selection">
          Selected {purpose === 'filter' ? 'GPS geography' : 'jurisdiction'}: <strong>{value.boundaryName}</strong>
          {value.boundaryCanonical ? ` - ${value.boundaryCanonical}` : ` - ${value.boundaryLevel}`}
        </p>
      )}
      {value && (
        <button type="button" className="text-button" onClick={() => {
          setTrail([])
          setDraft(null)
          onChange(undefined)
          onValidityChange?.(true)
        }}>
          Clear {purpose === 'filter' ? 'geographic selection' : 'selected jurisdiction'}
        </button>
      )}
    </section>
  )
}

async function loadAvailableLevels(countryCode: string, signal: AbortSignal): Promise<AvailableLevel[]> {
  if (!/^[A-Z]{3}$/.test(countryCode)) throw new Error('Invalid country code for boundary lookup')
  const response = await fetch(`${geoBoundariesApi}/${countryCode}/ALL/`, { signal })
  if (!response.ok) {
    throw new Error(`Could not load ${countryCode} boundary metadata (${response.status})`)
  }
  const metadata = await response.json() as BoundaryMetadata[]
  if (!Array.isArray(metadata)) {
    throw new Error(`geoBoundaries returned invalid boundary metadata for ${countryCode}`)
  }

  const byLevel = new Map<BoundaryLevel, { available: AvailableLevel; unitCount: number }>()
  for (const item of metadata) {
    const match = /^ADM([1-5])$/.exec(item.boundaryType)
    if (!match || Number(match[1]) > maximumAdministrativeLevel) continue
    const { boundaryType: level } = item
    if (typeof item.boundaryCanonical !== 'string' || !item.boundaryCanonical ||
      typeof item.simplifiedGeometryGeoJSON !== 'string') {
      throw new Error(`geoBoundaries returned invalid metadata for ${countryCode} ${level}`)
    }
    const unitCount = Number(item.admUnitCount) || 0
    const existing = byLevel.get(level)
    if (existing && existing.unitCount >= unitCount) continue
    byLevel.set(level, {
      available: {
        level,
        canonical: item.boundaryCanonical,
        boundaryLicense: item.boundaryLicense ?? '',
        simplifiedGeometryGeoJSON: mediaGeometryUrl(item.simplifiedGeometryGeoJSON, countryCode, level),
        unitCount,
      },
      unitCount,
    })
  }
  return [...byLevel.values()]
    .map(({ available }) => available)
    .sort((left, right) => Number(left.level.slice(3)) - Number(right.level.slice(3)))
}

function mediaGeometryUrl(source: string, countryCode: string, level: BoundaryLevel): string {
  const url = new URL(source)
  const match = /^\/wmgeolab\/geoBoundaries\/raw\/([A-Za-z0-9._-]+)\/releaseData\/gbOpen\/([A-Z]{3})\/(ADM[0-5])\/([^/]+\.geojson)$/.exec(url.pathname)
  if (url.protocol !== 'https:' || url.hostname !== 'github.com' || !match ||
    match[2] !== countryCode || match[3] !== level) {
    throw new Error(`geoBoundaries returned an unsupported geometry URL for ${countryCode} ${level}`)
  }
  const [, release, , , filename] = match
  return `https://media.githubusercontent.com/media/wmgeolab/geoBoundaries/${release}/releaseData/gbOpen/${countryCode}/${level}/${filename}`
}

function isCountryFeature(feature: CountryFeature): boolean {
  return typeof feature.properties?.ADMIN === 'string' &&
    typeof feature.properties?.CONTINENT === 'string' &&
    Boolean(countryIso(feature)) &&
    (feature.geometry.type === 'Polygon' || feature.geometry.type === 'MultiPolygon')
}

function countryIso(feature: CountryFeature): string | undefined {
  const code = feature.properties?.ADM0_A3_EH ?? feature.properties?.ADM0_A3
  return typeof code === 'string' && /^[A-Z]{3}$/.test(code) && code !== '-99'
    ? code
    : undefined
}

function combineCountryGeometries(features: CountryFeature[]): GeoBoundaryGeometry | undefined {
  const polygons = features.flatMap((feature) => feature.geometry.type === 'Polygon'
    ? [feature.geometry.coordinates as Position[][]]
    : feature.geometry.coordinates as Position[][][])
  return polygons.length ? { type: 'MultiPolygon', coordinates: polygons } : undefined
}

type Projection = (longitude: number, latitude: number) => [number, number]

function createProjection(features: Array<{ geometry: GeoBoundaryGeometry }>): Projection | undefined {
  let minLongitude = Infinity
  let maxLongitude = -Infinity
  let minLatitude = Infinity
  let maxLatitude = -Infinity
  for (const feature of features) {
    visitPositions(feature, ([longitude, latitude]) => {
      minLongitude = Math.min(minLongitude, longitude)
      maxLongitude = Math.max(maxLongitude, longitude)
      minLatitude = Math.min(minLatitude, latitude)
      maxLatitude = Math.max(maxLatitude, latitude)
    })
  }
  if (![minLongitude, maxLongitude, minLatitude, maxLatitude].every(Number.isFinite) ||
    minLongitude === maxLongitude || minLatitude === maxLatitude) return undefined
  const width = maxLongitude - minLongitude
  const height = maxLatitude - minLatitude
  const scale = Math.min(450 / width, 320 / height)
  const drawnWidth = width * scale
  const drawnHeight = height * scale
  const offsetX = (500 - drawnWidth) / 2
  const offsetY = (360 - drawnHeight) / 2
  return (longitude, latitude) => [
    offsetX + (longitude - minLongitude) * scale,
    offsetY + (maxLatitude - latitude) * scale,
  ]
}

function featurePath(feature: { geometry: GeoBoundaryGeometry }, project: Projection): string {
  const polygons = feature.geometry.type === 'Polygon'
    ? [feature.geometry.coordinates as Position[][]]
    : feature.geometry.coordinates as Position[][][]
  return polygons.flatMap((rings) => rings.map((ring) => {
    if (!ring.length) return ''
    const points = ring.map(([longitude, latitude]) => project(longitude, latitude))
    return `M${points.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join('L')}Z`
  })).join('')
}

function featureWithinGeometry(feature: BoundaryFeature, parent: GeoBoundaryGeometry): boolean {
  const polygons = feature.geometry.type === 'Polygon'
    ? [feature.geometry.coordinates]
    : feature.geometry.coordinates
  const points = polygons.flatMap((rings) => rings[0]?.slice(0, -1) ?? [])
  if (!points.length) return false
  const containedPoints = points.reduce((count, [longitude, latitude]) =>
    count + (pointInGeometry(longitude, latitude, parent) ? 1 : 0), 0)
  return containedPoints >= Math.ceil(points.length / 2)
}

function pointInGeometry(longitude: number, latitude: number, geometry: GeoBoundaryGeometry): boolean {
  const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates
  return polygons.some((rings) => {
    const [outer, ...holes] = rings
    return Boolean(outer && pointInRing(longitude, latitude, outer) &&
      !holes.some((hole) => pointInRing(longitude, latitude, hole)))
  })
}

function pointInRing(longitude: number, latitude: number, ring: Position[]): boolean {
  let inside = false
  for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index, index += 1) {
    const [x1, y1] = ring[index]
    const [x2, y2] = ring[previous]
    const cross = (longitude - x1) * (y2 - y1) - (latitude - y1) * (x2 - x1)
    if (Math.abs(cross) < 1e-10 &&
      longitude >= Math.min(x1, x2) && longitude <= Math.max(x1, x2) &&
      latitude >= Math.min(y1, y2) && latitude <= Math.max(y1, y2)) return true
    if ((y1 > latitude) !== (y2 > latitude) &&
      longitude < (x2 - x1) * (latitude - y1) / (y2 - y1) + x1) inside = !inside
  }
  return inside
}

function visitPositions(
  feature: { geometry: GeoBoundaryGeometry },
  visit: (position: Position) => void,
): void {
  const polygons = feature.geometry.type === 'Polygon'
    ? [feature.geometry.coordinates as Position[][]]
    : feature.geometry.coordinates as Position[][][]
  for (const rings of polygons) {
    for (const ring of rings) {
      for (const position of ring) {
        if (Number.isFinite(position[0]) && Number.isFinite(position[1])) visit(position)
      }
    }
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Unable to load boundary data'
}

function isAdministrativeLevel(level: GeoBoundarySelection['boundaryLevel']): level is BoundaryLevel {
  return /^ADM[0-5]$/.test(level)
}

function singularAdministrativeName(canonical: string): string {
  const trimmed = canonical.trim()
  if (/ies$/i.test(trimmed)) return `${trimmed.slice(0, -3)}y`
  if (/s$/i.test(trimmed) && !/ss$/i.test(trimmed)) return trimmed.slice(0, -1)
  return trimmed
}

function administrativeAreaName(level: AvailableLevel): string {
  const canonical = level.canonical.trim()
  if (!canonical || /^unknown$/i.test(canonical) || canonical.includes(',')) {
    return `administrative area (${level.level})`
  }
  return singularAdministrativeName(canonical)
}
