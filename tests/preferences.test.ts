import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { preferenceStore } from '../server/preferences.ts'

test('preferences persist per AniList account and update independently', () => {
  const directory = mkdtempSync(join(tmpdir(), 'anime-pls-preferences-'))
  try {
    const file = join(directory, 'preferences.sqlite')
    {
      using db = new DatabaseSync(file)
      const preferences = preferenceStore(db)
      assert.deepEqual(preferences.read(1), { blind: false, complete: false })
      preferences.write(1, 'blind', true)
      preferences.write(1, 'complete', true)
      preferences.write(2, 'complete', true)
    }
    {
      using db = new DatabaseSync(file)
      const preferences = preferenceStore(db)
      assert.deepEqual(preferences.read(1), { blind: true, complete: true })
      assert.deepEqual(preferences.read(2), { blind: false, complete: true })
      preferences.write(1, 'complete', false)
      assert.deepEqual(preferences.read(1), { blind: true, complete: false })
      assert.deepEqual(preferences.read(2), { blind: false, complete: true })
    }
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test('exclusions persist and can be restored without affecting another account', () => {
  const directory = mkdtempSync(join(tmpdir(), 'anime-pls-exclusions-'))
  try {
    const file = join(directory, 'preferences.sqlite')
    {
      using db = new DatabaseSync(file)
      const preferences = preferenceStore(db)
      preferences.exclude(1, { id: 42, title: 'A' })
      preferences.exclude(1, { id: 42, title: 'A' })
      preferences.exclude(2, { id: 42, title: 'A' })
      preferences.exclude(2, { id: 43, title: 'B' })
    }
    {
      using db = new DatabaseSync(file)
      const preferences = preferenceStore(db)
      assert.deepEqual(preferences.excluded(1), [{ id: 42, title: 'A' }])
      preferences.restore(1, 42)
      preferences.restore(1, 42)
      assert.deepEqual(preferences.excluded(1), [])
      assert.deepEqual(preferences.excluded(2), [
        { id: 42, title: 'A' },
        { id: 43, title: 'B' },
      ])
    }
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})
