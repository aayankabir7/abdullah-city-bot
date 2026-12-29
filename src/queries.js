// Read-only queries used by the Discord report and slash commands.
import { gradeMatch } from './grade.js';
import { replaySummaries } from './summary.js';

// With clubId, also returns the match summary. It's rebuilt from the saved
// matches each time, so rule changes apply to old matches too.
export function getMatch(db, matchId, clubId) {
  const match = db.prepare('SELECT * FROM matches WHERE match_id = ?').get(matchId);
  if (!match) return null;
  return {
    match,
    clubs: db.prepare('SELECT * FROM match_clubs WHERE match_id = ?').all(matchId),
    players: db.prepare('SELECT * FROM player_stats WHERE match_id = ?').all(matchId),
    summary: clubId ? replaySummaries(allMatches(db), clubId, matchId) : undefined,
  };
}

// Every match oldest first, with both clubs and all players.
export function allMatches(db) {
  const order = 'ORDER BY m.timestamp, m.match_id';
  const matches = db.prepare(`SELECT m.match_id, m.timestamp, m.forfeit FROM matches m ${order}`).all();
  const byId = new Map(matches.map((match) => [match.match_id, { match, clubs: [], players: [] }]));
  for (const c of db.prepare('SELECT * FROM match_clubs').all()) byId.get(c.match_id)?.clubs.push(c);
  for (const p of db.prepare('SELECT * FROM player_stats').all()) byId.get(p.match_id)?.players.push(p);
  return [...byId.values()];
}

export function latestMatchId(db) {
  return db.prepare('SELECT match_id FROM matches ORDER BY timestamp DESC, match_id DESC LIMIT 1').get()?.match_id ?? null;
}

// One row per match from our side: score, result columns and opponent name.
const MATCH_SUMMARY = `
  SELECT m.match_id, m.timestamp, m.match_type, m.forfeit,
         us.goals AS goals_for, us.goals_against, us.wins, us.losses, us.ties, opp.name AS opponent
  FROM matches m
  JOIN match_clubs us ON us.match_id = m.match_id AND us.club_id = :club
  LEFT JOIN match_clubs opp ON opp.match_id = m.match_id AND opp.club_id != :club`;

const RESULT_WHERE = {
  W: 'us.wins > 0',
  L: 'us.losses > 0 AND NOT us.wins > 0',
  D: 'NOT us.wins > 0 AND NOT us.losses > 0',
};

// A page of matches, newest first, optionally only one result (W, D or L),
// opponent (club ID) or match type. Out-of-range pages are clamped.
export function matchPage(db, clubId, page = 0, size = 10, { result = null, opponent = null, type = null } = {}) {
  const where = [];
  const params = { club: clubId };
  if (RESULT_WHERE[result]) where.push(RESULT_WHERE[result]);
  if (opponent) { where.push('opp.club_id = :opponent'); params.opponent = opponent; }
  if (type) { where.push('m.match_type = :type'); params.type = type; }
  const filtered = `${MATCH_SUMMARY} ${where.length ? `WHERE ${where.join(' AND ')}` : ''}`;
  const total = db.prepare(`SELECT COUNT(*) AS n FROM (${filtered})`).get(params).n;
  const pages = Math.max(1, Math.ceil(total / size));
  const current = Math.min(Math.max(0, page), pages - 1);
  const rows = db.prepare(`${filtered} ORDER BY m.timestamp DESC, m.match_id DESC LIMIT :size OFFSET :offset`)
    .all({ ...params, size, offset: current * size });
  return { rows, total, page: current, pages };
}

// The matches just before and after this one, or null at either end.
export function neighbours(db, matchId) {
  const step = (compare, order) => db.prepare(`
    SELECT match_id FROM matches
    WHERE (timestamp, match_id) ${compare} (SELECT timestamp, match_id FROM matches WHERE match_id = ?)
    ORDER BY timestamp ${order}, match_id ${order} LIMIT 1`).get(matchId)?.match_id ?? null;
  return { older: step('<', 'DESC'), newer: step('>', 'ASC') };
}

// Every club we've faced, most recent first, with its newest name. text matches
// any name the club has used.
export function opponentClubs(db, clubId, text = '') {
  const typed = text.trim().toLowerCase();
  const clubs = new Map();
  for (const r of db.prepare(`
    SELECT c.club_id, c.name, m.match_id, m.timestamp FROM match_clubs c JOIN matches m USING (match_id)
    WHERE c.club_id != ? ORDER BY m.timestamp DESC, m.match_id DESC`).all(clubId)) {
    const club = clubs.get(r.club_id)
      ?? { clubId: r.club_id, name: r.name ?? 'Unknown', names: new Set(), meetings: 0, lastMatchId: r.match_id, lastPlayed: r.timestamp };
    club.meetings++;
    club.names.add((r.name ?? 'Unknown').toLowerCase());
    clubs.set(r.club_id, club);
  }
  return [...clubs.values()].filter((c) => [...c.names].some((name) => name.includes(typed)));
}

// The club someone picked (a club ID from autocomplete) or typed (a name, exact
// matches first). Null if we haven't faced them.
export function findOpponent(db, clubId, value) {
  const typed = value.trim().toLowerCase();
  if (!typed) return null;
  const byName = opponentClubs(db, clubId, typed);
  return opponentClubs(db, clubId).find((c) => c.clubId === value)
    ?? byName.find((c) => c.names.has(typed)) ?? byName[0] ?? null;
}

// The most recent matches, newest first.
export function recentMatches(db, clubId, limit = 50) {
  return db.prepare(`${MATCH_SUMMARY} ORDER BY m.timestamp DESC, m.match_id DESC LIMIT :limit`).all({ club: clubId, limit });
}

// Gamertags seen for the club, newest first, for /form autocomplete.
export function playerNames(db, clubId, prefix = '', limit = 25) {
  return db.prepare(`
    SELECT p.player_name FROM player_stats p JOIN matches m USING (match_id)
    WHERE p.club_id = ? AND p.player_name LIKE ? ESCAPE '\\'
    GROUP BY p.player_name ORDER BY MAX(m.timestamp) DESC LIMIT ?`)
    .all(clubId, `${prefix.replace(/[\\%_]/g, '\\$&')}%`, limit)
    .map((r) => r.player_name);
}

// The player ID behind a gamertag, or null.
export function playerId(db, clubId, playerName) {
  return db.prepare(`
    SELECT p.player_id FROM player_stats p JOIN matches m USING (match_id)
    WHERE p.club_id = ? AND p.player_name = ? COLLATE NOCASE ORDER BY m.timestamp DESC LIMIT 1`).get(clubId, playerName)?.player_id ?? null;
}

// A player's most recent matches where they actually played.
export function playerForm(db, clubId, playerName, limit = 5) {
  const player = db.prepare(`
    SELECT p.player_id, p.player_name FROM player_stats p JOIN matches m USING (match_id)
    WHERE p.club_id = ? AND p.player_name = ? COLLATE NOCASE
    ORDER BY m.timestamp DESC LIMIT 1`).get(clubId, playerName);
  if (!player) return null;

  const matches = db.prepare(`
    SELECT m.match_id, m.timestamp, m.forfeit, p.rating, p.goals, p.assists, p.mom, p.red_cards,
           us.wins, us.losses, us.ties, us.goals AS goals_for, us.goals_against, opp.name AS opponent
    FROM player_stats p
    JOIN matches m USING (match_id)
    JOIN match_clubs us ON us.match_id = p.match_id AND us.club_id = p.club_id
    LEFT JOIN match_clubs opp ON opp.match_id = p.match_id AND opp.club_id != p.club_id
    WHERE p.club_id = ? AND p.player_id = ? AND p.did_not_play = 0
    ORDER BY m.timestamp DESC LIMIT ?`).all(clubId, player.player_id, limit);

  // grade is from grade.js: { letter, points }, or { none: 'why' }.
  return {
    playerName: player.player_name,
    matches: matches.map((m) => ({ ...m, grade: gradeMatch(getMatch(db, m.match_id)).get(player.player_id) })),
  };
}

// How many matches are saved and when the earliest was played, for footers.
export function savedMatchSummary(db) {
  const { count, first } = db.prepare('SELECT COUNT(*) AS count, MIN(timestamp) AS first FROM matches').get();
  return { count, since: first == null ? null : new Date(first * 1000) };
}

// Players under this many played matches are listed below the ranked ones.
export const LEADERBOARD_MIN_APPS = 3;

export function leaderboard(db, clubId) {
  return db.prepare(`
    SELECT player_id,
           (SELECT player_name FROM player_stats p2 JOIN matches m USING (match_id)
            WHERE p2.player_id = p.player_id ORDER BY m.timestamp DESC LIMIT 1) AS player_name,
           COUNT(*) AS apps,
           ROUND(AVG(rating), 2) AS avg_rating,
           SUM(goals) AS goals,
           SUM(assists) AS assists,
           SUM(mom) AS motm
    FROM player_stats p
    WHERE club_id = ? AND did_not_play = 0
    GROUP BY player_id
    ORDER BY apps >= ? DESC, avg_rating DESC, apps DESC`).all(clubId, LEADERBOARD_MIN_APPS);
}
