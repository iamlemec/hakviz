import {
  Box,
  Fonts,
  HStack,
  LayoutPass,
  Text,
  content_bounds,
  create_picker,
  make_fragment,
  place_fragment,
  px,
  resolve_alignment,
  with_hit,
  type Anchor,
  type Element,
  type Fragment,
  type Placement,
  type TextOptions,
} from '@gum-jsx/core'
import medium from '@fontsource/eb-garamond/files/eb-garamond-latin-500-normal.woff2?url'
import extended from '@fontsource/eb-garamond/files/eb-garamond-latin-ext-500-normal.woff2?url'
import italic from '@fontsource/eb-garamond/files/eb-garamond-latin-400-italic.woff2?url'
import inter from '@fontsource/inter/files/inter-latin-600-normal.woff2?url'
import { countryLabels } from './countries'
import {
  dotRadius,
  globeRadius,
  highlightedDotRadius,
  screen,
  type Camera,
  type Chart,
  type Marker,
  type XY,
  type foreground,
} from './mapScene'
import type { Voyage } from './catalogue'

// Keep the map's static faces separate from the UI's variable fonts.
const fonts = new Fonts()
const faces = [
  ['Map Garamond', 500, 'normal', medium],
  ['Map Garamond', 400, 'italic', italic],
  ['Map Garamond Extended', 500, 'normal', extended],
  ['Map Inter', 600, 'normal', inter],
] as const
for (const [family, weight, style, url] of faces) {
  fonts.register_url(family, new URL(url, import.meta.url), { weight, style })
}

// SVG needs the same faces during startup and after WebGL context loss.
async function prepareFonts() {
  const families = new Set(faces.map(([family]) => family))
  await Promise.all(Array.from(families, family => fonts.load(family)))
  if (typeof document === 'undefined') return
  const loaded = await Promise.all(
    faces.map(([family, weight, style]) => {
      const data = fonts.resolve(family, weight, style).font_data!()
      return new FontFace(family, data, { weight: String(weight), style }).load()
    }),
  )
  for (const face of loaded) document.fonts.add(face)
}

let loading: Promise<void> | undefined
export function loadMapFonts() {
  return (loading ??= prepareFonts().catch(error => {
    loading = undefined
    throw error
  }))
}

// Only consult outline fonts for the map, including extended Latin place names.
const provider = {
  resolve: fonts.resolve.bind(fonts),
  fallback: () => fonts.resolve('Map Garamond Extended', 500, 'normal'),
}
const pass = new LayoutPass({
  fonts: { value: provider, version: fonts.version },
  text_mode: { value: 'live', version: 'live' },
})

// Cache the shaped label so turning the globe only changes where we place it.
function cached(build: (name: string) => Element) {
  const cache = new Map<string, Fragment>()
  return (name: string) => {
    let fragment = cache.get(name)
    if (!fragment) {
      fragment = pass.layout(build(name))
      cache.set(name, fragment)
    }
    return fragment
  }
}

function placeNames(size: number, color: string, style: TextOptions = {}, spacing = 0) {
  const options: TextOptions = {
    font_family: 'Map Garamond',
    font_size: px(size),
    line_height: 1,
    color,
    halo_color: '#f5edd8',
    halo_width: px(1.35),
    wrap: false,
    ...style,
  }
  if (!spacing) return cached(children => new Text({ ...options, children }))

  // Space the capitals in geographic headings, preserving spaces between words.
  return cached(
    name =>
      new HStack({
        gap: px(size * spacing),
        children: Array.from(
          name.toUpperCase(),
          children => new Text({ ...options, whitespace: 'pre', children }),
        ),
      }),
  )
}

const badgeSize = 21
const portGap = 4 // CSS pixels from the symbol edge to the name, including its halo.
function callBadge(inverted: boolean, area = false) {
  const rust = '#90351e'
  return cached(
    children =>
      new Box({
        height: px(badgeSize),
        min_width: px(badgeSize),
        align: 'center',
        padding: [px(3), 0],
        background: inverted ? '#fff' : rust,
        border_color: inverted ? rust : '#fff6df',
        border_width: px(1),
        border_radius: px(area ? 5 : badgeSize / 2),
        children: new Text({
          font_family: 'Map Inter',
          font_size: px(11),
          color: inverted ? rust : '#fff',
          wrap: false,
          children,
        }),
      }),
  )
}
const normalBadge = callBadge(false)
const invertedBadge = callBadge(true)
const areaBadge = callBadge(false, true)
const invertedAreaBadge = callBadge(true, true)

// Only regional headings scale continuously with the viewport.
const country = placeNames(12, '#816b4b', {}, 0.085)
function ports(portSize: number) {
  return {
    portSize,
    port: placeNames(portSize, '#625f58'),
    mutedPort: placeNames(portSize, '#625f58', { opacity: 0.5 }),
    activePort: placeNames(portSize, '#822f19'),
  }
}
const smallPorts = ports(12)
const largePorts = ports(14)

export function createMapText(width: number) {
  const small = width <= 570
  const continentSize = small ? 11 : Math.min(19, Math.max(13, width * 0.017))
  const oceanSize = Math.min(21, Math.max(14, width * 0.019))
  return {
    ...(small ? smallPorts : largePorts),
    continent: placeNames(continentSize, '#77613f', { opacity: 0.88 }, small ? 0.08 : 0.22),
    ocean: placeNames(oceanSize, '#8d7858', { font_style: 'italic' }),
  }
}

const regions: [string, number, number, boolean?][] = [
  ['North America', -100, 40],
  ['South America', -57, -13],
  ['Europe', 20, 52],
  ['Africa', 13, 13],
  ['Asia', 94, 47],
  ['Australia', 134, -25],
  ['North Atlantic Ocean', -43, 29, true],
  ['South Atlantic Ocean', -13, -25, true],
  ['Pacific Ocean', -137, -6, true],
  ['Indian Ocean', 80, -19, true],
  ['Pacific Ocean', 157, 20, true],
  ['Caribbean Sea', -75, 13, true],
]
const priorityPorts = [
  'Plymouth',
  'Lisbon',
  'Agadir roadstead',
  'Hatorask Inlet',
  'San Juan de Ulúa',
  'Cabo San Antonio, Cuba',
  'Faial Island',
  'Malacca',
  'Acapulco',
  'Portsmouth',
  'Dartmouth',
  'Puerto Deseado',
  'A Coruña',
]
function portRank(name: string) {
  const rank = priorityPorts.indexOf(name)
  return rank < 0 ? priorityPorts.length : rank
}

const alignments: Anchor[] = [
  ['start', 'center'],
  ['end', 'center'],
  ['center', 'end'],
  ['center', 'start'],
  ['start', 'end'],
  ['end', 'end'],
  ['start', 'start'],
  ['end', 'start'],
]
const portPositions = alignments.map(anchor => {
  const { x, y } = resolve_alignment(anchor)
  const dx = 1 - 2 * Number(x)
  const dy = 1 - 2 * Number(y)
  // The nearest point of a diagonal label is its corner.
  const length = Math.hypot(dx, dy)
  return { dx, dy, ux: dx / length, uy: dy / length }
})
type PortPosition = (typeof portPositions)[number]
export type PortPlacement = { position: PortPosition; scale: number; selected?: Voyage }

// Keep the previous side when zooming or selecting a voyage if it still fits.
// During rotation keep the side fixed so labels never jump across their dots.
function positions(previous: PortPlacement | undefined, scale: number, selected?: Voyage) {
  if (!previous) return portPositions
  if (previous.scale === scale && previous.selected === selected) return [previous.position]
  return [previous.position, ...portPositions.filter(p => p !== previous.position)]
}

type Label = { x: number; y: number; halfWidth: number; halfHeight: number }

// A badge is a horizontal line with round ends. A dot is the same shape
// with a zero-length line. Both use the same screen-space label clearance.
type SymbolBounds = { at: XY; radius: number; halfLine: number }

// Follow the mapped itinerary so unmapped calls don't split a range, but
// a visit to another badge (even offscreen) separates a later return.
export function callBadgeLabel(nums: number[], visits: { call_no: number }[]) {
  if (nums.length === 1) return String(nums[0])
  const calls = new Set(nums)
  const ranges: string[] = []
  for (let i = 0; i < visits.length; i++) {
    const first = visits[i].call_no
    if (!calls.has(first)) continue
    while (i + 1 < visits.length && calls.has(visits[i + 1].call_no)) i++
    const last = visits[i].call_no
    ranges.push(first === last ? String(first) : `${first}-${last}`)
  }
  return ranges.join('·')
}

export function groupCallBadges(dots: Marker[], selected: Voyage) {
  const groups: { at: XY; nums: number[]; markers: Marker[] }[] = []
  for (const marker of dots) {
    const [x, y] = marker.at
    const nums = marker.hits.filter(h => h.voyage === selected).map(h => h.point.call_no)
    if (!nums.length) continue
    // Keep membership relative to the first marker as the badge center moves.
    const group = groups.find(({ markers: [first] }) => Math.hypot(x - first.at[0], y - first.at[1]) < badgeSize + 2)
    if (group) {
      group.nums.push(...nums)
      group.markers.push(marker)
      // A marker can represent multiple visits. Give each call equal weight.
      const weight = nums.length / group.nums.length
      const [cx, cy] = group.at
      group.at = [cx + (x - cx) * weight, cy + (y - cy) * weight]
    } else groups.push({ at: marker.at, nums, markers: [marker] })
  }
  return groups
}

function portSymbols(dots: Marker[], selected?: Voyage, hoveredCall?: number) {
  // Hover grows the dot into the gap without displacing the name.
  const symbols = dots.map(({ at }) => ({ at, radius: dotRadius, halfLine: 0 }))
  const anchors = symbols.slice()
  const badges: Placement[] = []
  if (!selected) return { symbols, anchors, badges }

  for (const { at, nums, markers } of groupCallBadges(dots, selected)) {
    const inverted = hoveredCall !== undefined && nums.includes(hoveredCall)
    // A shared badge follows the highlighted call when points and areas overlap.
    const area = inverted
      ? selected.visits.find(v => v.call_no === hoveredCall)?.place_type === 'area'
      : markers.every(m => m.area)
    const render = inverted ? (area ? invertedAreaBadge : invertedBadge) : (area ? areaBadge : normalBadge)
    const label = callBadgeLabel(nums, selected.visits)
    const badge = with_hit(render(label), { id: 'badge', index: markers[0].index, area: 'bounds' })
    const { width, height } = badge.size
    const symbol = { at, radius: height / 2, halfLine: (width - height) / 2 }
    symbols.push(symbol)
    badges.push(place_fragment(badge, [at[0] - width / 2, at[1] - height / 2]))
    // A covered port's name belongs at the edge of its shared number.
    for (const marker of markers) {
      symbols[marker.index].radius = highlightedDotRadius
      if (touches(symbol, marker.at[0], marker.at[1], 0, 0, 0)) anchors[marker.index] = symbol
    }
  }
  return { symbols, anchors, badges }
}

// Measure from the closest point on the label box to the symbol's center line.
function touches(
  symbol: SymbolBounds,
  x: number,
  y: number,
  halfWidth: number,
  halfHeight: number,
  gap: number,
) {
  const distance = symbol.radius + gap
  const dy = Math.max(0, Math.abs(symbol.at[1] - y) - halfHeight)
  if (dy >= distance) return false
  const dx = Math.max(0, Math.abs(symbol.at[0] - x) - halfWidth - symbol.halfLine)
  return dx * dx + dy * dy < distance * distance
}

export function annotate(
  routes: ReturnType<typeof foreground>,
  chart: Chart,
  cam: Camera,
  text: ReturnType<typeof createMapText>,
  previous: ReadonlyMap<string, PortPlacement>,
  selected?: Voyage,
  hoveredCall?: number,
) {
  const { dots, fragment } = routes
  const { size } = fragment
  const radius = globeRadius * cam.scale
  const pixelsPerDegree = chart.pixelsPerDegree(cam.scale)
  const { symbols, anchors, badges } = portSymbols(dots, selected, hoveredCall)
  const children: Placement[] = [place_fragment(fragment)]
  const occupied: Label[] = []
  const names = new Set<string>()
  const placements = new Map<string, PortPlacement>()

  function fits(x: number, y: number, halfWidth: number, halfHeight: number) {
    const farX = Math.abs(x - size.width / 2) + halfWidth
    const farY = Math.abs(y - size.height / 2) + halfHeight
    if (farX > size.width / 2 - 8 || farY > size.height / 2 - 8 || Math.hypot(farX, farY) > radius)
      return false
    for (const l of occupied) {
      if (
        Math.abs(x - l.x) < halfWidth + l.halfWidth + 5 &&
        Math.abs(y - l.y) < halfHeight + l.halfHeight + 5
      )
        return false
    }
    for (const symbol of symbols) {
      if (touches(symbol, x, y, halfWidth, halfHeight, 2)) return false
    }
    return true
  }

  // Include overhanging ink and the halo in the box used to draw, place and pick a name.
  function label(name: string, glyphs: Fragment, [x, y]: XY, marker?: Marker, position?: PortPosition) {
    if (names.has(name)) return false
    const bounds = content_bounds(glyphs)
    const halfWidth = bounds.width / 2
    const halfHeight = bounds.height / 2
    if (position) {
      x += position.dx * halfWidth
      y += position.dy * halfHeight
    }
    if (!fits(x, y, halfWidth, halfHeight)) return false
    names.add(name)
    occupied.push({ x, y, halfWidth, halfHeight })
    if (marker) glyphs = with_hit(glyphs, { id: 'label', index: marker.index, area: 'bounds' })
    children.push(place_fragment(glyphs, [x - halfWidth - bounds.x, y - halfHeight - bounds.y]))
    return true
  }

  const port = routes.focused ? text.mutedPort : text.port
  const candidates = dots
    .map(marker => ({ marker, rank: portRank(marker.hits[0].point.name) }))
    .sort((a, b) => a.rank - b.rank)
  for (const { marker } of candidates) {
    const { name, lon, lat } = marker.hits[0].point
    const key = lon + ',' + lat
    if (names.has(name)) continue
    const { at, radius, halfLine } = anchors[marker.index]
    const distance = radius + portGap
    let glyphs: Fragment | undefined
    for (const position of positions(previous.get(key), cam.scale, selected)) {
      const { dx, dy, ux, uy } = position
      const x = at[0] + dx * halfLine + ux * distance
      const y = at[1] + uy * distance
      // If even the anchor is blocked, skip shaping an invisible port name.
      const half = text.portSize / 2
      if (!glyphs && !fits(x, y + dy * half, 0, half)) continue
      glyphs ??= marker.active ? text.activePort(name) : port(name)
      if (label(name, glyphs, [x, y], marker, position)) {
        placements.set(key, { position, scale: cam.scale, selected })
        break
      }
    }
  }
  for (const [name, lon, lat, water] of regions) {
    if (!water && pixelsPerDegree > 6) continue
    if (name === 'Caribbean Sea' && cam.scale < 1.65) continue
    if (cam.scale > 3.5) continue
    const projected = chart.project(lon, lat)
    if (!projected) continue
    const at = screen(projected, cam)
    if (name === 'North Atlantic Ocean' && size.width < 570) at[1] += 40
    const glyphs = water ? text.ocean(name) : text.continent(name)
    const bounds = content_bounds(glyphs)
    const dy = Math.abs(at[1] - size.height / 2) + bounds.height / 2
    const width = Math.sqrt(Math.max(0, radius * radius - dy * dy)) - bounds.width / 2 - 4
    const cx = size.width / 2
    if (width <= 0 || Math.abs(at[0] - cx) > width + 30) continue
    at[0] = Math.max(cx - width, Math.min(cx + width, at[0]))
    label(name, glyphs, at)
  }
  // Give larger countries first choice of the remaining space.
  for (const { name, positions, size: extent } of countryLabels) {
    if (extent * pixelsPerDegree < 38) break
    for (const { lon, lat, span } of positions) {
      const point = chart.project(lon, lat)
      if (!point) continue
      const at = screen(point, cam)
      if (at[0] < 0 || at[0] > size.width || at[1] < 0 || at[1] > size.height) continue
      // Keep names off narrow strips of land and the foreshortened rim.
      const west = chart.project(lon - span / 2, lat)
      const east = chart.project(lon + span / 2, lat)
      if (!west || !east) continue
      const glyphs = country(name)
      if ((east[0] - west[0]) * cam.scale < glyphs.size.width * 0.75) continue
      if (label(name, glyphs, at)) break
    }
  }
  children.push(...badges)
  const annotated = make_fragment({ size, children })
  const description = names.size ? 'Visible places include ' + [...names].join(', ') + '.' : undefined
  return { ...routes, fragment: annotated, picker: create_picker(annotated), placements, description }
}
