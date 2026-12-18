import { LayoutPass, draw_path, make_fragment, place_fragment, px, Points } from '@gum-jsx/core'
import type { Fragment, PathCommand, Picker, Size } from '@gum-jsx/core'
import { create_geo_projection, type GeoView } from '@gum-jsx/maps'
import { indexTerrain, globeCap } from './terrain'
import { land, coarseLand } from './countries'
import { home, type Rotation } from './globe'
import type { Voyage, Visit } from './catalogue'

export type XY = [number, number]
export type Camera = { x: number; y: number; scale: number }
export type Hit = { voyage: Voyage; point: Visit }
export type Marker = { index: number; at: XY; hits: Hit[]; active: boolean }
export const globeRadius = 450
export type Chart = ReturnType<typeof createChart>

export function screen([x, y]: XY, camera: Camera): XY {
  return [x * camera.scale + camera.x, y * camera.scale + camera.y]
}

function meridian(lon: number): XY[] {
  return Array.from({ length: 37 }, (_, i) => [lon, i * 5 - 90])
}

function parallel(lat: number): XY[] {
  return Array.from({ length: 73 }, (_, i) => [i * 5 - 180, lat])
}

const referenceLines = [parallel(0), meridian(0)]

function grid(step: number) {
  const lines: XY[][] = []
  for (let lon = -180; lon < 180; lon += step)
    if (lon !== 0) lines.push(meridian(lon))
  for (let lat = -90 + step; lat < 90; lat += step)
    if (lat !== 0) lines.push(parallel(lat))
  return lines
}

const detailed = { terrain: indexTerrain(land), graticule: grid(5) }
const coarse = { terrain: indexTerrain(coarseLand), graticule: grid(10) }
const detailThreshold = 14.5 // CSS pixels per degree
const margin = 16 // Keep strokes, hit targets and polygon closing edges outside the viewport.

type Extent = [XY, XY]
type GeoProjection = ReturnType<typeof create_geo_projection>

// Convert Gum's clipped projection stream into drawing commands. The stream
// splits lines on exit/reentry and closes clipped polygons along the edges.
function trace(projection: GeoProjection) {
  let commands: PathCommand[] = []
  let move = true
  let polygon = false
  const stream = projection.stream({
    point(x: number, y: number) {
      commands.push({ kind: move ? 'M' : 'L', x, y })
      move = false
    },
    lineStart() {
      move = true
    },
    lineEnd() {
      if (polygon) commands.push({ kind: 'Z' })
    },
    polygonStart() {
      polygon = true
    },
    polygonEnd() {
      polygon = false
    },
    sphere() {},
  })
  function take() {
    const result = commands
    commands = []
    return result
  }
  return { stream, take }
}

export function createChart(rotation: Rotation = home) {
  const view: GeoView = { projection: 'orthographic', rotate: rotation, fit_to: 'sphere', clip_angle: 90 }
  const diameter = 2 * globeRadius
  const pixelsPerDegree = (scale: number) => (globeRadius * scale * Math.PI) / 180
  const projection = create_geo_projection(land, view, diameter, diameter)

  // Retain the full projection for fitting voyages, labels and locating calls.
  let point: XY | null
  const points = projection.stream({
    point(x: number, y: number) {
      point = [x, y]
    },
    lineStart() {},
    lineEnd() {},
    polygonStart() {},
    polygonEnd() {},
    sphere() {},
  })
  function project(lon: number, lat: number): XY | null {
    point = null
    points.point(lon, lat)
    return point
  }

  function layoutMap(extent: Extent, scale: number) {
    const { terrain, graticule } = pixelsPerDegree(scale) >= detailThreshold ? detailed : coarse
    const clipped = create_geo_projection(land, view, diameter, diameter).clipExtent(extent)
    const { stream, take } = trace(clipped)
    const cap = globeCap(rotation, globeRadius, extent)
    stream.sphere!()
    const ocean = take()
    function gridPath(lines: XY[][]) {
      for (const line of lines) {
        stream.lineStart()
        for (const [lon, lat] of line) stream.point(lon, lat)
        stream.lineEnd()
      }
      return take()
    }
    const grid = gridPath(graticule)
    const references = gridPath(referenceLines)
    terrain.land(stream, cap)
    const coast = take()
    terrain.borders(stream, cap)
    const borders = take()
    const draw: ReturnType<typeof draw_path>[] = []
    function paint(path: PathCommand[], fill: string, stroke = 'none', strokeWidth = 0) {
      if (path.length) draw.push(draw_path(path, { fill, stroke, stroke_width: strokeWidth / scale }))
    }
    paint(ocean, '#f5edd8')
    paint(grid, 'none', 'rgba(120,93,55,0.28)', 0.6)
    paint(references, 'none', 'rgba(120,93,55,0.44)', 0.85)
    paint(coast, '#decda9')
    paint(borders, 'none', 'rgba(115,87,51,0.55)', 0.65)
    paint(coast, 'none', '#957e58', 0.8)
    paint(ocean, 'none', '#a58b64', 1.1)
    const size = { width: diameter, height: diameter }
    return make_fragment({ size, clip: { x: 0, y: 0, ...size }, draw })
  }

  function background(size: Size, { x, y, scale }: Camera) {
    const extent: Extent = [
      [(-x - margin) / scale, (-y - margin) / scale],
      [(size.width - x + margin) / scale, (size.height - y + margin) / scale],
    ]
    const map = layoutMap(extent, scale)
    return make_fragment({
      size,
      children: [place_fragment(map, [x, y], [scale, 0, 0, scale, 0, 0])],
    })
  }

  type Path = { commands: PathCommand[]; dashed: boolean }
  const { stream, take } = trace(projection)
  const paths = new WeakMap<Voyage, Path[]>()
  function routePaths(v: Voyage) {
    const cached = paths.get(v)
    if (cached) return cached
    const solid: PathCommand[] = [],
      approx: PathCommand[] = []
    v.route.forEach((to, i) => {
      const from = v.route[i - 1]
      if (!from || to.break_before || (from.lon === to.lon && from.lat === to.lat)) return
      const path = from.approximate || to.approximate || to.call_no > from.call_no + 1 ? approx : solid
      stream.lineStart()
      stream.point(from.lon, from.lat)
      stream.point(to.lon, to.lat)
      stream.lineEnd()
      path.push(...take())
    })
    const result = [solid, approx]
      .filter(path => path.length)
      .map(path => ({ commands: path, dashed: path === approx }))
    paths.set(v, result)
    return result
  }
  return { rotation, pixelsPerDegree, project, background, routePaths }
}

const routeGray = '#706f6b'
const routeAccent = '#922f19'
const dot = { size: 7, stroke: 1.5 }
const highlightedDot = { size: 10, stroke: 2.2 }
export const dotRadius = (dot.size + dot.stroke) / 2
export const highlightedDotRadius = (highlightedDot.size + highlightedDot.stroke) / 2
const dash = [5, 4]
const dashPeriod = dash[0] + dash[1]

// Intersect the segment's x and y intervals in parameter space. Both
// endpoints can be outside even when a leg crosses the entire pane.
function clipSegment([x, y]: XY, [u, v]: XY, size: Size): XY | null {
  const low = -margin,
    right = size.width + margin,
    bottom = size.height + margin
  if (Math.max(x, u) < low || Math.min(x, u) > right || Math.max(y, v) < low || Math.min(y, v) > bottom)
    return null
  const dx = u - x,
    dy = v - y
  const start = Math.max(
    0,
    dx ? ((dx > 0 ? low : right) - x) / dx : 0,
    dy ? ((dy > 0 ? low : bottom) - y) / dy : 0,
  )
  const end = Math.min(
    1,
    dx ? ((dx > 0 ? right : low) - x) / dx : 1,
    dy ? ((dy > 0 ? bottom : low) - y) / dy : 1,
  )
  return start < end ? [start, end] : null
}

export function foreground(
  { project, routePaths }: Chart,
  size: Size,
  camera: Camera,
  rows: Voyage[],
  focus: ReadonlySet<Voyage>,
) {
  const markers = new Map<string, Marker>()
  // Draw highlighted routes last without changing the order of overlapping hits.
  const base: Fragment[] = []
  const bold: Fragment[] = []
  for (const [index, voyage] of rows.entries()) {
    const active = focus.has(voyage)
    const strokes: ReturnType<typeof draw_path>[] = []
    for (const { commands, dashed } of routePaths(voyage)) {
      let last: XY | undefined
      let drawing = false,
        distance = 0
      const path: PathCommand[] = []
      for (const cmd of commands) {
        if (cmd.kind !== 'M' && cmd.kind !== 'L') continue
        const p = screen([cmd.x, cmd.y], camera)
        if (cmd.kind === 'M' || !last) {
          drawing = false
          distance = 0
          last = p
          continue
        }
        const [x, y] = last
        const dx = p[0] - x,
          dy = p[1] - y
        const length = dashed ? Math.hypot(dx, dy) : 0
        const range = clipSegment(last, p, size)
        if (range) {
          const [start, end] = range
          const from: XY = [x + start * dx, y + start * dy]
          const to: XY = [x + end * dx, y + end * dy]
          if (!drawing) {
            // Start up to one dash cycle earlier, still in the hidden margin,
            // so the visible dashes stay anchored to the original leg.
            const phase = length ? ((distance + start * length) % dashPeriod) / length : 0
            path.push({ kind: 'M', x: from[0] - phase * dx, y: from[1] - phase * dy })
          }
          path.push({ kind: 'L', x: to[0], y: to[1] })
        }
        drawing = range?.[1] === 1
        distance += length
        last = p
      }
      if (!path.length) continue
      strokes.push(
        draw_path(path, {
          stroke: active ? routeAccent : routeGray,
          fill: 'none',
          stroke_width: active ? 2.8 : 1.4,
          stroke_dasharray: dashed ? dash : undefined,
          opacity: active ? 1 : focus.size || rows.length > 130 ? 0.48 : 0.82,
          stroke_linecap: 'round',
        }),
      )
    }
    // One target covers all solid and dashed sections of this voyage.
    if (strokes.length) {
      const layer = active ? bold : base
      layer.push(make_fragment({ size, draw: strokes, hit: { id: 'route', index } }))
    }
    for (const point of voyage.route) {
      const key = point.lon + ',' + point.lat
      let marker = markers.get(key)
      if (!marker) {
        const xy = project(point.lon, point.lat)
        if (!xy) continue
        const at = screen(xy, camera)
        if (at[0] < -15 || at[1] < -15 || at[0] > size.width + 15 || at[1] > size.height + 15) continue
        marker = { index: markers.size, at, hits: [], active: false }
        markers.set(key, marker)
      }
      marker.hits.push({ voyage, point })
      marker.active ||= active
    }
  }

  const dots = Array.from(markers.values())
  const layers: Fragment[] = []
  const batches = new Map<string, Marker[]>()
  for (const active of [false, true]) {
    const group = dots.filter(m => m.active === active)
    const style = active ? highlightedDot : dot
    const color = active ? routeAccent : focus.size ? '#99958b' : routeGray
    function points(list: Marker[], fill: string) {
      if (!list.length) return
      const id = 'ports-' + batches.size
      batches.set(id, list)
      layers.push(
        new LayoutPass().layout(
          new Points({
            hit_id: id,
            hit_area: 'center',
            width: px(size.width),
            height: px(size.height),
            space: 'local',
            point_size: px(style.size),
            points: list.map(({ at: [x, y] }) => [px(x), px(y)] as const),
            fill,
            stroke: color,
            stroke_width: px(style.stroke),
          }),
        ),
      )
    }

    points(
      group.filter(m => m.hits.every(h => h.point.approximate)),
      '#fff5db',
    )
    points(
      group.filter(m => m.hits.some(h => !h.point.approximate)),
      color,
    )
  }
  const fragment = make_fragment({
    size,
    children: [...base, ...bold, ...layers].map(f => place_fragment(f)),
  })
  return { fragment, dots, rows, batches }
}

export function pick(scene: ReturnType<typeof foreground> & { picker: Picker }, at: XY, tolerance: number) {
  const hits = scene.picker.hits(at, tolerance)
  // Exact names win over nearby dots. A dot can represent several voyages.
  const label = hits.find(hit => hit.id === 'label' && hit.distance === 0)
  const points = label
    ? [scene.dots[label.index!]]
    : hits
        .flatMap(hit => {
          const batch = hit.id && scene.batches.get(hit.id)
          return batch && hit.distance < tolerance ? [{ marker: batch[hit.index!], distance: hit.distance }] : []
        })
        .sort((a, b) => a.distance - b.distance || a.marker.index - b.marker.index)
        .map(hit => hit.marker)
  // Highlighting changes paint order. Keep the chooser in catalogue order.
  const voyages = points.length
    ? [...new Set(points.flatMap(marker => marker.hits.map(hit => hit.voyage)))]
    : hits
        .filter(hit => hit.id === 'route' && hit.distance < tolerance * 0.6)
        .sort((a, b) => a.index! - b.index!)
        .map(hit => scene.rows[hit.index!])
  return { points, voyages }
}
