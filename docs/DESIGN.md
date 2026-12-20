# Hakviz voyage map

Build a static React app with a GPU-accelerated gum-jsx map. Prepare a small
search index from Hakluyt at build time, load it once and run every date query
in the browser. Fetch the full catalogue entry and citations when someone
selects a voyage.

**Which voyages could have been underway on 1 June 1590?** The current
extract gives 12 possible matches. Eleven have mapped calls. Three have dates
that bracket the day even under the narrowest reading of their endpoints.
None has a mapped arrival or departure dated to that day.

Draw the known itinerary of each matching voyage on the map. Highlight
arrival and departure dates that overlap the selection in the call list.
Leave the ship's position between calls unknown.

## The first screen

Open on **1590** with a world map, a timeline below it and a results list
beside it. Default **Minimum mapped calls** to **2**. Count each mapped
visit in the itinerary, including returns to the same place. Use the same
minimum for the map, list and timeline. Store other values in the `mapped`
URL parameter. Count each `voyage_id` once, including each fleet. A name
can recur on different voyages and most records have no ship name.

1. Click a year, then Shift-click another or Shift-drag to set a range.
   Enter a year, month or day, or two inclusive bounds. Keep the map view steady while changing
   dates. Offer a reset to 1590.
2. List the ship name when available, title, vessel or fleet, evidence span
   and mapped calls out of total calls. Flag partial or conflicting dates.
   Include unmapped voyages when the minimum is zero. Distinguish
   an empty result from matches without coordinates.
3. Focus a row to highlight its itinerary. Select a row, route, call marker
   or port name to open the voyage. For a shared port, offer all matching
   voyages and their visits. Highlight all matching routes when the picker
   opens. Hovering or focusing a row highlights only that voyage until the
   pointer or focus leaves the list.
   Keep the selection while it still matches. Offer **Fit voyage** explicitly.
4. Show the original call dates, ordered calls, missing locations, reasons
   for breaks, purpose, outcome and notes. **Sources** opens the voyage
   citation with a collapsible list of location sources grouped by reference.
   Hover over a map badge or its itinerary entry to invert the colors of the
   whole badge. Keyboard focus on the entry does the same. Selecting a mapped
   call centers it. On narrow screens put the list and details in
   a sheet below the map. All actions must work by keyboard and touch.

For example, selecting **Hopewell** (8390) on 1 April 1590 highlights the
reported arrival at “Santa Cruz road off Barbary” (Agadir roadstead). On
1 June the same voyage still matches, with no highlighted call. Its 17 calls
include 12 points and two visits to Plymouth.

## Date rules

Use Hakluyt's [reported dates](../../hakluyt/docs/EXTRACTION.md#read-the-map).
All windows are closed intervals. For day `d` query `[d, d]`. Expand an
incomplete lower bound to the first day and an upper bound to the last day
of its month or year. Reject reversed bounds and invalid dates inline.

Include voyages whose reported span `[first_key, last_key]` overlaps the
selected window. Keep partial dates and flag conflicting dates. Voyages
without a usable span cannot match a date selection.

Use the same predicate for a mapped call's arrival and departure, separately.
Highlight the call once if either overlaps the window within a matching
voyage. Say which event matched and display its range. An intervening day
alone does not establish a visit. Keep conflicting readings visible in the
detail even when Hakluyt excluded them from the voyage span.

```ts
function overlaps(a: number | null, b: number | null, lo: number, hi: number) {
  return a !== null && b !== null && a <= b && a <= hi && b >= lo
}
```

The outer span can come from a single call or cover gaps between competing
readings. Voyage 8363 has departure readings in 1492 and 1592. It matches
1590 even though `date_conflict` is false. Even a voyage
bracketed by both endpoints may have spent the day in port.

Compare signed integers `year * 10000 + month * 100 + day`. Convert a BCE
year `n` to `1 - n` and recover the year with `Math.floor(key / 10000)`.
Display 1 BCE followed by 1 CE. Preserve reported calendar labels, allowing
29 February where either Julian or Gregorian rules permit it. Use calendar
components for stepping. Never subtract date keys for duration or pass them
through a browser date picker or local time zone.

## Build the browser data

Use `bun run data` to invoke `scripts/export.py` with the Python DuckDB
installation already used by Hakluyt. Default to `../hakluyt/.venv/bin/python`
and `../hakluyt/build/hakluyt/`, with overrides for other checkouts. Read the
finished build in place. Keep generated files in ignored `public/data/`.

| Input | Use |
| --- | --- |
| `build.json` | Require schema version 2. Carry the build date, run and coverage into the index. |
| `voyages.parquet` | One row per voyage, including the ordered `route`. Sort by `first_key NULLS LAST, voyage_id`. |
| `voyages.duckdb` (read-only) | Supply the original calls, place names, area centers, event bounds, geographic sources and voyage notes. |

Parquet omits call numbers. For each voyage, pair route entries by position
with `points` sorted by `call_no`. Check lengths, coordinates and precision.
In the source, `break_before` must be true exactly when no `legs` row ends
at that call. Repeated coordinates make a coordinate join unsafe.

After this check, set `break_before` in the browser index for the first
mapped call and whenever any link since the previous mapped call has a gap
or uncertain order. Draw these links with dashes in the displayed call
order. Keep the source leg counts unchanged.

Read all `calls` with a left join to `places` by `place_id`. Attach events to
points by `(voyage_id, call_no)`. Preserve the entire call list for details,
including empty lists. Verify IDs, shared voyage fields and coverage totals
across the inputs. Fail on mismatch. Keep nulls and export BIGINT IDs as
decimal strings.

### Files served

- `index.json` contains `{format: 1, build, pageSize: 128, pages, voyages}`.
  Each voyage carries `voyage_id`, `title`, `ship_name`, `record_scope`,
  `first_key`, `last_key`, `time_basis`, `date_conflict`, start and end
  `_min` and `_max`, `call_count` and `route`. Each point carries `lon`,
  `lat`, `approximate`, `break_before`, `call_no`, place `name` and arrival
  and departure `_min` and `_max`. The optional `areas` list carries centered
  calls with `place_type: "area"`, coordinates, number, name and event bounds.
  Merge both lists by call number for search, counts, markers, lines and fitting.
  Only `route` supplies the source build’s mapped call counts.
- `pages` lists content-hashed detail filenames. For original zero-based row
  `i`, fetch `pages[Math.floor(i / pageSize)]` and look up the voyage by ID.
  Each page holds full voyage rows with all calls in order, including
  unmatched labels, match status, link flags, date text and place evidence.
  Never use the position in a filtered result to find a page.

Measured in memory on the 16 December 2026 build (`hakluyt1`), compact JSON
for this index was **1.53 MiB raw, 172 KiB gzipped**. The 26 detail pages
had a median of **39 KiB gzipped** and a maximum of **58 KiB**. The source
Parquet file alone is 537 KiB. Preparing the index once saves the browser
from loading a SQL engine, decoding Parquet or parsing long notes at startup.

Serve JSON with HTTP compression. Revalidate the index and cache hashed pages
as immutable. Publish pages before the index. Load the index and land in
parallel, resolve paths under Vite's base URL and cache page requests by URL.
Ignore late responses for a previous selection. A failed page gets a retry
in the detail pane while the map remains usable. Report an incompatible
index or failed load separately from zero matches.

## Query and render

Use Bun for dependencies, scripts and tests. Build with Vite, strict
TypeScript, React and the [Tailwind Vite plugin](https://tailwindcss.com/docs/installation/using-vite).
`bun run dev` and `bun run build` prepare the data before starting Vite or
building the static site. Type-check the production build. Only `dist/`
needs to be served.

Use `@gum-jsx/core` for layout, `@gum-jsx/maps` for geography,
`@gum-jsx/gpu` for drawing the map and `@gum-jsx/react` for the timeline
and SVG fallback. Follow [Gum Studio's linked packages](../../gum/package.json)
and use the [Gum workspace](../../gum-jsx/) with `create_picker` and
`with_hit`. Resolve one copy of core and React in Vite.
Hakviz calls Gum's public APIs for all visualization work. The maps package
uses [D3 internally for projection](../../gum-jsx/gum-jsx-maps/package.json).

### Browser index

In `src/catalogue.ts`, keep the sorted array intact, map ID to row number
and save the first undated offset. For a dated query, binary-search the dated
prefix for the first `first_key > hi`, scan earlier rows and discard those
with `last_key < lo`. Apply the search and mapped call minimum and inspect points
only for survivors. Return row numbers and matching call numbers. Cost is
`O(log n + k + p)` for `k` candidate rows and `p` retained points. Even the
widest dated search here visits only 1,864 rows and 4,093 mapped calls.

Start the timeline at 1500–1599, where 1,653 voyages overlap. Derive the
full extent from the data (590 BCE–1879 CE in this build). Keep the visible
window separate from the selected dates. Zoom around the pointer or selection.
Clicking the timeline or tabbing to it gives it keyboard focus. Left and
right pan by half a window. Up or plus zooms in, and down or minus zooms
out. Shift with left or right adjusts the range one bar at a time. Only changing
dates or filters changes the results.

`src/timeScale.ts` divides the window into decades, five-year groups,
years, months or days. Use the calendar in `src/dates.ts` to convert date
keys to consecutive indices and back. In `Catalogue.histogram`, apply the
search and mapped call minimum. Add one at each voyage's first visible
bar and subtract one after its last. A running sum counts each overlapping
voyage once per bar, even when a bar spans multiple years.

In React, keep the window, view and selected ID together. Derive the list,
counts and map from one query result. Keep globe rotation and zoom local to the map.
Update at most once per animation frame while brushing and write committed
state to the URL, for example `?from=1590-04-01&to=1590-04-01&voyage=8390`.
Render the first 50 rows with **Show more**. Keep map results independent of
list pagination.

Render counts with `GUM.BarPlot` inside `<Gum>`. Give nonzero bars a minimum
visible height. Use dark rust for selected bars and a lighter rust on hover.
Match the translucent bands to the bars and show the exact count on hover.
Click a bar to select its interval. Shift-click to extend from the original
bar, or Shift-drag from any bar to start a new range. Include both endpoints
in either direction. Dragging the shaded range moves both dates by the same
number of visible calendar units. Stop at the window edge without shrinking the range.
Drag outside the shaded range to pan the bars and ticks without changing
the selected dates.

### Gum map layers

Use Gum’s `create_geo_projection` with the same dimensions, rotation
and `fit_to: 'sphere'` for every layer. Keep the full projection for
locating calls and fitting voyages. Stream the geography through a copy
with `clipExtent` set to the padded viewport in map coordinates. Build
immutable Gum fragments with `draw_path`, `Points`, `Text` and `Box`.

Use a single orthographic globe with an initial isometric view facing
45° W and about 35.26° N. Keep north up. Horizontal drags change longitude
at the same rate anywhere on the globe. Vertical drags change latitude and stop at
the poles. Apply the same rotation and 90° clipping to the land, grid,
calls, labels and legs. Keep the globe centered and stop zooming out at
the full disc. On wheel zoom, rotate the globe to keep the place under
the pointer fixed until it reaches a pole or the horizon. Zoom around
the center for pinch gestures, keyboard controls and scrolling outside the disc.
**Fit voyage** turns toward the calls. A route around the world can extend
beyond the visible hemisphere. Selecting a call brings it to the center.

1. **Geography.** Draw the ocean and longitude/latitude grid first. Use
   the merged land and shared country borders from the same [Natural Earth
   topology](https://github.com/topojson/world-atlas). Draw land over the
   grid and stroke the `interior_borders` mesh once.
   Divide stroke widths by the camera scale so lines stay thin at every zoom.
   Use `countries-110m.json` and a 10° grid for overview maps. At 14.5 CSS
   pixels per degree measured at the center of the globe, switch to
   `countries-50m.json` and a 5° grid. Dragging, scrolling and releasing
   the pointer all use the same scale rule. Give the equator and prime
   meridian a slightly darker, wider stroke at both grid spacings.
   Modern countries provide geographic context. Place names on wide
   stretches of land where call markers and port names leave room.

   In [terrain.ts](../src/terrain.ts), index islands and short runs of
   continental coastlines and borders on the unit sphere. Skip distant
   islands as whole rings to preserve winding. Retain the endpoints of
   offscreen runs so a polygon can still enclose the viewport. Clip the
   result 16 pixels beyond the globe’s viewport to hide closing edges.

2. **Voyages.** Stream each mapped call and each nonzero link without a break
   through Gum’s fitted projection in `[lon, lat]` order. Keep separate
   subpaths at the horizon so hits never cross an invisible section.
   Cache each voyage’s projected legs until the globe rotates. Draw shared
   legs once, including return trips over the same link.
   Keep every matching voyage available in the picker.
   Clip segments to the viewport with a 16-pixel margin before
   drawing and hit testing. Preserve dash spacing across hidden sections.
   Add calls with `Points` grouped by style, including isolated visits.

Credit [GeoNames](https://www.geonames.org/) ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/))
for adapted locations and keep each `location_source` available.

- Use the same dashed line between successive mapped calls in itinerary
  order, including area centers and links across gaps.
- Use hollow circles for approximate points and rounded squares for area
  centers. Leave areas without centers in the itinerary with a note.
  Avoid moving ship markers or inferred tracks.
- Draw thin, translucent gray routes and gray calls. Hovering a route, port
  or list entry highlights matching voyages in rust with thicker strokes.
  When a highlight is visible, fade other routes, calls and port names.
  Keep label positions and list title weights steady on hover.
  Give keyboard focus the same effect. Keep the selected voyage highlighted
  with numbered calls except while previewing another voyage in the picker.
- Group coincident points for display, retaining every voyage ID and call
  number. Keep a text equivalent in the list. Support the arrow keys for
  rotation and the plus and minus keys for zoom.
- Consider every visible port at every zoom, including the full globe.
  Give the priority ports in [mapLabels.ts](../src/mapLabels.ts) first choice of space.
  Draw names over route lines. Keep a 4 CSS pixel gap between each name's
  measured bounds and its dot or visible number badge at every zoom.
  Measure diagonals to the nearest corner. Let dots grow into the gap
  on hover so the name stays still.
- Choose the first of eight Gum anchors that clears the globe edge,
  viewport, markers and other names. Try the previous side first when
  zoom or numbered calls change. During rotation, keep the side fixed
  and hide a name if its position becomes crowded.

### GPU rendering and input

Use [Gum's CanvasKit backend](../../gum-jsx/gum-jsx-gpu/README.md) over
WebGL2. Pin `canvaskit-wasm@0.42.0` and import the standard
`canvaskit-wasm/bin/canvaskit.wasm?url` through Vite. Serve it locally as
`application/wasm`. The binary alone is 2.81 MiB gzipped. Load it asynchronously
and show the same fragments with `<GumFragment>` until the first GPU draw.

- Stack a land canvas and a transparent voyage canvas. Call
  `await create_gpu_renderer(canvas, { wasm_url })` once per canvas. Both
  share Wasm initialization. Each draw clears its canvas, so a date change
  redraws only the voyage layer.
- Compose cached fragments with `make_fragment` and `place_fragment`.
  Use `renderer.render(fragment)` for changed layers. Keep projection and
  date filtering on the CPU. Batch gestures into one update per animation
  frame. Apply the same rotation and zoom to both layers and labels.
- The GPU backend skips live text. Use Gum's default path mode for place
  names, halos and numbered calls on the voyage layer. Load fixed weights
  of EB Garamond and Inter with the catalogue, including extended Latin
  for port names. Cache each laid-out label by name and style. Use Gum's
  measured bounds, including overhanging ink, for placement and picking.
- React handles pointer capture, wheel and pinch on the map container.
  Query `create_picker` on the annotated voyage fragment for all overlaps.
  Use the full number badge for hover and keep its tooltip clear of the numbers.
  Prefer exact port label bounds, then the nearest calls within 10 pixels
  (17 on touch), then routes within 60% of that radius. Gum tests each
  voyage’s drawn paths, including dash gaps. Keep route matches in catalogue
  order when highlights change. Keep the tooltip and voyage picker in the DOM.
  Describe visible places on the map region for assistive technology.
- On resize, update layout and call `renderer.resize(size, devicePixelRatio)`
  before drawing. Call `dispose()` on unmount or failure, including for
  renderers that finish loading late. If Wasm or WebGL2 fails or the context
  is lost, keep SVG interactive. Retry with fresh canvases and the current
  selection.

## Checks before release

Compare the exported index and browser results with direct DuckDB queries.
Set **Minimum mapped calls** to zero to check totals that include unmapped voyages.
These are reference counts for this build, never constants in the app.

| Selection | Voyages | Mapped voyages | Mapped calls | Calls with a matching event |
| --- | ---: | ---: | ---: | ---: |
| 1590 | 57 | 47 | 104 | 11 |
| 1 April 1590 | 12 | 11 | 36 | 1 |
| 1 June 1590 | 12 | 11 | 36 | 0 |
| 1585–1599 | 786 | 605 | 1,745 | 245 |
| All dated | 1,864 | 1,443 | 4,093 | 560 |

1. Check inclusive edges, nulls, 443 BCE (two matches, both mapped) and
   partial dates. Check that undated records stay out of timeline counts.
2. Check the lines from call 6 to 8 on voyage 40 and from 2 to 7 on
   Hopewell (8390). On Hart (18), check consistent dashes through calls 2–7.
   Verify the dashed line from 2 to 4 on 8359, the three
   connected points of 8930, repeated visits on 67 and the Pacific
   crossing on 8364. On 10313, check that a dashed line connects the two areas.
3. Try a keyboard-only search, a shared link, a phone layout and a failed
   detail fetch. Scrub dates with the network disabled after loading.
4. Compare the GPU and SVG views after rotation, zoom and resize. Force context
   loss and verify the selection, labels, hit targets and keyboard controls
   survive. Check `renderer.info.renderer` for the actual WebGL driver.
5. Measure cold Wasm startup separately from query, layout and drawing.
   Target under 50 ms from input to visible marks at the 95th percentile on
   a midrange phone. GPU submission returns before the frame is displayed.
