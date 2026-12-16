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

export function rank({ ratings, candidates, votes }: Library): Rankings {
  const seen = new Set(ratings.map((r) => r.id))
  const profile = new Map<string, number>()
  const support = new Map<string, number>()
  const links = new Map<number, { strength: number; reasons: PickResult['links'] }>()
  for (const r of ratings) {
    const w = weight(r)
    if (!w) continue
    for (const genre of r.genres) {
      profile.set(genre, (profile.get(genre) ?? 0) + w)
      support.set(genre, (support.get(genre) ?? 0) + 1)
    }
    if (w < 0) continue
    for (const { id, rating } of votes[r.id] ?? []) {
      if (rating <= 0) continue
      const link = links.get(id) ?? { strength: 0, reasons: [] }
      link.strength += w * Math.log1p(rating)
      link.reasons.push({ title: r.title, votes: rating })
      links.set(id, link)
    }
  }
  // Normalize by evidence so a single rating doesn't dominate a well-known genre.
  for (const [g, p] of profile) profile.set(g, p / Math.sqrt(1 + support.get(g)!))
  const max = Math.max(0.1, ...Array.from(profile.values(), Math.abs))
  const affinity = (g: string) => (profile.get(g) ?? 0) / max
  const pool = candidates.filter((m) => !seen.has(m.id))
  const peak = Math.max(0, ...pool.map((m) => links.get(m.id)?.strength ?? 0))
  const results: Rankings = { taste: [], community: [] }
  for (const m of pool) {
    const shared = m.genres.filter((g) => affinity(g) > 0).sort((a, b) => affinity(b) - affinity(a))
    const fit = m.genres.reduce((s, g) => s + affinity(g), 0) / Math.max(1, m.genres.length)
    const quality = m.average ?? 60
    const link = links.get(m.id)
    const info = {
      ...m,
      shared,
      affinity: Math.round(100 * fit),
      complete: false,
      links: link?.reasons ?? [],
    }
    const taste = profile.size ? quality * 0.55 + 45 * (0.5 + 0.5 * fit) : quality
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
