import { useEffect, useRef, useState } from 'react'
import { Anilist, Cover, Guide, Modal, SpoilerTags, Switch } from './components.tsx'
import { createRoot } from 'react-dom/client'
import {
  ArrowDownWideNarrow,
  ArrowUpRight,
  Ban,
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
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Star,
  TrendingUp,
  Users,
  UserRound,
} from 'lucide-react'
import type { Anime, Engine, ExcludedAnime, Feed, PickResult, Preferences } from './model.ts'
import { preferredTitle } from './titles.ts'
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
async function api(path: string, body?: object): Promise<Feed | Pick<Feed, 'progress'>> {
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
const defaults: Record<'genres' | 'formats', string[]> = { genres: [], formats: [] }
const sortOptions = ['Best match', 'Highest rated', 'Newest'] as const
type Panel = 'help' | 'signin' | 'account' | 'exclusions' | 'filters' | 'sort' | 'complete' | null
function App() {
  const [feed, setFeed] = useState<Feed>()
  const [error, setError] = useState(
    location.search.includes('auth=') ? 'AniList sign-in didn’t finish. Please try again.' : '',
  )
  const [engine, setEngine] = useState<Engine>('taste')
  const [publicComplete, setPublicComplete] = useState(false)
  const [publicBlind, setPublicBlind] = useState(() => {
    try {
      return localStorage.getItem('blind') === 'true'
    } catch {
      return false
    }
  })
  useEffect(() => {
    try {
      localStorage.setItem('blind', String(publicBlind))
    } catch {
      /* Private browsing may disable storage. */
    }
  }, [publicBlind])
  const [viewSaved, setViewSaved] = useState(false)
  const [filters, setFilters] = useState(defaults)
  const [sort, setSort] = useState<(typeof sortOptions)[number]>('Best match')
  const [panel, setPanel] = useState<Panel>(null)
  const [selected, setSelection] = useState<Anime | PickResult | null>(null)
  const [username, setUsername] = useState('')
  const [limit, setLimit] = useState(20)
  const [busy, setBusy] = useState(false)
  const account = feed?.account
  const excluded = new Set(account?.excluded.map((anime) => anime.id))
  const complete = feed?.publicList ? publicComplete : (account?.preferences.complete ?? false)
  const blind = feed?.publicList ? publicBlind : (account?.preferences.blind ?? false)
  const preferencesDisabled = !feed?.publicList && (busy || !account)
  const key = feed?.name ? 'animepls:saved:' + (feed.publicList ? 'public:' : 'account:') + feed.name : null
  const [saved, setSaved] = useState<Anime[]>([])
  useEffect(() => setSaved(key ? readSaved(key) : []), [key])
  const version = useRef(0)
  async function load(path = 'feed', body?: object) {
    const id = ++version.current
    const keepPanel = path === 'preferences' || path === 'exclusions' || path === 'complete'
    setBusy(true)
    try {
      const data = await api(path, body)
      if (id !== version.current) return
      if (!('rankings' in data)) {
        setFeed((previous) => previous && { ...previous, progress: data.progress })
        return
      }
      const disconnected = feed?.name && !data.name
      const switchedAccount = account && account.id !== data.account?.id
      if (disconnected || switchedAccount) setSelection(null)
      if (disconnected || switchedAccount || path === 'public' || path === 'logout') {
        setViewSaved(false)
        setPublicComplete(false)
        setFilters(defaults)
        setSort('Best match')
      }
      setFeed(data)
      if (body) {
        if (!keepPanel) setPanel(null)
        setError('')
      }
      return data
    } catch (e) {
      if (id !== version.current) return
      setError(e instanceof Error ? e.message : 'Couldn’t connect. Try again.')
      if (!keepPanel) setPanel(null)
    } finally {
      if (id === version.current) setBusy(false)
    }
  }
  async function toggleExclusion(anime: ExcludedAnime) {
    if (!account || busy) return
    const hide = !excluded.has(anime.id)
    const updated = await load('exclusions', {
      accountId: account.id,
      id: anime.id,
      title: anime.title,
      excluded: hide,
    })
    if (updated && hide && !viewSaved)
      setSelection((previous) => (previous?.id === anime.id ? null : previous))
  }
  function setPreference(field: keyof Preferences, value: boolean) {
    if (feed?.publicList) {
      if (field === 'complete') setPublicComplete(value)
      else setPublicBlind(value)
    } else if (account && !busy) {
      void load('preferences', { accountId: account.id, field, value })
    }
  }
  useEffect(() => {
    history.replaceState(null, '', '/')
    void load()
  }, [])
  useEffect(() => {
    if (!feed || busy || error) return
    if (feed.progress) {
      const timer = setTimeout(() => load('feed?poll=' + (account?.id ?? 'pending')), 2500)
      return () => clearTimeout(timer)
    }
    if (feed.name && complete && !feed.verified && !feed.error) void load('complete', {})
  }, [feed, busy, complete, error])
  const current = feed?.rankings[engine] ?? []
  function refreshAnime(anime: Anime): Anime | PickResult {
    return (
      current.find((m) => m.id === anime.id) ?? {
        ...anime,
        title: preferredTitle(anime.titles, feed?.titleLanguage) ?? anime.title,
      }
    )
  }
  const selection = selected && refreshAnime(selected)
  const source = viewSaved ? saved.map(refreshAnime) : current.filter((m) => !excluded.has(m.id))
  const genres = [...new Set([...filters.genres, ...source.flatMap((m) => m.genres)])].sort()
  const formats = [...new Set([...filters.formats, ...source.map((m) => m.format)])].sort()
  const visible = source.filter(
    (m) =>
      (!complete || ('complete' in m && m.complete)) &&
      (!filters.genres.length || m.genres.some((genre) => filters.genres.includes(genre))) &&
      (!filters.formats.length || filters.formats.includes(m.format)),
  )
  if (sort === 'Highest rated') visible.sort((a, b) => (b.average ?? 0) - (a.average ?? 0))
  if (viewSaved && sort === 'Best match')
    visible.sort((a, b) => ('match' in b ? b.match : 0) - ('match' in a ? a.match : 0))
  if (sort === 'Newest') visible.sort((a, b) => (b.year ?? 0) - (a.year ?? 0))
  const active = filters.genres.length + filters.formats.length
  const isSaved = (m: Anime) => saved.some((item) => item.id === m.id)
  function save(m: Anime) {
    if (!key) return
    const { id, title, titles, cover, year, format, episodes, genres, average } = m
    const items = isSaved(m)
      ? saved.filter((item) => item.id !== m.id)
      : [{ id, title, titles, cover, year, format, episodes, genres, average }, ...saved]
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
    setSort('Best match')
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
                <Switch
                  value={complete}
                  disabled={preferencesDisabled}
                  onChange={(value) => setPreference('complete', value)}
                >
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
              <Switch
                value={blind}
                disabled={preferencesDisabled}
                onChange={(value) => setPreference('blind', value)}
              >
                Blind mode
              </Switch>
              <div className="filter-actions">
                <button
                  className={'outline filter' + (active ? ' applied' : '')}
                  onClick={() => setPanel('filters')}
                >
                  <SlidersHorizontal />
                  Filters{active > 0 && <small>{active}</small>}
                </button>
                <button
                  className={'outline sort' + (sort !== 'Best match' ? ' applied' : '')}
                  aria-label="Sort by"
                  title={'Sort by · ' + sort}
                  onClick={() => setPanel('sort')}
                >
                  <ArrowDownWideNarrow />
                </button>
              </div>
            </div>
          </section>
        )}
        {(error || feed?.error) && (
          <div className="notice" role="alert">
            {error || feed?.error}
            <button
              className="inline"
              disabled={busy}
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
                      ? m.affinity + '% taste fit'
                      : m.links.length
                        ? m.links.reduce((n, l) => n + l.votes, 0) + ' votes'
                        : 'AniList rating'}
                  </div>
                )}
              </button>
              <div className="card-actions">
                {account && (
                  <button
                    aria-label={(excluded.has(m.id) ? 'Restore ' : 'Exclude ') + m.title}
                    title={excluded.has(m.id) ? 'Restore to recommendations' : 'Exclude from recommendations'}
                    aria-pressed={excluded.has(m.id)}
                    className="exclude icon"
                    disabled={busy}
                    onClick={() => void toggleExclusion(m)}
                  >
                    <Ban />
                  </button>
                )}
                <button
                  aria-label={(isSaved(m) ? 'Unsave ' : 'Save ') + m.title}
                  aria-pressed={isSaved(m)}
                  className="bookmark icon"
                  onClick={() => save(m)}
                >
                  <Bookmark />
                </button>
              </div>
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
                {(active > 0 || complete) && (
                  <button
                    className="inline"
                    disabled={complete && preferencesDisabled}
                    onClick={() => {
                      setFilters(defaults)
                      if (complete) setPreference('complete', false)
                    }}
                  >
                    Clear filters
                  </button>
                )}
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
        <Modal
          key={panel}
          label={panel === 'sort' ? 'Sort by' : panel === 'exclusions' ? 'Excluded anime' : panel}
          className={panel === 'filters' ? 'filters-dialog' : undefined}
          close={close}
        >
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
              <button className="primary" disabled={busy || !!syncing} onClick={() => load('sync', {})}>
                <RefreshCw />
                Sync list
              </button>
              {account && (
                <button className="outline" onClick={() => setPanel('exclusions')}>
                  <Ban />
                  Excluded anime
                </button>
              )}
              <button className="outline" disabled={busy} onClick={() => load('logout', {})}>
                <LogOut />
                {feed?.publicList ? 'Disconnect' : 'Sign out'}
              </button>
            </>
          )}
          {panel === 'exclusions' && (
            <>
              <h2>Excluded anime</h2>
              {error && <p role="alert">{error}</p>}
              {account?.excluded.length ? (
                <ul className="exclusions">
                  {account.excluded.map((anime) => {
                    const title = current.find((m) => m.id === anime.id)?.title ?? anime.title
                    return (
                      <li key={anime.id}>
                        <span>{title}</span>
                        <button
                          className="inline"
                          aria-label={'Restore ' + title}
                          disabled={busy}
                          onClick={() => void toggleExclusion(anime)}
                        >
                          <RotateCcw />
                          Restore
                        </button>
                      </li>
                    )
                  })}
                </ul>
              ) : (
                <p>You haven’t excluded any anime.</p>
              )}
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
              <div className="filter-options">
                {(
                  [
                    ['genres', 'Genres', genres],
                    ['formats', 'Formats', formats],
                  ] as const
                ).map(([key, name, values]) => (
                  <section className="filter-group" aria-labelledby={'filter-' + key} key={key}>
                    <h3 id={'filter-' + key}>{name}</h3>
                    <div className="checkbox-list">
                      {values.map((value) => (
                        <label key={value}>
                          <input
                            type="checkbox"
                            checked={filters[key].includes(value)}
                            onChange={(e) => {
                              const checked = e.target.checked
                              setFilters((previous) => ({
                                ...previous,
                                [key]: checked
                                  ? [...previous[key], value]
                                  : previous[key].filter((item) => item !== value),
                              }))
                            }}
                          />
                          {value.replaceAll('_', ' ')}
                        </label>
                      ))}
                    </div>
                  </section>
                ))}
              </div>
              <button className="primary" onClick={close}>
                Show {visible.length} {visible.length === 1 ? 'title' : 'titles'}
              </button>
              <button className="outline" onClick={() => setFilters(defaults)}>
                Reset filters
              </button>
            </>
          )}
          {panel === 'sort' && (
            <>
              <h2>Sort by</h2>
              {sortOptions.map((option) => (
                <button
                  key={option}
                  aria-pressed={sort === option}
                  className={'outline sort-option' + (sort === option ? ' applied' : '')}
                  onClick={() => {
                    setSort(option)
                    close()
                  }}
                >
                  {option}
                  {sort === option && <Check />}
                </button>
              ))}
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
                    <>
                      <p>
                        Taste fit {selection.affinity > 0 ? '+' : ''}
                        {selection.affinity}%
                      </p>
                      {selection.shared.length > 0 && <p>Matching genres · {selection.shared.join(', ')}</p>}
                      {selection.sharedTags.length > 0 && (
                        <p>Matching tags · {selection.sharedTags.join(', ')}</p>
                      )}
                    </>
                  ) : selection.links.length ? (
                    selection.links.map((l) => (
                      <p key={l.title}>
                        {l.votes} votes from viewers of {l.title}
                      </p>
                    ))
                  ) : (
                    <p>No direct links to your favorites. Ranked by AniList score.</p>
                  )}
                  {selection.spoilerTags.length > 0 && (
                    <SpoilerTags key={selection.id} tags={selection.spoilerTags} />
                  )}
                </>
              )}
            </>
          )}
          <button className="primary" onClick={() => save(selection)}>
            {isSaved(selection) ? <Check /> : <Bookmark />}
            {isSaved(selection) ? 'Saved' : 'Save'}
          </button>
          {account && (
            <button className="outline" disabled={busy} onClick={() => void toggleExclusion(selection)}>
              {excluded.has(selection.id) ? <RotateCcw /> : <Ban />}
              {excluded.has(selection.id) ? 'Restore to recommendations' : 'Exclude from recommendations'}
            </button>
          )}
          {error && <p role="alert">{error}</p>}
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
