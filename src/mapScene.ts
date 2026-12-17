import { LayoutPass, draw_path, make_fragment, place_fragment, px, Points } from '@gum-jsx/core'
import type { Fragment, PathCommand, Size } from '@gum-jsx/core'
import { create_geo_projection, type GeoView } from '@gum-jsx/maps'
import { indexTerrain, globeCap, flatCap } from './terrain'
import { land, coarseLand } from './countries'
import { home, type Rotation } from './globe'
import { eventMatch, type Voyage, type Visit } from './catalogue'
import type { Period } from './dates'

export type XY = [number, number]
export type Camera = { x: number; y: number; scale: number }
export type Hit = { voyage: Voyage; point: Visit }
type Segment = { from: XY; to: XY; voyage: Voyage }
export type Marker = { at: XY; hits: Hit[]; event: 'day' | 'range' | null; active: boolean }
export const projections = {
  isometric: 'Isometric',
  equalEarth: 'Equal Earth',
  naturalEarth1: 'Natural Earth',
  equirectangular: 'Equirectangular',
  mercator: 'Mercator',
}
export type Projection = keyof typeof projections
export type Chart = ReturnType<typeof createChart>

export function screen([x, y]: XY, camera: Camera): XY {
  return [x * camera.scale + camera.x, y * camera.scale + camera.y]
}

function grid() {
  const lines: XY[][] = []
  for (let lon = -180; lon <= 180; lon += 15)
    lines.push(Array.from({ length: 37 }, (_, i) => [lon, i * 5 - 90]))
  for (let lat = -75; lat <= 75; lat += 15)
    lines.push(Array.from({ length: 73 }, (_, i) => [i * 5 - 180, lat]))
  return lines
}

const graticule = grid()
const detailed = indexTerrain(land)
const coarse = indexTerrain(coarseLand)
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

export function createChart(name: Projection, rotation: Rotation = home) {
  const globe = name === 'isometric'
  const view: GeoView = globe
    ? { projection: 'orthographic', rotate: rotation, fit_to: 'sphere', clip_angle: 90 }
    : { projection: name, fit_to: 'sphere', clip_angle: null }
  const width = globe ? 900 : 1800
  const pixelsPerDegree = (scale: number) => (width * scale * (globe ? Math.PI : 1)) / 360
  // Mercator and the globe fit a square. Measure other maps pole to pole.
  const measure = create_geo_projection(land, view, width, width)
  const height = globe || name === 'mercator' ? width : measure([0, -90])![1] - measure([0, 90])![1]
  const projection = height === width ? measure : create_geo_projection(land, view, width, height)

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
  function invert([x, y]: XY): XY | null {
    const ll = projection.invert?.([x, y])
    if (!ll) return null
    const xy = project(...ll)
    return xy && Math.hypot(xy[0] - x, xy[1] - y) < 1 ? ll : null
  }

  function layoutMap(terrain: typeof detailed, extent: Extent, scale: number) {
    const { stream, take } = trace(create_geo_projection(land, view, width, height).clipExtent(extent))
    const cap = globe ? globeCap(rotation, width / 2, extent) : flatCap(projection, width, height, extent)
    stream.sphere!()
    const ocean = take()
    for (const line of graticule) {
      stream.lineStart()
      for (const [lon, lat] of line) stream.point(lon, lat)
      stream.lineEnd()
    }
    const grid = take()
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
    paint(coast, '#decda9')
    paint(borders, 'none', 'rgba(115,87,51,0.55)', 0.65)
    paint(coast, 'none', '#957e58', 0.8)
    if (globe) paint(ocean, 'none', '#a58b64', 1.1)
    return make_fragment({ size: { width, height }, clip: { x: 0, y: 0, width, height }, draw })
  }

  function extent(size: Size, { x, y, scale }: Camera, pad: number): Extent {
    return [
      [(-x - pad) / scale, (-y - pad) / scale],
      [(size.width - x + pad) / scale, (size.height - y + pad) / scale],
    ]
  }

  // Reuse a small margin for nearby pans. Reclip on zoom to avoid retaining
  // a whole hemisphere when only a few degrees are on screen.
  let layer: { scale: number; bounds: Extent; map: Fragment } | undefined
  function background(size: Size, camera: Camera) {
    const { x, y, scale } = camera
    const [[left, top], [right, bottom]] = extent(size, camera, margin)
    if (
      !layer ||
      scale !== layer.scale ||
      left < layer.bounds[0][0] ||
      top < layer.bounds[0][1] ||
      right > layer.bounds[1][0] ||
      bottom > layer.bounds[1][1]
    ) {
      const bounds = extent(size, camera, globe ? margin : 96)
      const terrain = pixelsPerDegree(scale) >= detailThreshold ? detailed : coarse
      layer = { scale, bounds, map: layoutMap(terrain, bounds, scale) }
    }
    return make_fragment({
      size,
      children: [place_fragment(layer.map, [x, y], [scale, 0, 0, scale, 0, 0])],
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
      const path = from.approximate || to.approximate ? approx : solid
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
  return { name, width, height, rotation, pixelsPerDegree, project, invert, background, routePaths }
}

const routeGray = '#706f6b'
const routeAccent = '#922f19'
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
  period: Period | null,
  focus: ReadonlySet<Voyage>,
) {
  const markers = new Map<string, Marker>()
  const segments: Segment[] = []
  // Draw highlighted routes last without changing the order of overlapping hits.
  const base: ReturnType<typeof draw_path>[] = []
  const bold: ReturnType<typeof draw_path>[] = []
  for (const voyage of rows) {
    const active = focus.has(voyage)
    const strokes = active ? bold : base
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
          segments.push({ from, to, voyage })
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
    for (const point of voyage.route) {
      const key = point.lon + ',' + point.lat
      let marker = markers.get(key)
      if (!marker) {
        const xy = project(point.lon, point.lat)
        if (!xy) continue
        const at = screen(xy, camera)
        if (at[0] < -15 || at[1] < -15 || at[0] > size.width + 15 || at[1] > size.height + 15) continue
        marker = { at, hits: [], active: false, event: null }
        markers.set(key, marker)
      }
      marker.hits.push({ voyage, point })
      // At shared ports, only highlighted voyages can supply a highlighted date ring.
      if (active && !marker.active) {
        marker.active = true
        marker.event = null
      }
      if (marker.active === active) {
        const match = eventMatch(point, period)
        if (!marker.event || match === 'day') marker.event = match
      }
    }
  }

  const dots = Array.from(markers.values())
  const layers: Fragment[] = []
  for (const active of [false, true]) {
    const group = dots.filter(m => m.active === active)
    const color = active ? routeAccent : focus.size ? '#99958b' : routeGray
    const diameter = active ? 10 : 7
    function points(list: Marker[], diameter: number, fill: string, dash = false) {
      if (!list.length) return
      layers.push(
        new LayoutPass().layout(
          new Points({
            width: px(size.width),
            height: px(size.height),
            space: 'local',
            point_size: px(diameter),
            points: list.map(({ at: [x, y] }) => [x / size.width, y / size.height] as XY),
            fill,
            stroke: color,
            stroke_width: px(active ? 2.2 : 1.5),
            stroke_dasharray: dash ? [px(3), px(2)] : undefined,
          }),
        ),
      )
    }

    points(
      group.filter(m => m.hits.every(h => h.point.approximate)),
      diameter,
      '#fff5db',
    )
    points(
      group.filter(m => m.hits.some(h => !h.point.approximate)),
      diameter,
      color,
    )
    for (const type of ['day', 'range'])
      points(
        group.filter(m => m.event === type),
        diameter + 7,
        'none',
        type === 'range',
      )
  }
  const fragment = make_fragment({
    size,
    draw: [...base, ...bold],
    children: layers.map(f => place_fragment(f)),
  })
  return { fragment, dots, segments }
}

export function pick(scene: ReturnType<typeof foreground>, [x, y]: XY, tolerance: number) {
  const points = scene.dots
    .filter(m => Math.hypot(x - m.at[0], y - m.at[1]) < tolerance)
    .sort((a, b) => Math.hypot(x - a.at[0], y - a.at[1]) - Math.hypot(x - b.at[0], y - b.at[1]))
  const voyages = new Set<Voyage>()
  for (const m of points) for (const h of m.hits) voyages.add(h.voyage)
  if (!points.length)
    for (const {
      from: [a, b],
      to: [c, d],
      voyage,
    } of scene.segments) {
      const dx = c - a,
        dy = d - b
      const t = Math.max(0, Math.min(1, ((x - a) * dx + (y - b) * dy) / (dx * dx + dy * dy || 1)))
      if (Math.hypot(x - a - t * dx, y - b - t * dy) < tolerance * 0.6) voyages.add(voyage)
    }
  return { points, voyages: [...voyages] }
}
