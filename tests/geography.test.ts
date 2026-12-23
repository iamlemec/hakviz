import { expect, test } from 'bun:test'
import { Catalogue } from '../src/catalogue'
import { period, year } from '../src/dates'
import { includesPlace, readCircle } from '../src/geography'
import { groupCallBadges } from '../src/mapLabels'
import { createChart, foreground, screen } from '../src/mapScene'

const port = { name: 'Port', lon: 179, lat: 0 }
const island = { name: 'Island', lon: -179, lat: 0 }
const circle = { lon: 180, lat: 0, radius: 120 }
const events = { arrival_min: null, arrival_max: null, departure_min: null, departure_max: null }
function point(place: typeof port, call_no: number) {
  return { ...events, ...place, call_no, approximate: true, break_before: call_no === 1 }
}

const voyage = {
  voyage_id: '1', title: 'Return', ship_name: null, record_scope: 'vessel' as const,
  first_key: 15900101, last_key: 15911231, time_basis: 'partial' as const, date_conflict: false,
  start_min: null, start_max: null, end_min: null, end_max: null,
  call_count: 3, route: [point(port, 1), point(island, 2), point(port, 3)],
}
const catalogue = new Catalogue({
  format: 1, build: { schema_version: 2, built: '' }, pages: [], pageSize: 128,
  voyages: [
    voyage,
    // Crosses the circle, but neither call is inside.
    { ...voyage, voyage_id: '2', title: 'Crossing', call_count: 2,
      route: [point({ ...port, lon: 170 }, 1), point({ ...island, lon: -170 }, 2)] },
    { ...voyage, voyage_id: '3', title: 'Undated', first_key: null, last_key: null,
      time_basis: 'undated', call_count: 1, route: [],
      areas: [{ ...island, ...events, place_type: 'area', call_no: 1 }] },
  ],
})
const query = { geo: circle, search: '', minMappedCalls: 1, period: period('1590') }

test('place labels distinguish namesakes, even when a text search would find both', () => {
  const { places } = catalogue
  expect(places.byLabel.get(places.label(port))).toMatchObject(port)
  expect(places.byLabel.has('Port')).toBe(false)
  expect(catalogue.query({ ...query, geo: port }).map(v => v.voyage_id)).toEqual(['1'])
  expect(includesPlace(port, { ...port, name: 'Another port' })).toBe(false)
})

test('a circle spans the date line and counts voyages once, using calls only', () => {
  expect(includesPlace(circle, island)).toBe(true)
  expect(includesPlace(circle, port)).toBe(true)
  expect(catalogue.query(query).map(v => v.voyage_id)).toEqual(['1'])
  expect(catalogue.histogram(query, year, 1589, 4)).toEqual([0, 1, 1, 0])
  expect(catalogue.histogram({ ...query, search: 'crossing' }, year, 1590, 2)).toEqual([0, 0])
})

test('a badge averages projected calls, counting both visits to a repeated port', () => {
  const selected = catalogue.index.voyages[0]
  const chart = createChart([160, -25])
  const size = { width: 900, height: 900 }
  function groups(scale: number) {
    const offset = 450 * (1 - scale)
    const camera = { x: offset, y: offset, scale }
    const { dots } = foreground(chart, size, camera, [selected], new Set([selected]))
    return groupCallBadges(dots, selected)
  }
  const badges = groups(1)
  expect(badges).toHaveLength(1)
  const a = chart.project(port.lon, port.lat)!
  const b = chart.project(island.lon, island.lat)!
  for (const axis of [0, 1]) {
    expect(badges[0].at[axis]).toBeCloseTo((2 * a[axis] + b[axis]) / 3)
  }
  const zoomed = groups(2)
  expect(zoomed).toHaveLength(2)
  for (const badge of zoomed) expect(badge.at).toEqual(badge.markers[0].at)
})

test('all dates includes undated area centers, respecting text and mapped call filters', () => {
  const all = { ...query, allDates: true }
  expect(catalogue.query(all).map(v => v.voyage_id)).toEqual(['1', '3'])
  expect(catalogue.query({ ...all, minMappedCalls: 2 })).toHaveLength(1)
  expect(catalogue.query({ ...all, search: 'undated' }).map(v => v.voyage_id)).toEqual(['3'])
  expect(catalogue.histogram(all, year, 1590, 2)).toEqual([1, 1])
})

test('circle links reject malformed or out-of-bounds values', () => {
  expect(readCircle('180,0,120')).toEqual(circle)
  for (const value of [null, '12,34', '12,,5', '0,0,-1', '181,0,10', '0,91,10', '0,0,Infinity'])
    expect(readCircle(value)).toBeUndefined()
})

test('a rotated and zoomed globe inverts pointer coordinates and constrains the edge', () => {
  const chart = createChart([178, -23])
  const camera = { x: -350, y: -280, scale: 1.9 }
  const xy = screen(chart.project(port.lon, port.lat)!, camera)
  const point = chart.unproject(xy, camera)!
  expect(point.lon).toBeCloseTo(port.lon)
  expect(point.lat).toBeCloseTo(port.lat)
  expect(chart.unproject([2000, 2000], camera)).toBeUndefined()
  expect(chart.unproject([2000, 2000], camera, true)?.lon).toBeFinite()
})
