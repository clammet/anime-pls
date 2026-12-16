import type { DatabaseSync } from 'node:sqlite'
import type { ExcludedAnime, Preferences } from '../src/model.ts'

export function preferenceStore(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS preferences (
      account_id INTEGER PRIMARY KEY,
      blind INTEGER NOT NULL DEFAULT 0,
      complete INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS exclusions (
      account_id INTEGER NOT NULL,
      anime_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      PRIMARY KEY (account_id, anime_id)
    );
  `)
  const read = db.prepare('SELECT blind, complete FROM preferences WHERE account_id = ?')
  const update = (field: keyof Preferences) =>
    db.prepare(`
      INSERT INTO preferences (account_id, ${field}) VALUES (?, ?)
      ON CONFLICT(account_id) DO UPDATE SET ${field} = excluded.${field}
    `)
  const updates = { blind: update('blind'), complete: update('complete') }
  const exclusions = db.prepare(
    'SELECT anime_id AS id, title FROM exclusions WHERE account_id = ? ORDER BY title COLLATE NOCASE, anime_id',
  )
  const exclude = db.prepare(`
    INSERT INTO exclusions (account_id, anime_id, title) VALUES (?, ?, ?)
    ON CONFLICT(account_id, anime_id) DO UPDATE SET title = excluded.title
  `)
  const restore = db.prepare('DELETE FROM exclusions WHERE account_id = ? AND anime_id = ?')
  return {
    read(accountId: number): Preferences {
      const row = read.get(accountId)
      return { blind: row?.blind === 1, complete: row?.complete === 1 }
    },
    write(accountId: number, field: keyof Preferences, value: boolean) {
      updates[field].run(accountId, Number(value))
    },
    excluded(accountId: number): ExcludedAnime[] {
      return exclusions.all(accountId).map((row) => ({ id: Number(row.id), title: String(row.title) }))
    },
    exclude(accountId: number, anime: ExcludedAnime) {
      exclude.run(accountId, anime.id, anime.title)
    },
    restore(accountId: number, id: number) {
      restore.run(accountId, id)
    },
  }
}
