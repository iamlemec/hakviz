import { useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  ArrowLeft,
  BookOpen,
  Check,
  ChevronRight,
  Link2,
  MapPin,
  Maximize,
  Minus,
  Plus,
  Search,
  SlidersHorizontal,
  Square,
  X,
} from 'lucide-react'
import {
  Catalogue,
  loadCatalogue,
  type Detail,
  type Query,
  type Voyage,
  type Visit,
  shortName,
} from './catalogue'
import { overlaps, period, spanLabel } from './dates'
import { AtlasMap } from './Map'
import { loadMapFonts } from './mapLabels'
import { Timeline, Dialog } from './Timeline'
import './style.css'

const defaults: Query = { period: period('1590'), search: '', minMappedCalls: 2 }
function readQuery(): Query {
  const params = new URLSearchParams(location.search)
  const from = params.get('from') ?? '1590'
  const mapped = params.get('mapped') ?? ''
  const minimum = Number(mapped)
  try {
    return {
      period: period(from, params.get('to') ?? from),
      minMappedCalls: /^\d+$/.test(mapped) && Number.isSafeInteger(minimum) ? minimum : defaults.minMappedCalls,
      search: params.get('q') ?? '',
      id: params.get('voyage') ?? undefined,
    }
  } catch {
    return defaults
  }
}
function writeQuery(q: Query) {
  const params = new URLSearchParams({ from: q.period.from, to: q.period.to })
  if (q.id) params.set('voyage', q.id)
  if (q.search) params.set('q', q.search)
  if (q.minMappedCalls !== defaults.minMappedCalls) params.set('mapped', String(q.minMappedCalls))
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
            Dashed lines connect mapped calls in itinerary order. They can span gaps or uncertain
            passages. Circles mark points. Squares mark approximate area centers.
            The itinerary highlights arrival and departure dates that overlap the selected period.
          </p>
          <p>
            The atlas starts with voyages that have at least two mapped calls. Lower the minimum in
            Filters to include voyages with fewer mapped calls. A voyage can match on partial dates or
            between competing readings, even when the ship was in port.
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
  const minimum = useRef<HTMLInputElement>(null)
  return (
    <Dialog title="Filter voyages" close={close}>
      <form
        onSubmit={e => {
          e.preventDefault()
          update({ minMappedCalls: minimum.current!.valueAsNumber })
          close()
        }}
      >
        <div className="minimum flex flex-wrap items-center justify-between gap-2">
          <label htmlFor="mapped-calls">Minimum mapped calls</label>
          <div className="call-stepper flex items-center">
            <button
              type="button"
              className="icon"
              aria-label="Decrease minimum mapped calls"
              onClick={() => minimum.current!.stepDown()}
            >
              <Minus />
            </button>
            <input
              ref={minimum}
              id="mapped-calls"
              type="number"
              inputMode="numeric"
              required
              min={0}
              max={Number.MAX_SAFE_INTEGER}
              step={1}
              defaultValue={q.minMappedCalls}
              aria-describedby="mapped-help"
            />
            <button
              type="button"
              className="icon"
              aria-label="Increase minimum mapped calls"
              onClick={() => minimum.current!.stepUp()}
            >
              <Plus />
            </button>
          </div>
        </div>
        <p id="mapped-help">
          Mapped points, areas and return visits count. Set to 0 to include unmapped voyages.
        </p>
        <footer className="flex justify-between items-center">
          <button
            type="button"
            className="link"
            onClick={() => {
              update({ minMappedCalls: 0 })
              close()
            }}
          >
            Clear filters
          </button>
          <button type="submit" className="primary">
            Apply filters
          </button>
        </footer>
      </form>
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
  const mapped = rows.filter(v => v.visits.length).length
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
          unmapped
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
        {q.minMappedCalls > 0 && (
          <div className="filters">
            <button onClick={() => update({ minMappedCalls: 0 })}>
              {q.minMappedCalls}+ mapped calls <X size={12} />
            </button>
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
                        ? v.visits.length +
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

function textLines(text: string) {
  return text.split(/\r\n?|\n/).map((line, i) => (
    <span className="text-line" key={i}>
      {line || <br />}
    </span>
  ))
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
        <p>{textLines(record.references)}</p>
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
  previewCall,
}: {
  catalogue: Catalogue
  v: Voyage
  q: Query
  update: Update
  locate: (point?: Visit) => void
  previewCall: (callNo?: number) => void
}) {
  const [record, set] = useState<Detail>()
  const [sources, showSources] = useState(false)
  const [failed, fail] = useState(false)
  const [attempt, retry] = useState(0)
  const back = useRef<HTMLButtonElement>(null)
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
        {!!v.visits.length && (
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
        <h2>{v.title}</h2>
        <p className="craft">
          <small>{v.record_scope}</small> {v.ship_name}
        </p>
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
            <h3>
              Itinerary{' '}
              <span>
                {v.visits.length} of {v.call_count} mapped
              </span>
            </h3>
            {!record.calls.length && <p>No calls recorded.</p>}
            <ol className="calls">
              {record.calls.map((c, i, calls) => {
                const point = v.visits.find(pt => pt.call_no === c.call_no)
                const area = c.place_type === 'area'
                const previous = calls[i - 1]
                return (
                  <li
                    key={c.call_no}
                    onPointerEnter={e => {
                      if (e.pointerType !== 'touch') previewCall(point?.call_no)
                    }}
                    onPointerLeave={() => previewCall()}
                  >
                    {previous && c.from_previous === 'uncertain' && (
                      <small className="route-note">
                        Order of calls {previous.call_no} and {c.call_no} uncertain
                      </small>
                    )}
                    <button
                      disabled={!point}
                      onFocus={() => previewCall(c.call_no)}
                      onBlur={() => previewCall()}
                      onClick={() => locate(point)}
                      title={point ? (area ? 'Show approximate area center' : 'Locate call') : undefined}
                    >
                      <span>{c.call_no}</span>
                      {c.label}
                    </button>
                    <div>
                      {area ? (
                        <small title={c.area_notes}>
                          <Square size={11} /> {c.name} · {point ? 'area' : 'area, location uncertain'}
                        </small>
                      ) : point ? (
                        <small>
                          <MapPin size={11} /> {point.name}
                        </small>
                      ) : (
                        <small>{c.name ? c.name + ' · no coordinates' : c.match_status}</small>
                      )}
                      {(['arrival', 'departure'] as const).map(kind => {
                        const text = c[`${kind}_text`]
                        const lo = c[`${kind}_min`],
                          hi = c[`${kind}_max`]
                        return (
                          text && (
                            <p key={kind} className={overlaps(lo, hi, q.period) ? 'matched' : ''}>
                              {textLines(`${kind === 'arrival' ? 'Arrival' : 'Departure'} — ${text}`)}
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
                    <p>{textLines(record[key])}</p>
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
  const [hoveredCall, previewCall] = useState<number>()
  const [locate, go] = useState<{ voyage: Voyage; point?: Visit }>()
  const { id, period, search, minMappedCalls } = q
  const rows = useMemo(
    () => catalogue.query({ period, search, minMappedCalls }),
    [catalogue, period, search, minMappedCalls],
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
    if ('id' in patch) {
      go(undefined)
      previewCall(undefined)
    }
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
          focus={focus}
          highlight={highlight}
          selected={selected}
          hoveredCall={hoveredCall}
          locate={selected && selected === locate?.voyage ? locate : undefined}
          select={id => update({ id })}
        />
        <Timeline {...{ q, catalogue, update }} />
        <aside aria-label="Voyage catalogue">
          {selected ? (
            <RecordPanel
              key={selected.voyage_id}
              {...{ catalogue, q, update, previewCall }}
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
  Promise.all([loadCatalogue(), loadMapFonts()])
    .then(([catalogue]) => root.render(<Atlas catalogue={catalogue} />))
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
