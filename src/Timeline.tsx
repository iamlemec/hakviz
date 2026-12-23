import { memo, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Gum, GUM } from '@gum-jsx/react'
import { Fonts } from '@gum-jsx/core'
import { ChevronLeft, ChevronRight, Pause, Play } from 'lucide-react'
import { period, spanLabel, step, year, type Span, type Period } from './dates'
import { axisTicks, clamp, fit, levels, timeScale } from './timeScale'
import type { Catalogue, Query } from './catalogue'

// Only bars go through Gum. Tick labels and inputs share the same frame in CSS.
const faces = new Fonts()
const fonts = { resolve: faces.resolve.bind(faces) }
type BarsProps = { counts: number[]; w: number; h: number; selected?: Span; hovered?: number }
const Bars = memo(function Bars({ counts, w, h, selected, hovered }: BarsProps) {
  const peak = Math.max(1, ...counts)
  // Keep isolated voyages visible beside the busiest decades.
  const values = counts.map(n => n && Math.max(n, (1.6 * peak) / h))
  return (
    <Gum size={[w, h]} fonts={fonts} title="Voyages overlapping each interval">
      <GUM.BarPlot
        values={values}
        axis={false}
        margin={0}
        xlim={[-0.5, counts.length - 0.5]}
        ylim={[0, peak]}
        bar_width={counts.length > w / 3 ? 1 : 0.8}
        stroke="none"
        styles={(_, i) => {
          const inRange = selected && i >= selected[0] && i <= selected[1]
          return { fill: i === hovered ? '#c17d58' : inRange ? '#a54e2e' : '#b7a180' }
        }}
      />
    </Gum>
  )
})

type Props = {
  catalogue: Catalogue
  q: Query
  onSelect: (period: Period) => void
  filtersOpen: boolean
  openFilters: () => void
}
type Drag = {
  action: 'range' | 'pan' | 'move'
  start: number
  origin: number
  x: number
  pointer: number
  initial: Period
  moved: boolean
}

function domain([first, last]: Span, p: Period): Span {
  return [Math.min(first, year(p.lo)), Math.max(last, year(p.hi))]
}

export function Timeline({ catalogue, q, onSelect, filtersOpen, openFilters }: Props) {
  const { period: p, allDates, search, minMappedCalls, geo, country } = q
  const extent = domain(catalogue.extent, p)
  const [first, last] = extent
  const [view, setView] = useState(() => fit(p, extent, true))
  const { level } = view
  const scale = useMemo(() => timeScale(level, [first, last]), [level, first, last])
  const { count, index, bin, min, max, windowAt } = scale
  const { start } = windowAt(view.start)
  const end = start + count - 1
  const a = index(p.lo),
    b = index(p.hi)
  const visible = !allDates && a <= end && b >= start
  const selected = useMemo<Span | undefined>(
    () => (visible ? [a - start, b - start] : undefined),
    [visible, a, b, start],
  )
  const bins = useMemo(() => Array.from({ length: count }, (_, i) => bin(start + i)), [bin, start, count])
  const counts = useMemo(
    () => catalogue.histogram({ search, minMappedCalls, geo, country }, index, start, count),
    [catalogue, search, minMappedCalls, geo, country, index, start, count],
  )
  const [play, toggle] = useState(false)
  const [hover, mark] = useState<number>()
  const [size, resize] = useState([0, 0])
  const track = useRef<HTMLDivElement>(null)
  const drag = useRef<Drag | null>(null)
  const localSelection = useRef(p)
  const anchor = useRef<{ selection: Period; origin: Period } | null>(null)
  const pending = useRef(0)
  const ticks = useMemo(() => axisTicks(bins, scale.unit, scale.group, size[0]), [bins, scale, size])

  function show(next: typeof view) {
    mark(undefined)
    setView(next)
  }
  function zoom(to: number, fraction?: number) {
    if (to < 0 || to >= levels.length) return
    const target = timeScale(to, extent)
    if (fraction !== undefined) {
      const anchor = bins[clamp(Math.floor(fraction * count), 0, count - 1)]
      show(target.focus(anchor, fraction))
    } else {
      const lo = visible ? Math.max(bins[0].lo, p.lo) : bins[0].lo
      const hi = visible ? Math.min(bins[count - 1].hi, p.hi) : bins[count - 1].hi
      show(target.focus({ lo, hi }))
    }
  }
  function pan(direction: number) {
    show(windowAt(start + direction * Math.ceil(count / 2)))
  }
  function select(next: Period) {
    localSelection.current = next
    onSelect(next)
  }
  // Keep the first bar fixed across repeated Shift-clicks, even when crossing
  // it. Dates set elsewhere (playback, date entry, etc.) start a new selection.
  function rangeOrigin() {
    return anchor.current?.selection === p ? anchor.current.origin : period(p.from)
  }
  function selectRange(origin: Period, at: number) {
    const target = bin(at)
    const next = target.hi < origin.lo ? period(target.from, origin.to) : period(origin.from, target.to)
    const selection = next.from === p.from && next.to === p.to ? p : next
    anchor.current = { selection, origin }
    if (selection !== p || allDates) select(selection)
  }
  function viewKey(e: React.KeyboardEvent) {
    if (drag.current || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return
    if (e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      toggle(false)
      const origin = rangeOrigin()
      const edge = p.lo < origin.lo ? a : b
      const at = clamp(edge + (e.key === 'ArrowLeft' ? -1 : 1), min, max)
      if (at < start || at > end) show(windowAt(at < start ? at : at - count + 1))
      selectRange(origin, at)
    } else if (e.key === 'ArrowLeft') pan(-1)
    else if (e.key === 'ArrowRight') pan(1)
    else if (e.key === 'ArrowUp' || e.key === '+' || e.key === '=') zoom(level + 1)
    else if (e.key === 'ArrowDown' || e.key === '-') zoom(level - 1)
    else return
    e.preventDefault()
  }
  // Fit dates entered in Filters, even a single day within a visible year.
  // Keep the current zoom for selections made on the timeline itself.
  useLayoutEffect(() => {
    if (!allDates && (p !== localSelection.current || !visible)) show(fit(p, extent, true))
  }, [p, allDates])
  function advance(delta: number) {
    try {
      const next = step(p, delta)
      if (year(next.hi) > catalogue.extent[1] && play) {
        toggle(false)
        return
      }
      const edge = index(delta > 0 ? next.hi : next.lo)
      if (!visible || edge < start || edge > end) show(scale.focus(next))
      select(next)
    } catch {
      toggle(false)
    }
  }
  useEffect(() => {
    if (!play) return
    if (filtersOpen || allDates) {
      toggle(false)
      return
    }
    const timer = setTimeout(() => advance(1), 950)
    return () => clearTimeout(timer)
  }, [play, filtersOpen, p, allDates])

  const onWheel = useEffectEvent((e: WheelEvent) => {
    const rect = track.current!.getBoundingClientRect()
    const horizontal = Math.abs(e.deltaX) > Math.abs(e.deltaY)
    const direction = Math.sign(horizontal ? e.deltaX : e.deltaY)
    if (horizontal || e.shiftKey) pan(direction)
    else zoom(level - direction, (e.clientX - rect.left) / rect.width)
  })
  useLayoutEffect(() => {
    const el = track.current!
    const observer = new ResizeObserver(() => resize([el.clientWidth, el.clientHeight]))
    observer.observe(el)
    let lastWheel = -Infinity
    function wheel(e: WheelEvent) {
      e.preventDefault()
      if (drag.current || e.timeStamp - lastWheel < 100) return
      lastWheel = e.timeStamp
      onWheel(e)
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => {
      observer.disconnect()
      el.removeEventListener('wheel', wheel)
      cancelAnimationFrame(pending.current)
    }
  }, [])

  const x = (i: number) => ((i - start) / count) * 100 + '%'
  function position(e: React.PointerEvent) {
    const rect = track.current!.getBoundingClientRect()
    return clamp(start + Math.floor(((e.clientX - rect.left) / rect.width) * count), start, end)
  }
  function dragTo(e: React.PointerEvent, active: Drag) {
    const { action, origin, initial } = active
    cancelAnimationFrame(pending.current)
    if (action === 'range') {
      const at = position(e)
      active.moved ||= at !== origin
      mark(at)
      if (active.moved) pending.current = requestAnimationFrame(() => selectRange(bin(origin), at))
      return
    }
    const dx = e.clientX - active.x
    const delta = Math.round((dx / e.currentTarget.getBoundingClientRect().width) * count)
    active.moved ||= delta !== 0 || Math.abs(dx) >= 3
    if (action === 'pan') {
      if (!active.moved) return
      mark(undefined)
      // Keep the grabbed bar under the pointer as the window moves.
      const next = windowAt(active.start - delta)
      if (next.start !== start) pending.current = requestAnimationFrame(() => show(next))
      return
    }
    const at = clamp(origin + delta, start, end)
    mark(at)
    const next = scale.shift(initial, at - origin, start)
    if (next.from === p.from && next.to === p.to) return
    pending.current = requestAnimationFrame(() => select(next))
  }

  const label = allDates ? 'All dates' : spanLabel(p.lo, p.hi)
  const tipIndex = hover === undefined ? -1 : hover - start
  const tip = bins[tipIndex]
  function band(from: number, to: number) {
    const lo = Math.max(from, start)
    const hi = Math.min(to, end)
    if (lo > hi) return null
    return <div className="band" style={{ left: x(lo), right: (100 * (end - hi)) / count + '%' }} />
  }
  return (
    <section
      className="timeline"
      aria-label="Voyage timeline"
      aria-description={
        'Pan with left and right arrows. Zoom with up and down or plus and minus. ' +
        'Hold Shift and click, drag or use the left and right arrows to select a range.'
      }
      tabIndex={0}
      onKeyDown={viewKey}
    >
      <div className="time-actions flex items-center">
        <button
          className="play"
          title={play ? 'Pause' : 'Play timeline'}
          aria-label={play ? 'Pause' : 'Play timeline'}
          onClick={() => {
            if (allDates) select(p)
            toggle(!play)
          }}
        >
          {play ? <Pause /> : <Play />}
        </button>
        <div className="stepper flex items-center">
          <button aria-label="Previous period" className="icon" onClick={() => advance(-1)}>
            <ChevronLeft />
          </button>
          <button
            className={'time-label' + (label.length > 14 ? ' long' : '')}
            onClick={openFilters}
            aria-haspopup="dialog"
            title="Edit dates in Filters"
          >
            {label}
          </button>
          <button aria-label="Next period" className="icon" onClick={() => advance(1)}>
            <ChevronRight />
          </button>
        </div>
        {tip && (
          <div className="year-tip" style={{ left: `clamp(90px,${x(start + tipIndex + 0.5)},100% - 90px)` }}>
            {spanLabel(tip.lo, tip.hi)} · {counts[tipIndex]} {counts[tipIndex] === 1 ? 'voyage' : 'voyages'}
          </div>
        )}
      </div>

      <div
        className="track"
        ref={track}
        onPointerDown={e => {
          if (e.button !== 0 || !e.isPrimary) return
          toggle(false)
          const origin = position(e)
          const action = e.shiftKey ? 'range' : visible && origin >= a && origin <= b ? 'move' : 'pan'
          drag.current = { action, start, origin, x: e.clientX, pointer: e.pointerId, initial: p, moved: false }
          e.currentTarget.setPointerCapture(e.pointerId)
          mark(origin)
        }}
        onPointerMove={e => {
          if (!e.isPrimary) return
          const active = drag.current
          if (active?.pointer === e.pointerId) dragTo(e, active)
          else if (!active) mark(position(e))
        }}
        onPointerUp={e => {
          const active = drag.current
          if (active?.pointer !== e.pointerId) return
          drag.current = null
          if (active.action === 'range') {
            cancelAnimationFrame(pending.current)
            const at = position(e)
            const moved = active.moved || at !== active.origin
            selectRange(moved || allDates ? bin(active.origin) : rangeOrigin(), at)
          } else if (!active.moved) {
            selectRange(bin(active.origin), active.origin)
          }
        }}
        onLostPointerCapture={e => {
          if (drag.current?.pointer === e.pointerId) drag.current = null
          mark(undefined)
        }}
        onPointerLeave={() => mark(undefined)}
      >
        {size[0] > 0 && (
          <Bars counts={counts} w={size[0]} h={size[1]} selected={selected} hovered={tip ? tipIndex : undefined} />
        )}
        {tip && (
          <span
            className="hover-bin"
            aria-hidden="true"
            style={{ left: x(start + tipIndex), width: 100 / count + '%' }}
          />
        )}
        {ticks.map(({ i, label, offset }) => (
          <span key={i} className="tick" style={{ left: x(start + i + 0.5) }}>
            <span style={{ left: offset }}>{label}</span>
          </span>
        ))}
        {/* Keep the lighter hover tint separate from the selection tint. */}
        {!allDates && (hover !== undefined && hover >= a && hover <= b ? (
          <>
            {band(a, hover - 1)}
            {band(hover + 1, b)}
          </>
        ) : (
          band(a, b)
        ))}
      </div>
    </section>
  )
}
