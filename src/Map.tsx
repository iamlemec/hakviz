import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { resolve_alignment, type Anchor } from '@gum-jsx/core'
import { type Voyage, type Visit, shortName } from './catalogue'
import { Layer } from './Layer'
import { countryLabels } from './countries'
import { face, rotate, zoomAt } from './globe'
import {
  createChart,
  foreground,
  globeRadius,
  pick,
  screen,
  type XY,
  type Camera,
  type Chart,
  type Marker,
} from './mapScene'

type Size = { width: number; height: number }
type Props = {
  rows: Voyage[]
  focus: ReadonlySet<Voyage>
  highlight: (voyages?: Voyage[]) => void
  selected?: Voyage
  select: (id: string) => void
  locate?: { voyage: Voyage; point?: Visit }
}
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n))
const distance = (a: XY, b: XY) => Math.hypot(a[0] - b[0], a[1] - b[1])
function worldScale(size: Size) {
  return (Math.min(size.width, size.height) * 0.96) / (2 * globeRadius)
}

function center(size: Size, scale = worldScale(size)): Camera {
  const radius = globeRadius * scale
  return { x: size.width / 2 - radius, y: size.height / 2 - radius, scale }
}

function fit(size: Size, chart: Chart, points: Visit[]) {
  const xy = points.map(p => chart.project(p.lon, p.lat)).filter(p => p !== null)
  if (!xy.length) return center(size)
  const width = Math.max(1, ...xy.map(([x]) => 2 * Math.abs(x - globeRadius)))
  const height = Math.max(1, ...xy.map(([, y]) => 2 * Math.abs(y - globeRadius)))
  const scale = clamp(Math.min((size.width - 110) / width, (size.height - 132) / height), worldScale(size), 7)
  return center(size, scale)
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

// Resolve Gum's anchors as percentages of the live label's own box.
const anchors: Anchor[] = [
  ['start', 'center'],
  ['end', 'center'],
  ['center', 'end'],
  ['center', 'start'],
  ['start', 'end'],
  ['end', 'end'],
  ['start', 'start'],
  ['end', 'start'],
]
const portPositions = anchors.map(anchor => {
  const align = resolve_alignment(anchor)
  const x = Number(align.x)
  const y = Number(align.y)
  return {
    dx: 1 - 2 * x,
    dy: 1 - 2 * y,
    transform: `translate(${-100 * x}%, ${-100 * y}%)`,
  }
})

type PortPosition = (typeof portPositions)[number]
type Label = { name: string; at: XY; half: number }

// Account for possible grouped numbers before any voyage is selected.
function groupCalls(dots: Marker[]) {
  const groups = new Map<Voyage, { at: XY; nums: number[] }[]>()
  const clearance = new Map<XY, number>()
  for (const { at, hits } of dots) {
    for (const { voyage, point } of hits) {
      let calls = groups.get(voyage)
      if (!calls) {
        calls = []
        groups.set(voyage, calls)
      }
      const group = calls.find(n => distance(n.at, at) < 23)
      if (group) {
        group.nums.push(point.call_no)
        // Long lists of call numbers need more room than a two-call badge.
        const half = 5 + group.nums.join('·').length * 3
        clearance.set(group.at, Math.max(clearance.get(group.at) ?? 20, half))
      } else calls.push({ at, nums: [point.call_no] })
    }
  }
  return { groups, clearance }
}

type Pick = ReturnType<typeof pick> & { at: XY }
export function AtlasMap({ rows, selected, focus, highlight, select, locate }: Props) {
  const host = useRef<HTMLDivElement>(null)
  const [size, resize] = useState({ width: 0, height: 0, ratio: 1 })
  const [chart, setChart] = useState(() => createChart())
  const [camera, move] = useState<Camera | null>(null)
  const [picker, setPicker] = useState<{ hit: Pick; open: boolean; preview?: Voyage } | null>(null)
  const popup = picker?.open ? picker : null
  const pointers = useRef(new Map<number, XY>())
  const start = useRef<{ at: XY; voyage?: Voyage } | null>(null)
  const frame = useRef(0)
  const pendingChart = useRef<Chart | null>(null)
  const last = useRef<Camera | null>(null)
  const cam = useMemo(() => camera ?? center(size), [camera, size])
  const map = useMemo(
    () => (size.width && size.height ? chart.background(size, cam) : null),
    [chart, cam, size],
  )
  const scene = useMemo(() => {
    if (!map) return null
    let active = focus
    if (popup) active = new Set(popup.preview ? [popup.preview] : [...focus, ...popup.hit.voyages])
    return foreground(chart, size, cam, rows, active)
  }, [map, chart, size, cam, rows, focus, popup])
  function preview(voyage?: Voyage) {
    setPicker(prev => prev?.open ? { ...prev, preview: voyage } : prev)
    highlight(voyage ? [voyage] : undefined)
  }
  function dismiss() {
    setPicker(null)
    highlight()
  }
  function commit(next: Camera, view?: Chart) {
    last.current = next
    if (view) pendingChart.current = view
    cancelAnimationFrame(frame.current)
    frame.current = requestAnimationFrame(() => {
      // A pinch or resize can follow a turn in the same frame.
      if (pendingChart.current) setChart(pendingChart.current)
      pendingChart.current = null
      move(next)
      dismiss()
    })
  }
  function turn(delta: XY) {
    const c = last.current ?? cam
    const current = (pendingChart.current ?? chart).rotation
    commit(c, createChart(rotate(current, delta, globeRadius * c.scale)))
  }
  function zoom(factor: number, at: XY = [size.width / 2, size.height / 2]) {
    const c = last.current ?? cam
    const scale = clamp(c.scale * factor, worldScale(size), 18)
    if (scale === c.scale) return
    const offset: XY = [at[0] - size.width / 2, at[1] - size.height / 2]
    const current = (pendingChart.current ?? chart).rotation
    const rotation = zoomAt(current, offset, globeRadius * c.scale, globeRadius * scale)
    commit(center(size, scale), rotation === current ? undefined : createChart(rotation))
  }
  useLayoutEffect(() => {
    const el = host.current!
    function measure() {
      const w = el.clientWidth,
        h = el.clientHeight
      if (!w || !h) return
      if (last.current && previous.width && previous.height) {
        const c = last.current
        const next = { width: w, height: h }
        const scale =
          c.scale <= worldScale(previous) + 1e-6
            ? worldScale(next)
            : c.scale * Math.min(w / previous.width, h / previous.height)
        commit(center(next, clamp(scale, worldScale(next), 18)))
      }
      previous = { width: w, height: h }
      resize({ ...previous, ratio: window.devicePixelRatio || 1 })
    }
    let previous = { width: 0, height: 0 }
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    window.addEventListener('resize', measure)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', measure)
      cancelAnimationFrame(frame.current)
    }
  }, [])
  useEffect(() => {
    const el = host.current!
    function wheel(e: WheelEvent) {
      e.preventDefault()
      const rect = el.getBoundingClientRect()
      zoom(Math.exp(-clamp(e.deltaY, -200, 200) * 0.002), [e.clientX - rect.left, e.clientY - rect.top])
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  })
  useEffect(() => {
    setPicker(null)
  }, [rows, selected])
  useEffect(() => {
    if (locate?.voyage.route.length && size.width) {
      const points = locate.point ? [locate.point] : locate.voyage.route
      const next = createChart(face(points))
      commit(fit(size, next, points), next)
      if (window.matchMedia('(max-width:840px)').matches) host.current?.scrollIntoView({ block: 'start' })
    }
  }, [locate])

  function local(e: React.PointerEvent): XY {
    const rect = host.current!.getBoundingClientRect()
    return [e.clientX - rect.left, e.clientY - rect.top]
  }
  function hit(e: React.PointerEvent, at: XY) {
    if (!scene) return null
    const index = (e.target as HTMLElement).dataset.marker
    const marker = index === undefined ? undefined : scene.dots[Number(index)]
    const result = pick(scene, at, e.pointerType === 'touch' ? 17 : 10, marker)
    return result.voyages.length ? { ...result, at } : null
  }
  function press(e: React.PointerEvent) {
    if (e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    const at = local(e)
    pointers.current.set(e.pointerId, at)
    if (pointers.current.size > 1) {
      start.current = null
      dismiss()
      return
    }
    const result = hit(e, at)
    // Expand the preview now, but wait for release to select a single voyage.
    if (result && result.voyages.length > 1) {
      start.current = { at }
      setPicker({ hit: result, open: true })
    } else {
      start.current = { at, voyage: result?.voyages[0] }
      setPicker(null)
    }
  }
  function drag(e: React.PointerEvent) {
    const at = local(e),
      held = pointers.current
    if (!held.has(e.pointerId)) {
      if (!popup && e.pointerType !== 'touch') {
        const result = hit(e, at)
        setPicker(result && { hit: result, open: false })
        highlight(result?.voyages)
      }
      return
    }
    const prev = held.get(e.pointerId)!
    held.set(e.pointerId, at)
    const second = [...held].find(([key]) => key !== e.pointerId)?.[1]
    if (second) {
      start.current = null
      zoom(distance(second, at) / (distance(second, prev) || 1))
    } else {
      if (start.current && distance(at, start.current.at) < 4) return
      const origin = start.current?.at ?? prev
      start.current = null
      turn([at[0] - origin[0], at[1] - origin[1]])
    }
  }
  function release(e: React.PointerEvent) {
    pointers.current.delete(e.pointerId)
    const origin = start.current
    start.current = null
    if (!origin || distance(local(e), origin.at) > 5) {
      dismiss()
      return
    }
    highlight()
    if (origin.voyage) select(origin.voyage.voyage_id)
  }

  // Keep each port on the same side of its dot until the zoom changes.
  const anchorsAtZoom = useMemo(() => new Map<string, PortPosition>(), [cam.scale])
  const { labels, placements, groups } = useMemo(() => {
    const labels: React.ReactNode[] = []
    const occupied: Label[] = []
    const placements = new Map<XY, { key: string; position: PortPosition }>()
    const radius = globeRadius * cam.scale
    const pixelsPerDegree = chart.pixelsPerDegree(cam.scale)
    const dots = scene?.dots ?? []
    const { groups, clearance } = groupCalls(dots)
    function label(item: Label, kind: string, style?: React.CSSProperties, index?: number) {
      const { name, at, half } = item
      const [x, y] = at
      const dx = Math.abs(x - size.width / 2) + half
      const dy = Math.abs(y - size.height / 2) + 9
      if (Math.hypot(dx, dy) > radius || occupied.some(l => l.name === name)) return
      if (x < half + 8 || y < 16 || x > size.width - half - 8 || y > size.height - 16) return
      if (occupied.some(l => Math.abs(x - l.at[0]) < half + l.half + 5 && Math.abs(y - l.at[1]) < 22)) return
      if (
        dots.some(
          (d, i) =>
            i !== index && Math.abs(d.at[1] - y) < 17 && Math.abs(d.at[0] - x) < half + (clearance.get(d.at) ?? 11),
        )
      )
        return
      occupied.push(item)
      labels.push(
        <span key={name} className={'place ' + kind} style={style ?? { left: x, top: y }} data-marker={index}>
          {name}
        </span>,
      )
      return true
    }
    // Try every visible port, including at full globe. The order breaks ties in crowded areas.
    const candidates = dots
      .map((dot, index) => ({ index, rank: portRank(dot.hits[0].point.name) }))
      .sort((a, b) => a.rank - b.rank)
    for (const { index } of candidates) {
      const marker = dots[index]
      const { name, lon, lat } = marker.hits[0].point
      const key = lon + ',' + lat
      const fixed = anchorsAtZoom.get(key)
      const half = name.length * 3.35 + 3
      for (const position of fixed ? [fixed] : portPositions) {
        const { dx, dy, transform } = position
        const left = marker.at[0] + dx * (dy ? 10 : 13)
        const top = marker.at[1] + dy * (dx ? 10 : 14)
        const at: XY = [left + dx * half, top + dy * 7]
        const kind = marker.active ? 'port active' : 'port'
        if (label({ name, at, half }, kind, { left, top, transform }, index)) {
          placements.set(marker.at, { key, position })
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
      const half = name.length * (size.width < 570 ? 5 : water ? 6 : 8)
      const dy = Math.abs(at[1] - size.height / 2) + 9
      const width = Math.sqrt(Math.max(0, radius * radius - dy * dy)) - half - 4
      if (width <= 0 || Math.abs(at[0] - size.width / 2) > width + 30) continue
      at[0] = clamp(at[0], size.width / 2 - width, size.width / 2 + width)
      label({ name, at, half }, water ? 'ocean' : 'continent')
    }
    // Give larger countries first choice of the remaining space.
    for (const { name, positions, size: extent } of countryLabels) {
      if (extent * pixelsPerDegree < 38) break
      const half = name.length * 4.4 + 2
      for (const { lon, lat, span } of positions) {
        const point = chart.project(lon, lat)
        if (!point) continue
        const at = screen(point, cam)
        if (at[0] < 0 || at[0] > size.width || at[1] < 0 || at[1] > size.height) continue
        // Keep names off narrow strips of land and the foreshortened rim.
        const west = chart.project(lon - span / 2, lat)
        const east = chart.project(lon + span / 2, lat)
        if (!west || !east || (east[0] - west[0]) * cam.scale < half * 1.5) continue
        if (label({ name, at, half }, 'country')) break
      }
    }
    return { labels, placements, groups }
  }, [size, scene, cam, chart, anchorsAtZoom])
  useLayoutEffect(() => {
    for (const { key, position } of placements.values()) anchorsAtZoom.set(key, position)
  }, [anchorsAtZoom, placements])

  const numbers = selected && (!popup?.preview || popup.preview === selected) ? groups.get(selected) ?? [] : []
  return (
    <section className="atlas" aria-label="Voyage map">
      <div
        className="map"
        ref={host}
        tabIndex={0}
        role="region"
        aria-label="Rotate the globe with arrow keys and zoom with plus or minus"
        style={{ cursor: picker && !picker.open ? 'pointer' : undefined }}
        onKeyDown={e => {
          const keys: Record<string, XY> = {
            ArrowUp: [0, 50],
            ArrowDown: [0, -50],
            ArrowLeft: [50, 0],
            ArrowRight: [-50, 0],
          }
          if (keys[e.key]) {
            e.preventDefault()
            turn(keys[e.key])
          }
          if (e.key === '+' || e.key === '=') zoom(1.4)
          if (e.key === '-') zoom(1 / 1.4)
          if (e.key === 'Escape') dismiss()
        }}
        onPointerDown={press}
        onPointerMove={drag}
        onPointerUp={release}
        onLostPointerCapture={e => {
          if (!pointers.current.delete(e.pointerId)) return
          start.current = null
          dismiss()
        }}
        onPointerLeave={() => {
          if (!popup) dismiss()
        }}
      >
        {map && scene && (
          <>
            <Layer fragment={map} ratio={size.ratio} />
            <div className="paper" />
            <Layer fragment={scene.fragment} ratio={size.ratio} />
            {labels}
            {numbers.map(({ at, nums }, i) => {
              // Let a wide group grow away from the fixed label.
              const side = placements.get(at)?.position.dx ?? 0
              const justifyContent = side > 0 ? 'end' : side < 0 ? 'start' : 'center'
              return (
                <span key={i} className="call-marker" style={{ left: at[0], top: at[1], justifyContent }}>
                  <span className="number">{nums.join('·')}</span>
                </span>
              )
            })}
          </>
        )}
      </div>
      {picker && <Picker {...picker} select={select} onPreview={preview} close={dismiss} size={size} />}
    </section>
  )
}

function Picker({
  hit,
  open,
  size,
  select,
  onPreview,
  close,
}: {
  hit: Pick
  open: boolean
  size: Size
  select: Props['select']
  onPreview: (voyage?: Voyage) => void
  close: () => void
}) {
  const {
    at: [x, y],
    points,
    voyages,
  } = hit
  const name = points[0]?.hits[0].point.name
  return (
    <div
      className={'map-pop ' + (open ? 'open' : '')}
      style={{
        left: clamp(x + 14, 8, size.width - 256),
        top: clamp(y + 14, 8, size.height - (open ? 255 : 100)),
      }}
      onKeyDown={e => {
        if (e.key === 'Escape') close()
      }}
    >
      <strong>{name ?? (voyages.length === 1 ? shortName(voyages[0]) : 'Overlapping routes')}</strong>
      {!open ? (
        <div>
          {voyages.length > 1 ? voyages.length + ' voyages' : name ? shortName(voyages[0]) : voyages[0].title}
        </div>
      ) : (
        <div
          className="pick-list"
          onPointerLeave={() => onPreview()}
          onBlur={e => {
            if (!e.currentTarget.contains(e.relatedTarget)) onPreview()
          }}
        >
          {voyages.map(v => (
            <button
              className="pick"
              key={v.voyage_id}
              onPointerEnter={e => {
                if (e.pointerType !== 'touch') onPreview(v)
              }}
              onFocus={() => onPreview(v)}
              onClick={() => {
                close()
                select(v.voyage_id)
              }}
            >
              {shortName(v)}
              {points.flatMap(p =>
                p.hits
                  .filter(h => h.voyage === v)
                  .map(({ point }) => (
                    <small key={point.call_no}>
                      {point.call_no}. {point.name}
                    </small>
                  )),
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
