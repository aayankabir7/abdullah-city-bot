// Read-only JSON feed for the desk clock: GET /clock. Everything comes from
// SQLite. The clock ignores answers whose shape changes, so keep the field names
// in step with test/fixtures/clock.json.
import http from 'node:http';
import { CLUB_ID, CLOCK_PORT } from './config.js';
import { LAST_CHECK_KEY } from './check.js';
import { savedClubRecord } from './club.js';
import { getMeta } from './db.js';
import { n, resultOf } from './format.js';
import { displayName, shirtNumber } from './players.js';
import { recentMatches } from './queries.js';
import { latestSession, RECAP_DELAY_MS } from './recap.js';
import { savedSeason } from './season.js';

const MAX_MATCHES = 10;
const MAX_SQUAD = 9;

const nameOf = (tag) => displayName(tag) ?? 'Unknown';
const sum = (rows, key) => rows.reduce((total, row) => total + n(row[key]), 0);

function record(matches) {
  const count = { W: 0, D: 0, L: 0 };
  for (const m of matches) count[resultOf(m)]++;
  return {
    won: count.W, drawn: count.D, lost: count.L, goalsFor: sum(matches, 'goals_for'), goalsAgainst: sum(matches, 'goals_against'),
  };
}

// EA's all-time record. Until one is saved, the record in saved matches, with a
// division of 0, which the clock hides.
const clubFeed = (db, clubId) => savedClubRecord(db, clubId) ?? ({ division: 0, bestDivision: 0, ...record(recentMatches(db, clubId, -1)) });

// Our players only, best rating first, anyone who didn't play last.
const ourPlayers = (db, clubId, matchId) => db.prepare(`
  SELECT player_id, player_name, did_not_play, rating, goals, assists, mom FROM player_stats
  WHERE match_id = ? AND club_id = ?
  ORDER BY did_not_play, rating DESC, player_name`).all(matchId, clubId);

function matchFeed(db, clubId, m) {
  const players = ourPlayers(db, clubId, m.match_id);
  const motm = players.find((p) => p.mom && !p.did_not_play);
  return {
    id: m.match_id,
    at: n(m.timestamp),
    result: resultOf(m),
    goalsFor: n(m.goals_for),
    goalsAgainst: n(m.goals_against),
    opponent: m.opponent ?? 'Unknown',
    forfeit: Boolean(m.forfeit),
    motm: motm ? nameOf(motm.player_name) : null,
    players: players.map((p) => ({
      name: nameOf(p.player_name), goals: n(p.goals), assists: n(p.assists), rating: p.did_not_play ? null : p.rating,
    })),
  };
}

// savedSeason puts most games first, which settles equal ratings.
const squadFeed = (db) => (savedSeason(db)?.members ?? [])
  .sort((a, b) => n(b.avgRating) - n(a.avgRating))
  .slice(0, MAX_SQUAD)
  .map((m) => ({
    number: shirtNumber(m.name) ?? 0,
    name: nameOf(m.name),
    tag: m.name,
    goals: n(m.goals),
    assists: n(m.assists),
    games: n(m.games),
    rating: n(m.avgRating),
    passPct: Math.round(n(m.passSuccess)),
    motm: n(m.motm),
  }));

// The player with the most of one stat, first by name if level. Nobody having
// any gives an empty name and 0, which the clock leaves blank.
function leader(players, stat) {
  const totals = new Map();
  for (const p of players) {
    const t = totals.get(p.player_id) ?? { value: 0 };
    t.name = nameOf(p.player_name); // oldest match first, so the newest gamertag wins
    t.value += n(p[stat]);
    totals.set(p.player_id, t);
  }
  const best = [...totals.values()].sort((a, b) => b.value - a.value || a.name.localeCompare(b.name))[0];
  return best?.value ? { name: best.name, value: best.value } : { name: '', value: 0 };
}

function sessionFeed(db, clubId, checkedAt) {
  const session = latestSession(db, clubId);
  if (!session.length) return null;
  const players = session.flatMap((m) => ourPlayers(db, clubId, m.match_id)).filter((p) => !p.did_not_play);
  return {
    // The first match never changes as more are played.
    id: `s${session[0].match_id}`,
    // Like the recap, wait for a check made after the gap has passed. Going by
    // the time alone could end a session whose next match isn't saved yet.
    over: checkedAt * 1000 >= session.at(-1).timestamp * 1000 + RECAP_DELAY_MS,
    played: session.length,
    ...record(session),
    topGoals: leader(players, 'goals'),
    topAssists: leader(players, 'assists'),
    topMotm: leader(players, 'mom'),
  };
}

export function clockFeed(db, clubId = CLUB_ID) {
  const checkedAt = Number(getMeta(db, LAST_CHECK_KEY) ?? 0); // 0 until the first good check
  return {
    v: 1,
    checkedAt,
    club: clubFeed(db, clubId),
    matches: recentMatches(db, clubId, MAX_MATCHES).map((m) => matchFeed(db, clubId, m)),
    squad: squadFeed(db),
    session: sessionFeed(db, clubId, checkedAt),
  };
}

// Never throws and never stops the bot: a taken port or a failed answer is only
// logged. Returns the server.
export function startClockFeed(db, { port = CLOCK_PORT, clubId = CLUB_ID, log = console.error } = {}) {
  let lastError = null; // the clock asks every 30 seconds, so log a repeat once

  function send(res, status, body) {
    const data = Buffer.from(JSON.stringify(body));
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': data.length, 'Cache-Control': 'no-store' });
    res.end(data);
  }

  const server = http.createServer((req, res) => {
    if (req.method !== 'GET' || req.url.split('?')[0] !== '/clock') return send(res, 404, { error: 'not found' });
    let feed;
    try {
      feed = clockFeed(db, clubId);
      lastError = null;
    } catch (err) {
      if (err.message !== lastError) log(`clock feed failed: ${err.message}`);
      lastError = err.message;
      return send(res, 500, { error: 'feed failed' });
    }
    send(res, 200, feed);
  });
  server.on('error', (err) => log(err.code === 'EADDRINUSE'
    ? `clock feed is off: port ${port} is already in use`
    : `clock feed error: ${err.message}`));
  server.listen(port);
  return server;
}
