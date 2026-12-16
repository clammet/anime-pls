import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { coverFilename } from '../src/cover-url.ts'

const day = 86400000
const versions: Record<string, number> = { anime: 3, graph: 2 }
type CoverMetadata = { content_type: string; expires: number }
// Public data only. Each projection has its own version, freshness and budget.
// Schema changes to one projection leave unrelated records intact.
export class Cache {
  db: DatabaseSync
  production: boolean
  private coverDirectory: string

  constructor(file: string, production: boolean) {
    this.production = production
    this.coverDirectory = join(dirname(file), basename(file, '.sqlite') + '-covers')
    this.db = new DatabaseSync(file)
    this.db.exec(`
      PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS records (
        kind TEXT NOT NULL, key TEXT NOT NULL, fetched INTEGER NOT NULL, payload TEXT NOT NULL,
        PRIMARY KEY(kind,key)
      );
      CREATE INDEX IF NOT EXISTS freshness ON records(kind,fetched);
      CREATE TABLE IF NOT EXISTS covers (
        filename TEXT PRIMARY KEY NOT NULL, expires INTEGER NOT NULL, content_type TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS cover_expiry ON covers(expires);
    `)
    this.prune()
    this.pruneCovers()
  }

  private get coverLimit() {
    return this.production ? 500 : 24
  }

  prune() {
    this.db.prepare('DELETE FROM records WHERE fetched < ?').run(Date.now() - 14 * day)
    for (const [kind, cap] of Object.entries(
      this.production
        ? { anime: 5000, graph: 10000, links: 1000, discovery: 40 }
        : { anime: 30, graph: 60, links: 6, discovery: 2 },
    )) {
      this.db
        .prepare(
          'DELETE FROM records WHERE kind=? AND rowid IN (SELECT rowid FROM records WHERE kind=? ORDER BY fetched DESC LIMIT -1 OFFSET ?)',
        )
        .run(kind, kind, cap)
    }
  }
  pruneCovers() {
    this.evictCovers()
    const kept = new Set(
      this.db
        .prepare('SELECT filename FROM covers')
        .all()
        .map((row) => row.filename),
    )
    let files
    try {
      files = readdirSync(this.coverDirectory, { withFileTypes: true })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
      throw error
    }
    for (const file of files) {
      const isCoverFile = coverFilename.test(file.name)
      const isTemporary = file.name.endsWith('.tmp') && coverFilename.test(file.name.slice(0, -4))
      if (file.isFile() && (isTemporary || (isCoverFile && !kept.has(file.name)))) {
        rmSync(join(this.coverDirectory, file.name), { force: true })
      }
    }
  }
  private evictCovers() {
    const now = Date.now()
    const evicted = this.db
      .prepare(
        `DELETE FROM covers
        WHERE expires <= ? OR rowid IN (
          SELECT rowid FROM covers WHERE expires > ? ORDER BY rowid DESC LIMIT -1 OFFSET ?
        ) RETURNING filename`,
      )
      .all(now, now, this.coverLimit)
    for (const { filename } of evicted) {
      if (typeof filename === 'string' && coverFilename.test(filename)) {
        rmSync(join(this.coverDirectory, filename), { force: true })
      }
    }
  }
  readCover(filename: string) {
    if (!coverFilename.test(filename)) return
    const metadata = this.db
      .prepare('SELECT content_type, expires FROM covers WHERE filename=? AND expires>?')
      .get(filename, Date.now()) as CoverMetadata | undefined
    if (!metadata) return
    try {
      return { ...metadata, bytes: readFileSync(join(this.coverDirectory, filename)) }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      this.db.prepare('DELETE FROM covers WHERE filename=?').run(filename)
    }
  }
  private writeCoverFile(filename: string, bytes: Uint8Array) {
    mkdirSync(this.coverDirectory, { recursive: true })
    const target = join(this.coverDirectory, filename)
    const temporary = target + '.tmp'
    try {
      writeFileSync(temporary, bytes)
      renameSync(temporary, target)
    } finally {
      rmSync(temporary, { force: true })
    }
  }
  writeCover(filename: string, contentType: string, bytes: Uint8Array, expires: number) {
    if (!coverFilename.test(filename)) return
    this.writeCoverFile(filename, bytes)
    this.db.prepare('INSERT OR REPLACE INTO covers VALUES(?,?,?)').run(filename, expires, contentType)
    this.evictCovers()
  }
  read<T>(kind: string, key: string, ttl = day): T | undefined {
    const row = this.db
      .prepare('SELECT payload FROM records WHERE kind=? AND key=? AND fetched>?')
      .get(kind, key, Date.now() - ttl)
    if (row) return JSON.parse(row.payload as string)
  }
  write(kind: string, key: string, data: unknown) {
    this.db
      .prepare('INSERT OR REPLACE INTO records VALUES(?,?,?,?)')
      .run(kind, key, Date.now(), JSON.stringify(data))
  }
  async batch<T extends { id: number }>(
    kind: string,
    ids: number[],
    size: number,
    load: (missing: number[]) => Promise<T[]>,
  ) {
    const found = new Map<number, T>()
    const missing: number[] = []
    const prefix = 'v' + (versions[kind] ?? 1) + ':'
    for (const id of new Set(ids)) {
      const row = this.read<T | null>(kind, prefix + id, kind === 'links' ? 3 * day : day)
      if (row === undefined) missing.push(id)
      else if (row) found.set(id, row)
    }
    for (let i = 0; i < missing.length; i += size) {
      const chunk = missing.slice(i, i + size)
      for (const row of await load(chunk)) found.set(row.id, row)
      for (const id of chunk) this.write(kind, prefix + id, found.get(id) ?? null)
      this.prune()
    }
    return [...found.values()]
  }
}
