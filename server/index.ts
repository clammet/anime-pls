import { createServer as httpServer } from 'node:http'
import express from 'express'
import type { Request, Response } from 'express'
import { randomBytes } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { Feed } from '../src/model.ts'
import { Cache } from './cache.ts'
import { createCoverLoader } from './covers.ts'
import { preferenceStore } from './preferences.ts'
import { client, request, readViewer, readList, recommend, checkComplete, SyncError } from './anilist.ts'

const production = process.argv.includes('--production')
const {
  PORT = '3000',
  APP_URL = 'http://localhost:' + PORT,
  ANILIST_CLIENT_ID,
  ANILIST_CLIENT_SECRET,
  CACHE_DIR = '.cache',
} = process.env
const origin = new URL(APP_URL).origin
const callback = origin + '/auth/callback'
const configured = !!(ANILIST_CLIENT_ID && ANILIST_CLIENT_SECRET)
mkdirSync(CACHE_DIR, { recursive: true })
const cache = new Cache(
  join(CACHE_DIR, production ? 'recommendations.sqlite' : 'development.sqlite'),
  production,
)
const preferences = preferenceStore(
  new DatabaseSync(join(CACHE_DIR, production ? 'preferences.sqlite' : 'development-preferences.sqlite')),
)
const loadCover = createCoverLoader(cache)
const app = express()
app.disable('x-powered-by')
app.use(
  ['/api', '/auth'],
  (req, res, next) => {
    res.set({ 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' })
    if (req.method === 'POST' && req.get('origin') !== origin) return res.sendStatus(403)
    next()
  },
  express.json({ limit: '1kb' }),
)

const blank = {
  name: null,
  publicList: false,
  count: 0,
  scored: 0,
  synced: null,
  verified: false,
  progress: '',
  error: '',
  configured,
}
const guest: Feed = { ...blank, rankings: { taste: [], community: [] } }

type Session = {
  feed: Feed
  token?: string
  accountId?: number
  expires: number
  controller: AbortController
  lastSync: number
}
const sessions = new Map<string, Session>()
const cookie = { httpOnly: true, secure: origin.startsWith('https:'), sameSite: 'lax' as const, path: '/' }
const nonce = () => randomBytes(32).toString('hex')
function getCookie(req: Request, key: string) {
  return (
    req.headers.cookie
      ?.split('; ')
      .find((pair) => pair.startsWith(key + '='))
      ?.slice(key.length + 1) ?? ''
  )
}
function remove(id: string) {
  sessions.get(id)?.controller.abort()
  sessions.delete(id)
}
function current(req: Request) {
  const id = getCookie(req, 'session')
  const s = sessions.get(id)
  if (s && s.expires < Date.now()) {
    remove(id)
    return
  }
  return s
}
function sessionFeed(s?: Session): Feed {
  if (!s) return guest
  if (!s.accountId) return s.feed
  return {
    ...s.feed,
    account: {
      id: s.accountId,
      preferences: preferences.read(s.accountId),
      excluded: preferences.excluded(s.accountId),
    },
  }
}
setInterval(() => {
  for (const [id, s] of sessions) if (s.expires < Date.now()) remove(id)
  cache.prune()
  cache.pruneCovers()
}, 3600000).unref()

async function run(s: Session, complete = false) {
  const feed = s.feed
  const query = client(s.controller.signal)
  feed.error = ''
  try {
    if (complete) {
      feed.progress = 'Checking sequels and source material…'
      const done = await checkComplete(
        query,
        cache,
        feed.rankings.taste.map((m) => m.id),
      )
      for (const list of Object.values(feed.rankings)) for (const m of list) m.complete = done.has(m.id)
      feed.verified = true
    } else {
      s.lastSync = Date.now()
      feed.progress = 'Syncing your AniList scores…'
      if (s.token && !s.accountId) {
        const viewer = await readViewer(query, s.token)
        s.accountId = viewer.id
        feed.name = viewer.name
      }
      const { name, ratings, titleLanguage } = await readList(
        query,
        { id: s.accountId, name: feed.name! },
        s.token,
      )
      feed.name = name
      const rankings = await recommend(
        query,
        cache,
        ratings,
        (message) => (feed.progress = message),
        titleLanguage,
      )
      Object.assign(feed, {
        rankings,
        titleLanguage,
        verified: false,
        synced: Date.now(),
        count: ratings.length,
        scored: ratings.filter((r) => r.score > 0).length,
      })
    }
  } catch (e) {
    feed.error = e instanceof SyncError ? e.message : 'Couldn’t sync with AniList. Try again in a moment.'
  } finally {
    feed.progress = ''
  }
}
function connect(req: Request, res: Response, name: string, token?: string) {
  remove(getCookie(req, 'session'))
  const id = nonce()
  const maxAge = 86400000
  const s: Session = {
    token,
    controller: new AbortController(),
    expires: Date.now() + maxAge,
    lastSync: 0,
    feed: { ...blank, name, publicList: !token, rankings: { taste: [], community: [] } },
  }
  sessions.set(id, s)
  res.cookie('session', id, { ...cookie, maxAge })
  void run(s)
  return s
}

app.get('/auth/anilist', (_req, res) => {
  if (!configured) return res.redirect('/?auth=unconfigured')
  const state = nonce()
  res.cookie('oauth', state, { ...cookie, maxAge: 600000 })
  const params = new URLSearchParams({
    client_id: ANILIST_CLIENT_ID,
    redirect_uri: callback,
    response_type: 'code',
    state,
  })
  res.redirect('https://anilist.co/api/v2/oauth/authorize?' + params)
})
app.get('/auth/callback', async (req, res) => {
  const { code, state } = req.query
  res.clearCookie('oauth', cookie)
  if (!configured || typeof code !== 'string' || !state || state !== getCookie(req, 'oauth'))
    return res.redirect('/?auth=failed')
  try {
    const data = await request('https://anilist.co/api/v2/oauth/token', {
      grant_type: 'authorization_code',
      client_id: ANILIST_CLIENT_ID,
      client_secret: ANILIST_CLIENT_SECRET,
      redirect_uri: callback,
      code,
    })
    if (!data.access_token) throw new Error('Token unavailable')
    connect(req, res, 'AniList', data.access_token)
    res.redirect('/')
  } catch {
    res.redirect('/?auth=failed')
  }
})
app.get('/api/feed', (req, res) => {
  const s = current(req)
  if (s?.feed.progress && req.query.poll === String(s.accountId ?? 'pending'))
    return res.json({ progress: s.feed.progress })
  res.json(sessionFeed(s))
})
app.get('/api/cover/:filename', async (req, res) => {
  if (!current(req)) return res.sendStatus(404)
  try {
    const image = await loadCover(req.params.filename)
    if (!image) return res.sendStatus(404)
    const maxAge = Math.min(86400, Math.floor((image.expires - Date.now()) / 1000))
    res.set({
      'Cache-Control': maxAge > 0 ? 'private, max-age=' + maxAge : 'private, no-store',
      'Content-Type': image.content_type,
      'Cross-Origin-Resource-Policy': 'same-origin',
      'X-Content-Type-Options': 'nosniff',
    })
    res.send(image.bytes)
  } catch {
    res.sendStatus(502)
  }
})
app.post('/api/public', (req, res) => {
  if (configured) return res.status(403).json({ error: 'Sign in with AniList to sync your list.' })
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : ''
  if (!/^[a-zA-Z0-9_-]{1,50}$/.test(name))
    return res.status(400).json({ error: 'Enter a valid AniList username.' })
  if ([...sessions.values()].filter((s) => s.feed.progress).length >= 6)
    return res.status(429).json({ error: 'Sync is busy. Please try again later.' })
  res.json(connect(req, res, name).feed)
})
app.post(['/api/sync', '/api/complete'], (req, res) => {
  const s = current(req)
  if (!s) return res.json(guest)
  const complete = req.path === '/api/complete'
  if (!s.feed.progress && !(complete && s.feed.verified)) {
    if (!complete && Date.now() - s.lastSync < 60000 && !s.feed.error)
      return res.status(429).json({ error: 'Please wait a minute between syncs.' })
    void run(s, complete)
  }
  res.json(sessionFeed(s))
})
app.post('/api/preferences', (req, res) => {
  const s = current(req)
  if (!s?.accountId || s.accountId !== req.body?.accountId)
    return res
      .status(401)
      .json({ error: 'Your account changed or your session expired. Refresh and try again.' })
  const { field, value } = req.body
  if ((field !== 'blind' && field !== 'complete') || typeof value !== 'boolean')
    return res.status(400).json({ error: 'Invalid preference.' })
  try {
    preferences.write(s.accountId, field, value)
    res.json(sessionFeed(s))
  } catch {
    res.status(500).json({ error: 'Couldn’t save your preference. Try changing it again.' })
  }
})
app.post('/api/exclusions', (req, res) => {
  const s = current(req)
  if (!s?.accountId || s.accountId !== req.body?.accountId)
    return res
      .status(401)
      .json({ error: 'Your account changed or your session expired. Refresh and try again.' })
  const { id, excluded, title } = req.body
  if (!Number.isSafeInteger(id) || id <= 0 || typeof excluded !== 'boolean')
    return res.status(400).json({ error: 'Invalid exclusion.' })
  const name = s.feed.rankings.taste.find((anime) => anime.id === id)?.title ?? title
  if (excluded && (typeof name !== 'string' || !name.trim() || name.length > 1000))
    return res.status(400).json({ error: 'Invalid anime title.' })
  try {
    if (excluded) preferences.exclude(s.accountId, { id, title: name.trim() })
    else preferences.restore(s.accountId, id)
    res.json(sessionFeed(s))
  } catch {
    res.status(500).json({ error: 'Couldn’t update your excluded anime. Try again.' })
  }
})
app.post('/api/logout', (req, res) => {
  remove(getCookie(req, 'session'))
  res.clearCookie('session', cookie)
  res.json(guest)
})
const http = httpServer(app)
if (production) {
  app.use(express.static('dist'))
} else {
  const { createServer } = await import('vite')
  const server = await createServer({ server: { middlewareMode: true, ws: { server: http } } })
  app.use(server.middlewares)
}
http.listen(Number(PORT), production ? '0.0.0.0' : '127.0.0.1', () =>
  console.log('AnimePls running at ' + origin),
)
