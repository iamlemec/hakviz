import type { Visit } from './catalogue'
import type { XY } from './mapScene'

export type Rotation = [longitude: number, latitude: number]
const rad = Math.PI / 180
export const home: Rotation = [45, -Math.asin(1 / Math.sqrt(3)) / rad]

// Scale by the on-screen radius so equal drags turn the globe equally
// anywhere on the map. Stop at the poles to keep north up.
export function rotate([lon, lat]: Rotation, [dx, dy]: XY, radius: number): Rotation {
  const degreesPerPixel = 1 / (radius * rad)
  return [
    (lon + dx * degreesPerPixel) % 360,
    Math.max(-90, Math.min(90, lat - dy * degreesPerPixel)),
  ]
}

// Keep the geographic point under the cursor on a centered, north-up globe.
// The cursor offset is measured from the middle of the disc in screen pixels.
export function zoomAt(rotation: Rotation, [dx, dy]: XY, radius: number, nextRadius: number): Rotation {
  const distance = Math.hypot(dx, dy)
  if (!distance || distance > radius) return rotation

  // Recover the point on the visible unit sphere and undo the current tilt.
  const [lon, tilt] = rotation
  const x = dx / radius,
    y = -dy / radius
  const z = Math.sqrt(Math.max(0, 1 - x * x - y * y))
  const cos = Math.cos(tilt * rad),
    sin = Math.sin(tilt * rad)
  const north = y * cos - z * sin
  const forward = z * cos + y * sin

  // Zoom changes the projected offset, but the point stays on the same
  // parallel. On zoom-out, stop at the horizon or the end of that parallel.
  const parallel = Math.hypot(x, forward)
  const k = Math.min(radius / nextRadius, radius / distance, x ? parallel / Math.abs(x) : Infinity)
  const u = x * k,
    v = y * k
  const depth = Math.sqrt(Math.max(0, 1 - u * u - v * v))
  // Keep the same side of the pole when solving for longitude.
  const along = Math.sqrt(Math.max(0, parallel * parallel - u * u)) * (forward < 0 ? -1 : 1)
  const turn = Math.atan2(u, along) - Math.atan2(x, forward)
  const pitch = Math.atan2(v, depth) - Math.atan2(north, along)
  return [(lon + turn / rad) % 360, Math.max(-90, Math.min(90, pitch / rad))]
}

// Aim between distant calls using unit vectors, including across 180°.
// For a circumnavigation, face the concentration of calls instead.
export function face(points: Visit[]): Rotation {
  const vectors = points.map(({ lon, lat }) => [
    Math.cos(lon * rad) * Math.cos(lat * rad),
    Math.sin(lon * rad) * Math.cos(lat * rad),
    Math.sin(lat * rad),
  ])
  const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
  const add = (a: number[], b: number[]) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
  const farthest = (from: number[]) => vectors.reduce((a, b) => (dot(from, a) < dot(from, b) ? a : b))
  const a = farthest(vectors[0])
  const mid = add(a, farthest(a))
  const [x, y, z] = vectors.every(v => dot(mid, v) > 0) ? mid : vectors.reduce(add)
  if (Math.hypot(x, y, z) < 1e-6) return [-points[0].lon, -points[0].lat]
  return [-Math.atan2(y, x) / rad, -Math.atan2(z, Math.hypot(x, y)) / rad]
}
