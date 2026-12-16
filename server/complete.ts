export interface Chain {
  id: number
  finished: boolean
  next: number[]
  sequels: number[]
}
export interface RelationEdges {
  edges: { relationType: string; node: { id: number; type: string; status?: string | null } | null }[]
}
export interface MediaGraph {
  id: number
  status: string | null
  source: string | null
  relations: RelationEdges | null
}

export function relatedAnime(relations: RelationEdges | null | undefined, type: 'PREQUEL' | 'SEQUEL') {
  return (
    relations?.edges?.flatMap(({ relationType, node }) =>
      relationType === type && node?.type === 'ANIME' ? [node.id] : [],
    ) ?? []
  )
}

export function compactGraph(m: MediaGraph): Chain {
  const edges = m.relations?.edges?.filter((e) => ['SEQUEL', 'SOURCE'].includes(e.relationType))
  const sequels = relatedAnime(m.relations, 'SEQUEL')
  // An adaptation without a linked source can't be verified.
  const sourceKnown = m.source === 'ORIGINAL' || edges?.some((e) => e.relationType === 'SOURCE')
  const next =
    m.status === 'FINISHED' && sourceKnown && edges?.every((e) => e.node?.status === 'FINISHED')
      ? edges.map((e) => e.node!.id)
      : undefined
  return { id: m.id, finished: next !== undefined, next: next ?? [], sequels }
}

// Breadth-first requests use the same batch for multiple roots. Missing data,
// truncated branches and cycles never count as evidence of completion.
export async function verify(roots: number[], get: (ids: number[]) => Promise<Chain[]>, limit: number) {
  const graph = new Map<number, Chain>()
  const requested = new Set<number>()
  let frontier = roots
  while (frontier.length && requested.size < limit) {
    const ids = [...new Set(frontier)].filter((id) => !requested.has(id)).slice(0, limit - requested.size)
    if (!ids.length) break
    ids.forEach((id) => requested.add(id))
    frontier = []
    for (const node of await get(ids)) {
      graph.set(node.id, node)
      if (node.finished) frontier.push(...node.next)
    }
  }
  const memo = new Map<number, boolean>()
  function done(id: number): boolean {
    if (memo.has(id)) return memo.get(id)!
    memo.set(id, false)
    const node = graph.get(id)
    const ok = !!node?.finished && node.next.every(done)
    memo.set(id, ok)
    return ok
  }
  return new Set(roots.filter(done))
}
