import {
  era,
  months,
  parts,
  period,
  step,
  unitDate,
  unitIndex,
  year,
  type Period,
  type Span,
  type Unit,
} from './dates'

// Each level specifies the number of bars, and the calendar units in one bar.
export const levels: { label: string; count: number; unit: Unit; group?: number }[] = [
  { label: 'All years', count: Infinity, unit: 'year', group: 10 },
  { label: '500 years', count: 100, unit: 'year', group: 5 },
  { label: '100 years', count: 100, unit: 'year' },
  { label: '50 years', count: 50, unit: 'year' },
  { label: '20 years', count: 20, unit: 'year' },
  { label: '10 years', count: 120, unit: 'month' },
  { label: '5 years', count: 60, unit: 'month' },
  { label: '2 years', count: 24, unit: 'month' },
  { label: '1 year', count: 12, unit: 'month' },
  { label: '90 days', count: 90, unit: 'day' },
  { label: '30 days', count: 30, unit: 'day' },
  { label: '14 days', count: 14, unit: 'day' },
]

export function clamp(n: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, n))
}

export function timeScale(level: number, extent: Span) {
  const { unit, group = 1, count: limit } = levels[level]
  const first = unitIndex(extent[0] * 10000 + 101, unit)
  const last = unitIndex(extent[1] * 10000 + 1231, unit)
  const min = Math.floor(first / group)
  const max = Math.floor(last / group)
  const count = Math.min(limit, max - min + 1)

  const index = (key: number) => Math.floor(unitIndex(key, unit) / group)
  const bin = (i: number) =>
    period(unitDate(Math.max(first, i * group), unit), unitDate(Math.min(last, (i + 1) * group - 1), unit))
  const windowAt = (start: number) => ({ level, start: clamp(Math.round(start), min, max - count + 1) })
  const focus = (p: Pick<Period, 'lo' | 'hi'>, fraction = 0.5) =>
    windowAt((index(p.lo) + index(p.hi) + 1) / 2 - fraction * count)
  function shift(p: Period, bars: number, start: number) {
    const lo = unitIndex(p.lo, unit)
    const hi = unitIndex(p.hi, unit)
    const left = start * group
    const right = (start + count) * group - 1
    // Limit the whole move, never the endpoints independently. An endpoint
    // already outside the window can move as far as the catalogue boundary.
    const lower = (lo < left ? first : Math.max(first, left)) - lo
    const upper = (hi > right ? last : Math.min(last, right)) - hi
    // Only move whole bars, including at a partial first or last decade.
    const offset = clamp(bars, Math.ceil(lower / group), Math.floor(upper / group))
    return step(p, offset * group, unit)
  }
  return { unit, group, count, min, max, index, bin, windowAt, focus, shift }
}

export function fit(p: Period, extent: Span, initial = false) {
  const century = Math.floor(year(p.lo) / 100) * 100
  if (initial && year(p.hi) < century + 100 && !p.from.includes('-') && !p.to.includes('-')) {
    return timeScale(2, extent).windowAt(century)
  }
  // Leave space on either side to grab both handles.
  for (let i = levels.length - 1; i > 0; i--) {
    const scale = timeScale(i, extent)
    if (scale.index(p.hi) - scale.index(p.lo) + 1 <= 0.8 * scale.count) return scale.focus(p)
  }
  return timeScale(0, extent).windowAt(-Infinity)
}

export function axisTicks(bins: Period[], unit: Unit, group: number, width: number) {
  const room = Math.max(2, Math.floor(width / (unit === 'year' ? 66 : 90)))
  const steps =
    unit === 'month'
      ? [1, 2, 3, 6, 12, 24, 36, 60]
      : [1, 2, 5, 10, 15, 20, 30, 50, 100, 250, 500, 1000, 2500, 5000]
  const step = steps.find(n => n * room >= bins.length * group) ?? 10000
  const ticks = []
  for (let i = 0; i < bins.length; i++) {
    const { y, m, d } = parts(bins[i].lo)
    const mark = unit === 'year' ? Math.floor(y / group) * group : unit === 'month' ? y * 12 + m - 1 : i
    if (mark % step) continue
    const month = months[m - 1]
    const label =
      unit === 'year' || (unit === 'month' && step >= 12)
        ? era(y)
        : unit === 'month'
          ? month + ' ' + era(y)
          : d + ' ' + month + ' ' + era(y)
    // Keep long date labels inside the panel while ticks stay on their bars.
    const x = ((i + 0.5) * width) / bins.length
    const inset = Math.max(0, label.length * 3.5 - 14)
    ticks.push({ i, label, offset: clamp(x, inset, width - inset) - x })
  }
  return ticks
}
