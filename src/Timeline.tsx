import { memo, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Gum, GUM } from '@gum-jsx/react'
import { Fonts } from '@gum-jsx/core'
import {
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Minus,
  Pause,
  Play,
  Plus,
  Scan,
  X,
} from 'lucide-react'
import { period, spanLabel, step, year, type Span, type Period } from './dates'
import { axisTicks, clamp, fit, levels, timeScale } from './timeScale'
import type { Catalogue, Query } from './catalogue'

export function Dialog({
  title,
  children,
  close,
}: {
  title: string
  children: React.ReactNode
  close: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    // Close before unmount so the browser restores focus to the opener.
    return () => dialog.close()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={close}
      onClick={e => {
        if (e.target === ref.current) close()
      }}
    >
      <div className="dialog-body">
        <header className="flex justify-between items-center">
          <h2>{title}</h2>
          <button className="icon" aria-label="Close" onClick={close}>
            <X />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  )
}

function Dates({ value, close, change }: { value: Period; close: () => void; change: (p: Period) => void }) {
  const [from, setFrom] = useState(value.from)
  const [to, setTo] = useState(value.to === value.from ? '' : value.to)
  const [error, warn] = useState('')
  return (
    <Dialog title="Choose dates" close={close}>
      <form
        onSubmit={e => {
          e.preventDefault()
          try {
            change(period(from, to.trim() || from))
            close()
          } catch (e) {
            warn((e as Error).message)
          }
        }}
      >
        <p>Enter a year, month or day, such as 1590, 1590-04 or 1590-04-01. For earlier years, use 443 BCE.</p>
        <label>
          Start date
          <input
            autoFocus
            required
            value={from}
            onChange={e => setFrom(e.target.value)}
            onFocus={e => e.target.select()}
          />
        </label>
        <label>
          End date <small>(optional)</small>
          <input placeholder="Same as start" value={to} onChange={e => setTo(e.target.value)} />
        </label>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <footer className="flex justify-between items-center">
          <button
            type="button"
            className="link"
            onClick={() => {
              change(period('1590'))
              close()
            }}
          >
            Reset to 1590
          </button>
          <button className="primary">Apply dates</button>
        </footer>
      </form>
    </Dialog>
  )
}

// Only bars go through Gum. Tick labels and inputs share the same frame in CSS.
const faces = new Fonts()
const fonts = { resolve: faces.resolve.bind(faces) }
const Bars = memo(function Bars({ counts, w, h }: { counts: number[]; w: number; h: number }) {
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
        fill="#b7a180"
      />
    </Gum>
  )
})

type Props = { catalogue: Catalogue; q: Query; update: (patch: Partial<Query>) => void }
type Edge = 'start' | 'end'
type Drag = {
  action: Edge | 'select' | 'move'
  origin: number
  x: number
  pointer: number
  initial: Period
  moved: boolean
}

function domain([first, last]: Span, p: Period): Span {
  return [Math.min(first, year(p.lo)), Math.max(last, year(p.hi))]
}

export function Timeline({ catalogue, q, update }: Props) {
  const { mode, period: p, search, mapped } = q
  const disabled = mode === 'undated'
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
  const visible = a <= end && b >= start
  const bins = useMemo(() => Array.from({ length: count }, (_, i) => bin(start + i)), [bin, start, count])
  const counts = useMemo(
    () => catalogue.histogram({ mode, search, mapped }, index, start, count),
    [catalogue, mode, search, mapped, index, start, count],
  )
  const [modal, open] = useState(false)
  const [play, toggle] = useState(false)
  const [hover, mark] = useState<number>()
  const [size, resize] = useState([0, 0])
  const track = useRef<HTMLDivElement>(null)
  const drag = useRef<Drag | null>(null)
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
  function choose(next: Period) {
    show(fit(next, domain(catalogue.extent, next), true))
    update({ period: next })
  }
  // The results panel can also reset the dates. Follow date changes only,
  // so panning away from the selection never snaps the viewport back.
  useLayoutEffect(() => {
    if (!visible) show(fit(p, extent, true))
  }, [p])
  function advance(delta: number) {
    try {
      const next = step(p, delta)
      if (year(next.hi) > catalogue.extent[1] && play) {
        toggle(false)
        return
      }
      const edge = index(delta > 0 ? next.hi : next.lo)
      if (!visible || edge < start || edge > end) show(scale.focus(next))
      update({ period: next })
    } catch {
      toggle(false)
    }
  }
  useEffect(() => {
    if (!play) return
    if (disabled || modal) {
      toggle(false)
      return
    }
    const timer = setTimeout(() => advance(1), 950)
    return () => clearTimeout(timer)
  }, [play, disabled, modal, p])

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
      if (disabled) return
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
  }, [disabled])

  const x = (i: number) => ((i - start) / count) * 100 + '%'
  function position(e: React.PointerEvent) {
    const rect = track.current!.getBoundingClientRect()
    const active = drag.current
    if (!active) {
      const edge = (e.target as HTMLElement).dataset.handle
      if (edge) return clamp(edge === 'start' ? a : b, start, end)
    }
    // Measure from the grab point so the range never jumps to the pointer.
    const i =
      active && active.action !== 'select'
        ? active.origin + Math.round(((e.clientX - active.x) / rect.width) * count)
        : start + Math.floor(((e.clientX - rect.left) / rect.width) * count)
    return clamp(
      i,
      active?.action === 'end' ? Math.max(start, a) : start,
      active?.action === 'start' ? Math.min(end, b) : end,
    )
  }
  function resizeRange(edge: Edge, at: number) {
    // Preserve the opposite endpoint exactly, including finer typed dates.
    return edge === 'start' ? period(bin(Math.min(b, at)).from, p.to) : period(p.from, bin(Math.max(a, at)).to)
  }
  function brush(at: number) {
    const { action, origin, initial } = drag.current!
    let next: Period
    if (action === 'move') next = scale.shift(initial, at - origin, start)
    else if (action === 'select') next = period(bin(Math.min(origin, at)).from, bin(Math.max(origin, at)).to)
    else next = at === origin ? initial : resizeRange(action, at)
    cancelAnimationFrame(pending.current)
    if (next.from === p.from && next.to === p.to) return
    pending.current = requestAnimationFrame(() => update({ period: next }))
  }
  function key(e: React.KeyboardEvent, edge: Edge) {
    const current = edge === 'start' ? a : b
    const page = Math.ceil(count / 10)
    const moves: Record<string, number> = {
      ArrowLeft: current - 1,
      ArrowDown: current - 1,
      ArrowRight: current + 1,
      ArrowUp: current + 1,
      Home: start,
      End: end,
      PageDown: current - page,
      PageUp: current + page,
    }
    if (!(e.key in moves)) return
    e.preventDefault()
    toggle(false)
    const next = resizeRange(edge, clamp(moves[e.key], min, max))
    const i = index(edge === 'start' ? next.lo : next.hi)
    if (i < start || i > end) show(windowAt(i < start ? i : i - count + 1))
    update({ period: next })
  }

  const label = spanLabel(p.lo, p.hi)
  const tipIndex = hover === undefined ? -1 : hover - start
  const tip = bins[tipIndex]
  return (
    <section className={'timeline' + (disabled ? ' disabled' : '')} aria-label="Voyage timeline">
      <div className="time-actions flex items-center">
        <button
          className="play"
          title={play ? 'Pause' : 'Play timeline'}
          aria-label={play ? 'Pause' : 'Play timeline'}
          disabled={disabled}
          onClick={() => toggle(!play)}
        >
          {play ? <Pause /> : <Play />}
        </button>
        {disabled ? (
          <button className="link" onClick={() => update({ mode: 'possible' })}>
            Return to dated voyages
          </button>
        ) : (
          <div className="stepper flex items-center">
            <button aria-label="Previous period" className="icon" onClick={() => advance(-1)}>
              <ChevronLeft />
            </button>
            <button
              className={'time-label' + (label.length > 14 ? ' long' : '')}
              onClick={() => open(true)}
              title="Choose dates"
            >
              {label}
              <CalendarDays size={17} />
            </button>
            <button aria-label="Next period" className="icon" onClick={() => advance(1)}>
              <ChevronRight />
            </button>
          </div>
        )}
        {!disabled && (
          <div className="time-tools ml-auto flex items-center" role="group" aria-label="Timeline view">
            <span className="instruction">Drag to select · Scroll to zoom</span>
            <button
              className="icon"
              aria-label="Pan timeline earlier"
              title="Earlier"
              disabled={start === min}
              onClick={() => pan(-1)}
            >
              <ChevronLeft />
            </button>
            <div className="time-zoom flex items-center">
              <button
                className="icon"
                aria-label="Zoom timeline out"
                title="Zoom out"
                disabled={level === 0}
                onClick={() => zoom(level - 1)}
              >
                <Minus />
              </button>
              <label className="range-select">
                <select aria-label="Timeline zoom" value={level} onChange={e => zoom(+e.target.value)}>
                  {levels.map(({ label }, i) => (
                    <option key={label} value={i}>
                      {label}
                    </option>
                  ))}
                </select>
                <ChevronDown size={14} />
              </label>
              <button
                className="icon"
                aria-label="Zoom timeline in"
                title="Zoom in"
                disabled={level === levels.length - 1}
                onClick={() => zoom(level + 1)}
              >
                <Plus />
              </button>
            </div>
            <button
              className="icon"
              aria-label="Pan timeline later"
              title="Later"
              disabled={end === max}
              onClick={() => pan(1)}
            >
              <ChevronRight />
            </button>
            <button
              className={'icon fit-time' + (!visible ? ' away' : '')}
              aria-label="Fit selection"
              title="Fit selection"
              onClick={() => show(fit(p, extent))}
            >
              <Scan />
            </button>
          </div>
        )}
      </div>

      <div
        className="track"
        ref={track}
        onPointerDown={e => {
          if (disabled || e.button !== 0 || !e.isPrimary) return
          toggle(false)
          const target = e.target as HTMLElement
          const edge = target.dataset.handle as Edge | undefined
          const action = edge ?? (target.classList.contains('band') ? 'move' : 'select')
          const origin = position(e)
          drag.current = { action, origin, x: e.clientX, pointer: e.pointerId, initial: p, moved: false }
          target.setPointerCapture(e.pointerId)
          mark(origin)
          if (action === 'select') brush(origin)
        }}
        onPointerMove={e => {
          if (disabled || !e.isPrimary) return
          const at = position(e)
          mark(at)
          const active = drag.current
          if (active?.pointer === e.pointerId) {
            active.moved ||= at !== active.origin || Math.abs(e.clientX - active.x) >= 3
            brush(at)
          }
        }}
        onPointerUp={e => {
          const active = drag.current
          if (active?.pointer !== e.pointerId || active.action !== 'move') return
          // Defer a plain click inside the range until it is clearly not a drag.
          if (!active.moved) update({ period: bin(active.origin) })
        }}
        onLostPointerCapture={e => {
          if (drag.current?.pointer === e.pointerId) drag.current = null
          mark(undefined)
        }}
        onPointerLeave={() => mark(undefined)}
      >
        {size[0] > 0 && <Bars counts={counts} w={size[0]} h={size[1]} />}
        {ticks.map(({ i, label, offset }) => (
          <span key={i} className="tick" style={{ left: x(start + i + 0.5) }}>
            <span style={{ left: offset }}>{label}</span>
          </span>
        ))}
        {!disabled && visible && (
          <>
            <div
              className="band"
              style={{ left: x(Math.max(a, start)), right: (100 * (end - Math.min(end, b))) / count + '%' }}
            />
            {(['start', 'end'] as const).map(edge => {
              const left = edge === 'start'
              const i = left ? a : b
              const clipped = i < start || i > end
              return (
                <div
                  key={edge}
                  role="slider"
                  data-handle={edge}
                  tabIndex={0}
                  className={'thumb' + (clipped ? ' clipped' : '')}
                  aria-label={left ? 'Start date' : 'End date'}
                  aria-valuenow={i}
                  aria-valuetext={left ? p.from : p.to}
                  aria-valuemin={left ? min : a}
                  aria-valuemax={left ? b : max}
                  style={{ left: x(clamp(i, start, end) + (left ? 0 : 1)) }}
                  onKeyDown={e => key(e, edge)}
                />
              )
            })}
          </>
        )}
        {tip && (
          <div className="year-tip" style={{ left: `clamp(90px,${x(start + tipIndex + 0.5)},100% - 90px)` }}>
            {spanLabel(tip.lo, tip.hi)} · {counts[tipIndex]} {counts[tipIndex] === 1 ? 'voyage' : 'voyages'}
          </div>
        )}
      </div>
      {modal && <Dates value={p} close={() => open(false)} change={choose} />}
    </section>
  )
}
