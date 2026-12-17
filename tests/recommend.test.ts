import test from 'node:test'
import assert from 'node:assert/strict'
import type { Anime } from '../src/model.ts'
import { rank } from '../server/recommend.ts'
import { compactGraph, verify } from '../server/complete.ts'
import { Cache } from '../server/cache.ts'
import { readList, recommend } from '../server/anilist.ts'

function anime(id: number, genre: string): Anime {
  return {
    id,
    genres: [genre],
    title: String(id),
    cover: '',
    episodes: 1,
    year: null,
    average: 80,
    format: 'MOVIE',
  }
}
function rating(id: number, score: number, genre: string, prequels: number[] = []) {
  return { ...anime(id, genre), score, status: 'COMPLETED', prequels }
}
test('genre preferences and weighted votes can disagree while both exclude listed titles', () => {
  const candidates = [anime(1, 'Drama'), anime(2, 'Drama'), anime(3, 'Comedy'), anime(4, 'Action')]
  const ratings = [rating(1, 95, 'Drama'), rating(4, 90, 'Action'), rating(5, 25, 'Comedy')]
  const votes = { 1: [{ id: 3, rating: 200 }], 4: [{ id: 2, rating: 20 }], 5: [{ id: 2, rating: 999 }] }
  const { taste, community } = rank({ candidates, ratings, votes })
  assert.deepEqual(
    taste.map((m) => m.id),
    [2, 3],
  )
  assert.deepEqual(
    community.map((m) => m.id),
    [3, 2],
  )
  assert.ok(taste[1].affinity < 0)
  assert.equal(community[1].links.length, 1)
  ratings[0].score = 65
  assert.equal(rank({ candidates, ratings, votes }).community[0].id, 2)
})
test('tag affinity distinguishes titles with identical genres and AniList averages', () => {
  const timeTravel = { id: 1, name: 'Time Travel', rank: 100, spoiler: false }
  const revenge = { id: 2, name: 'Revenge', rank: 100, spoiler: false }
  const candidates = [
    { ...anime(2, 'Drama'), tags: [revenge] },
    anime(3, 'Drama'),
    { ...anime(4, 'Drama'), tags: [{ ...timeTravel, rank: 35 }] },
    { ...anime(5, 'Drama'), tags: [timeTravel] },
  ]
  const ratings = [
    { ...rating(1, 95, 'Drama'), tags: [timeTravel] },
    { ...rating(6, 25, 'Drama'), tags: [revenge] },
  ]
  const votes = { 1: [{ id: 2, rating: 10 }] }
  const { taste, community } = rank({ candidates, ratings, votes })
  assert.deepEqual(
    taste.map((m) => m.id),
    [5, 4, 3, 2],
  )
  assert.deepEqual(taste[0].sharedTags, ['Time Travel'])
  assert.deepEqual(
    community.map((m) => [m.id, m.match]),
    [
      [2, 89],
      [3, 44],
      [4, 44],
      [5, 44],
    ],
  )
})
test('cold starts use the AniList average', () => {
  const m = anime(2, 'Drama')
  const rankings = rank({ candidates: [m], ratings: [], votes: {} })
  assert.equal(rankings.community[0].match, 80)
  assert.equal(rankings.taste[0].match, 80)
})
test('list sync handles chunks, repeated custom lists and private media without losing IDs', async () => {
  let calls = 0
  const list = await readList(
    async <T>(query: string, variables?: object, token?: string) => {
      assert.equal(token, 'mock')
      assert.match(query, /MediaListCollection/)
      calls++
      assert.deepEqual(variables, { id: 12, name: undefined, chunk: calls })
      const entry = {
        mediaId: calls,
        status: 'COMPLETED',
        score: 91,
        media:
          calls === 1
            ? {
                genres: ['Adventure'],
                tags: [
                  { id: 1, name: 'Time Travel', rank: 80 },
                  { id: 2, name: 'Plot Reveal', rank: 90, isMediaSpoiler: true },
                  { id: 3, name: 'Hidden Identity', rank: 90, isGeneralSpoiler: true },
                  { id: 4, name: 'Unranked', rank: null },
                  null,
                ],
                title: { romaji: 'A', english: 'Localized A' },
                relations: mediaGraph(1, 'ORIGINAL', [
                  ['PREQUEL', 12],
                  ['SIDE_STORY', 13],
                ]).relations,
              }
            : null,
      }
      return {
        MediaListCollection: {
          user: { name: 'Example' },
          hasNextChunk: calls === 1,
          lists: [{ entries: [entry] }, { entries: [entry] }],
        },
      } as T
    },
    { id: 12, name: 'Example' },
    'mock',
  )
  assert.equal(calls, 2)
  assert.equal(list.ratings.length, 2)
  assert.equal(list.ratings[0].title, 'A')
  assert.equal(list.ratings[0].score, 91)
  assert.equal(list.ratings[1].id, 2)
  assert.deepEqual(list.ratings[0].tags, [
    { id: 1, name: 'Time Travel', rank: 80, spoiler: false },
    { id: 2, name: 'Plot Reveal', rank: 90, spoiler: true },
    { id: 3, name: 'Hidden Identity', rank: 90, spoiler: true },
  ])
  assert.deepEqual(list.ratings[1].tags, [])
  assert.deepEqual(
    list.ratings.map((entry) => entry.prequels),
    [[12], null],
  )
})

function mediaGraph(id: number, source: string, edges: [string, number, string?][], status = 'FINISHED') {
  return {
    id,
    type: 'ANIME',
    status,
    source,
    relations: {
      edges: edges.map(([relationType, id, status = 'FINISHED']) => ({
        relationType,
        node: { id, type: relationType === 'SOURCE' ? 'MANGA' : 'ANIME', status },
      })),
    },
  }
}

function graph(id: number, source: string, edges: [string, number, string?][]) {
  return compactGraph(mediaGraph(id, source, edges))
}

function catalogMedia(
  id: number,
  title: { romaji: string; english?: string; nativeStylised?: string },
  edges: [string, number, string?][] = [],
  year = 2020,
) {
  return {
    id,
    title,
    genres: ['Drama'],
    averageScore: 80,
    startDate: { year },
    format: 'TV',
    episodes: 12,
    coverImage: { extraLarge: '' },
    relations: mediaGraph(id, 'ORIGINAL', edges).relations,
  }
}

test('both rankings require a watched prequel chain and keep only the next season', async () => {
  const cache = new Cache(':memory:', false)
  const catalog = [
    catalogMedia(4, { romaji: 'The Last Chapter' }, [['PREQUEL', 3]], 2023),
    catalogMedia(1, { romaji: 'The First Chapter' }),
    catalogMedia(2, { romaji: 'A Completely Different Title' }, [['PREQUEL', 1]], 2021),
    catalogMedia(3, { romaji: 'The Third Chapter' }, [['PREQUEL', 2]], 2022),
    catalogMedia(5, { romaji: 'A Parallel Sequel' }, [['PREQUEL', 1]], 2022),
    catalogMedia(6, { romaji: 'A Side Story' }, [['PARENT', 1]]),
    catalogMedia(7, { romaji: 'A Sequel Without Its Prequel in the Pool' }, [['PREQUEL', 9]]),
  ]
  cache.write('links', 'v1:1', {
    id: 1,
    votes: [
      { id: 4, rating: 10 },
      { id: 5, rating: 5 },
    ],
  })
  const query = async <T>(query: string, variables?: object) => {
    const { ids } = variables as { ids?: number[] }
    if (query.includes('recommendations(')) return { Page: { media: [] } } as T
    return { Page: { media: ids ? catalog.filter((m) => ids.includes(m.id)) : catalog } } as T
  }
  const first = rating(1, 95, 'Drama')
  const second = rating(2, 90, 'Drama', [1])
  try {
    for (const { history, expected } of [
      { history: [], expected: [1, 6] },
      { history: [{ ...first, status: 'CURRENT' }], expected: [6] },
      { history: [first], expected: [2, 6] },
      { history: [first, { ...second, status: 'CURRENT' }], expected: [5, 6] },
      { history: [{ ...first, status: 'REPEATING' }, second], expected: [3, 6] },
      { history: [second], expected: [1, 6] },
    ]) {
      const rankings = await recommend(query, cache, history, () => {})
      for (const list of Object.values(rankings))
        assert.deepEqual(
          list.map((m) => m.id).sort((a, b) => a - b),
          expected,
        )
    }
  } finally {
    cache.db.close()
  }
})

test('recommendations exclude sequels of drops from both community links and popularity', async () => {
  const cache = new Cache(':memory:', false)
  const ratings = [{ ...rating(1, 80, 'Drama'), status: 'DROPPED' }, rating(2, 95, 'Drama')]
  const nodes = [
    mediaGraph(
      1,
      'MANGA',
      [
        ['SEQUEL', 3],
        ['SIDE_STORY', 6],
      ],
      'CANCELLED',
    ),
    mediaGraph(3, 'MANGA', [['SEQUEL', 4]]),
    mediaGraph(4, 'MANGA', [['SEQUEL', 5]]),
    mediaGraph(5, 'MANGA', [['SEQUEL', 3]]),
  ]
  // A pre-upgrade graph entry does not contain the links needed for a dropped title.
  cache.write('graph', 'v1:1', { id: 1, finished: false, next: [] })
  const candidates = [4, 5, 6, 7].map((id) => catalogMedia(id, { romaji: String(id) }))
  const requested: number[] = []
  try {
    const rankings = await recommend(
      async <T>(query: string, variables?: object) => {
        const { ids = [] } = variables as { ids?: number[] }
        if (query.includes('source(version:3)'))
          return { Page: { media: nodes.filter((node) => ids.includes(node.id)) } } as T
        if (query.includes('recommendations('))
          return {
            Page: {
              media: [
                {
                  id: 2,
                  recommendations: {
                    nodes: [4, 7].map((id) => ({ rating: 5, mediaRecommendation: { id } })),
                  },
                },
              ],
            },
          } as T
        requested.push(...ids)
        return {
          Page: { media: ids.length ? candidates.filter((m) => ids.includes(m.id)) : candidates },
        } as T
      },
      cache,
      ratings,
      () => {},
    )
    assert.deepEqual(requested, [7])
    for (const list of Object.values(rankings))
      assert.deepEqual(new Set(list.map((m) => m.id)), new Set([6, 7]))
  } finally {
    cache.db.close()
  }
})

test('shared catalog records retain localized titles, tag scores and revealable spoilers', async () => {
  const cache = new Cache(':memory:', false)
  const titles = { romaji: 'Romaji candidate', english: 'English candidate', nativeStylised: 'ネイティブ' }
  const timeTravel = { id: 1, name: 'Time Travel', rank: 100 }
  const plotReveal = { id: 2, name: 'Plot Reveal', rank: 100, isMediaSpoiler: true }
  const hiddenIdentity = { id: 3, name: 'Hidden Identity', rank: 100, isGeneralSpoiler: true }
  const secretEnding = { id: 4, name: 'Secret Ending', rank: 75, isMediaSpoiler: true }
  const watched = { ...catalogMedia(1, titles), tags: [timeTravel, plotReveal, hiddenIdentity] }
  const catalog = [
    { ...catalogMedia(2, titles), tags: [{ ...timeTravel, rank: 25 }, plotReveal] },
    {
      ...catalogMedia(3, { romaji: 'Romaji fallback' }),
      genres: ['Drama', 'Mystery'],
      tags: [secretEnding, hiddenIdentity],
    },
  ]
  cache.write('links', 'v1:1', { id: 1, votes: [{ id: 2, rating: 4 }] })
  cache.write('anime', 'v5:2', {
    ...anime(2, 'Drama'),
    titles,
    tags: [
      { ...timeTravel, rank: 25 },
      { id: 2, name: null, rank: 100 },
    ],
    prequels: [],
    releaseDate: 20200101,
  })
  cache.write('discovery', 'v5:Drama:1', [
    {
      ...anime(3, 'Drama'),
      titles: { romaji: 'Romaji fallback' },
      genres: ['Drama', 'Mystery'],
      tags: [{ id: 3, name: null, rank: 100 }],
      prequels: [],
      releaseDate: 20200101,
    },
  ])
  let catalogRequests = 0
  try {
    for (const [language, expectedTitle] of [
      ['ROMAJI', titles.romaji],
      ['ENGLISH', titles.english],
      ['NATIVE_STYLISED', titles.nativeStylised],
    ]) {
      const query = async <T>(query: string, variables?: object) => {
        assert.match(query, /tags\{id name rank isGeneralSpoiler isMediaSpoiler\}/)
        if (query.includes('MediaListCollection'))
          return {
            MediaListCollection: {
              user: { name: 'Example', options: { titleLanguage: language } },
              hasNextChunk: false,
              lists: [{ entries: [{ mediaId: 1, status: 'COMPLETED', score: 90, media: watched }] }],
            },
          } as T
        catalogRequests++
        return { Page: { media: 'ids' in (variables ?? {}) ? [catalog[0]] : [catalog[1]] } } as T
      }
      const { ratings, titleLanguage } = await readList(query, { name: 'Example' })
      const { community, taste } = await recommend(query, cache, ratings, () => {}, titleLanguage)
      assert.deepEqual(
        community.map((m) => m.title),
        [expectedTitle, 'Romaji fallback'],
      )
      assert.deepEqual(community[0].links, [{ title: expectedTitle, votes: 4 }])
      assert.deepEqual(
        taste.map(({ id, affinity, sharedTags, spoilerTags }) => ({ id, affinity, sharedTags, spoilerTags })),
        [
          { id: 2, affinity: 77, sharedTags: ['Time Travel'], spoilerTags: ['Plot Reveal'] },
          { id: 3, affinity: 52, sharedTags: [], spoilerTags: ['Hidden Identity', 'Secret Ending'] },
        ],
      )
    }
    assert.equal(catalogRequests, 2)
  } finally {
    cache.db.close()
  }
})

test('follow anime sequels, their sources and source sequels, ignoring spinoffs and alternatives', async () => {
  const nodes = [
    graph(1, 'ORIGINAL', [['SEQUEL', 2]]),
    graph(2, 'MANGA', [['SOURCE', 3]]),
    graph(3, 'ORIGINAL', [['SEQUEL', 4]]),
    graph(4, 'ORIGINAL', [['SEQUEL', 5, 'HIATUS']]),
    graph(6, 'ORIGINAL', [
      ['SPIN_OFF', 7, 'RELEASING'],
      ['ALTERNATIVE', 8, 'NOT_YET_RELEASED'],
    ]),
    graph(9, 'MANGA', []),
    graph(10, 'MANGA', [['SOURCE', 3]]),
    graph(11, 'ORIGINAL', [['SEQUEL', 11]]),
    graph(12, 'ORIGINAL', [['SEQUEL', 13]]),
  ]
  const load = async (ids: number[]) => nodes.filter((n) => ids.includes(n.id))
  const roots = [1, 6, 9, 10, 11, 12]
  assert.deepEqual(await verify(roots, load, 100), new Set([6]))
  nodes[3] = graph(4, 'ORIGINAL', [])
  assert.deepEqual(await verify(roots, load, 100), new Set([1, 6, 10]))
  assert.deepEqual(await verify(roots, load, 6), new Set([6]))
})
test('cache requests only missing and expired IDs and enforces development bounds', async () => {
  const cache = new Cache(':memory:', false)
  const calls: number[][] = []
  const load = async (ids: number[]) => {
    calls.push(ids)
    return ids.map((id) => ({ id }))
  }
  await cache.batch('anime', [1, 1, 2], 25, load)
  await cache.batch('anime', [1, 2, 3], 25, load)
  cache.db.prepare('UPDATE records SET fetched=0 WHERE key=?').run('v6:2')
  await cache.batch('anime', [1, 2, 3], 25, load)
  assert.deepEqual(calls, [[1, 2], [3], [2]])
  await cache.batch(
    'anime',
    Array.from({ length: 34 }, (_, i) => i + 1),
    25,
    load,
  )
  assert.equal(cache.db.prepare('SELECT COUNT(*) AS n FROM records').get()?.n, 30)
  cache.db.close()
})

test('request scheduling respects a lower limit, Retry-After and the later reset time', async () => {
  const { resumeAt } = await import('../server/anilist.ts')
  const response = (headers: Record<string, string>, status = 200) => new Response(null, { headers, status })
  assert.equal(resumeAt(1000, response({ 'X-RateLimit-Limit': '90' }), 1100), 11000)
  assert.equal(resumeAt(1000, response({ 'X-RateLimit-Limit': '5' }), 1100), 25000)
  assert.equal(resumeAt(1000, response({ 'Retry-After': '45' }, 429), 1100), 46100)
  assert.equal(resumeAt(1000, response({ 'Retry-After': '45', 'X-RateLimit-Reset': '70' }, 429), 1100), 71000)
  assert.equal(resumeAt(1000, response({ 'X-RateLimit-Remaining': '1' }), 1100), 66100)
})
