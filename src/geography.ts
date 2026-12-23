import { geoDistance } from 'd3-geo'

export type Location = { lon: number; lat: number }
export type Place = Location & { name: string }
export type Region = Location & { radius: number } // kilometres on the globe
export type Geography = Place | Region
export const earthRadius = 6371

export function distanceKm(a: Location, b: Location) {
  return earthRadius * geoDistance([a.lon, a.lat], [b.lon, b.lat])
}

export function includesPlace(geo: Geography, point: Place) {
  return 'name' in geo
    ? geo.name === point.name && geo.lon === point.lon && geo.lat === point.lat
    : distanceKm(geo, point) <= geo.radius
}

export function radiusLabel(radius: number) {
  return Math.round(radius).toLocaleString('en-US') + ' km radius'
}

export function readCircle(value: string | null): Region | undefined {
  if (!value) return
  const parts = value.split(',')
  if (parts.length !== 3 || parts.some(s => !s.trim())) return
  const [lon, lat, radius] = parts.map(Number)
  if (Math.abs(lon) <= 180 && Math.abs(lat) <= 90 && radius > 0 && radius <= Math.PI * earthRadius)
    return { lon, lat, radius }
}

// Keep the catalogue name for ordinary searches and links. A handful of
// names refer to multiple mapped locations, distinguished by coordinates.
export class Places {
  readonly byLabel = new Map<string, Place>()
  private ambiguous = new Set<string>()

  constructor(points: Place[]) {
    const first = new Map<string, Place>()
    for (const p of points) {
      const other = first.get(p.name)
      if (!other) first.set(p.name, p)
      else if (!includesPlace(other, p)) this.ambiguous.add(p.name)
    }
    for (const p of points) this.byLabel.set(this.label(p), p)
  }

  label(p: Place) {
    return this.ambiguous.has(p.name) ? `${p.name} (${p.lat}°, ${p.lon}°)` : p.name
  }
}
