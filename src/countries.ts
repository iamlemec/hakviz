import { prepare_geo_source, topojson } from '@gum-jsx/maps'
import world50m from 'world-atlas/countries-50m.json'
import world110m from 'world-atlas/countries-110m.json'

function world(data: unknown) {
  const topology = data as Parameters<typeof topojson>[0]
  const land = prepare_geo_source(topojson(topology, 'land'))
  // Some territories share a numeric ID. Names are unique in both atlases.
  const countries = prepare_geo_source(topojson(topology, 'countries', { id_property: 'name' }))
  // Draw one continuous land fill and one stroke per shared border.
  return { land: { ...land, interior_borders: countries.interior_borders }, countries: countries.features }
}

const detailed = world(world50m)
export const land = detailed.land
export const coarseLand = world(world110m).land

// Find wide stretches of land near the middle of each polygon. Pairing
// crossings keeps the anchors inside concave countries and out of enclaves.
function anchors(polygon: number[][][]) {
  // Keep both sides of the date line adjacent for Russia and Fiji.
  const outline = polygon[0]
  if (outline.some(([lon], i) => i && Math.abs(lon - outline[i - 1][0]) > 180))
    polygon = polygon.map(ring => ring.map(([x, y]) => [x < 0 ? x + 360 : x, y]))
  const latitudes = polygon[0].map(p => p[1])
  const south = Math.min(...latitudes)
  const height = Math.max(...latitudes) - south
  const positions = []
  for (const fraction of [0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8]) {
    const lat = south + height * fraction
    const crossings: number[] = []
    for (const ring of polygon) {
      for (let i = 1; i < ring.length; i++) {
        const [x, y] = ring[i - 1]
        const [u, v] = ring[i]
        if ((y > lat) !== (v > lat)) crossings.push(x + ((u - x) * (lat - y)) / (v - y))
      }
    }
    crossings.sort((a, b) => a - b)
    let lon = 0,
      span = 0
    for (let i = 1; i < crossings.length; i += 2) {
      const left = crossings[i - 1],
        right = crossings[i]
      if (right - left > span) {
        span = right - left
        lon = (left + right) / 2
      }
    }
    if (!span) continue
    const score = span * (1 - Math.abs(fraction - 0.5) * 2)
    positions.push({ lon: lon > 180 ? lon - 360 : lon, lat, span, score })
  }
  positions.sort((a, b) => b.score - a.score)
  const best = positions[0]
  const size = best ? Math.sqrt(best.span * height * Math.cos((best.lat * Math.PI) / 180)) : 0
  return { positions, size }
}

const names: Record<string, string> = {
  'United States of America': 'United States',
  Macedonia: 'North Macedonia',
  eSwatini: 'Eswatini',
}

// One label per country, on its main landmass. Keep the same anchors while rotating.
export const countryLabels = detailed.countries
  .flatMap(({ id, feature: { geometry } }) => {
    if (id === 'Antarctica' || (geometry?.type !== 'Polygon' && geometry?.type !== 'MultiPolygon')) return []
    const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates
    const main = polygons.map(anchors).reduce((a, b) => (a.size > b.size ? a : b))
    return [{ name: names[id] ?? id, ...main }]
  })
  .sort((a, b) => b.size - a.size)
