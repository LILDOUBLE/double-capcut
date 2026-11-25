import Database from 'better-sqlite3';
import type { Database as BetterSqlite3Database, RunResult } from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { SCHEMA_SQL, INDEXES_SQL } from './schema.js';
import { migrateLegacyConstraints } from './legacy-migration.js';

// ---------------------------------------------------------------------------
// Helper exports
// ---------------------------------------------------------------------------

export function projectsRoot(): string {
  return path.join(os.homedir(), 'Documents', 'CINEGEN');
}

export function projectDir(id: string): string {
  return path.join(projectsRoot(), id);
}

export function generateId(): string {
  return crypto.randomUUID();
}

export function timestamp(): string {
  return new Date().toISOString();
}

/**
 * Creates the full directory structure for a project.
 *
 *   ~/Documents/CINEGEN/{id}/
 *   ├── media/generated/
 *   ├── media/imported/
 *   ├── .cache/thumbnails/
 *   ├── .cache/filmstrips/
 *   ├── .cache/waveforms/
 *   └── .cache/proxies/
 */
export function ensureProjectDirs(id: string): void {
  const root = projectDir(id);
  const dirs = [
    path.join(root, 'media', 'generated'),
    path.join(root, 'media', 'imported'),
    path.join(root, '.cache', 'thumbnails'),
    path.join(root, '.cache', 'filmstrips'),
    path.join(root, '.cache', 'waveforms'),
    path.join(root, '.cache', 'proxies'),
  ];
  for (const dir of dirs) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

// ---------------------------------------------------------------------------
// ProjectDatabase class
// ---------------------------------------------------------------------------

export class ProjectDatabase {
  private readonly db: BetterSqlite3Database;

  constructor(projectId: string) {
    ensureProjectDirs(projectId);
    const dbPath = path.join(projectDir(projectId), 'project.db');
    this.db = new Database(dbPath);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('foreign_keys = ON');
    this.initSchema();
  }

  /**
   * Runs SCHEMA_SQL and INDEXES_SQL to create all tables and indexes if they
   * do not already exist.
   */
  initSchema(): void {
    this.db.exec(SCHEMA_SQL);
    this.db.exec(INDEXES_SQL);
    // Lightweight column migrations for DBs created before a column existed.
    // SQLite throws if the column is already there — safe to ignore.
    for (const ddl of [
      `ALTER TABLE timelines ADD COLUMN subtitles TEXT NOT NULL DEFAULT '[]'`,
      `ALTER TABLE clips ADD COLUMN fade_in REAL NOT NULL DEFAULT 0`,
      `ALTER TABLE clips ADD COLUMN fade_out REAL NOT NULL DEFAULT 0`,
      `ALTER TABLE clips ADD COLUMN pos_x REAL NOT NULL DEFAULT 0`,
      `ALTER TABLE clips ADD COLUMN pos_y REAL NOT NULL DEFAULT 0`,
      `ALTER TABLE clips ADD COLUMN scale REAL NOT NULL DEFAULT 1`,
      `ALTER TABLE clips ADD COLUMN rotation REAL NOT NULL DEFAULT 0`,
      `ALTER TABLE clips ADD COLUMN rotate_x REAL NOT NULL DEFAULT 0`,
      `ALTER TABLE clips ADD COLUMN rotate_y REAL NOT NULL DEFAULT 0`,
      `ALTER TABLE clips ADD COLUMN stabilize INTEGER NOT NULL DEFAULT 0`,
      `ALTER TABLE clips ADD COLUMN frame_interpolation INTEGER NOT NULL DEFAULT 0`,
      `ALTER TABLE clips ADD COLUMN anim_in TEXT`,
      `ALTER TABLE clips ADD COLUMN anim_out TEXT`,
      `ALTER TABLE clips ADD COLUMN anim_duration REAL NOT NULL DEFAULT 0.5`,
      `ALTER TABLE clips ADD COLUMN brightness REAL NOT NULL DEFAULT 0`,
      `ALTER TABLE clips ADD COLUMN contrast REAL NOT NULL DEFAULT 0`,
      `ALTER TABLE clips ADD COLUMN saturate REAL NOT NULL DEFAULT 0`,
      `ALTER TABLE clips ADD COLUMN temperature REAL NOT NULL DEFAULT 0`,
      `ALTER TABLE clips ADD COLUMN mix_mode TEXT`,
      `ALTER TABLE clips ADD COLUMN mask_type TEXT`,
      `ALTER TABLE clips ADD COLUMN mask_feather REAL NOT NULL DEFAULT 0`,
      `ALTER TABLE clips ADD COLUMN mask_invert INTEGER NOT NULL DEFAULT 0`,
      `ALTER TABLE clips ADD COLUMN speed_mode TEXT`,
      `ALTER TABLE clips ADD COLUMN voice_mode TEXT`,
      `ALTER TABLE clips ADD COLUMN cutout_mode TEXT`,
      `ALTER TABLE clips ADD COLUMN cutout_bg_color TEXT`,
      `ALTER TABLE clips ADD COLUMN sound_effect TEXT`,
      `ALTER TABLE clips ADD COLUMN pitch REAL NOT NULL DEFAULT 1`,
      `ALTER TABLE clips ADD COLUMN pan REAL NOT NULL DEFAULT 0`,
      `ALTER TABLE clips ADD COLUMN denoise INTEGER NOT NULL DEFAULT 0`,
      `ALTER TABLE clips ADD COLUMN eq_low REAL NOT NULL DEFAULT 0`,
      `ALTER TABLE clips ADD COLUMN eq_mid REAL NOT NULL DEFAULT 0`,
      `ALTER TABLE clips ADD COLUMN eq_high REAL NOT NULL DEFAULT 0`,
      `ALTER TABLE clips ADD COLUMN compress INTEGER NOT NULL DEFAULT 0`,
      `ALTER TABLE clips ADD COLUMN reverb REAL NOT NULL DEFAULT 0`,
      `ALTER TABLE clips ADD COLUMN crop_top REAL NOT NULL DEFAULT 0`,
      `ALTER TABLE clips ADD COLUMN crop_bottom REAL NOT NULL DEFAULT 0`,
      `ALTER TABLE clips ADD COLUMN crop_left REAL NOT NULL DEFAULT 0`,
      `ALTER TABLE clips ADD COLUMN crop_right REAL NOT NULL DEFAULT 0`,
      `ALTER TABLE clips ADD COLUMN blur REAL NOT NULL DEFAULT 0`,
      `ALTER TABLE clips ADD COLUMN sharpen REAL NOT NULL DEFAULT 0`,
      `ALTER TABLE clips ADD COLUMN color_preset TEXT`,
      `ALTER TABLE clips ADD COLUMN curves TEXT`,
      `ALTER TABLE clips ADD COLUMN color_wheels TEXT`,
      `ALTER TABLE clips ADD COLUMN lut_path TEXT`,
      `ALTER TABLE clips ADD COLUMN highlights REAL`,
      `ALTER TABLE clips ADD COLUMN shadows REAL`,
      `ALTER TABLE clips ADD COLUMN fade_amount REAL`,
      `ALTER TABLE keyframes ADD COLUMN easing TEXT`,
      `ALTER TABLE tracks ADD COLUMN ducking INTEGER NOT NULL DEFAULT 0`,
      `ALTER TABLE tracks ADD COLUMN is_duck_target INTEGER NOT NULL DEFAULT 0`,
    ]) {
      try {
        this.db.exec(ddl);
      } catch { /* column already exists */ }
    }
    this.rebuildLegacyConstraintTables()
  }

  /**
   * Old databases carry legacy CHECK constraints on keyframes.property
   * (only opacity/volume) and transitions.type (only 3 dissolve-era types).
   * CREATE TABLE IF NOT EXISTS cannot fix an existing table, so detect the
   * stale CHECK via sqlite_master and rebuild the table without it.
   */
  private rebuildLegacyConstraintTables(): void {
    migrateLegacyConstraints(this.db, INDEXES_SQL)
  }

  /**
   * Executes a SELECT query and returns all matching rows typed as T.
   */
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): T[] {
    const stmt = this.db.prepare(sql);
    return stmt.all(...(params ?? [])) as T[];
  }

  /**
   * Executes a SELECT query and returns the first matching row typed as T,
   * or undefined if no rows match.
   */
  queryOne<T = Record<string, unknown>>(sql: string, params?: unknown[]): T | undefined {
    const stmt = this.db.prepare(sql);
    return stmt.get(...(params ?? [])) as T | undefined;
  }

  /**
   * Executes an INSERT / UPDATE / DELETE statement and returns the RunResult.
   */
  run(sql: string, params?: unknown[]): RunResult {
    const stmt = this.db.prepare(sql);
    return stmt.run(...(params ?? []));
  }

  /**
   * Wraps the provided function in a SQLite transaction. The transaction is
   * committed on success and rolled back on exception.
   */
  transaction<T>(fn: () => T): T {
    return this.db.transaction(fn)();
  }

  /**
   * Closes the underlying database connection.
   */
  close(): void {
    this.db.close();
  }
}
