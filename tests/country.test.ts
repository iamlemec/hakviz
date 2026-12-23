import { expect, test } from 'bun:test'
import { Catalogue, countryCounts, type CountryFilter } from '../src/catalogue'
import { period, year } from '../src/dates'

const port = { name: 'Lisbon', lat: 38.7, lon: -9.1 }
const voyage = {
  voyage_id: '1', title: 'Dispatch', ship_name: null, record_scope: 'vessel' as const,
  first_key: 15900101, last_key: 15911231, time_basis: 'partial' as const, date_conflict: false,
  start_min: null, start_max: null, end_min: null, end_max: null,
  call_count: 1, route: [{
    ...port, call_no: 1, approximate: true, break_before: true,
    arrival_min: null, arrival_max: null, departure_min: null, departure_max: null,
  }],
}
const index = { format: 1, build: { schema_version: 2, built: '' }, pages: [], pageSize: 128 }
const catalogue = new Catalogue({
  ...index,
  voyages: [
    { ...voyage, nationality: 'Spain', service: 'Spain → England → Spain' },
    { ...voyage, voyage_id: '2', nationality: 'England', service: 'Spain', route: [] },
    { ...voyage, voyage_id: '3', nationality: null, service: 'Man and the Isles' },
    { ...voyage, voyage_id: '4', nationality: 'Man', service: null },
    { ...voyage, voyage_id: '5', nationality: null, service: 'England → Dutch Republic',
      first_key: null, last_key: null, time_basis: 'undated' },
  ],
})
const query = { period: period('1590'), search: '', minMappedCalls: 0 }
function ids(name: string, by: CountryFilter['by']) {
  return catalogue.query({ ...query, country: { name, by } }).map(v => v.voyage_id)
}

test('the full country list includes every affiliation, even for undated voyages', () => {
  expect(catalogue.countries).toEqual(['Dutch Republic', 'England', 'Man', 'Man and the Isles', 'Spain'])
  expect(ids('Man', 'either')).toEqual(['4'])
  expect(ids('Man', 'service')).toEqual([])
})

test('country counts match the results for each mode and omit countries with no voyages', () => {
  for (const filters of [query, { ...query, minMappedCalls: 1 }, { ...query, allDates: true },
    { ...query, geo: port, search: 'Lisbon' }, { ...query, minMappedCalls: 2 }]) {
    for (const by of ['either', 'nationality', 'service'] as const) {
      const counts = countryCounts(catalogue.query(filters), by)
      for (const name of catalogue.countries) {
        const results = catalogue.query({ ...filters, country: { name, by } })
        expect(counts.get(name)).toBe(results.length || undefined)
      }
    }
  }
})

test('nationality and each service match independently and a voyage counts once', () => {
  expect(ids('England', 'nationality')).toEqual(['2'])
  expect(ids('England', 'service')).toEqual(['1'])
  expect(ids('England', 'either')).toEqual(['1', '2'])
  expect(ids('Spain', 'either')).toEqual(['1', '2'])
  const country = { name: 'Spain', by: 'service' } as const
  expect(catalogue.histogram({ ...query, country }, year, 1589, 4)).toEqual([0, 2, 2, 0])
})

test('country combines with dates, mapped calls, geography and search in results and timeline', () => {
  const country = { name: 'England', by: 'service' } as const
  const all = { ...query, country, allDates: true, geo: port, minMappedCalls: 1 }
  expect(catalogue.query(all).map(v => v.voyage_id)).toEqual(['1', '5'])
  expect(catalogue.histogram(all, year, 1590, 2)).toEqual([1, 1])
  for (const filter of [{ search: 'other' }, { minMappedCalls: 2 }, { geo: { ...port, name: 'Porto' } }]) {
    expect(catalogue.query({ ...all, ...filter })).toEqual([])
    expect(catalogue.histogram({ ...all, ...filter }, year, 1590, 2)).toEqual([0, 0])
  }
})

test('catalogues without affiliation fields still return unfiltered voyages', () => {
  const legacy = new Catalogue({ ...index, voyages: [voyage] })
  expect(legacy.countries).toEqual([])
  expect(legacy.query(query)).toHaveLength(1)
})
