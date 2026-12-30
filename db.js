// Opens the SQLite database (data/game.db, never inside ./public).
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

const DATA_DIR = process.env.DATA_DIR || path.join(import.meta.dirname, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

export const db = new DatabaseSync(path.join(DATA_DIR, 'game.db'));
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  PRAGMA busy_timeout = 3000;
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password TEXT NOT NULL,
    avatar TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS runs (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    track TEXT NOT NULL,
    laps INTEGER NOT NULL,
    time_ms INTEGER NOT NULL,
    lap_ms INTEGER NOT NULL,
    car TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS endurance (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    stages INTEGER NOT NULL,
    time_ms INTEGER NOT NULL,
    car TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS garage (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    cars TEXT NOT NULL
  );

  -- Rewards (v2.1). Only new tables: the ones above are as v2.0 made them.
  -- A driver's balance is always the sum of coin_log, and UNIQUE stops anything being paid twice.
  CREATE TABLE IF NOT EXISTS coin_log (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    ref TEXT NOT NULL,
    amount INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    UNIQUE (user_id, kind, ref)
  );
  CREATE TABLE IF NOT EXISTS looks_owned (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    look TEXT NOT NULL,
    worn INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, look)
  );
  CREATE TABLE IF NOT EXISTS medals (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    track TEXT NOT NULL,
    level INTEGER NOT NULL,
    lap_ms INTEGER,
    PRIMARY KEY (user_id, track)
  );
  CREATE TABLE IF NOT EXISTS goals (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    id INTEGER NOT NULL,
    kind TEXT NOT NULL,
    have INTEGER NOT NULL,
    PRIMARY KEY (user_id, id)
  );
  CREATE TABLE IF NOT EXISTS week_card (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    no INTEGER NOT NULL,
    stamps INTEGER NOT NULL,
    day INTEGER
  );
  -- One row per driver: the switch, and what the daily goals and gifts count from.
  CREATE TABLE IF NOT EXISTS reward_state (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    is_on INTEGER NOT NULL,
    since INTEGER NOT NULL,
    races INTEGER NOT NULL,
    tough INTEGER NOT NULL,
    goal_seq INTEGER NOT NULL,
    goals_day INTEGER,
    guest_id TEXT UNIQUE
  );
  -- What happened and when, for tools/measures.js. Guests have a random visitor name.
  CREATE TABLE IF NOT EXISTS race_events (
    id INTEGER PRIMARY KEY,
    who TEXT NOT NULL,
    event TEXT NOT NULL,
    ref TEXT NOT NULL,
    mode TEXT,
    track TEXT,
    place INTEGER,
    goals_open INTEGER,
    rewards_on INTEGER,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS race_events_who ON race_events (who, created_at);
  CREATE INDEX IF NOT EXISTS runs_board ON runs (track, laps, time_ms);
  CREATE INDEX IF NOT EXISTS sessions_user ON sessions (user_id);
`);
