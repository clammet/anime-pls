import { setTimeout as sleep } from 'node:timers/promises'
import type { Anime, Rating, Vote } from '../src/model.ts'
import type { Cache } from './cache.ts'
import { compactGraph, verify, type MediaGraph } from './complete.ts'
import { favorites, rank } from './recommend.ts'

export class SyncError extends Error {}
const endpoint = 'https://graphql.anilist.co'
let tail = Promise.resolve()
let next = 0

export function resumeAt(started: number, response: Response, now: number) {
  const h = response.headers
  const limit = Number(h.get('X-RateLimit-Limit'))
  // Six per minute at most, and no more than half any lower advertised limit.
  let allowed = started + Math.max(10000, limit > 0 ? Math.ceil(120000 / limit) : 0)
  if (response.status === 429 || Number(h.get('X-RateLimit-Remaining') ?? 100) <= 2 || h.has('Retry-After')) {
    const retry = h.get('Retry-After')
    const wait = Number(retry) > 0 ? now + Number(retry) * 1000 : Date.parse(retry ?? '') || now + 65000
    const reset = Number(h.get('X-RateLimit-Reset')) || 0
    allowed = Math.max(allowed, wait, reset * 1000 + 1000)
  }
  return allowed
}

// All users, list reads and public lookups share one queue in this server.
export async function request(url: string, payload: object, token?: string, signal?: AbortSignal) {
  const task = tail.then(async () => {
    for (let retry = 0; ; retry++) {
      await sleep(Math.max(0, next - Date.now()), undefined, { signal })
      const started = Date.now()
      next = started + 10_000
      const response = await fetch(url, {
        method: 'POST',
        body: JSON.stringify(payload),
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(30000)]) : AbortSignal.timeout(30000),
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          ...(token ? { Authorization: 'Bearer ' + token } : {}),
        },
      })
      next = resumeAt(started, response, Date.now())
      if ((response.status === 429 || response.status >= 500) && retry < 2) {
        await response.body?.cancel()
        continue
      }
      if (response.status === 401)
        throw new SyncError('AniList access expired. Please sign out and reconnect.')
      if (response.status === 404)
        throw new SyncError('List not found. Check the username and list privacy settings.')
      if (!response.ok) throw new SyncError('AniList could not complete the request. Try again later.')
      const body = await response.json()
      if (body.errors?.length)
        throw new SyncError('AniList could not return this data. Check list access and try again.')
      return body
    }
  })
  tail = task.then(
    () => {},
    () => {},
  )
  return task
}
type Query = <T>(query: string, variables?: object, token?: string) => Promise<T>
export function client(signal: AbortSignal): Query {
  return async (query, variables = {}, token) =>
    (await request(endpoint, { query, variables }, token, signal)).data
}

interface Entry {
  mediaId: number
  status: string
  score: number
  media: { title: { english: string | null; romaji: string }; genres: string[] } | null
}
interface Collection {
  MediaListCollection: { hasNextChunk: boolean; user: { name: string }; lists: { entries: Entry[] }[] }
}
export async function readList(query: Query, name: string, token?: string) {
  const id = token
    ? (await query<{ Viewer: { id: number } }>('query{Viewer{id}}', {}, token)).Viewer.id
    : undefined
  const entries = new Map<number, Rating>()
  for (let chunk = 1; ; chunk++) {
    const { MediaListCollection: list } = await query<Collection>(
      `query($id:Int,$name:String,$chunk:Int){
      MediaListCollection(userId:$id,userName:$name,type:ANIME,chunk:$chunk,perChunk:500){
        user{name} hasNextChunk lists{entries{mediaId status score(format:POINT_100)
          media{title{english romaji} genres}
        }}
      }
    }`,
      { id, name: id ? undefined : name, chunk },
      token,
    )
    if (!list?.lists)
      throw new SyncError('This list is unavailable. Check the username and privacy settings.')
    for (const group of list.lists)
      for (const e of group.entries) {
        entries.set(e.mediaId, {
          id: e.mediaId,
          status: e.status,
          score: e.score,
          title: e.media?.title.english || e.media?.title.romaji || 'Unknown title',
          genres: e.media?.genres ?? [],
        })
      }
    if (!list.hasNextChunk) return { name: list.user?.name ?? name, ratings: [...entries.values()] }
  }
}

interface Media {
  id: number
  title: { english: string | null; romaji: string }
  genres: string[]
  averageScore: number | null
  startDate: { year: number | null }
  format: string
  episodes: number | null
  coverImage: { extraLarge: string }
}
interface Seed {
  id: number
  recommendations: { nodes: { rating: number; mediaRecommendation: { id: number } | null }[] }
}
interface Page<T> {
  Page: { media: T[] }
}
const fields =
  'id title{english romaji} coverImage{extraLarge} genres averageScore startDate{year} format episodes'
function anime(m: Media): Anime {
  return {
    id: m.id,
    title: m.title.english || m.title.romaji,
    cover: m.coverImage.extraLarge,
    genres: m.genres,
    average: m.averageScore,
    year: m.startDate.year,
    format: m.format,
    episodes: m.episodes,
  }
}
const eligible =
  'type:ANIME,isAdult:false,status_in:[FINISHED,RELEASING],format_in:[TV,TV_SHORT,ONA,OVA,MOVIE]'

export async function recommend(
  query: Query,
  cache: Cache,
  ratings: Rating[],
  progress: (status: string) => void,
) {
  const budget = cache.production ? 150 : 24
  const seeds = favorites(ratings).slice(0, cache.production ? 24 : 5)
  const seen = new Set(ratings.map((r) => r.id))
  const votes: Record<number, Vote[]> = {}
  progress('Finding connections to your favorites…')
  const links = await cache.batch(
    'links',
    seeds.map((s) => s.id),
    5,
    async (ids) => {
      const { Page } = await query<Page<Seed>>(
        `query($ids:[Int]){
      Page(perPage:5){media(id_in:$ids,type:ANIME){id recommendations(perPage:15,sort:RATING_DESC){
        nodes{rating mediaRecommendation{id}}
      }}}
    }`,
        { ids },
      )
      return Page.media.map((m) => ({
        id: m.id,
        votes: m.recommendations.nodes.flatMap((n) =>
          n?.mediaRecommendation && n.rating > 0 ? [{ id: n.mediaRecommendation.id, rating: n.rating }] : [],
        ),
      }))
    },
  )
  for (const row of links) votes[row.id] = row.votes
  // Round robin ensures each favorite can contribute before the budget fills.
  const ids = new Set<number>()
  for (let i = 0; i < 15; i++)
    for (const seed of seeds) {
      const id = votes[seed.id]?.[i]?.id
      if (id && !seen.has(id) && ids.size < budget) ids.add(id)
    }
  progress('Scoring unseen anime…')
  const candidates = await cache.batch('anime', [...ids], 25, async (chunk) => {
    const { Page } = await query<Page<Media>>(
      `query($ids:[Int]){
      Page(perPage:25){media(id_in:$ids,${eligible}){${fields}}}
    }`,
      { ids: chunk },
    )
    return Page.media.map(anime)
  })
  // A small genre-based fallback handles new accounts or sparse social links.
  if (candidates.length < budget) {
    const genre = seeds[0]?.genres[0]
    for (let page = 1; page <= (cache.production ? 6 : 1) && candidates.length < budget; page++) {
      const key = 'v1:' + (genre ?? 'all') + ':' + page
      let popular = cache.read<Anime[]>('discovery', key)
      if (!popular) {
        const { Page } = await query<Page<Media>>(
          `query($genre:String,$page:Int){
          Page(page:$page,perPage:24){media(genre:$genre,${eligible},sort:POPULARITY_DESC){${fields}}}
        }`,
          { genre, page },
        )
        popular = Page.media.map(anime)
        cache.write('discovery', key, popular)
        cache.prune()
      }
      for (const m of popular)
        if (!seen.has(m.id) && !ids.has(m.id) && candidates.length < budget) {
          candidates.push(m)
          ids.add(m.id)
        }
      if (popular.length < 24) break
    }
  }
  return rank({ ratings, candidates, votes })
}

export async function checkComplete(query: Query, cache: Cache, roots: number[]) {
  return verify(
    roots,
    (ids) =>
      cache.batch('graph', ids, 25, async (chunk) => {
        const { Page } = await query<Page<MediaGraph>>(
          `query($ids:[Int]){
      Page(perPage:25){media(id_in:$ids){id status(version:2) source(version:3)
        relations{edges{relationType(version:2) node{id status(version:2)}}}
      }}
    }`,
          { ids: chunk },
        )
        return Page.media.map(compactGraph)
      }),
    cache.production ? 1200 : 60,
  )
}
