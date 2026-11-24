// @vitest-environment node
/**
 * migrateLegacyConstraints rebuilds keyframes/transitions tables that carry
 * legacy CHECK constraints (transitions.type limited to 3 dissolve-era types,
 * keyframes.property limited to opacity/volume). CREATE TABLE IF NOT EXISTS
 * cannot fix an existing table, so the migration detects the stale CHECK via
 * sqlite_master and rebuilds in place.
 *
 * The migration module is driver-agnostic (SqliteLike); this test runs it
 * against node:sqlite because the app's better-sqlite3 ships an Electron-ABI
 * native module plain Vitest cannot load.
 */
import { describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { migrateLegacyConstraints } from '@/../electron/db/legacy-migration'

const FRESH_KEYFRAMES = `CREATE TABLE keyframes (
  id       TEXT PRIMARY KEY,
  clip_id  TEXT NOT NULL,
  time     REAL NOT NULL,
  property TEXT NOT NULL,
  value    REAL NOT NULL
)`
const FRESH_TRANSITIONS = `CREATE TABLE transitions (
  id          TEXT PRIMARY KEY,
  timeline_id TEXT NOT NULL,
  type        TEXT NOT NULL,
  duration    REAL NOT NULL,
  clip_a_id   TEXT,
  clip_b_id   TEXT
)`

const LEGACY_KEYFRAMES = `CREATE TABLE keyframes (
  id       TEXT PRIMARY KEY,
  clip_id  TEXT NOT NULL,
  time     REAL NOT NULL,
  property TEXT NOT NULL CHECK(property IN ('opacity', 'volume')),
  value    REAL NOT NULL
)`
const LEGACY_TRANSITIONS = `CREATE TABLE transitions (
  id          TEXT PRIMARY KEY,
  timeline_id TEXT NOT NULL,
  type        TEXT NOT NULL CHECK(type IN ('dissolve', 'fadeToBlack', 'fadeFromBlack')),
  duration    REAL NOT NULL,
  clip_a_id   TEXT,
  clip_b_id   TEXT
)`

function makeDb(tables: { keyframes: string; transitions: string }): DatabaseSync {
  const db = new DatabaseSync(':memory:')
  // FK parent stubs (the migration re-enables foreign_keys at the end).
  db.exec(`CREATE TABLE timelines (id TEXT PRIMARY KEY)`)
  db.exec(`CREATE TABLE clips (id TEXT PRIMARY KEY)`)
  db.exec(tables.keyframes)
  db.exec(tables.transitions)
  db.exec(`INSERT INTO timelines VALUES ('tl1')`)
  db.exec(`INSERT INTO clips VALUES ('c1')`)
  return db
}

function tableSql(db: DatabaseSync, table: string): string {
  const row = db
    .prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?`)
    .get(table) as { sql: string } | undefined
  return row?.sql ?? ''
}

describe('migrateLegacyConstraints', () => {
  it('leaves fresh (CHECK-free) tables untouched', () => {
    const db = makeDb({ keyframes: FRESH_KEYFRAMES, transitions: FRESH_TRANSITIONS })
    migrateLegacyConstraints(db as never, '')
    expect(tableSql(db, 'keyframes')).not.toContain('CHECK')
    expect(tableSql(db, 'transitions')).not.toContain('CHECK')
  })

  it('rebuilds legacy tables, preserves rows, and accepts new values', () => {
    const db = makeDb({ keyframes: LEGACY_KEYFRAMES, transitions: LEGACY_TRANSITIONS })
    db.exec(`INSERT INTO keyframes VALUES ('k1','c1',1,'opacity',0.5)`)
    db.exec(`INSERT INTO transitions VALUES ('t1','tl1','dissolve',0.7,'a','b')`)

    migrateLegacyConstraints(db as never, '')

    expect(tableSql(db, 'keyframes')).not.toContain('CHECK')
    expect(tableSql(db, 'transitions')).not.toContain('CHECK')

    // Data survived the rebuild.
    expect(
      (db.prepare(`SELECT value AS v FROM keyframes WHERE id='k1'`).get() as { v: number }).v,
    ).toBe(0.5)
    expect(
      (db.prepare(`SELECT duration AS d FROM transitions WHERE id='t1'`).get() as { d: number }).d,
    ).toBe(0.7)

    // The values that used to throw SQLITE_CONSTRAINT_CHECK now save.
    expect(() =>
      db.exec(`INSERT INTO transitions VALUES ('t2','tl1','flashWhite',0.5,'a','b')`),
    ).not.toThrow()
    expect(() => db.exec(`INSERT INTO keyframes VALUES ('k2','c1',2,'posX',120,'quadOut')`)).not.toThrow()
  })

  it('re-applies indexes after rebuilding', () => {
    const db = makeDb({ keyframes: LEGACY_KEYFRAMES, transitions: LEGACY_TRANSITIONS })
    migrateLegacyConstraints(db as never, `CREATE INDEX IF NOT EXISTS idx_kf_clip ON keyframes(clip_id);`)
    const idx = db
      .prepare(`SELECT name FROM sqlite_master WHERE type='index' AND name='idx_kf_clip'`)
      .get()
    expect(idx).toBeTruthy()
  })

  it('is idempotent', () => {
    const db = makeDb({ keyframes: LEGACY_KEYFRAMES, transitions: LEGACY_TRANSITIONS })
    migrateLegacyConstraints(db as never, '')
    expect(() => migrateLegacyConstraints(db as never, '')).not.toThrow()
    expect(tableSql(db, 'keyframes')).not.toContain('CHECK')
  })
})
