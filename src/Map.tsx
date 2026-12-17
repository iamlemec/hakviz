import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, Globe2, Map as MapIcon, Minus, Plus, RotateCcw, X } from 'lucide-react'
import { type Voyage, type Visit, shortName, eventMatch } from './catalogue'
import type { Period } from './dates'
import { Layer } from './Layer'
import { countryLabels } from './countries'
import { face, home, rotate, zoomAt } from './globe'
import {
  createChart,
  projections,
  foreground,
  pick,
  screen,
  type XY,
  type Camera,
  type Chart,
  type Projection,
} from './mapScene'

type Size = { width: number; height: number }
type Props = {
  rows: Voyage[]
  period: Period | null
  focus: ReadonlySet<Voyage>
  highlight: (voyages?: Voyage[]) => void
  selected?: Voyage
  select: (id: string) => void
  locate?: { voyage: Voyage; point?: Visit }
}
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n))
const distance = (a: XY, b: XY) => Math.hypot(a[0] - b[0], a[1] - b[1])
function center(size: Size, [x, y]: XY, scale: number): Camera {
  return { x: size.width / 2 - x * scale, y: size.height / 2 - y * scale, scale }
}
// The globe can zoom out to a full disc. Flat maps normally fill the pane.
function limits(size: Size, chart: Chart) {
  const x = size.width / chart.width,
    y = size.height / chart.height
  const world = Math.min(x, y)
  if (chart.name === 'isometric') return { world: world * 0.96, floor: world * 0.96 }
  return { world, floor: Math.max(x, y) }
}

function bounded(size: Size, chart: Chart, { x, y, scale }: Camera): Camera {
  if (chart.name === 'isometric') return center(size, [chart.width / 2, chart.height / 2], scale)
  const axis = (offset: number, spare: number) => (spare >= 0 ? spare / 2 : clamp(offset, spare, 0))
  return {
    x: axis(x, size.width - chart.width * scale),
    y: axis(y, size.height - chart.height * scale),
    scale,
  }
}

function overview(size: Size, chart: Chart) {
  return center(size, [chart.width / 2, chart.height / 2], limits(size, chart).world)
}

function initial(size: Size, chart: Chart) {
  if (chart.name === 'isometric') return overview(size, chart)
  const scale = Math.max(
    limits(size, chart).floor,
    size.height / 642,
    Math.min(size.width / 790, size.height / 400),
  )
  const view = center(size, chart.project(-42, 28)!, scale)
  view.y = Math.min(view.y, -size.height * 0.08)
  return bounded(size, chart, view)
}
function fit(size: Size, chart: Chart, points: Visit[]) {
  const xy = points.map(p => chart.project(p.lon, p.lat)).filter(p => p !== null)
  if (!xy.length) return overview(size, chart)
  const xs = xy.map(p => p[0]),
    ys = xy.map(p => p[1])
  const x0 = Math.min(...xs),
    x1 = Math.max(...xs),
    y0 = Math.min(...ys),
    y1 = Math.max(...ys)
  const globe = chart.name === 'isometric'
  const width = globe ? Math.max(chart.width - 2 * x0, 2 * x1 - chart.width) : x1 - x0
  const height = globe ? Math.max(chart.height - 2 * y0, 2 * y1 - chart.height) : y1 - y0
  const scale = clamp(
    Math.min((size.width - 110) / Math.max(1, width), (size.height - 132) / Math.max(1, height)),
    limits(size, chart).world,
    7,
  )
  return bounded(size, chart, center(size, [(x1 + x0) / 2, (y1 + y0) / 2], scale))
}

function Compass() {
  return (
    <svg viewBox="-55 -62 110 119" className="compass" aria-hidden="true">
      <g stroke="currentColor" fill="none">
        <circle r="32" strokeWidth=".7" />
        <circle r="29" strokeWidth=".5" />
        {Array.from({ length: 48 }, (_, i) => (
          <path key={i} transform={`rotate(${i * 7.5})`} strokeWidth=".6" d="M0 -29V-32" />
        ))}
        {Array.from({ length: 8 }, (_, i) => (
          <g key={i} transform={`rotate(${i * 45 + 22.5})`}>
            <path d="M0 -27L-2 0H2Z" strokeWidth=".7" />
          </g>
        ))}
        {[45, 135, 225, 315, 0, 90, 180, 270].map(n => (
          <g key={n} transform={`rotate(${n}) scale(${n % 90 ? 0.69 : 1})`}>
            <path d="M0 -44L-6 -6L0 0L6 -6Z" strokeWidth=".9" fill="#f6ebce" />
            <path d="M0 -44L-6 -6L0 0Z" fill="currentColor" />
          </g>
        ))}
        <circle r="4" fill="#f6ebce" />
        <circle r="1.6" fill="currentColor" />
      </g>
      <text textAnchor="middle" y="-47" fill="currentColor" fontSize="14">
        N
      </text>
    </svg>
  )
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
const ports = [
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
const portRank = (name: string) => (ports.includes(name) ? ports.indexOf(name) : ports.length)

// A route may run straight through an otherwise empty label rectangle.
function crosses([x, y]: XY, half: number, [a, b]: XY, [c, d]: XY) {
  if (
    Math.abs((a + c) / 2 - x) > half + Math.abs(c - a) / 2 ||
    Math.abs((b + d) / 2 - y) > 10 + Math.abs(d - b) / 2
  )
    return false
  return Math.abs((c - a) * (y - b) - (d - b) * (x - a)) <= half * Math.abs(d - b) + 10 * Math.abs(c - a)
}
type Pick = ReturnType<typeof pick> & { at: XY }
export function AtlasMap({ rows, period, selected, focus, highlight, select, locate }: Props) {
  const host = useRef<HTMLDivElement>(null)
  const [size, resize] = useState({ width: 0, height: 0, ratio: 1 })
  const [chart, setChart] = useState(() => createChart('isometric'))
  const globe = chart.name === 'isometric'
  const [camera, move] = useState<Camera | null>(null)
  const [popup, show] = useState<Pick | null>(null)
  const [tip, setTip] = useState<Pick | null>(null)
  const pointers = useRef(new Map<number, XY>())
  const start = useRef<XY | null>(null)
  const frame = useRef(0)
  const pendingChart = useRef<Chart | null>(null)
  const last = useRef<Camera | null>(null)
  const cam = useMemo(() => camera ?? initial(size, chart), [camera, size, chart])
  const map = useMemo(
    () => (size.width && size.height ? chart.background(size, cam) : null),
    [chart, cam, size],
  )
  const scene = useMemo(
    () => (map ? foreground(chart, size, cam, rows, period, focus) : null),
    [map, chart, size, cam, rows, period, focus],
  )
  const { world, floor } = limits(size, chart)
  function hint(hit: Pick | null) {
    setTip(hit)
    highlight(hit?.voyages)
  }
  function commit(next: Camera | null, view?: Chart) {
    last.current = next
    if (view) pendingChart.current = view
    cancelAnimationFrame(frame.current)
    frame.current = requestAnimationFrame(() => {
      // A pinch or resize can follow a turn in the same frame.
      if (pendingChart.current) setChart(pendingChart.current)
      pendingChart.current = null
      move(next)
      show(null)
      hint(null)
    })
  }
  function changeProjection(name: Projection) {
    const c = last.current
    const point = c && chart.invert([(size.width / 2 - c.x) / c.scale, (size.height / 2 - c.y) / c.scale])
    const next = createChart(name, name === 'isometric' && point ? [-point[0], -point[1]] : home)
    let target: Camera | null = null
    if (c && c.scale <= world + 1e-6) target = overview(size, next)
    else if (c && point) {
      const at = next.project(...point)
      if (at) target = bounded(size, next, center(size, at, Math.max(c.scale, limits(size, next).floor)))
    }
    commit(target, next)
  }
  function fitCalls(points: Visit[]) {
    const next = globe ? createChart('isometric', face(points)) : chart
    commit(fit(size, next, points), next)
  }
  function turn(delta: XY) {
    const c = last.current ?? cam
    const current = (pendingChart.current ?? chart).rotation
    commit(c, createChart('isometric', rotate(current, delta, (chart.width * c.scale) / 2)))
  }
  function zoom(factor: number, at: XY = [size.width / 2, size.height / 2], delta: XY = [0, 0]) {
    const c = last.current ?? cam
    const scale = clamp(c.scale * factor, Math.min(c.scale, floor), 18)
    if (scale === c.scale && !delta[0] && !delta[1]) return
    if (globe) {
      const next = center(size, [chart.width / 2, chart.height / 2], scale)
      const offset: XY = [at[0] - size.width / 2, at[1] - size.height / 2]
      const current = (pendingChart.current ?? chart).rotation
      const rotation = zoomAt(current, offset, (chart.width * c.scale) / 2, (chart.width * scale) / 2)
      return commit(next, rotation === current ? undefined : createChart('isometric', rotation))
    }
    const k = scale / c.scale
    const x = at[0] - (at[0] - c.x) * k + delta[0],
      y = at[1] - (at[1] - c.y) * k + delta[1]
    commit(bounded(size, chart, { x, y, scale }))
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
        const old = limits(previous, chart)
        const bounds = limits(next, chart)
        const scale =
          c.scale <= old.world + 1e-6 || c.scale < old.floor
            ? (c.scale * bounds.world) / old.world
            : Math.max(bounds.floor, c.scale * Math.min(w / previous.width, h / previous.height))
        const target: XY = [(previous.width / 2 - c.x) / c.scale, (previous.height / 2 - c.y) / c.scale]
        commit(bounded(next, chart, center(next, target, Math.min(18, scale))))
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
  }, [chart.name])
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
    show(null)
    setTip(null)
  }, [rows, selected])
  useEffect(() => {
    if (locate?.voyage.route.length && size.width) {
      fitCalls(locate.point ? [locate.point] : locate.voyage.route)
      if (window.matchMedia('(max-width:840px)').matches) host.current?.scrollIntoView({ block: 'start' })
    }
  }, [locate])

  function local(e: React.PointerEvent): XY {
    const rect = host.current!.getBoundingClientRect()
    return [e.clientX - rect.left, e.clientY - rect.top]
  }
  function hit(at: XY, tolerance: number) {
    if (!scene) return null
    const result = pick(scene, at, tolerance)
    return result.voyages.length ? { ...result, at } : null
  }
  function drag(e: React.PointerEvent) {
    const at = local(e),
      held = pointers.current
    if (!held.has(e.pointerId)) {
      if (!popup && e.pointerType !== 'touch') hint(hit(at, 10))
      return
    }
    const prev = held.get(e.pointerId)!
    held.set(e.pointerId, at)
    const second = [...held].find(([key]) => key !== e.pointerId)?.[1]
    if (second) {
      start.current = null
      zoom(distance(second, at) / (distance(second, prev) || 1), globe ? undefined : second)
    } else {
      if (start.current && distance(at, start.current) < 4) return
      const origin = start.current ?? prev
      start.current = null
      const delta: XY = [at[0] - origin[0], at[1] - origin[1]]
      if (globe) turn(delta)
      else zoom(1, origin, delta)
    }
  }
  function release(e: React.PointerEvent) {
    pointers.current.delete(e.pointerId)
    if (!start.current || distance(local(e), start.current) > 5) return
    start.current = null
    const result = hit(local(e), e.pointerType === 'touch' ? 17 : 10)
    hint(null)
    if (result?.voyages.length === 1) {
      show(null)
      select(result.voyages[0].voyage_id)
    } else show(result)
  }

  const labels = useMemo(() => {
    const labels: { name: string; at: XY; kind: string; half: number }[] = []
    const radius = (chart.width * cam.scale) / 2
    const pixelsPerDegree = chart.pixelsPerDegree(cam.scale)
    function label(name: string, at: XY, kind: string, half: number) {
      const [x, y] = at
      if (globe) {
        const dx = Math.abs(x - size.width / 2) + half
        const dy = Math.abs(y - size.height / 2) + 9
        if (Math.hypot(dx, dy) > radius || labels.some(l => l.name === name)) return
      }
      if (x < half + 8 || y < 16 || x > size.width - half - 8 || y > size.height - 40) return
      if (
        (x - half < 68 && y < 175) ||
        (x + half > size.width - 188 && y < 68) ||
        (x + half > size.width - 110 && y > size.height - 143) ||
        (x - half < 340 && y > size.height - 79)
      )
        return
      if (scene?.segments.some(s => crosses(at, half, s.from, s.to))) return
      const gap = kind === 'country' ? 13 : 5
      if (labels.some(l => Math.abs(x - l.at[0]) < half + l.half + gap && Math.abs(y - l.at[1]) < 27)) return
      labels.push({ name, at, kind, half })
      return true
    }
    for (const [name, lon, lat, water] of regions) {
      if (!water && pixelsPerDegree > 6) continue
      if (name === 'Caribbean Sea' && cam.scale < 1.65) continue
      if (cam.scale > 3.5) continue
      const projected = chart.project(lon, lat)
      if (!projected) continue
      const at = screen(projected, cam)
      if (name === 'North Atlantic Ocean' && size.width < 570) at[1] += 40
      if (scene?.dots.some(d => Math.abs(at[0] - d.at[0]) < name.length * 6 && Math.abs(at[1] - d.at[1]) < 20))
        continue
      const half = name.length * (size.width < 570 ? 5 : water ? 6 : 8)
      if (globe) {
        const dy = Math.abs(at[1] - size.height / 2) + 9
        const width = Math.sqrt(Math.max(0, radius * radius - dy * dy)) - half - 4
        if (width <= 0 || Math.abs(at[0] - size.width / 2) > width + 30) continue
        at[0] = clamp(at[0], size.width / 2 - width, size.width / 2 + width)
      }
      label(name, at, water ? 'ocean' : 'continent', half)
    }
    if (scene && cam.scale > 0.52) {
      const candidates = scene.dots
        .map(m => ({
          m,
          name: (m.hits.find(h => h.voyage === selected) ?? m.hits.find(h => focus.has(h.voyage)) ?? m.hits[0])
            .point.name,
        }))
        .sort((a, b) => Number(b.m.active) - Number(a.m.active) || portRank(a.name) - portRank(b.name))
      for (const { m, name } of candidates) {
        if (cam.scale < 1.7 && !ports.includes(name) && !m.active) continue
        const [x, y] = m.at,
          half = name.length * 3.35 + 3
        for (const [dx, dy] of [
          [1, 0],
          [-1, 0],
          [0, -1],
          [0, 1],
          [1, -1],
          [-1, -1],
          [1, 1],
          [-1, 1],
        ]) {
          const at: XY = [x + dx * (half + (m.active ? 15 : 10)), y + dy * (m.active ? 24 : 19)]
          if (
            scene.dots.some(
              d =>
                Math.abs(d.at[0] - at[0]) < half + (d.active ? 13 : 7) &&
                Math.abs(d.at[1] - at[1]) < (d.active ? 19 : 15),
            )
          )
            continue
          if (label(name, at, m.active ? 'port active' : 'port', half)) break
        }
      }
    }
    // Leave routes, ports and numbered calls clear. Larger countries get
    // first choice of the remaining space, with smaller ones added on zoom.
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
        if (scene?.dots.some(d => Math.abs(at[0] - d.at[0]) < half + 13 && Math.abs(at[1] - d.at[1]) < 20))
          continue
        if (label(name, at, 'country', half)) break
      }
    }
    return labels
  }, [size, scene, cam, selected, focus, chart])
  const numbers: { at: XY; nums: number[]; event: string }[] = []
  if (selected && scene)
    for (const { at, hits } of scene.dots) {
      const visits = hits.filter(hit => hit.voyage === selected)
      if (!visits.length) continue
      let group = numbers.find(n => distance(n.at, at) < 23)
      if (!group) {
        group = { at, nums: [], event: '' }
        numbers.push(group)
      }
      for (const { point } of visits) {
        group.nums.push(point.call_no)
        const match = eventMatch(point, period)
        if (match === 'day' || (!group.event && match)) group.event = match
      }
    }
  return (
    <section className="atlas" aria-label="Voyage map">
      <div
        className="map"
        ref={host}
        tabIndex={0}
        role="region"
        aria-label={(globe ? 'Rotate the globe' : 'Pan') + ' with arrow keys and zoom with plus or minus'}
        style={{ cursor: tip ? 'pointer' : undefined }}
        onKeyDown={e => {
          const keys: Record<string, XY> = {
            ArrowUp: [0, 50],
            ArrowDown: [0, -50],
            ArrowLeft: [50, 0],
            ArrowRight: [-50, 0],
          }
          if (keys[e.key]) {
            e.preventDefault()
            if (globe) turn(keys[e.key])
            else zoom(1, [0, 0], keys[e.key])
          }
          if (e.key === '+' || e.key === '=') zoom(1.4)
          if (e.key === '-') zoom(1 / 1.4)
          if (e.key === 'Escape') show(null)
        }}
        onPointerDown={e => {
          if (e.button !== 0) return
          e.currentTarget.setPointerCapture(e.pointerId)
          const at = local(e)
          pointers.current.set(e.pointerId, at)
          start.current = pointers.current.size === 1 ? at : null
          hint(null)
          show(null)
        }}
        onPointerMove={drag}
        onPointerUp={release}
        onLostPointerCapture={e => {
          if (!pointers.current.delete(e.pointerId)) return
          start.current = null
        }}
        onPointerLeave={() => hint(null)}
      >
        {map && scene && (
          <>
            <Layer fragment={map} ratio={size.ratio} />
            <div className="paper" />
            {labels.map(({ at, name, kind }, i) => (
              <span key={i} className={'place ' + kind} style={{ left: at[0], top: at[1] }}>
                {name}
              </span>
            ))}
            <Layer fragment={scene.fragment} ratio={size.ratio} />
            {numbers.map(({ at, nums, event }, i) => (
              <span key={i} className={'number ' + event} style={{ left: at[0], top: at[1] }}>
                {nums.join('·')}
              </span>
            ))}
          </>
        )}
      </div>
      <Compass />
      <label className="projection">
        <MapIcon size={16} />
        <select
          aria-label="Map projection"
          value={chart.name}
          onChange={e => changeProjection(e.target.value as Projection)}
        >
          {Object.entries(projections).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
        <ChevronDown size={14} />
      </label>
      {scene && !scene.dots.length && rows.some(v => v.route.length) && (
        <button className="find-calls" onClick={() => fitCalls(rows.flatMap(v => v.route))}>
          Show mapped calls
        </button>
      )}
      <div className="map-tools">
        <button title="Zoom in" aria-label="Zoom in" disabled={cam.scale >= 18} onClick={() => zoom(1.45)}>
          <Plus />
        </button>
        <button
          title="Zoom out"
          aria-label="Zoom out"
          disabled={cam.scale <= floor + 1e-6}
          onClick={() => zoom(1 / 1.45)}
        >
          <Minus />
        </button>
        <button title="View world" aria-label="View world" onClick={() => commit(overview(size, chart))}>
          <Globe2 />
        </button>
        <button
          title="Reset map"
          aria-label="Reset map"
          onClick={() => commit(null, globe ? createChart('isometric') : undefined)}
        >
          <RotateCcw />
        </button>
      </div>
      <div className="legend">
        <span>
          <i className="dot" />
          Mapped call
        </span>
        <span>
          <i className="ring" />
          Dated call
        </span>
        <span>
          <i className="dash" />
          Call order
        </span>
      </div>
      {(popup || tip) && (
        <Picker
          hit={(popup || tip)!}
          select={select}
          highlight={highlight}
          close={() => {
            show(null)
            highlight()
          }}
          open={!!popup}
          size={size}
        />
      )}
    </section>
  )
}

function Picker({
  hit,
  open,
  size,
  select,
  highlight,
  close,
}: {
  hit: Pick
  open: boolean
  size: Size
  select: Props['select']
  highlight: Props['highlight']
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
      {open && (
        <button className="float-right" onClick={close} aria-label="Close matches">
          <X size={16} />
        </button>
      )}
      <strong>{name ?? (voyages.length === 1 ? shortName(voyages[0]) : 'Overlapping routes')}</strong>
      {!open ? (
        <div>
          {voyages.length > 1 ? voyages.length + ' voyages' : name ? shortName(voyages[0]) : voyages[0].title}
        </div>
      ) : (
        voyages.map(v => (
          <button
            className="pick"
            key={v.voyage_id}
            onPointerEnter={e => {
              if (e.pointerType !== 'touch') highlight([v])
            }}
            onPointerLeave={() => highlight()}
            onFocus={() => highlight([v])}
            onBlur={() => highlight()}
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
        ))
      )}
    </div>
  )
}
