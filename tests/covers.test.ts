import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { coverCdn, coverPath } from '../src/cover-url.ts'
import { Cache } from '../server/cache.ts'
import { createCoverLoader } from '../server/covers.ts'

test('cover loader shares downloads and stores only cacheable AniList images', async (t) => {
  const filename = 'bx123-cover.jpg'
  const uncachedFilename = 'bx456-cover.jpg'
  const bytes = Uint8Array.from([0xff, 0xd8, 0xff, 0xd9])
  const fetch = t.mock.method(globalThis, 'fetch', async (url: string) => {
    assert.ok(url === coverCdn + filename || url === coverCdn + uncachedFilename)
    return new Response(bytes, {
      headers: {
        'Content-Type': 'image/jpeg',
        'Cache-Control': url.endsWith(uncachedFilename) ? 'no-store' : 'public, max-age=3600',
        Age: '3590',
      },
    })
  })
  const directory = mkdtempSync(join(tmpdir(), 'anime-pls-covers-'))
  const cache = new Cache(join(directory, 'development.sqlite'), false)
  t.after(() => {
    cache.db.close()
    rmSync(directory, { recursive: true, force: true })
  })
  const load = createCoverLoader(cache)
  assert.equal(coverPath(coverCdn + filename), '/api/cover/' + filename)
  assert.equal(coverPath('https://example.org/' + filename), undefined)
  assert.equal(await load('../' + filename), undefined)

  const images = await Promise.all([load(filename), load(filename)])
  assert.deepEqual(images[0]?.bytes, Buffer.from(bytes))
  assert.deepEqual(images[1], images[0])
  assert.equal(fetch.mock.callCount(), 1)

  const stored = await createCoverLoader(cache)(filename)
  assert.deepEqual(stored?.bytes, Buffer.from(bytes))
  assert.deepEqual(readFileSync(join(directory, 'development-covers', filename)), Buffer.from(bytes))
  assert.deepEqual(Object.keys(cache.db.prepare('SELECT * FROM covers').get()!).sort(), [
    'content_type',
    'expires',
    'filename',
  ])
  assert.ok(stored.expires <= Date.now() + 10_000)
  assert.equal(fetch.mock.callCount(), 1)
  assert.ok(await load(uncachedFilename))
  assert.equal(cache.readCover(uncachedFilename), undefined)
  assert.equal(existsSync(join(directory, 'development-covers', uncachedFilename)), false)
})

test('cover loader accepts a Sakura Quest-sized image and bounds downloads without a content length', async (t) => {
  const filename = 'bx97903-x34aD15XP8hZ.jpg'
  const size = 5_726_771
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    const headers = { 'Content-Type': 'image/jpeg' }
    if (url === coverCdn + filename) {
      return new Response(new Uint8Array(size), { headers: { ...headers, 'Content-Length': String(size) } })
    }
    return new Response(new Uint8Array(8 * 1024 * 1024 + 1), { headers })
  })
  const cache = new Cache(':memory:', false)
  t.after(() => cache.db.close())
  const load = createCoverLoader(cache)

  assert.equal((await load(filename))?.bytes.length, size)
  assert.equal(await load('bx456-oversized.jpg'), undefined)
})
