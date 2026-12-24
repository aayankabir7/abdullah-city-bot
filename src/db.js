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

export function openDb(path) {
  const db = new DatabaseSync(path);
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

  return { db, saveMatch, close: () => db.close() };
}
