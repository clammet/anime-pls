import type { Library, Rankings, Rating, PickResult } from '../src/model.ts'

// Zero means unrated on AniList. Use weak evidence for implicit feedback.
function weight(entry: Rating) {
  if (entry.score > 0) return (entry.score - 60) / 40
  if (entry.status === 'DROPPED') return -0.35
  return ['COMPLETED', 'REPEATING'].includes(entry.status) ? 0.25 : 0
}
export function favorites(ratings: Rating[]) {
  return ratings.filter((r) => weight(r) > 0).sort((a, b) => weight(b) - weight(a) || a.id - b.id)
}

type Profile<Key> = Map<Key, { total: number; count: number }>

function addPreference<Key>(profile: Profile<Key>, key: Key, weight: number) {
  const { total, count } = profile.get(key) ?? { total: 0, count: 0 }
  profile.set(key, { total: total + weight, count: count + 1 })
}

function affinities<Key>(profile: Profile<Key>, minimumScale: number) {
  const values = new Map<Key, number>()
  let scale = minimumScale
  for (const [key, { total, count }] of profile) {
    if (!total) continue
    const value = total / Math.sqrt(1 + count)
    values.set(key, value)
    scale = Math.max(scale, Math.abs(value))
  }
  for (const [key, value] of values) values.set(key, value / scale)
  return values
}

export function rank({ ratings, candidates, votes }: Library): Rankings {
  const seen = new Set(ratings.map((r) => r.id))
  const genres: Profile<string> = new Map()
  const tags: Profile<number> = new Map()
  const links = new Map<number, { strength: number; reasons: PickResult['links'] }>()
  for (const r of ratings) {
    const w = weight(r)
    if (!w) continue
    for (const genre of r.genres) addPreference(genres, genre, w)
    for (const tag of r.tags ?? []) addPreference(tags, tag.id, w * (tag.rank / 100))
    if (w < 0) continue
    for (const { id, rating } of votes[r.id] ?? []) {
      if (rating <= 0) continue
      const link = links.get(id) ?? { strength: 0, reasons: [] }
      link.strength += w * Math.log1p(rating)
      link.reasons.push({ title: r.title, votes: rating })
      links.set(id, link)
    }
  }
  const genreAffinities = affinities(genres, 0.1)
  const genreAffinity = (genre: string) => genreAffinities.get(genre) ?? 0
  // A weak tag signal should stay weak even when it is the strongest in the list.
  const tagAffinities = affinities(tags, 1)
  const tagShare = tagAffinities.size ? (genres.size ? 0.5 : 1) : 0
  const pool = candidates.filter((m) => !seen.has(m.id))
  const peak = Math.max(0, ...pool.map((m) => links.get(m.id)?.strength ?? 0))
  const results: Rankings = { taste: [], community: [] }
  for (const { tags: mediaTags = [], ...m } of pool) {
    const shared = m.genres
      .filter((g) => genreAffinity(g) > 0)
      .sort((a, b) => genreAffinity(b) - genreAffinity(a))
    const genreFit =
      m.genres.reduce((sum, genre) => sum + genreAffinity(genre), 0) / Math.max(1, m.genres.length)
    const matchingTags: { name: string; contribution: number }[] = []
    let tagFit = 0
    let totalRelevance = 0
    for (const tag of mediaTags) {
      const affinity = tagAffinities.get(tag.id)
      if (affinity === undefined) continue
      const relevance = tag.rank / 100
      const contribution = affinity * relevance
      tagFit += contribution
      totalRelevance += relevance
      if (contribution > 0 && !tag.spoiler) matchingTags.push({ name: tag.name, contribution })
    }
    tagFit /= Math.max(1, totalRelevance)
    const fit = (1 - tagShare) * genreFit + tagShare * tagFit
    const quality = m.average ?? 60
    const link = links.get(m.id)
    const info = {
      ...m,
      shared,
      sharedTags: matchingTags
        .sort((a, b) => b.contribution - a.contribution)
        .slice(0, 3)
        .map((tag) => tag.name),
      spoilerTags: mediaTags
        .filter((tag) => tag.spoiler)
        .sort((a, b) => b.rank - a.rank)
        .map((tag) => tag.name),
      affinity: Math.round(100 * fit),
      complete: false,
      links: link?.reasons ?? [],
    }
    const taste = genres.size || tagShare ? quality * 0.55 + 45 * (0.5 + 0.5 * fit) : quality
    results.taste.push({ ...info, match: Math.round(taste) })
    // Fall back to AniList's weighted score when there are no links to favorites.
    const community = peak === 0 ? quality : quality * 0.55 + (45 * (link?.strength ?? 0)) / peak
    results.community.push({ ...info, match: Math.round(community) })
  }
  for (const list of Object.values(results)) {
    list.sort((a, b) => b.match - a.match || (b.average ?? 0) - (a.average ?? 0))
  }
  return results
}
