import { useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  ArrowLeft,
  BookOpen,
  Check,
  ChevronRight,
  Crosshair,
  Link2,
  MapPin,
  Maximize,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react'
import {
  Catalogue,
  loadCatalogue,
  type Detail,
  type Query,
  type Voyage,
  type Visit,
  span,
  shortName,
} from './catalogue'
import { overlaps, period, spanLabel } from './dates'
import { AtlasMap } from './Map'
import { Timeline, Dialog } from './Timeline'
import './style.css'

const defaults: Query = { period: period('1590'), mode: 'possible', search: '', mapped: false }
function readQuery(): Query {
  const params = new URLSearchParams(location.search)
  const mode = params.get('view')
  const from = params.get('from') ?? '1590'
  try {
    return {
      period: period(from, params.get('to') ?? from),
      mode: mode === 'between' || mode === 'undated' ? mode : 'possible',
      mapped: params.get('mapped') === '1',
      search: params.get('q') ?? '',
      id: params.get('voyage') ?? undefined,
    }
  } catch {
    return defaults
  }
}
function writeQuery(q: Query) {
  const params = new URLSearchParams({ from: q.period.from, to: q.period.to })
  if (q.mode !== 'possible') params.set('view', q.mode)
  if (q.id) params.set('voyage', q.id)
  if (q.search) params.set('q', q.search)
  if (q.mapped) params.set('mapped', '1')
  history.replaceState(null, '', '?' + params)
}

function Header({ catalogue }: { catalogue: Catalogue }) {
  const [about, setAbout] = useState(false)
  const [shared, setShared] = useState(false)
  async function copy() {
    try {
      await navigator.clipboard.writeText(location.href)
      setShared(true)
      setTimeout(() => setShared(false), 2000)
    } catch {
      window.prompt('Copy this link', location.href)
    }
  }
  return (
    <header className="mast flex items-center">
      <img src={import.meta.env.BASE_URL + 'ship.svg'} alt="" />
      <h1>Hakluyt</h1>
      <span className="wordmark">Voyage Atlas</span>
      <nav className="flex ml-auto items-center">
        <button onClick={() => setAbout(true)} aria-label="About the atlas">
          <BookOpen />
          <span>About</span>
        </button>
        <button onClick={copy} aria-label="Copy link">
          {shared ? <Check /> : <Link2 />}
          <span>{shared ? 'Copied' : 'Copy link'}</span>
        </button>
      </nav>
      {about && (
        <Dialog title="About the atlas" close={() => setAbout(false)}>
          <p>
            Explore {catalogue.index.voyages.length.toLocaleString('en-US')} voyages documented in Richard
            Hakluyt’s <em>Principal Navigations</em>. One record may describe a single vessel or a fleet.
          </p>
          <h3>Reading the map</h3>
          <p>
            Lines show the order of documented calls. Gaps mark missing locations or uncertain links. Circles
            mark approximate places. A second ring marks an arrival or departure in the selected period. A
            dashed ring means the date spans multiple days.
          </p>
          <p>
            A voyage can match on partial dates or between competing readings. Choose “Between endpoints” in
            Filters for a narrower search. Even then the ship may have been in port.
          </p>
          <h3>Sources</h3>
          <p>
            Choose Sources on a voyage for citations. Catalogue built {catalogue.index.build.built}. Geography
            adapted from <a href="https://www.geonames.org/">GeoNames</a> (
            <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>). Coastlines, country borders
            and names use modern geography from <a href="https://www.naturalearthdata.com/">Natural Earth</a>{' '}
            for orientation.
          </p>
        </Dialog>
      )}
    </header>
  )
}

type Update = (patch: Partial<Query>) => void
function Filters({ q, update, close }: { q: Query; update: Update; close: () => void }) {
  const [mode, setMode] = useState(q.mode)
  const [mapped, setMapped] = useState(q.mapped)
  return (
    <Dialog title="Filter voyages" close={close}>
      <fieldset>
        <legend>Date evidence</legend>
        {(
          [
            ['possible', 'Possible voyages', 'Any overlap with the reported dates, including partial dates.'],
            [
              'between',
              'Between endpoints',
              'Overlap with the latest start to earliest end, excluding conflicts.',
            ],
            ['undated', 'Undated', 'Only records without a usable date span.'],
          ] as const
        ).map(([key, title, desc]) => (
          <label key={key} className="option">
            <input type="radio" name="mode" checked={mode === key} onChange={() => setMode(key)} />
            <span>
              {title}
              <small>{desc}</small>
            </span>
          </label>
        ))}
      </fieldset>
      <label className="option">
        <input type="checkbox" checked={mapped} onChange={() => setMapped(!mapped)} />
        Only voyages with mapped calls
      </label>
      <footer className="flex justify-between items-center">
        <button
          className="link"
          onClick={() => {
            update({ mode: 'possible', mapped: false })
            close()
          }}
        >
          Clear filters
        </button>
        <button
          className="primary"
          onClick={() => {
            update({ mode, mapped })
            close()
          }}
        >
          Apply filters
        </button>
      </footer>
    </Dialog>
  )
}

function when(v: Voyage) {
  return v.first_key === null || v.last_key === null ? 'Undated' : spanLabel(v.first_key, v.last_key)
}

function List({
  rows,
  q,
  update,
  focus,
  highlight,
}: {
  rows: Voyage[]
  q: Query
  update: Update
  focus: ReadonlySet<Voyage>
  highlight: (voyages?: Voyage[]) => void
}) {
  const [filters, open] = useState(false)
  const [limit, show] = useState(50)
  const list = useRef<HTMLDivElement>(null)
  const mapped = rows.filter(v => v.route.length).length
  useEffect(() => {
    show(50)
    list.current?.scrollTo(0, 0)
  }, [rows])
  return (
    <>
      <div className="panel-head">
        <div className="flex items-center gap-3">
          <h2>Voyages</h2>
          <span className="count" aria-live="polite">
            {rows.length.toLocaleString('en-US')}
          </span>
          <button className="filter ml-auto" onClick={() => open(true)}>
            <SlidersHorizontal size={15} /> Filters
          </button>
        </div>
        <p>
          {mapped.toLocaleString('en-US')} mapped <b>·</b> {(rows.length - mapped).toLocaleString('en-US')}{' '}
          without points
        </p>
        <div className="search flex items-center gap-2">
          <Search size={17} />
          <input
            type="text"
            aria-label="Search voyages"
            value={q.search}
            onChange={e => update({ search: e.target.value })}
            placeholder="Search ships, voyages or places"
          />
          {q.search && (
            <button aria-label="Clear search" onClick={() => update({ search: '' })}>
              <X size={16} />
            </button>
          )}
        </div>
        {(q.mapped || q.mode !== 'possible') && (
          <div className="filters flex gap-2">
            {q.mode !== 'possible' && (
              <button onClick={() => update({ mode: 'possible' })}>
                {q.mode === 'between' ? 'Between endpoints' : 'Undated'} <X size={12} />
              </button>
            )}
            {q.mapped && (
              <button onClick={() => update({ mapped: false })}>
                Mapped only <X size={12} />
              </button>
            )}
          </div>
        )}
      </div>
      <div className="scroll" ref={list}>
        {!rows.length && (
          <div className="empty">
            No matching voyages.
            <button className="link" onClick={() => update(defaults)}>
              Reset search and dates
            </button>
          </div>
        )}
        {rows.length > 0 && !mapped && <p className="empty">These voyages have no mapped calls.</p>}
        <ol>
          {rows.slice(0, limit).map(v => {
            const name = shortName(v)
            return (
              <li key={v.voyage_id}>
                <button
                  className={'entry' + (focus.has(v) ? ' active' : '')}
                  onClick={() => update({ id: v.voyage_id })}
                  onPointerEnter={e => {
                    if (e.pointerType !== 'touch') highlight([v])
                  }}
                  onPointerLeave={() => highlight()}
                  onFocus={() => highlight([v])}
                  onBlur={() => highlight()}
                >
                  <span className="grow min-w-0">
                    <strong>{name}</strong>
                    {v.title.startsWith(name + ' — ') && (
                      <span className="description">
                        {v.title.slice(name.length + 3).replace(/, \d{4}(–\d{4})?$/, '')}
                      </span>
                    )}
                    <span className="meta">
                      {when(v)}
                      {v.date_conflict ? ' · Conflict' : v.time_basis === 'partial' ? ' · Partial' : ''}
                    </span>
                    <span className="meta">
                      {v.record_scope === 'fleet' ? 'Fleet' : 'Vessel'} <b>·</b>{' '}
                      {v.call_count
                        ? v.route.length +
                          ' of ' +
                          v.call_count +
                          (v.call_count === 1 ? ' call' : ' calls') +
                          ' mapped'
                        : 'No recorded calls'}
                    </span>
                  </span>
                  <ChevronRight size={17} className="shrink-0" />
                </button>
              </li>
            )
          })}
        </ol>
        {limit < rows.length && (
          <button className="more link" onClick={() => show(limit + 50)}>
            Show more voyages
          </button>
        )}
      </div>
      {filters && <Filters {...{ q, update }} close={() => open(false)} />}
    </>
  )
}

function VoyageSources({ title, record, close }: { title: string; record: Detail; close: () => void }) {
  const places = new Map<string, Set<string>>()
  for (const call of record.calls) {
    if (!call.location_source) continue
    for (const source of call.location_source.split(' | ')) {
      const names = places.get(source) ?? new Set<string>()
      names.add(call.name || call.label)
      places.set(source, names)
    }
  }
  return (
    <Dialog title="Voyage sources" close={close}>
      <div className="sources">
        <h3>{title}</h3>
        <p>{record.references}</p>
        {places.size > 0 && (
          <details>
            <summary>Location sources ({places.size})</summary>
            <ul>
              {Array.from(places, ([source, names]) => (
                <li key={source}>
                  <span>{[...names].join(' · ')}</span>
                  {/^https?:\/\/\S+$/i.test(source) ? (
                    <a href={source} target="_blank" rel="noopener noreferrer">
                      {source}
                    </a>
                  ) : (
                    source
                  )}
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </Dialog>
  )
}

function RecordPanel({
  catalogue,
  v,
  q,
  update,
  locate,
}: {
  catalogue: Catalogue
  v: Voyage
  q: Query
  update: Update
  locate: (point?: Visit) => void
}) {
  const [record, set] = useState<Detail>()
  const [sources, showSources] = useState(false)
  const [failed, fail] = useState(false)
  const [attempt, retry] = useState(0)
  const back = useRef<HTMLButtonElement>(null)
  const bounds = span(v, q.mode)
  const p = q.mode === 'undated' ? null : q.period
  useEffect(() => {
    if (new URLSearchParams(location.search).get('voyage') !== v.voyage_id)
      back.current?.focus({ preventScroll: true })
    if (window.matchMedia('(max-width:840px)').matches && window.scrollY > 120) {
      back.current?.closest('aside')?.scrollIntoView()
    }
    let ignore = false
    catalogue
      .detail(v.voyage_id)
      .then(value => {
        if (!ignore) set(value)
      })
      .catch(() => {
        if (!ignore) fail(true)
      })
    return () => {
      ignore = true
    }
  }, [catalogue, v, attempt])
  return (
    <>
      <div className="record-nav flex items-center justify-between">
        <button ref={back} className="link" onClick={() => update({ id: undefined })}>
          <ArrowLeft size={16} /> Voyages
        </button>
        {!!v.route.length && (
          <button className="link" onClick={() => locate()}>
            <Maximize size={15} /> Fit voyage
          </button>
        )}
        <button className="link" disabled={!record} aria-haspopup="dialog" onClick={() => showSources(true)}>
          <BookOpen size={15} /> Sources
        </button>
      </div>
      {sources && record && <VoyageSources title={v.title} record={record} close={() => showSources(false)} />}
      <article className="scroll detail">
        <small>
          {v.record_scope} &nbsp; № {v.voyage_id}
        </small>
        <h2>{v.title}</h2>
        {v.ship_name && v.ship_name !== shortName(v) && <p>{v.ship_name}</p>}
        <div className="dates">
          {when(v)}
          {v.time_basis === 'partial' ? ' · Partial dates' : ''}
        </div>
        {v.date_conflict && <p className="error">The source dates conflict.</p>}
        {failed && (
          <p>
            Couldn’t load this record.{' '}
            <button
              className="link"
              onClick={() => {
                fail(false)
                retry(attempt + 1)
              }}
            >
              Retry
            </button>
          </p>
        )}
        {!record && !failed && <p>Loading the account…</p>}
        {record && (
          <>
            <details>
              <summary>Why this match?</summary>
              <p>
                {bounds
                  ? (q.mode === 'between' ? 'Between reported endpoints' : 'Outer span of dated evidence') +
                    ' · ' +
                    spanLabel(...bounds)
                  : 'No usable date span.'}
              </p>
              {record.start_text && <p>Departure — {record.start_text}</p>}
              {record.end_text && <p>End — {record.end_text}</p>}
              <p>
                Dates can include calls and gaps between competing readings. See the original wording and notes
                below.
              </p>
            </details>
            <h3>
              Itinerary{' '}
              <span>
                {v.route.length} of {v.call_count} mapped
              </span>
            </h3>
            {!record.calls.length && <p>No calls recorded.</p>}
            <ol className="calls">
              {record.calls.map(c => {
                const point = v.route.find(pt => pt.call_no === c.call_no)
                return (
                  <li key={c.call_no}>
                    <button
                      disabled={!point}
                      onClick={() => locate(point)}
                      title={point ? 'Locate call' : undefined}
                    >
                      <span>{c.call_no}</span>
                      {c.label}
                      {point && <Crosshair size={15} />}
                    </button>
                    <div>
                      {point && (
                        <small>
                          <MapPin size={11} /> {point.name}
                          {point.approximate ? ' · approximate' : ''}
                        </small>
                      )}
                      {!point && <small>{c.name ? c.name + ' · no coordinates' : c.match_status}</small>}
                      {c.from_previous && c.from_previous !== 'ordered' && (
                        <small>{c.from_previous === 'gap' ? 'Gap in route' : 'Uncertain order'}</small>
                      )}
                      {(['arrival', 'departure'] as const).map(kind => {
                        const text = c[`${kind}_text`]
                        const lo = c[`${kind}_min`],
                          hi = c[`${kind}_max`]
                        return (
                          text && (
                            <p key={kind} className={p && overlaps(lo, hi, p) ? 'matched' : ''}>
                              {kind === 'arrival' ? 'Arrival' : 'Departure'} — {text}
                              {lo !== null && hi !== null && lo !== hi && <small>{spanLabel(lo, hi)}</small>}
                            </p>
                          )
                        )
                      })}
                    </div>
                  </li>
                )
              })}
            </ol>
            {(
              [
                ['captain', 'Captain'],
                ['master', 'Master'],
                ['purpose', 'Purpose'],
                ['outcome', 'Outcome'],
                ['inclusion_note', 'Inclusion'],
                ['notes', 'Notes'],
              ] as const
            ).map(
              ([key, title]) =>
                record[key] && (
                  <section key={key}>
                    <h3>{title}</h3>
                    <p>{record[key]}</p>
                  </section>
                ),
            )}
          </>
        )}
      </article>
    </>
  )
}

function Atlas({ catalogue }: { catalogue: Catalogue }) {
  const [q, setQ] = useState(readQuery)
  const [hover, setHover] = useState(() => new Set<Voyage>())
  const [locate, go] = useState<{ voyage: Voyage; point?: Visit }>()
  const { id, period, search, mode, mapped } = q
  const rows = useMemo(
    () => catalogue.query({ period, mode, search, mapped }),
    [catalogue, period, mode, search, mapped],
  )
  const selected = rows.find(v => v.voyage_id === id)
  const focus = useMemo(() => (selected ? new Set([...hover, selected]) : hover), [hover, selected])
  function highlight(voyages: Voyage[] = []) {
    // Moving along the same route only needs to reposition the tooltip.
    setHover(prev =>
      prev.size === voyages.length && voyages.every(v => prev.has(v)) ? prev : new Set(voyages),
    )
  }
  const update: Update = patch => {
    highlight()
    if ('id' in patch) go(undefined)
    setQ(prev => ({ ...prev, ...patch }))
  }
  useEffect(() => {
    if (q.id && !selected) setQ(prev => ({ ...prev, id: undefined }))
    else writeQuery(q)
  }, [q, selected])
  return (
    <>
      <Header catalogue={catalogue} />
      <main>
        <AtlasMap
          rows={rows}
          period={mode === 'undated' ? null : period}
          focus={focus}
          highlight={highlight}
          selected={selected}
          locate={selected && selected === locate?.voyage ? locate : undefined}
          select={id => update({ id })}
        />
        <Timeline {...{ q, catalogue, update }} />
        <aside aria-label="Voyage catalogue">
          {selected ? (
            <RecordPanel
              key={selected.voyage_id}
              {...{ catalogue, q, update }}
              v={selected}
              locate={point => go({ voyage: selected, point })}
            />
          ) : (
            <List {...{ q, rows, update, focus, highlight }} />
          )}
        </aside>
      </main>
    </>
  )
}

const root = createRoot(document.getElementById('root')!)
function start() {
  root.render(<div className="status">Opening the atlas…</div>)
  loadCatalogue()
    .then(catalogue => root.render(<Atlas catalogue={catalogue} />))
    .catch((err: Error) =>
      root.render(
        <div className="status" role="alert">
          Couldn’t open the atlas. {err.message}
          <button className="link" onClick={start}>
            Retry
          </button>
        </div>,
      ),
    )
}
start()
