import { setTimeout as sleep } from 'node:timers/promises'
import type { Anime, MediaTag, Rating, Vote } from '../src/model.ts'
import { preferredTitle, type MediaTitles, type TitleLanguage } from '../src/titles.ts'
import type { Cache } from './cache.ts'
import { compactGraph, relatedAnime, verify, type MediaGraph, type RelationEdges } from './complete.ts'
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

interface AniListTag {
  id: number
  name: string
  rank: number | null
  isGeneralSpoiler: boolean | null
  isMediaSpoiler: boolean | null
}
type AniListTags = (AniListTag | null)[] | null

interface Entry {
  mediaId: number
  status: string
  score: number
  media: {
    title: MediaTitles | null
    genres: string[]
    tags: AniListTags
    relations: RelationEdges | null
  } | null
}
interface WatchEntry extends Rating {
  prequels: number[] | null
}
interface Collection {
  MediaListCollection: {
    hasNextChunk: boolean
    user: { name: string; options: { titleLanguage: TitleLanguage | null } | null } | null
    lists: { entries: Entry[] }[]
  }
}
const titleFields = `romaji english native
  romajiStylised:romaji(stylised:true) englishStylised:english(stylised:true) nativeStylised:native(stylised:true)`
const relationFields = 'relations{edges{relationType(version:2) node{id type}}}'
const tagFields = 'tags{id name rank isGeneralSpoiler isMediaSpoiler}'

function mediaTags(tags: AniListTags | undefined): MediaTag[] {
  return (tags ?? []).flatMap((tag) => {
    if (!tag?.rank || tag.rank < 1 || tag.rank > 100) return []
    const { id, name, rank, isGeneralSpoiler, isMediaSpoiler } = tag
    return [{ id, name, rank, spoiler: Boolean(isGeneralSpoiler || isMediaSpoiler) }]
  })
}

export async function readViewer(query: Query, token: string) {
  const { Viewer } = await query<{ Viewer: { id: number; name: string } | null }>(
    'query{Viewer{id name}}',
    {},
    token,
  )
  if (!Viewer || !Number.isSafeInteger(Viewer.id) || Viewer.id <= 0 || !Viewer.name)
    throw new SyncError('Couldn’t identify your AniList account. Try again in a moment.')
  return Viewer
}
export async function readList(query: Query, { id, name }: { id?: number; name: string }, token?: string) {
  const entries = new Map<number, WatchEntry>()
  let titleLanguage: TitleLanguage = 'ROMAJI'
  for (let chunk = 1; ; chunk++) {
    const { MediaListCollection: list } = await query<Collection>(
      `query($id:Int,$name:String,$chunk:Int){
      MediaListCollection(userId:$id,userName:$name,type:ANIME,chunk:$chunk,perChunk:500){
        user{name options{titleLanguage}} hasNextChunk lists{entries{mediaId status score(format:POINT_100)
          media{title{${titleFields}} genres ${tagFields} ${relationFields}}
        }}
      }
    }`,
      { id, name: id ? undefined : name, chunk },
      token,
    )
    if (!list?.lists)
      throw new SyncError('This list is unavailable. Check the username and privacy settings.')
    if (chunk === 1) titleLanguage = list.user?.options?.titleLanguage ?? 'ROMAJI'
    for (const group of list.lists)
      for (const e of group.entries) {
        entries.set(e.mediaId, {
          id: e.mediaId,
          status: e.status,
          score: e.score,
          title: preferredTitle(e.media?.title, titleLanguage) ?? 'Unknown title',
          genres: e.media?.genres ?? [],
          tags: mediaTags(e.media?.tags),
          prequels: e.media?.relations ? relatedAnime(e.media.relations, 'PREQUEL') : null,
        })
      }
    if (!list.hasNextChunk)
      return { name: list.user?.name ?? name, titleLanguage, ratings: [...entries.values()] }
  }
}

interface Media {
  id: number
  title: MediaTitles
  genres: string[]
  tags: AniListTags
  averageScore: number | null
  startDate: { year: number | null; month: number | null; day: number | null }
  format: string
  episodes: number | null
  coverImage: { extraLarge: string }
  relations: RelationEdges | null
}
interface Seed {
  id: number
  recommendations: { nodes: { rating: number; mediaRecommendation: { id: number } | null }[] }
}
interface Page<T> {
  Page: { media: T[] }
}
const fields = `id title{${titleFields}} coverImage{extraLarge} genres averageScore startDate{year month day}
  format episodes ${tagFields} ${relationFields}`
type CatalogAnime = Omit<Anime, 'title'> & {
  titles: MediaTitles
  tags: MediaTag[]
  prequels: number[]
  releaseDate: number
}
function anime(m: Media): CatalogAnime {
  const { year, month, day } = m.startDate
  return {
    id: m.id,
    titles: m.title,
    cover: m.coverImage.extraLarge,
    genres: m.genres,
    tags: mediaTags(m.tags),
    average: m.averageScore,
    year,
    format: m.format,
    episodes: m.episodes,
    prequels: relatedAnime(m.relations, 'PREQUEL'),
    releaseDate: year ? year * 10000 + (month ?? 12) * 100 + (day ?? 31) : Number.MAX_SAFE_INTEGER,
  }
}
const eligible =
  'type:ANIME,isAdult:false,status_in:[FINISHED,RELEASING],format_in:[TV,TV_SHORT,ONA,OVA,MOVIE]'

function loadGraph(query: Query, cache: Cache, ids: number[]) {
  return cache.batch('graph', ids, 25, async (chunk) => {
    const { Page } = await query<Page<MediaGraph>>(
      `query($ids:[Int]){
      Page(perPage:25){media(id_in:$ids){id status(version:2) source(version:3)
        relations{edges{relationType(version:2) node{id type status(version:2)}}}
      }}
    }`,
      { ids: chunk },
    )
    return Page.media.map(compactGraph)
  })
}

function seasonSelector(ratings: WatchEntry[]) {
  const watched = new Map(
    ratings
      .filter((r) => r.status === 'COMPLETED' || r.status === 'REPEATING')
      .map((r) => [r.id, r.prequels]),
  )
  const families = new Map<number, number[] | null>()
  function watchedRoots(id: number): number[] | null {
    if (families.has(id)) return families.get(id)!
    const prequels = watched.get(id)
    if (!prequels) return null
    families.set(id, null) // A cycle cannot establish a viewing order.
    const roots = seriesRoots(id, prequels)
    families.set(id, roots)
    return roots
  }
  function seriesRoots(id: number, prequels: number[]): number[] | null {
    if (!prequels.length) return [id]
    const roots = new Set<number>()
    for (const prequel of prequels) {
      const previous = watchedRoots(prequel)
      if (!previous) return null
      for (const root of previous) roots.add(root)
    }
    return [...roots]
  }

  return (candidates: CatalogAnime[]) => {
    const represented = new Set<number>()
    const selected = new Set<number>()
    // When several branches are next, keep the earliest release for the series.
    for (const m of candidates.toSorted((a, b) => a.releaseDate - b.releaseDate || a.id - b.id)) {
      const roots = seriesRoots(m.id, m.prequels)
      if (!roots || roots.some((id) => represented.has(id))) continue
      for (const id of roots) represented.add(id)
      selected.add(m.id)
    }
    return candidates.filter((m) => selected.has(m.id))
  }
}

export async function recommend(
  query: Query,
  cache: Cache,
  ratings: WatchEntry[],
  progress: (status: string) => void,
  titleLanguage?: TitleLanguage,
) {
  const budget = cache.production ? 150 : 24
  const seeds = favorites(ratings).slice(0, cache.production ? 24 : 5)
  const seen = new Set(ratings.map((r) => r.id))
  const checked = new Set(ratings.filter((r) => r.status === 'DROPPED').map((r) => r.id))
  let frontier = [...checked]
  if (frontier.length) progress('Checking sequels of dropped anime…')
  while (frontier.length) {
    const graph = await loadGraph(query, cache, frontier)
    frontier = []
    for (const { sequels } of graph) {
      for (const id of sequels) {
        seen.add(id)
        if (checked.has(id)) continue
        checked.add(id)
        frontier.push(id)
      }
    }
  }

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
  const selectSeasons = seasonSelector(ratings)
  let selected = selectSeasons(candidates)
  // A small genre-based fallback handles new accounts or sparse social links.
  if (selected.length < budget) {
    const genre = seeds[0]?.genres[0]
    for (let page = 1; page <= (cache.production ? 6 : 1) && selected.length < budget; page++) {
      const key = 'v6:' + (genre ?? 'all') + ':' + page
      let popular = cache.read<CatalogAnime[]>('discovery', key)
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
        if (!seen.has(m.id) && !ids.has(m.id)) {
          candidates.push(m)
          ids.add(m.id)
        }
      selected = selectSeasons(candidates)
      if (popular.length < 24) break
    }
  }
  return rank({
    ratings,
    candidates: selected.slice(0, budget).map(({ prequels, releaseDate, ...m }) => ({
      ...m,
      title: preferredTitle(m.titles, titleLanguage) ?? 'Unknown title',
    })),
    votes,
  })
}

export async function checkComplete(query: Query, cache: Cache, roots: number[]) {
  return verify(roots, (ids) => loadGraph(query, cache, ids), cache.production ? 1200 : 60)
}
