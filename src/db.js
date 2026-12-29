import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS matches (
  match_id   TEXT PRIMARY KEY,
  match_type TEXT NOT NULL,
  timestamp  INTEGER,
  forfeit    INTEGER NOT NULL DEFAULT 0,
  raw_json   TEXT NOT NULL,
  fetched_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS match_clubs (
  match_id      TEXT NOT NULL REFERENCES matches(match_id),
  club_id       TEXT NOT NULL,
  name          TEXT,
  goals         INTEGER,
  goals_against INTEGER,
  wins          INTEGER,
  losses        INTEGER,
  ties          INTEGER,
  result        INTEGER,
  winner_by_dnf INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (match_id, club_id)
);

CREATE TABLE IF NOT EXISTS player_stats (
  match_id         TEXT NOT NULL REFERENCES matches(match_id),
  club_id          TEXT NOT NULL,
  player_id        TEXT NOT NULL,
  player_name      TEXT,
  pos              TEXT,
  did_not_play     INTEGER NOT NULL DEFAULT 0,
  rating           REAL,
  seconds_played   INTEGER,
  goals            INTEGER,
  assists          INTEGER,
  shots            INTEGER,
  passes_made      INTEGER,
  pass_attempts    INTEGER,
  tackles_made     INTEGER,
  tackle_attempts  INTEGER,
  saves            INTEGER,
  red_cards        INTEGER,
  clean_sheets_any INTEGER,
  mom              INTEGER,
  PRIMARY KEY (match_id, player_id)
);

-- Matches already announced on Discord, so a restart never reposts.
CREATE TABLE IF NOT EXISTS posted_matches (
  match_id  TEXT PRIMARY KEY REFERENCES matches(match_id),
  posted_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT
);

-- One row per session recap posted, keyed by the session's ID, with "-2" and
-- so on added when a session that reopened ends again.
CREATE TABLE IF NOT EXISTS session_recaps (
  first_match_id TEXT PRIMARY KEY,
  last_match_id  TEXT NOT NULL,
  posted_at      TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Highest milestone already announced (or silently recorded) per player and stat.
CREATE TABLE IF NOT EXISTS milestones (
  player_name TEXT NOT NULL,
  stat        TEXT NOT NULL,
  level       INTEGER NOT NULL,
  PRIMARY KEY (player_name, stat)
);

-- /tonight lists. poll_id is the interaction ID and is part of each button's ID.
CREATE TABLE IF NOT EXISTS tonight_polls (
  poll_id    TEXT PRIMARY KEY,
  time_label TEXT,
  created_by TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS tonight_responses (
  poll_id    TEXT NOT NULL REFERENCES tonight_polls(poll_id),
  user_id    TEXT NOT NULL,
  name       TEXT NOT NULL,
  status     TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (poll_id, user_id)
);

-- Per-player averages that skip did-not-play appearances.
CREATE VIEW IF NOT EXISTS player_averages AS
SELECT club_id,
       player_id,
       player_name,
       COUNT(*)            AS matches_played,
       ROUND(AVG(rating), 2) AS avg_rating,
       ROUND(AVG(goals), 2)  AS avg_goals,
       ROUND(AVG(assists), 2) AS avg_assists
FROM player_stats
WHERE did_not_play = 0
GROUP BY club_id, player_id;
`;

// Changes made after the first release, applied in order. PRAGMA user_version
// is how many have run. Only ever add to the end.
const MIGRATIONS = [
  // 1: EA's season totals, the last copy fetched. Used by /card.
  `CREATE TABLE season_stats (
    player_name     TEXT PRIMARY KEY,
    position        TEXT,
    games           INTEGER,
    win_rate        REAL,
    goals           INTEGER,
    assists         INTEGER,
    avg_rating      REAL,
    motm            INTEGER,
    red_cards       INTEGER,
    pass_success    REAL,
    tackle_success  REAL,
    shot_success    REAL,
    tackles_made    INTEGER,
    clean_sheets_gk INTEGER,
    fetched_at      INTEGER NOT NULL
  )`,
  // 2: EA's all-time club record, the last good copy. Used by the clock feed.
  `CREATE TABLE club_record (
    club_id       TEXT PRIMARY KEY,
    division      INTEGER NOT NULL,
    best_division INTEGER NOT NULL,
    won           INTEGER NOT NULL,
    drawn         INTEGER NOT NULL,
    lost          INTEGER NOT NULL,
    goals_for     INTEGER NOT NULL,
    goals_against INTEGER NOT NULL,
    fetched_at    INTEGER NOT NULL
  )`,
  // 3: every time a session ended, and the recap messages posted, so they can
  // be edited. A session that reopens ends again with "-2" on its end_id.
  // match_ids is what the message covers, comma-separated. continued is 1 once
  // the message has been cut down because the session reopened.
  `CREATE TABLE session_ends (
    end_id     TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    ended_at   INTEGER NOT NULL,
    manual     INTEGER NOT NULL
  );
  CREATE TABLE recap_messages (
    end_id     TEXT PRIMARY KEY,
    message_id TEXT NOT NULL,
    match_ids  TEXT NOT NULL,
    continued  INTEGER NOT NULL DEFAULT 0
  )`,
];

const versionOf = (db) => db.prepare('PRAGMA user_version').get().user_version;

// Backs the database up before its first change. A failed backup stops the
// migration. The name doesn't match daily backups, so it's never cleaned up.
function migrate(db, { backupDir, hasData, log }) {
  const from = versionOf(db);
  if (from >= MIGRATIONS.length) return;
  if (hasData) {
    mkdirSync(backupDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const file = join(backupDir, `before-migration-${from + 1}-${stamp}.db`);
    if (existsSync(file)) rmSync(file);
    db.prepare('VACUUM INTO ?').run(file);
    log(`backed up database to ${file} before updating it`);
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    // Read again inside the lock, in case another process got here first.
    for (let v = versionOf(db); v < MIGRATIONS.length; v++) {
      db.exec(MIGRATIONS[v]);
      db.exec(`PRAGMA user_version = ${v + 1}`);
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function getMeta(db, key) {
  return db.prepare('SELECT value FROM meta WHERE key = ?').get(key)?.value ?? null;
}

export function setMeta(db, key, value) {
  db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(key, String(value));
}

export function openDb(path, { backupDir = join(dirname(path), 'backups'), log = console.log } = {}) {
  const db = new DatabaseSync(path);
  const hasData = Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'matches'").get());
  try {
    migrate(db, { backupDir, hasData, log });
  } catch (err) {
    db.close();
    throw err;
  }
  db.exec(SCHEMA);

  const insertMatch = db.prepare(`
    INSERT OR IGNORE INTO matches (match_id, match_type, timestamp, forfeit, raw_json)
    VALUES (:matchId, :matchType, :timestamp, :forfeit, :rawJson)`);
  const insertClub = db.prepare(`
    INSERT INTO match_clubs (match_id, club_id, name, goals, goals_against, wins, losses, ties, result, winner_by_dnf)
    VALUES (:matchId, :clubId, :name, :goals, :goalsAgainst, :wins, :losses, :ties, :result, :winnerByDnf)`);
  const insertPlayer = db.prepare(`
    INSERT INTO player_stats (match_id, club_id, player_id, player_name, pos, did_not_play, rating, seconds_played,
      goals, assists, shots, passes_made, pass_attempts, tackles_made, tackle_attempts, saves, red_cards,
      clean_sheets_any, mom)
    VALUES (:matchId, :clubId, :playerId, :playerName, :pos, :didNotPlay, :rating, :secondsPlayed,
      :goals, :assists, :shots, :passesMade, :passAttempts, :tacklesMade, :tackleAttempts, :saves, :redCards,
      :cleanSheetsAny, :mom)`);

  // Returns true if the match was new. matchId is the primary key, so a match
  // already in the DB is skipped along with its clubs and players.
  function saveMatch({ match, clubs, players }) {
    db.exec('BEGIN');
    try {
      const { changes } = insertMatch.run(match);
      if (changes === 0) {
        db.exec('ROLLBACK');
        return false;
      }
      for (const c of clubs) insertClub.run(c);
      for (const p of players) insertPlayer.run(p);
      db.exec('COMMIT');
      return true;
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  const unposted = db.prepare(`
    SELECT match_id FROM matches
    WHERE match_id NOT IN (SELECT match_id FROM posted_matches)
    ORDER BY timestamp, match_id`);
  const claim = db.prepare('INSERT OR IGNORE INTO posted_matches (match_id) VALUES (?)');
  const release = db.prepare('DELETE FROM posted_matches WHERE match_id = ?');

  const hasPostedBaseline = () => getMeta(db, 'posted_baseline') !== null;

  // First bot run: treat everything already in the DB as announced so the
  // channel isn't flooded with old matches. Returns how many were marked.
  function markAllPosted() {
    db.exec('BEGIN');
    try {
      const { changes } = db.prepare('INSERT OR IGNORE INTO posted_matches (match_id) SELECT match_id FROM matches').run();
      db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('posted_baseline', datetime('now'))").run();
      db.exec('COMMIT');
      return changes;
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  return {
    db,
    saveMatch,
    hasPostedBaseline,
    markAllPosted,
    unpostedMatchIds: () => unposted.all().map((r) => r.match_id),
    // Claim before sending so a crash mid-send can't cause a repost later.
    claimPost: (matchId) => claim.run(matchId).changes === 1,
    releasePost: (matchId) => release.run(matchId),
    close: () => db.close(),
  };
}
