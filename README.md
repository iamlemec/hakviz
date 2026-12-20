# Hakviz

[A static atlas](https://doughanley.com/hakviz/) of voyages in Hakluyt’s *Principal Navigations*. The
[design](docs/DESIGN.md) covers date evidence, map conventions and data formats.

## Run locally

Use Bun, Node and Python 3. Clone the [Gum workspace](https://github.com/CompendiumLabs/gum-jsx-meta)
as `../gum-jsx` and check out the revision pinned in the
[Pages workflow](.github/workflows/pages.yml). Initialize only the packages
Hakviz needs. From a fresh Hakviz checkout, run

```sh
git -C ../gum-jsx submodule update --init gum-jsx-core gum-jsx-gpu gum-jsx-maps gum-jsx-math gum-jsx-react
bun install --frozen-lockfile
bun run fetch-data
bunx vite
```

`fetch-data` uses curl to download the pinned catalogue and checks its SHA-256
before extracting it into `public/data/`. With a local Hakluyt build, use
`bun run dev` instead of the last two commands to refresh the data from DuckDB.

## Explore the atlas

Open the local URL printed by Vite. Click a bar to select it, then
**Shift-click** another to select both and everything between them.
**Shift-drag** in either direction to draw a new range. Drag the shaded
range to move both dates together or drag outside it to pan. Click or tap
the date beside the play button for exact entry.

Click the timeline or tab to it. Use **Shift+←** and **Shift+→** to adjust
the range, **←** and **→** to pan, **↑** or **+** to zoom in, and **↓** or
**−** to zoom out. Scroll over a bar to zoom around that interval.
Hover over it to see how many voyages overlap it.

The atlas shows voyages with at least **2 mapped calls** by default.
In **Filters**, set **Minimum mapped calls** to **1** to include voyages
with a single mapped visit or **0** to include unmapped voyages too.
Return visits count separately. Circles mark points. Rounded squares mark
the approximate centers of broad areas. Both count toward the filter.
Dashed lines connect all mapped calls in itinerary order.

The isometric globe opens facing the North Atlantic. Drag left or right to
change longitude and up or down to change latitude. North stays up. Scroll
over a place to zoom toward it or pinch to zoom. With the map focused, use
the arrow keys to rotate and **−** or **+** to zoom. **Fit voyage** turns the
globe toward the route. Hover over a numbered bubble or its itinerary
entry to invert the bubble’s colors. Keyboard focus does the same.
Select a mapped call in the itinerary to center the map.

## Publish the atlas

Push to `master` to deploy to [GitHub Pages](https://doughanley.com/hakviz/).
[Actions](https://github.com/iamlemec/hakviz/actions/workflows/pages.yml)
checks out the pinned Gum workspace and its five submodule commits, fetches
the catalogue, type-checks the app and publishes `dist/`. To update Gum, change
the workspace `ref` in the workflow once all five commits are public.

To preview the deployed build locally after installing dependencies, run

```sh
bun run fetch-data
bun run build:site
bun run preview
```

When serving `dist/` yourself, enable compression and serve CanvasKit as
`application/wasm`. Revalidate `data/index.json` and cache hashed files long
term. Gum renders the map with WebGL2 where available and SVG otherwise.

### Publish new data

Refresh the [Hakluyt build](https://github.com/iamlemec/hakluyt/blob/master/docs/EXTRACTION.md#offline-build)
first. The exporter reads `../hakluyt/build/hakluyt/` using
`../hakluyt/.venv/bin/python` with DuckDB. Set `HAKLUYT_BUILD` and
`HAKLUYT_PYTHON` to override those paths. Use `bun run data` for a local
export or `bun run build` to export and build together.

Authenticate the GitHub CLI for this repository and run these commands on `master`.

```sh
bun run publish-data
git push
```

The first command refreshes the export, uploads only the index and its
referenced detail pages as `data.zip` on a [GitHub Release](https://github.com/iamlemec/hakviz/releases),
and commits only [data-version.txt](data-version.txt). The file pins the
release tag and archive checksum. An unchanged export skips publication.
Keep older releases available. To roll back, restore the pin from a previous
commit, commit that change and push.
