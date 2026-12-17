import { setTimeout as sleep } from 'node:timers/promises'
import { coverCdn, coverFilename } from '../src/cover-url.ts'
import type { Cache } from './cache.ts'

const maxBytes = 8 * 1024 * 1024
const maxAge = 7 * 86400
const imageTypes = new Set(['image/jpeg', 'image/png', 'image/webp'])
type Image = NonNullable<ReturnType<Cache['readCover']>>

function cacheAge(headers: Headers) {
  const control = headers.get('cache-control') ?? ''
  const directives = control
    .toLowerCase()
    .split(',')
    .map((part) => part.trim().split('=', 1)[0])
  if (directives.some((directive) => ['private', 'no-store', 'no-cache'].includes(directive))) return 0
  const ages = [...control.matchAll(/(?:^|,)\s*(?:s-)?max-age\s*=\s*"?(\d+)/gi)].map((match) =>
    Number(match[1]),
  )
  if (!ages.length) return 0
  const elapsed = Math.max(0, Number(headers.get('age')) || 0)
  return Math.max(0, Math.min(maxAge, Math.min(...ages) - elapsed))
}

export function createCoverLoader(cache: Cache) {
  const pending = new Map<string, Promise<Image | undefined>>()
  let nextStart = 0

  return async function load(filename: string) {
    if (!coverFilename.test(filename)) return
    const cached = cache.readCover(filename)
    if (cached) return cached
    const existing = pending.get(filename)
    if (existing) return existing
    if (pending.size >= 32) return

    // Pace CDN downloads separately from the AniList GraphQL queue.
    const start = Math.max(Date.now(), nextStart)
    nextStart = start + 500
    const download = (async () => {
      await sleep(Math.max(0, start - Date.now()))
      const response = await fetch(coverCdn + filename, {
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
      })
      const contentType = response.headers.get('content-type') ?? ''
      if (
        !response.ok ||
        !imageTypes.has(contentType) ||
        Number(response.headers.get('content-length')) > maxBytes
      ) {
        await response.body?.cancel()
        return
      }
      if (!response.body) return
      const expires = Date.now() + cacheAge(response.headers) * 1000

      const reader = response.body.getReader()
      const chunks: Uint8Array[] = []
      let size = 0
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        size += value.length
        if (size > maxBytes) {
          await reader.cancel()
          return
        }
        chunks.push(value)
      }
      if (!size) return
      const bytes = Buffer.concat(chunks, size)
      if (expires > Date.now()) cache.writeCover(filename, contentType, bytes, expires)
      return { content_type: contentType, bytes, expires }
    })().finally(() => pending.delete(filename))
    pending.set(filename, download)
    return download
  }
}
