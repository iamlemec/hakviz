import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { type Voyage, type Visit, shortName } from './catalogue'
import { Layer } from './Layer'
import { annotate, createMapText, type PortPlacement } from './mapLabels'
import { face, rotate, zoomAt } from './globe'
import { createChart, foreground, globeRadius, pick, type XY, type Camera, type Chart } from './mapScene'

type Size = { width: number; height: number }
type Props = {
  rows: Voyage[]
  focus: ReadonlySet<Voyage>
  highlight: (voyages?: Voyage[]) => void
  selected?: Voyage
  hoveredCall?: number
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
  const maxScale = points.every(p => p.place_type === 'area') ? 3.5 : 7
  const scale = clamp(
    Math.min((size.width - 110) / width, (size.height - 132) / height),
    worldScale(size),
    maxScale,
  )
  return center(size, scale)
}

type Pick = ReturnType<typeof pick> & { at: XY }
export function AtlasMap({ rows, selected, hoveredCall, focus, highlight, select, locate }: Props) {
  const host = useRef<HTMLDivElement>(null)
  const [size, resize] = useState({ width: 0, height: 0, ratio: 1 })
  const [chart, setChart] = useState(() => createChart())
  const [camera, move] = useState<Camera | null>(null)
  const [picker, setPicker] = useState<{ hit: Pick; open: boolean; preview?: Voyage } | null>(null)
  const popup = picker?.open ? picker : null
  const marker = picker && !picker.open ? picker.hit.badge ?? picker.hit.points[0] : undefined
  const activeCall = marker?.hits.find(hit => hit.voyage === selected)?.point.call_no ?? hoveredCall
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
  const text = useMemo(() => createMapText(size.width), [size.width])
  const anchors = useMemo(() => new Map<string, PortPlacement>(), [rows])
  const scene = useMemo(() => {
    if (!map) return null
    let active = focus
    if (popup) active = new Set(popup.preview ? [popup.preview] : [...focus, ...popup.hit.voyages])
    const routes = foreground(chart, size, cam, rows, active)
    const numbered = popup?.preview && popup.preview !== selected ? undefined : selected
    return annotate(routes, chart, cam, text, anchors, numbered, activeCall)
  }, [map, chart, size, cam, rows, focus, popup, selected, activeCall, text, anchors])
  useLayoutEffect(() => {
    if (!scene) return
    for (const [key, placement] of scene.placements) anchors.set(key, placement)
  }, [scene, anchors])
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
    if (locate?.voyage.visits.length && size.width) {
      const points = locate.point ? [locate.point] : locate.voyage.visits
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
    const result = pick(scene, at, e.pointerType === 'touch' ? 17 : 10)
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

  return (
    <section className="atlas" aria-label="Voyage map">
      <div
        className="map"
        ref={host}
        tabIndex={0}
        role="region"
        aria-label="Rotate the globe with arrow keys and zoom with plus or minus"
        aria-description={scene?.description}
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
  const marker = hit.badge ?? points[0]
  const name = marker?.hits[0].point.name
  // Keep the entire number bubble visible, even at the bottom of the map.
  const badgeY = open ? undefined : hit.badge?.at[1]
  const vertical = badgeY === undefined
    ? { top: clamp(y + 14, 8, size.height - (open ? 255 : 100)) }
    : badgeY > size.height / 2
      ? { bottom: size.height - badgeY + 18 }
      : { top: badgeY + 18 }
  return (
    <div
      className={'map-pop ' + (open ? 'open' : '')}
      style={{
        left: clamp(x + 14, 8, size.width - 256),
        ...vertical,
      }}
      onKeyDown={e => {
        if (e.key === 'Escape') close()
      }}
    >
      <strong>
        {name ?? (voyages.length === 1 ? shortName(voyages[0]) : 'Overlapping routes')}
        {marker?.area && ' · area'}
      </strong>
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
                      {point.call_no}. {point.name}{point.place_type === 'area' && ' · area'}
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
