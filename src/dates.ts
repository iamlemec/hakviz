export type Mode = 'possible' | 'between' | 'undated'
export type Period = { from: string; to: string; lo: number; hi: number }
export type Span = [number, number]
export const year = (key: number) => Math.floor(key / 10000)
export const era = (y: number) => (y < 1 ? 1 - y + ' BCE' : String(y))
export const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const lastDay = (y: number, m: number) =>
  [31, y % 4 === 0 ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1]

export function parts(k: number) {
  const y = year(k),
    md = k - y * 10000
  return { y, m: Math.floor(md / 100), d: md % 100 }
}

function parse(value: string, upper: boolean) {
  const match = /^(\d{1,4})(?:-(\d{1,2})(?:-(\d{1,2}))?)?\s*(BCE|CE)?$/i.exec(value.trim())
  if (!match || !+match[1]) throw Error('Enter a year, YYYY-MM or YYYY-MM-DD. Add BCE for ancient dates.')
  const y = match[4]?.toUpperCase() === 'BCE' ? 1 - +match[1] : +match[1]
  const m = match[2] ? +match[2] : upper ? 12 : 1
  const d = match[3] ? +match[3] : upper ? lastDay(y, m) : 1
  if (m < 1 || m > 12 || d < 1 || d > lastDay(y, m)) throw Error('Check the month and day.')
  return y * 10000 + m * 100 + d
}

export function period(from: string, to = from): Period {
  const lo = parse(from, false),
    hi = parse(to, true)
  if (lo > hi) throw Error('The end must be on or after the start.')
  return { from: from.trim(), to: to.trim(), lo, hi }
}

export function spanLabel(lo: number, hi: number) {
  const a = parts(lo),
    b = parts(hi)
  if (a.m === 1 && a.d === 1 && b.m === 12 && b.d === 31)
    return a.y === b.y ? era(a.y) : era(a.y) + ' – ' + era(b.y)
  const start = a.d + ' ' + months[a.m - 1],
    end = b.d + ' ' + months[b.m - 1]
  if (lo === hi) return start + ' ' + era(a.y)
  if (a.y !== b.y) return start + ' ' + era(a.y) + ' – ' + end + ' ' + era(b.y)
  if (a.m !== b.m) return start + ' – ' + end + ' ' + era(a.y)
  if (a.d === 1 && b.d === lastDay(b.y, b.m)) return months[b.m - 1] + ' ' + era(a.y)
  return a.d + '–' + end + ' ' + era(a.y)
}

// Contiguous calendar positions for stepping and equal-width timeline bins.
// Year zero is 1 BCE. The catalogue accepts Feb 29 every fourth year.
export type Unit = 'year' | 'month' | 'day'
const firstDay = (y: number) => Math.ceil(y * 365.25)

export function unitIndex(key: number, unit: Unit) {
  const { y, m, d } = parts(key)
  if (unit === 'year') return y
  if (unit === 'month') return y * 12 + m - 1
  let index = firstDay(y) + d - 1
  for (let i = 1; i < m; i++) index += lastDay(y, i)
  return index
}

function calendarDate(y: number, m: number, d?: number) {
  const pad = (n: number) => '-' + String(n).padStart(2, '0')
  return (y < 1 ? 1 - y : y) + pad(m) + (d ? pad(d) : '') + (y < 1 ? ' BCE' : '')
}

export function unitDate(index: number, unit: Unit) {
  if (unit === 'year') return era(index)
  const y = Math.floor(index / (unit === 'month' ? 12 : 365.25))
  if (unit === 'month') return calendarDate(y, index - y * 12 + 1)
  let d = index - firstDay(y) + 1
  let m = 1
  while (d > lastDay(y, m)) {
    d -= lastDay(y, m)
    m++
  }
  return calendarDate(y, m, d)
}

// Playback uses the finer endpoint. Dragging uses the visible calendar unit.
export function step(p: Period, delta: number, by?: Unit): Period {
  if (!delta) return p
  const precision = Math.max(p.from.split('-').length, p.to.split('-').length)
  const unit = by ?? (['year', 'month', 'day'] as const)[precision - 1]
  function move(key: number, text: string) {
    const index = unitIndex(key, unit) + delta
    // Retain finer dates when dragging on a coarser scale.
    const fields = text.split('-').length
    if (unit === 'day' || fields <= (unit === 'month' ? 2 : 1)) return unitDate(index, unit)
    const { m, d } = parts(key)
    const y = unit === 'year' ? index : Math.floor(index / 12)
    const month = unit === 'year' ? m : index - y * 12 + 1
    return calendarDate(y, month, fields === 3 ? Math.min(d, lastDay(y, month)) : undefined)
  }
  return period(move(p.lo, p.from), move(p.hi, p.to))
}

export function overlaps(a: number | null, b: number | null, p: Period) {
  return a !== null && b !== null && a <= b && a <= p.hi && b >= p.lo
}
