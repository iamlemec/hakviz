import { overlaps, year, type Period, type Span } from './dates'
import { includesPlace, Places, type Geography, type Place } from './geography'

type Bound = number | null
type Events = { arrival_min: Bound; arrival_max: Bound; departure_min: Bound; departure_max: Bound }
type Location = Events & Place & {
  call_no: number
}
type Point = Location & { place_type?: 'point'; break_before: boolean; approximate: boolean }
type Area = Location & { place_type: 'area' }
export type Visit = Point | Area
// Older published catalogues omit both fields.
type Affiliations = {
  nationality?: string | null
  service?: string | null
}
type IndexedVoyage = Affiliations & {
  voyage_id: string
  title: string
  ship_name: string | null
  record_scope: 'vessel' | 'fleet'
  start_min: Bound
  start_max: Bound
  end_min: Bound
  end_max: Bound
  first_key: Bound
  last_key: Bound
  time_basis: 'endpoints' | 'partial' | 'undated'
  date_conflict: boolean
  call_count: number
  route: Point[]
  areas?: Area[]
}
export type Voyage = IndexedVoyage & { visits: Visit[]; serviceCountries: string[] }
export type Call = Events & {
  label: string
  call_no: number
  name: string | null
  match_status: string
  from_previous: string | null
  arrival_text: string | null
  departure_text: string | null
  location_source: string | null
  place_type?: 'point' | 'area' | null
  area_notes?: string
}
export type Detail = Affiliations & {
  voyage_id: string
  purpose: string | null
  outcome: string | null
  start_text: string | null
  end_text: string | null
  references: string
  captain: string | null
  master: string | null
  notes: string | null
  inclusion_note: string | null
  calls: Call[]
}
type Index = {
  format: number
  build: { schema_version: number; built: string }
  voyages: IndexedVoyage[]
  pages: string[]
  pageSize: number
}
export type CountryFilter = { name: string; by: 'either' | 'nationality' | 'service' }
type Filters = { search: string; minMappedCalls: number; geo?: Geography; country?: CountryFilter }
export type Query = Filters & { period: Period; allDates?: boolean; id?: string }
export const normalize = (s: string) => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')

export function countryCounts(rows: Voyage[], by: CountryFilter['by']) {
  const counts = new Map<string, number>()
  for (const v of rows) {
    // A country can appear in both fields and more than once in a service sequence.
    const names = new Set(by === 'nationality' ? [] : v.serviceCountries)
    if (by !== 'service' && v.nationality) names.add(v.nationality)
    for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1)
  }
  return counts
}

export function shortName(v: Voyage) {
  const name = v.ship_name?.split(/[;\n]/)[0]
  const start = v.title.split(' — ')[0]
  return name && name.length < start.length && !start.toLowerCase().startsWith(name.toLowerCase())
    ? name
    : start
}

async function load<T>(file: string): Promise<T> {
  const response = await fetch(import.meta.env.BASE_URL + 'data/' + file)
  if (!response.ok) throw Error('Unable to load ' + file)
  return response.json()
}

export async function loadCatalogue() {
  const data = await load<Index>('index.json')
  if (data.format !== 1 || data.build.schema_version !== 2) throw Error('Unsupported catalogue version')
  return new Catalogue(data)
}

export class Catalogue {
  readonly index: Omit<Index, 'voyages'> & { voyages: Voyage[] }
  readonly extent: Span
  readonly places: Places
  readonly countries: string[]
  private positions = new Map<string, number>()
  private text: string[]
  private dated: number
  private pages = new Map<string, Promise<Record<string, Detail>>>()

  constructor(index: Index) {
    const rows = index.voyages.map(v => ({
      ...v,
      // Match each change of service while preserving the full reading for display.
      serviceCountries: v.service?.split('→').map(name => name.trim()).filter(Boolean) ?? [],
      visits: v.areas ? [...v.route, ...v.areas].sort((a, b) => a.call_no - b.call_no) : v.route,
    }))
    this.index = { ...index, voyages: rows }
    this.places = new Places(rows.flatMap(v => v.visits))
    this.countries = [...countryCounts(rows, 'either').keys()].sort((a, b) => a.localeCompare(b))
    const end = rows.findIndex(v => v.first_key === null)
    this.dated = end < 0 ? rows.length : end
    const last = rows.reduce((last, v) => Math.max(last, v.last_key ?? -Infinity), -Infinity)
    this.extent = this.dated ? [year(rows[0].first_key!), year(last)] : [1500, 1599]
    this.text = rows.map((v, i) => {
      this.positions.set(v.voyage_id, i)
      return normalize([v.voyage_id, v.title, v.ship_name, ...v.visits.map(c => c.name)].join(' '))
    })
  }

  async detail(id: string) {
    const file = this.index.pages[Math.floor(this.positions.get(id)! / this.index.pageSize)]
    let pending = this.pages.get(file)
    if (!pending) {
      pending = load<Record<string, Detail>>(file).catch(error => {
        this.pages.delete(file)
        throw error
      })
      this.pages.set(file, pending)
    }
    const row = (await pending)[id]
    if (!row) throw Error('Missing voyage details')
    return row
  }

  private match({ search, minMappedCalls, geo, country }: Filters) {
    const term = normalize(search.trim())
    return (v: Voyage, i: number) =>
      v.visits.length >= minMappedCalls &&
      (!country ||
        (country.by !== 'service' && v.nationality === country.name) ||
        (country.by !== 'nationality' && v.serviceCountries.includes(country.name))) &&
      (!term || this.text[i].includes(term)) &&
      (!geo || v.visits.some(point => includesPlace(geo, point)))
  }

  query({ period, allDates, ...filters }: Query) {
    const rows = this.index.voyages
    const matches = this.match(filters)
    let left = 0,
      end = allDates ? rows.length : this.dated
    while (!allDates && left < end) {
      const mid = Math.floor((left + end) / 2)
      if (rows[mid].first_key! > period.hi) end = mid
      else left = mid + 1
    }
    const results = []
    for (let i = 0; i < end; i++) {
      const v = rows[i]
      if (!allDates && !overlaps(v.first_key, v.last_key, period)) continue
      if (matches(v, i)) results.push(v)
    }
    return results.sort((a, b) => b.visits.length - a.visits.length)
  }

  // A voyage contributes once to each bin it overlaps, even across many years.
  histogram(
    filters: Filters,
    index: (key: number) => number,
    start: number,
    count: number,
  ) {
    const counts = Array<number>(count).fill(0)
    const matches = this.match(filters)
    for (let i = 0; i < this.dated; i++) {
      const v = this.index.voyages[i]
      if (!matches(v, i)) continue
      if (v.first_key === null || v.last_key === null || v.last_key < v.first_key) continue
      const a = Math.max(0, index(v.first_key) - start)
      const b = Math.min(count - 1, index(v.last_key) - start)
      if (b < a) continue
      counts[a]++
      if (b + 1 < count) counts[b + 1]--
    }
    for (let i = 1; i < counts.length; i++) counts[i] += counts[i - 1]
    return counts
  }
}
