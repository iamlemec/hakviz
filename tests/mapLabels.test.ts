import { expect, test } from 'bun:test'
import { callBadgeLabel } from '../src/mapLabels'

const visits = (...numbers: number[]) => numbers.map(call_no => ({ call_no }))

test('badge ranges follow the itinerary even when nearby markers are grouped out of order', () => {
  const route = visits(6, 7, 8, 9)
  expect(callBadgeLabel([6], route)).toBe('6')
  expect(callBadgeLabel([6, 8, 7], route)).toBe('6-8')
})

test('unmapped calls do not split a range, but mapped visits elsewhere do', () => {
  const route = visits(1, 6, 8, 9, 10, 12, 17)
  expect(callBadgeLabel([6, 8], route)).toBe('6-8')
  expect(callBadgeLabel([1, 17], route)).toBe('1·17')
  expect(callBadgeLabel([6, 10, 8, 12, 17], route)).toBe('6-8·10-17')
})
