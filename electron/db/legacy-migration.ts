/**
 * One-time structural migration for legacy project DBs.
 *
 * Old databases carry CHECK constraints that the 31-transition /
 * multi-property-keyframe era violated:
 *   - keyframes.property was limited to ('opacity', 'volume')
 *   - transitions.type was limited to ('dissolve','fadeToBlack','fadeFromBlack')
 * CREATE TABLE IF NOT EXISTS cannot fix an existing table, so detect the
 * stale CHECK via sqlite_master and rebuild the table in place without it.
 *
 * Kept free of any better-sqlite3 import so tests can run it against the
 * built-in node:sqlite driver (the app ships an Electron-ABI native module
 * that plain Node/Vitest cannot load).
 */

/** Minimal surface of better-sqlite3 / node:sqlite used here. */
export interface SqliteLike {
  exec(sql: string): void
  prepare(sql: string): { get(...params: unknown[]): unknown; all?(...params: unknown[]): unknown[] }
}

const REBUILDS: ReadonlyArray<{ table: string; create: string; columns: string }> = [
  {
    table: 'keyframes',
    columns: 'id, clip_id, time, property, value, easing',
    create: `CREATE TABLE keyframes_new (
  id       TEXT PRIMARY KEY,
  clip_id  TEXT NOT NULL REFERENCES clips(id) ON DELETE CASCADE,
  time     REAL NOT NULL,
  property TEXT NOT NULL,
  value    REAL NOT NULL,
  easing   TEXT
)`,
  },
  {
    table: 'transitions',
    columns: 'id, timeline_id, type, duration, clip_a_id, clip_b_id',
    create: `CREATE TABLE transitions_new (
  id          TEXT PRIMARY KEY,
  timeline_id TEXT NOT NULL REFERENCES timelines(id) ON DELETE CASCADE,
  type        TEXT NOT NULL,
  duration    REAL NOT NULL,
  clip_a_id   TEXT,
  clip_b_id   TEXT
)`,
  },
]

/**
 * Rebuilds any legacy table that still carries a CHECK constraint and then
 * re-applies `indexesSql` (table rebuilds drop their indexes).
 */
export function migrateLegacyConstraints(db: SqliteLike, indexesSql: string): void {
  for (const { table, create, columns } of REBUILDS) {
    const row = db
      .prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?`)
      .get(table) as { sql: string } | undefined
    if (!row || !row.sql.includes('CHECK')) continue
    // Only copy columns that actually exist on the legacy table (later-added
    // columns like `easing` may not be there yet if this runs standalone).
    // Parsed from sqlite_master DDL: PRAGMA statements are not always
    // prepare()-able across better-sqlite3 / node:sqlite.
    const cols = columns
      .split(',')
      .map((c) => c.trim())
      .filter((c) => new RegExp(`(^|[\\s(])${c}[\\s,)\\[]`, 'i').test(row.sql))
      .join(', ')
    db.exec('PRAGMA foreign_keys = OFF')
    try {
      db.exec('BEGIN')
      db.exec(create)
      db.exec(`INSERT INTO ${table}_new (${cols}) SELECT ${cols} FROM ${table}`)
      db.exec(`DROP TABLE ${table}`)
      db.exec(`ALTER TABLE ${table}_new RENAME TO ${table}`)
      db.exec('COMMIT')
    } catch {
      db.exec('ROLLBACK')
    } finally {
      db.exec('PRAGMA foreign_keys = ON')
    }
  }
  db.exec(indexesSql)
}
