# Hakviz

A static atlas of voyages in Hakluyt’s *Principal Navigations*. The
[design](docs/DESIGN.md) covers date evidence, map conventions and data formats.

## Run locally

Use Bun with sibling checkouts of `hakluyt` and `gum-jsx`. The latter needs
the core, maps, math, react and gpu submodules (developed against workspace
`8af4231`). The exporter uses the [Hakluyt build](../hakluyt/docs/EXTRACTION.md#offline-build)
and its existing Python environment with DuckDB.

```sh
bun install --frozen-lockfile
bun run dev
```

Open the local URL printed by Vite. Click a bar to select it or drag from
outside the shaded range to select new dates. Drag the shaded range to move
both dates together. Drag either red handle to resize the range, or focus it
and use the arrow keys. Click the date beside the play button for exact entry.

Scroll over the bars or use **−** and **+** to zoom. The scale menu ranges
from **All years** to **14 days**. Pan with the arrows beside the zoom
controls. **Fit selection** brings both handles back into view.
Hover over a bar to see how many voyages overlap that interval.

Choose a projection in the upper right of the map. **Isometric** opens on a
single globe facing the North Atlantic. Drag left or right to change longitude
and up or down to change latitude. North stays up. The arrow keys work too.
On flat maps the same controls pan. Scroll over a place on the map to zoom
toward it. The **−** and **+** buttons zoom around the center. **View world**
zooms out and **Reset map** restores the opening view. **Fit voyage** turns
the globe toward the route. Select an itinerary call to bring it to the center.

## Data and production

`bun run data` reads `../hakluyt/build/hakluyt/` and writes generated files
to `public/data/`. Set `HAKLUYT_BUILD` and `HAKLUYT_PYTHON` to override
the input directory and Python executable. Both dev and build refresh the data.

```sh
bun run build
bun run preview
```

Serve `dist/` over HTTP with compression and `application/wasm` for CanvasKit.
Revalidate `data/index.json`. Content-hashed files can be cached long term.
Gum renders the map with WebGL2 where available and SVG otherwise.
