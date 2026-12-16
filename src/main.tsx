import { useEffect, useRef, useState } from 'react'
import { Anilist, Cover, Guide, Modal, Switch } from './components.tsx'
import { createRoot } from 'react-dom/client'
import {
  ArrowUpRight,
  Bookmark,
  Check,
  ChevronDown,
  CircleHelp,
  Compass,
  Dices,
  Info,
  LoaderCircle,
  LogOut,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Star,
  TrendingUp,
  Users,
  UserRound,
} from 'lucide-react'
import type { Anime, Engine, Feed, PickResult } from './model.ts'
import '@fontsource-variable/dm-sans'
import '@fontsource-variable/outfit'
import './style.css'

function readSaved(key: string): Anime[] {
  try {
    return JSON.parse(localStorage.getItem(key) || '[]')
  } catch {
    return []
  }
}
async function api(path: string, body?: object): Promise<Feed> {
  const response = await fetch(
    '/api/' + path,
    body
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
      : {},
  )
  const data = await response.json()
  if (!response.ok) throw new Error(data.error || 'Request failed. Please try again.')
  return data
}
const defaults = { genre: 'All genres', format: 'All formats', sort: 'Best match' }
type Panel = 'help' | 'signin' | 'account' | 'filters' | 'complete' | null
function App() {
  const [feed, setFeed] = useState<Feed>()
  const [error, setError] = useState(
    location.search.includes('auth=') ? 'AniList sign-in didn’t finish. Please try again.' : '',
  )
  const [engine, setEngine] = useState<Engine>('taste')
  const [complete, setComplete] = useState(false)
  const [blind, setBlind] = useState(() => {
    try {
      return localStorage.getItem('blind') === 'true'
    } catch {
      return false
    }
  })
  useEffect(() => {
    try {
      localStorage.setItem('blind', String(blind))
    } catch {
      /* Private browsing may disable storage. */
    }
  }, [blind])
  const [viewSaved, setViewSaved] = useState(false)
  const [filters, setFilters] = useState(defaults)
  const [panel, setPanel] = useState<Panel>(null)
  const [selection, setSelection] = useState<Anime | PickResult | null>(null)
  const [username, setUsername] = useState('')
  const [limit, setLimit] = useState(20)
  const [busy, setBusy] = useState(false)
  const key = feed?.name ? 'animepls:saved:' + (feed.publicList ? 'public:' : 'account:') + feed.name : null
  const [saved, setSaved] = useState<Anime[]>([])
  useEffect(() => setSaved(key ? readSaved(key) : []), [key])
  const version = useRef(0)
  async function load(path = 'feed', body?: object) {
    const id = ++version.current
    setBusy(true)
    try {
      const data = await api(path, body)
      if (id !== version.current) return
      if (feed && !data.rankings) {
        setFeed({ ...feed, progress: data.progress })
        return
      }
      if (feed?.name && !data.name) {
        setSelection(null)
        setViewSaved(false)
        setComplete(false)
      }
      setFeed(data)
      if (body) {
        setPanel(null)
        setError('')
        if (path === 'public' || path === 'logout') {
          setComplete(false)
          setViewSaved(false)
          setFilters(defaults)
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Couldn’t connect. Try again.')
      setPanel(null)
    } finally {
      if (id === version.current) setBusy(false)
    }
  }
  useEffect(() => {
    history.replaceState(null, '', '/')
    void load()
  }, [])
  useEffect(() => {
    if (!feed || busy || error) return
    if (feed.progress) {
      const timer = setTimeout(() => load('feed?poll=1'), 2500)
      return () => clearTimeout(timer)
    }
    if (feed.name && complete && !feed.verified && !feed.error) void load('complete', {})
  }, [feed, busy, complete, error])
  const current = feed?.rankings[engine] ?? []
  const source: (Anime | PickResult)[] = viewSaved
    ? saved.map((s) => current.find((m) => m.id === s.id) ?? s)
    : current
  const genres = [...new Set(source.flatMap((m) => m.genres))].sort()
  const formats = [...new Set(source.map((m) => m.format))].sort()
  const visible = source.filter(
    (m) =>
      (!complete || ('complete' in m && m.complete)) &&
      (filters.genre === defaults.genre || m.genres.includes(filters.genre)) &&
      (filters.format === defaults.format || m.format === filters.format),
  )
  if (filters.sort === 'Highest rated') visible.sort((a, b) => (b.average ?? 0) - (a.average ?? 0))
  if (viewSaved && filters.sort === defaults.sort)
    visible.sort((a, b) => ('match' in b ? b.match : 0) - ('match' in a ? a.match : 0))
  if (filters.sort === 'Newest') visible.sort((a, b) => (b.year ?? 0) - (a.year ?? 0))
  const active = Object.keys(defaults).filter(
    (k) => filters[k as keyof typeof defaults] !== defaults[k as keyof typeof defaults],
  ).length
  const isSaved = (m: Anime) => saved.some((item) => item.id === m.id)
  function save(m: Anime) {
    if (!key) return
    const { id, title, cover, year, format, episodes, genres, average } = m
    const items = isSaved(m)
      ? saved.filter((item) => item.id !== m.id)
      : [{ id, title, cover, year, format, episodes, genres, average }, ...saved]
    try {
      localStorage.setItem(key, JSON.stringify(items))
      setSaved(items)
    } catch {
      setError('Couldn’t save this title. Check your browser storage settings.')
    }
  }
  function browse(saved: boolean) {
    setViewSaved(saved)
    setFilters(defaults)
    setLimit(20)
  }
  function surprise() {
    const choices = visible.filter((m) => m.id !== selection?.id)
    setSelection(choices[Math.floor(Math.random() * choices.length)] ?? visible[0])
  }
  function signin() {
    if (feed?.configured) location.assign('/auth/anilist')
    else setPanel('signin')
  }
  const close = () => {
    setPanel(null)
    setSelection(null)
  }
  const taste = engine === 'taste'
  const syncing = feed?.progress
  return (
    <>
      <header>
        <div className="wrap bar">
          <button className="brand" onClick={() => browse(false)}>
            <img src="/cat.svg" alt="" />
            <span>
              Anime<b>Pls</b>
            </span>
          </button>
          {feed?.name && (
            <nav>
              <button aria-current={!viewSaved ? 'page' : undefined} onClick={() => browse(false)}>
                <Compass />
                Discover
              </button>
              <button aria-current={viewSaved ? 'page' : undefined} onClick={() => browse(true)}>
                <Bookmark />
                Saved{saved.length > 0 && <small>{saved.length}</small>}
              </button>
            </nav>
          )}
          <div className="account">
            <button className="help" onClick={() => setPanel('help')} aria-label="How it works">
              <CircleHelp />
              <span>How it works</span>
            </button>
            {feed?.name ? (
              <button className="outline" onClick={() => setPanel('account')}>
                <UserRound />
                {feed.name}
                <ChevronDown />
              </button>
            ) : (
              <button className="primary sign" disabled={!feed} onClick={signin}>
                <Anilist />
                Sign in with AniList
              </button>
            )}
          </div>
        </div>
      </header>
      <main className="wrap">
        <section className="intro">
          <div>
            <h1>{viewSaved ? 'Saved anime' : 'Recommendations'}</h1>
            {viewSaved ? (
              <p>Titles you’ve bookmarked on this device.</p>
            ) : feed?.name ? (
              <p>
                {feed.publicList ? 'Public list for ' : 'Picks for '}
                <strong>{feed.name}</strong>
                {feed.synced && (
                  <>
                    {' '}
                    · {feed.count} titles · {feed.scored} scored
                  </>
                )}
              </p>
            ) : (
              <p>Connect your AniList list to get recommendations based on what you watch and rate.</p>
            )}
          </div>
          {feed?.name && (
            <button className="outline surprise" onClick={surprise} disabled={!visible.length}>
              <Dices />
              Surprise me
            </button>
          )}
        </section>
        {feed?.name && (
          <section className="toolbar" aria-label="Recommendation controls">
            <div className="engines">
              <div className="segments">
                <button aria-pressed={taste} onClick={() => setEngine('taste')}>
                  <Sparkles />
                  Taste Match
                </button>
                <button aria-pressed={!taste} onClick={() => setEngine('community')}>
                  <Users />
                  Community
                </button>
              </div>
              <button
                className="icon info"
                aria-label="About recommendation engines"
                onClick={() => setPanel('help')}
              >
                <CircleHelp />
              </button>
            </div>
            <div className="controls">
              <div className="completion">
                <Switch value={complete} onChange={setComplete}>
                  Complete series only
                </Switch>
                <button
                  className="icon info"
                  aria-label="How series completion works"
                  onClick={() => setPanel('complete')}
                >
                  <Info />
                </button>
              </div>
              <Switch value={blind} onChange={setBlind}>
                Blind mode
              </Switch>
              <button
                className={'outline filter' + (active ? ' applied' : '')}
                onClick={() => setPanel('filters')}
              >
                <SlidersHorizontal />
                Filters{active > 0 && <small>{active}</small>}
              </button>
            </div>
          </section>
        )}
        {(error || feed?.error) && (
          <div className="notice" role="alert">
            {error || feed?.error}
            <button
              className="inline"
              onClick={() => {
                setError('')
                if (feed?.error)
                  void load(complete && feed.synced && !feed.verified ? 'complete' : 'sync', {})
                else void load()
              }}
            >
              Retry
            </button>
          </div>
        )}
        {syncing && (
          <div role="status" className="notice">
            <LoaderCircle className="spin" />
            {syncing} AniList requests are spaced out to limit traffic.
          </div>
        )}
        <div className="grid">
          {visible.slice(0, limit).map((m) => (
            <article key={m.id}>
              <button className="card" onClick={() => setSelection(m)}>
                <div className="poster">
                  <Cover url={m.cover} />
                  {!blind && 'match' in m && (
                    <span className="match">
                      <TrendingUp />
                      {m.match}% match
                    </span>
                  )}
                </div>
                <h2>{m.title}</h2>
                {!blind && 'match' in m && (
                  <div className="meta">
                    <span>
                      <Star />
                      {m.average ? (m.average / 10).toFixed(1) : '–'}
                    </span>
                    <i />
                    {taste
                      ? m.affinity + '% genre affinity'
                      : m.links.length
                        ? m.links.reduce((n, l) => n + l.votes, 0) + ' votes'
                        : 'AniList rating'}
                  </div>
                )}
              </button>
              {!blind && (
                <button
                  aria-label={(isSaved(m) ? 'Unsave ' : 'Save ') + m.title}
                  aria-pressed={isSaved(m)}
                  className="bookmark icon"
                  onClick={() => save(m)}
                >
                  <Bookmark />
                </button>
              )}
            </article>
          ))}
        </div>
        {visible.length > limit && (
          <button className="outline more" onClick={() => setLimit(limit + 20)}>
            Show more
            <ChevronDown />
          </button>
        )}
        {!visible.length && !syncing && !feed?.error && !error && (!feed || feed.name) && (
          <div className="empty">
            {!feed ? (
              <LoaderCircle className="spin" />
            ) : viewSaved && !saved.length ? (
              <>
                <Bookmark />
                <h2>No saved anime yet</h2>
                <button className="inline" onClick={() => browse(false)}>
                  Explore recommendations
                </button>
              </>
            ) : (
              <>
                <h2>No matching anime</h2>
                <button
                  className="inline"
                  onClick={() => {
                    setFilters(defaults)
                    setComplete(false)
                  }}
                >
                  Clear filters
                </button>
              </>
            )}
          </div>
        )}
        <footer>
          <span>
            Data and covers from{' '}
            <a target="_blank" rel="noreferrer" href="https://anilist.co">
              AniList
            </a>
          </span>
        </footer>
      </main>
      {panel && (
        <Modal label={panel} close={close}>
          {panel === 'signin' && (
            <>
              <h2>Connect AniList</h2>
              <p>
                AniList sign-in needs an OAuth client on this server. You can still try recommendations with a
                public AniList username.
              </p>
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  void load('public', { name: username })
                }}
              >
                <label>
                  AniList username
                  <input
                    required
                    maxLength={50}
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="Username"
                  />
                </label>
                <button className="primary" disabled={busy}>
                  Use public list
                </button>
              </form>
              <details>
                <summary>Set up sign-in</summary>
                <p>
                  Register a client in{' '}
                  <a href="https://anilist.co/settings/developer" target="_blank" rel="noreferrer">
                    AniList Developer Settings
                  </a>{' '}
                  with the redirect URL <code>{location.origin}/auth/callback</code>. Add the client ID and
                  secret to the server’s .env file and restart.
                </p>
              </details>
            </>
          )}
          {panel === 'account' && (
            <>
              <h2>{feed?.name}</h2>
              <p>
                {feed?.publicList ? 'Viewing a public list' : 'Signed in with AniList'}
                {feed?.synced && ' · Last synced ' + new Date(feed.synced).toLocaleString()}
              </p>
              <button className="primary" disabled={!!syncing} onClick={() => load('sync', {})}>
                <RefreshCw />
                Sync list
              </button>
              <button className="outline" onClick={() => load('logout', {})}>
                <LogOut />
                {feed?.publicList ? 'Disconnect' : 'Sign out'}
              </button>
            </>
          )}
          {panel === 'help' && <Guide />}
          {panel === 'complete' && (
            <>
              <h2>Probably complete</h2>
              <p>
                We check that the anime, its sequels, the source material and its sequels are all marked
                finished on AniList. Spin-offs and alternate versions don’t count.
              </p>
              <p>
                Unknown, paused or unverified chains are hidden. This can’t predict future announcements or
                guarantee the anime adapts every chapter.
              </p>
            </>
          )}
          {panel === 'filters' && (
            <>
              <h2>Filters</h2>
              {(
                [
                  ['genre', 'Genre', [defaults.genre, ...genres]],
                  ['format', 'Format', [defaults.format, ...formats]],
                  ['sort', 'Sort by', [defaults.sort, 'Highest rated', 'Newest']],
                ] as const
              ).map(([key, name, values]) => (
                <label key={key}>
                  {name}
                  <select
                    value={filters[key]}
                    onChange={(e) => setFilters({ ...filters, [key]: e.target.value })}
                  >
                    {values.map((v) => (
                      <option key={v}>{v}</option>
                    ))}
                  </select>
                </label>
              ))}
              <button className="primary" onClick={close}>
                Show {visible.length} {visible.length === 1 ? 'title' : 'titles'}
              </button>
              <button className="outline" onClick={() => setFilters(defaults)}>
                Reset filters
              </button>
            </>
          )}
        </Modal>
      )}
      {selection && (
        <Modal label={selection.title} close={close}>
          <Cover url={selection.cover} detail />
          <h2>{selection.title}</h2>
          {!blind && (
            <>
              <p>
                {[
                  selection.format.replace('_', ' '),
                  selection.year,
                  selection.format !== 'MOVIE' && selection.episodes
                    ? selection.episodes + ' episodes'
                    : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
              <p>{selection.genres.join(' · ')}</p>
              {'match' in selection && (
                <>
                  <h3>
                    <TrendingUp />
                    {selection.match}% {taste ? 'Taste Match' : 'Community match'}
                  </h3>
                  <p>
                    AniList average {selection.average ?? 'unrated'}
                    {selection.average && '/100'}
                  </p>
                  {taste ? (
                    <p>
                      Genre affinity {selection.affinity > 0 ? '+' : ''}
                      {selection.affinity}%
                      {selection.shared.length > 0 && ' · ' + selection.shared.join(', ')}
                    </p>
                  ) : selection.links.length ? (
                    selection.links.map((l) => (
                      <p key={l.title}>
                        {l.votes} votes from viewers of {l.title}
                      </p>
                    ))
                  ) : (
                    <p>No direct links to your favorites. Ranked by AniList score.</p>
                  )}
                </>
              )}
            </>
          )}
          <button className="primary" onClick={() => save(selection)}>
            {isSaved(selection) ? <Check /> : <Bookmark />}
            {isSaved(selection) ? 'Saved' : 'Save'}
          </button>
          <a
            className="outline"
            href={'https://anilist.co/anime/' + selection.id}
            target="_blank"
            rel="noreferrer"
          >
            View on AniList
            <ArrowUpRight />
          </a>
          {visible.length > 1 && (
            <button className="inline again" onClick={surprise}>
              <Dices />
              Another pick
            </button>
          )}
        </Modal>
      )}
    </>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
