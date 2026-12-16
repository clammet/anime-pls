import test from 'node:test'
import assert from 'node:assert/strict'
import type { Anime, Rating } from '../src/model.ts'
import { rank } from '../server/recommend.ts'
import { compactGraph, verify } from '../server/complete.ts'
import { Cache } from '../server/cache.ts'
import { readList } from '../server/anilist.ts'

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
function rating(id: number, score: number, genre: string): Rating {
  return { ...anime(id, genre), score, status: 'COMPLETED' }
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
      if (query.includes('Viewer')) return { Viewer: { id: 12 } } as T
      calls++
      assert.deepEqual(variables, { id: 12, name: undefined, chunk: calls })
      const entry = {
        mediaId: calls,
        status: 'COMPLETED',
        score: 91,
        media: calls === 1 ? { genres: ['Adventure'], title: { romaji: 'A', english: null } } : null,
      }
      return {
        MediaListCollection: {
          user: { name: 'Example' },
          hasNextChunk: calls === 1,
          lists: [{ entries: [entry] }, { entries: [entry] }],
        },
      } as T
    },
    '',
    'mock',
  )
  assert.equal(calls, 2)
  assert.equal(list.ratings.length, 2)
  assert.equal(list.ratings[0].title, 'A')
  assert.equal(list.ratings[0].score, 91)
  assert.equal(list.ratings[1].id, 2)
})

function graph(id: number, source: string, edges: [string, number, string?][]) {
  return compactGraph({
    id,
    type: 'ANIME',
    status: 'FINISHED',
    source,
    relations: {
      edges: edges.map(([relationType, id, status = 'FINISHED']) => ({ relationType, node: { id, status } })),
    },
  })
}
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
  cache.db.prepare('UPDATE records SET fetched=0 WHERE key=?').run('v1:2')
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
