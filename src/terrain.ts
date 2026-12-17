import type { PreparedSource, create_geo_projection } from '@gum-jsx/maps'
import type { Rotation } from './globe'
import type { XY } from './mapScene'

type Projection = ReturnType<typeof create_geo_projection>
type Stream = ReturnType<Projection['stream']>
type Vector = [number, number, number]
type Cap = { center: Vector; radius: number }
const rad = Math.PI / 180
const runLength = 32

function vector(lon: number, lat: number): Vector {
  const r = Math.cos(lat * rad)
  return [r * Math.cos(lon * rad), r * Math.sin(lon * rad), Math.sin(lat * rad)]
}

function distanceSquared(a: Vector, b: Vector) {
  return (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2
}

// Enclose the visible part of the globe in a spherical cap. Chord distances
// on the unit sphere work across the date line and at either pole.
export function globeCap([lon, lat]: Rotation, radius: number, [[l, t], [r, b]]: [XY, XY]): Cap {
  const dx = Math.max(radius - l, r - radius)
  const dy = Math.max(radius - t, b - radius)
  const angle = Math.asin(Math.min(1, Math.hypot(dx, dy) / radius))
  return { center: vector(-lon, -lat), radius: 2 * Math.sin(angle / 2) }
}

function bounds(points: number[][], start: number, end: number) {
  const mid = points[(start + end) >> 1]
  const center = vector(mid[0], mid[1])
  let squared = 0
  for (let i = start; i <= end; i++) {
    const p = points[i]
    squared = Math.max(squared, distanceSquared(center, vector(p[0], p[1])))
  }
  return { start, end, center, radius: Math.sqrt(squared) }
}

// Cull islands as whole rings. Reducing a small ring to a few vertices can
// reverse its winding, which on a sphere fills the rest of the world.
function indexLine(points: number[][], ring = false) {
  const last = points.length - 1
  const whole = ring ? bounds(points, 0, last) : null
  const runs = []
  if (!whole || whole.radius >= Math.SQRT2) {
    for (let start = 0; start < last; start += runLength)
      runs.push(bounds(points, start, Math.min(start + runLength, last)))
  } else runs.push(whole)
  return { points, runs, ring }
}

// A cap smaller than a hemisphere contains the great-circle shortcut
// between its endpoints. Use it only when the entire cap is offscreen.
function outside({ center, radius }: Cap, cap: Cap) {
  return radius < Math.SQRT2 && distanceSquared(center, cap.center) > (radius + cap.radius) ** 2
}

function line(stream: Stream, { points, runs, ring }: ReturnType<typeof indexLine>, cap: Cap) {
  if (runs.length === 1 && outside(runs[0], cap)) return
  stream.lineStart()
  for (const run of runs) {
    const { start, end } = run
    const stop = outside(run, cap) ? start + 1 : end
    for (let i = start; i < stop; i++) stream.point(points[i][0], points[i][1])
  }
  // The projection closes rings itself.
  if (!ring) stream.point(points[points.length - 1][0], points[points.length - 1][1])
  stream.lineEnd()
}

export function indexTerrain(source: PreparedSource) {
  const land = source.features[0].feature.geometry
  const borders = source.interior_borders
  if (land?.type !== 'MultiPolygon' || borders?.type !== 'MultiLineString')
    throw new Error('Expected merged land polygons and shared country borders')
  const polygons = land.coordinates.map(polygon => polygon.map(ring => indexLine(ring, true)))
  const lines = borders.coordinates.map(line => indexLine(line))
  return {
    land(stream: Stream, cap: Cap) {
      for (const polygon of polygons) {
        const outer = polygon[0].runs
        if (outer.length === 1 && outside(outer[0], cap)) continue
        stream.polygonStart()
        for (const ring of polygon) line(stream, ring, cap)
        stream.polygonEnd()
      }
    },
    borders(stream: Stream, cap: Cap) {
      for (const border of lines) line(stream, border, cap)
    },
  }
}
