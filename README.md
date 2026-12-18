# Hakviz

A static atlas of voyages in Hakluyt’s *Principal Navigations*. The
[design](docs/DESIGN.md) covers date evidence, map conventions and data formats.

## Run locally

Use Bun with sibling checkouts of `hakluyt` and `gum-jsx`. The latter needs
the core, maps, math, react and gpu submodules with Gum’s `create_picker`
and `with_hit` APIs. The exporter uses the [Hakluyt build](../hakluyt/docs/EXTRACTION.md#offline-build)
and its existing Python environment with DuckDB.

```sh
bun install --frozen-lockfile
bun run dev
```

Open the local URL printed by Vite. Click a bar to select it. Drag outside
the shaded range to pan the timeline. Drag the shaded range to move
both dates together. Drag either red handle to resize the range, or focus it
and use the arrow keys. Click the date beside the play button for exact entry.

Click the timeline or tab to it. Use **←** and **→** to pan, **↑** or **+**
to zoom in, and **↓** or **−** to zoom out. Scroll over a bar to zoom
around that interval. Hover over it to see how many voyages overlap it.

The isometric globe opens facing the North Atlantic. Drag left or right to
change longitude and up or down to change latitude. North stays up. Scroll
over a place to zoom toward it or pinch to zoom. With the map focused, use
the arrow keys to rotate and **−** or **+** to zoom. **Fit voyage** turns the
globe toward the route. Select an itinerary call to bring it to the center.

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
