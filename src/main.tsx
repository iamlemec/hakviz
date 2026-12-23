import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  ArrowLeft,
  BookOpen,
  CalendarDays,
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
  countryCounts,
  loadCatalogue,
  type CountryFilter,
  type Detail,
  type Query,
  type Voyage,
  type Visit,
  shortName,
} from './catalogue'
import { overlaps, period, spanLabel } from './dates'
import { includesPlace, radiusLabel, readCircle, type Places } from './geography'
import { AtlasMap } from './Map'
import { loadMapFonts } from './mapLabels'
import { Timeline } from './Timeline'
import './style.css'

const defaults: Query = {
  period: period('1590'), allDates: false, search: '', minMappedCalls: 2, geo: undefined, country: undefined,
}
const countryModes = { either: 'Either', nationality: 'Nationality', service: 'Service' }
const clearedFilters = { allDates: true, minMappedCalls: 0, geo: undefined, country: undefined }
const allVoyages = { ...clearedFilters, search: '' }
function readCountry(params: URLSearchParams, countries: string[]): CountryFilter | undefined {
  const name = params.get('country')
  const by = params.get('by')
  if (name && countries.includes(name))
    return { name, by: by === 'nationality' || by === 'service' ? by : 'either' }
}
function readQuery({ places, countries }: Catalogue): Query {
  const params = new URLSearchParams(location.search)
  const from = params.get('from') ?? '1590'
  const mapped = params.get('mapped') ?? ''
  const minimum = Number(mapped)
  try {
    return {
      period: period(from, params.get('to') ?? from),
      allDates: params.get('dates') === 'all',
      geo: places.byLabel.get(params.get('place') ?? '') ?? readCircle(params.get('circle')),
      country: readCountry(params, countries),
      minMappedCalls: /^\d+$/.test(mapped) && Number.isSafeInteger(minimum) ? minimum : defaults.minMappedCalls,
      search: params.get('q') ?? '',
      id: params.get('voyage') ?? undefined,
    }
  } catch {
    return defaults
  }
}
function writeQuery(q: Query, places: Places) {
  const params = new URLSearchParams({ from: q.period.from, to: q.period.to })
  if (q.allDates) params.set('dates', 'all')
  if (q.geo) {
    if ('name' in q.geo) params.set('place', places.label(q.geo))
    else params.set('circle', [q.geo.lon, q.geo.lat, q.geo.radius].join(','))
  }
  if (q.country) {
    params.set('country', q.country.name)
    if (q.country.by !== 'either') params.set('by', q.country.by)
  }
  if (q.id) params.set('voyage', q.id)
  if (q.search) params.set('q', q.search)
  if (q.minMappedCalls !== defaults.minMappedCalls) params.set('mapped', String(q.minMappedCalls))
  history.replaceState(null, '', '?' + params)
}

function Dialog({
  title,
  children,
  close,
}: {
  title: string
  children: React.ReactNode
  close: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    // Close before unmount so the browser restores focus to the opener.
    return () => dialog.close()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={close}
      onClick={e => {
        if (e.target === ref.current) close()
      }}
    >
      <div className="dialog-body">
        <header className="flex justify-between items-center">
          <h2>{title}</h2>
          <button className="icon" aria-label="Close" onClick={close}>
            <X />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  )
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
          {catalogue.countries.length > 0 && (
            <>
              <h3>Filter by country</h3>
              <p>
                Nationality identifies the vessel or fleet’s historical affiliation. Service tells
                you who directed the voyage. If control changed, each country in the sequence matches.
                Choose Either to search both fields.
              </p>
            </>
          )}
          <h3>Filter by geography</h3>
          <p>
            Click a place to filter by it, or Shift-drag from the center of an area to its edge.
            On touch screens, choose Select area and drag. Voyages match if any mapped call or
            area center falls inside. The map keeps their full itineraries.
          </p>
          <p>
            Dates apply to the voyage as a whole. Click the date on the timeline to edit the range
            in Filters, or choose All dates to remove the date filter.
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
function EmptyCountry({ catalogue, q, country, update }: {
  catalogue: Catalogue
  q: Query
  country: CountryFilter
  update: Update
}) {
  const voyages = catalogue.query({ ...q, ...allVoyages, country })
  if (!voyages.length) {
    return (
      <>
        <span>No voyage lists {country.name} under {countryModes[country.by]}.</span>
        <button type="button" className="link" onClick={() => update({ country: { ...country, by: 'either' } })}>
          Match either nationality or service
        </button>
      </>
    )
  }
  const reasons = []
  if (!q.allDates && !voyages.some(v => overlaps(v.first_key, v.last_key, q.period))) {
    if (voyages.every(v => v.first_key === null))
      reasons.push(voyages.length === 1 ? 'The voyage is undated.' : 'All voyages are undated.')
    else reasons.push('No voyage overlaps ' + spanLabel(q.period.lo, q.period.hi) + '.')
  }
  if (voyages.every(v => v.visits.length < q.minMappedCalls))
    reasons.push(q.minMappedCalls === 1 ? 'There are no mapped calls.' : `Each voyage has fewer than ${q.minMappedCalls} mapped calls.`)
  const count = voyages.length.toLocaleString('en-US')
  return (
    <>
      <span>{reasons.join(' ') || 'No voyages match these filters.'}</span>
      <button type="button" className="link" onClick={() => update({ ...allVoyages, country })}>
        {voyages.length === 1 ? 'Show the only voyage' : 'Show all ' + count + ' voyages'} for {country.name}
      </button>
    </>
  )
}

function Filters({ q, catalogue, update, focusDates, close }: {
  q: Query
  catalogue: Catalogue
  update: Update
  focusDates: boolean
  close: () => void
}) {
  const { countries, places } = catalogue
  const start = useRef<HTMLInputElement>(null)
  const rangeMode = useRef<HTMLInputElement>(null)
  const [allDates, setAllDates] = useState(!!q.allDates)
  const [from, setFrom] = useState(q.period.from)
  const [to, setTo] = useState(q.period.to === q.period.from ? '' : q.period.to)
  const [submitted, setSubmitted] = useState(false)
  const minimum = useRef<HTMLInputElement>(null)
  const [minMappedCalls, setMinimum] = useState(q.minMappedCalls)
  const [geo, setGeo] = useState(q.geo)
  const [name, setName] = useState(q.country?.name ?? '')
  const [by, setBy] = useState<CountryFilter['by']>(q.country?.by ?? 'either')
  const [showAll, setShowAll] = useState(false)
  const area = q.geo && 'radius' in q.geo ? q.geo : undefined
  const selected = geo && 'name' in geo ? places.label(geo) : geo ? 'circle' : ''
  useLayoutEffect(() => {
    if (focusDates) (q.allDates ? rangeMode : start).current?.focus()
  }, [focusDates, q.allDates])
  // Preview the same query we'll apply, before restricting it to one country.
  const { draft, error } = useMemo(() => {
    const draft = { period: q.period, allDates, search: q.search, minMappedCalls, geo }
    const end = to.trim() || from.trim()
    // Preserve the timeline's zoom and anchor when only other filters change.
    if (allDates || (!q.allDates && from.trim() === q.period.from && end === q.period.to)) return { draft }
    try {
      return { draft: { ...draft, period: period(from, end) } }
    } catch (err) {
      return { error: (err as Error).message }
    }
  }, [q, allDates, from, to, minMappedCalls, geo])
  const labels = useMemo(
    () => [...places.byLabel.keys()].sort((a, b) => a.localeCompare(b)).map(label => <option key={label}>{label}</option>),
    [places],
  )
  const totals = useMemo(() => countryCounts(catalogue.index.voyages, by), [catalogue, by])
  const counts = useMemo(
    () => draft && countryCounts(catalogue.query(draft), by),
    [catalogue, draft, by],
  )
  const country = name ? { name, by } : undefined
  function stepMinimum(step: number) {
    minimum.current!.stepUp(step)
    setMinimum(minimum.current!.valueAsNumber)
  }
  function apply(patch: Partial<Query>) {
    update(patch)
    close()
  }
  return (
    <Dialog title="Filter voyages" close={close}>
      <form
        onSubmit={e => {
          e.preventDefault()
          if (draft) apply({ ...draft, country })
          else {
            setSubmitted(true)
            start.current?.scrollIntoView({ block: 'center' })
          }
        }}
      >
        <fieldset className="date-filter">
          <legend className="sr-only">Dates</legend>
          <div className="modes">
            <label>
              <input ref={rangeMode} type="radio" name="dates" checked={!allDates} onChange={() => setAllDates(false)} />
              Date range
            </label>
            <label>
              <input type="radio" name="dates" checked={allDates} onChange={() => setAllDates(true)} />
              All dates
            </label>
            <button
              type="button"
              className="link ml-auto"
              onClick={() => {
                setAllDates(false)
                setFrom(defaults.period.from)
                setTo('')
              }}
            >
              Reset to 1590
            </button>
          </div>
          <div className="date-fields">
            <label>
              Start date
              <input
                ref={start}
                required
                disabled={allDates}
                value={from}
                onChange={e => setFrom(e.target.value)}
                onFocus={e => e.target.select()}
                aria-describedby="date-help"
              />
            </label>
            <label>
              End date <small>(optional)</small>
              <input
                placeholder="Same as start"
                disabled={allDates}
                value={to}
                onChange={e => setTo(e.target.value)}
                aria-describedby="date-help"
              />
            </label>
          </div>
          <p id="date-help">Use 1590, 1590-04, 1590-04-01 or 443 BCE.</p>
          {submitted && error && <p className="error" role="alert">{error}</p>}
        </fieldset>
        {countries.length > 0 && (
          <>
            <div className="country-heading flex items-center justify-between">
              <label htmlFor="country">Country</label>
              {counts && counts.size < totals.size && (
                <button type="button" className="link" onClick={() => setShowAll(!showAll)}>
                  {showAll ? 'Show matches only' : 'Show all ' + totals.size}
                </button>
              )}
            </div>
            <select id="country" name="country" value={name} onChange={e => setName(e.target.value)}>
              <option value="">Any country</option>
              {countries.map(label => {
                if (!counts) return <option key={label}>{label}</option>
                const count = counts.get(label) ?? 0
                const total = totals.get(label) ?? 0
                if (!count && label !== name && !(showAll && total)) return null
                const showTotal = (showAll || !count) && total > count
                return (
                  <option key={label} value={label}>
                    {label} ({count.toLocaleString('en-US')}{showTotal && ' of ' + total.toLocaleString('en-US')})
                  </option>
                )
              })}
            </select>
            <fieldset className="modes country-modes">
              <legend className="sr-only">Match country by</legend>
              {(Object.keys(countryModes) as CountryFilter['by'][]).map(mode => (
                <label key={mode}>
                  <input type="radio" name="by" value={mode} checked={by === mode} onChange={() => setBy(mode)} />
                  {countryModes[mode]}
                </label>
              ))}
            </fieldset>
            {country && draft && counts && !counts.has(name) && (
              <div className="country-empty" aria-live="polite">
                <EmptyCountry
                  catalogue={catalogue}
                  q={draft}
                  country={country}
                  update={patch => apply({ ...draft, ...patch })}
                />
              </div>
            )}
          </>
        )}
        <label htmlFor="place">Mapped place</label>
        <select
          id="place"
          name="place"
          value={selected}
          onChange={e => setGeo(e.target.value === 'circle' ? area : places.byLabel.get(e.target.value))}
        >
          <option value="">Any place</option>
          {area && <option value="circle">Selected area · {radiusLabel(area.radius)}</option>}
          {labels}
        </select>
        <div className="minimum flex flex-wrap items-center justify-between gap-2">
          <label htmlFor="mapped-calls">Minimum mapped calls</label>
          <div className="call-stepper flex items-center">
            <button
              type="button"
              className="icon"
              aria-label="Decrease minimum mapped calls"
              onClick={() => stepMinimum(-1)}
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
              onInput={e => setMinimum(e.currentTarget.valueAsNumber)}
              aria-describedby="mapped-help"
            />
            <button
              type="button"
              className="icon"
              aria-label="Increase minimum mapped calls"
              onClick={() => stepMinimum(1)}
            >
              <Plus />
            </button>
          </div>
        </div>
        <p id="mapped-help">Mapped points, areas and return visits count. Set to 0 for no minimum.</p>
        <footer className="flex justify-between items-center">
          <button type="button" className="link" onClick={() => apply(clearedFilters)}>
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
  catalogue,
  update,
  openFilters,
  focus,
  highlight,
}: {
  rows: Voyage[]
  q: Query
  catalogue: Catalogue
  update: Update
  openFilters: () => void
  focus: ReadonlySet<Voyage>
  highlight: (voyages?: Voyage[]) => void
}) {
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
          <button className="filter ml-auto" onClick={openFilters} aria-haspopup="dialog">
            <SlidersHorizontal size={15} /> Filters
          </button>
        </div>
        <p>
          {q.geo ? (
            'name' in q.geo ? catalogue.places.label(q.geo) : radiusLabel(q.geo.radius)
          ) : (
            <>{mapped.toLocaleString('en-US')} mapped <b>·</b> {(rows.length - mapped).toLocaleString('en-US')} unmapped</>
          )}
          {q.allDates && <><b>·</b> {rows.filter(v => v.first_key === null).length} undated</>}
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
        {(!q.allDates || q.country || q.minMappedCalls > 0) && (
          <div className="filters flex flex-wrap gap-2">
            {!q.allDates && (
              <button title="Show all dates" onClick={() => update({ allDates: true })}>
                <CalendarDays size={14} />
                <span className="sr-only">Clear date filter for </span>
                {spanLabel(q.period.lo, q.period.hi)}
                <X size={12} />
              </button>
            )}
            {q.country && (
              <button onClick={() => update({ country: undefined })}>
                <span className="sr-only">Clear country filter for </span>
                {q.country.name}{q.country.by !== 'either' && ' · ' + countryModes[q.country.by]}
                <X size={12} />
              </button>
            )}
            {q.minMappedCalls > 0 && (
              <button onClick={() => update({ minMappedCalls: 0 })}>
                {q.minMappedCalls}+ mapped calls <X size={12} />
              </button>
            )}
          </div>
        )}
      </div>
      <div className="scroll" ref={list}>
        {!rows.length && (
          <div className="empty">
            {q.country ? <EmptyCountry {...{ catalogue, q, update }} country={q.country} /> : 'No matching voyages.'}
            <button className="link" onClick={() => update(defaults)}>
              Reset filters and search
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
  const vessel = v.record_scope === 'fleet'
    ? ['Fleet', v.ship_name].filter(Boolean).join(' · ')
    : v.ship_name || 'Unknown'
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
        <dl className="voyage-facts">
          <dt>Vessel</dt>
          <dd>{vessel}</dd>
          <dt>Flag</dt>
          <dd>{v.nationality || 'Unknown'}</dd>
          {v.service && v.service !== v.nationality && (
            <>
              <dt>Service</dt>
              <dd>{v.service}</dd>
            </>
          )}
          <dt>Date</dt>
          <dd>{when(v)}{v.time_basis === 'partial' && ' · Partial dates'}</dd>
        </dl>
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
                    className={point && q.geo && includesPlace(q.geo, point) ? 'in-region' : undefined}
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
                            <p key={kind} className={!q.allDates && overlaps(lo, hi, q.period) ? 'matched' : ''}>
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
  const { places } = catalogue
  const [q, setQ] = useState(() => readQuery(catalogue))
  const [filterSource, setFilterSource] = useState<'timeline' | 'list'>()
  const [hover, setHover] = useState(() => new Set<Voyage>())
  const [hoveredCall, previewCall] = useState<number>()
  const [locate, go] = useState<{ voyage: Voyage; point?: Visit }>()
  const { id, period, allDates, search, minMappedCalls, geo, country } = q
  const rows = useMemo(
    () => catalogue.query({ period, allDates, search, minMappedCalls, geo, country }),
    [catalogue, period, allDates, search, minMappedCalls, geo, country],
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
    else writeQuery(q, places)
  }, [q, selected, places])
  return (
    <>
      <Header catalogue={catalogue} />
      <main>
        <AtlasMap
          geo={geo}
          places={places}
          filter={geo => update(geo ? { geo, id: undefined } : { geo })}
          rows={rows}
          focus={focus}
          highlight={highlight}
          selected={selected}
          hoveredCall={hoveredCall}
          locate={selected && selected === locate?.voyage ? locate : undefined}
          select={id => update({ id })}
        />
        <Timeline
          {...{ q, catalogue }}
          onSelect={period => update({ period, allDates: false })}
          filtersOpen={!!filterSource}
          openFilters={() => setFilterSource('timeline')}
        />
        <aside aria-label="Voyage catalogue">
          {selected ? (
            <RecordPanel
              key={selected.voyage_id}
              {...{ catalogue, q, update, previewCall }}
              v={selected}
              locate={point => go({ voyage: selected, point })}
            />
          ) : (
            <List {...{ q, rows, catalogue, update, focus, highlight }} openFilters={() => setFilterSource('list')} />
          )}
        </aside>
      </main>
      {filterSource && (
        <Filters
          {...{ q, catalogue, update }}
          focusDates={filterSource === 'timeline'}
          close={() => setFilterSource(undefined)}
        />
      )}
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
