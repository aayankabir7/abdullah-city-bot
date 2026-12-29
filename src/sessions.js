// Groups saved matches into sessions. The recap, /clock, /session, /sessions and
// /endsession all use this, so they always agree on where a session starts and ends.
import { LAST_CHECK_KEY } from './check.js';
import { SESSION_END_S, SESSION_REOPEN_S } from './config.js';
import { getMeta, setMeta } from './db.js';
import { recentMatches } from './queries.js';

// EA's timestamp is when a match ended. A full one takes about this long, so
// its start is an estimate. Matches cut short are scaled down.
export const MATCH_LENGTH_S = 15 * 60;
const FULL_MATCH_CLOCK_S = 90 * 60;

// Saved setting: the ID given to the newest session, so it keeps it if EA adds
// an earlier match before the session has ended.
const LATEST_ID_KEY = 'latest_session_id';

const lastOf = (session) => session.matches.at(-1).timestamp;
export const startOf = (m) => m.timestamp - MATCH_LENGTH_S * Math.min(1, (m.seconds ?? FULL_MATCH_CLOCK_S) / FULL_MATCH_CLOCK_S);

// Whether a match carries the session on after it ended. /endsession may be run
// during a match, which still belongs to the part that was ended. An automatic
// end can only have missed a match that was still going, so that one reopens it.
const reopens = (end, m) => (end.manual ? startOf(m) : m.timestamp) > end.ended_at;

// Every time a session ended, oldest first. Recaps posted before ends were
// saved count as an automatic end.
const savedEnds = (db) => db.prepare(`
  SELECT end_id, session_id, ended_at, manual FROM session_ends
  UNION ALL
  SELECT r.first_match_id, r.first_match_id, m.timestamp + ${SESSION_END_S}, 0
  FROM session_recaps r JOIN matches m ON m.match_id = r.last_match_id
  WHERE r.first_match_id NOT IN (SELECT end_id FROM session_ends)
  ORDER BY ended_at`).all();

// Every session, oldest first:
//   id       the first match's, unless EA added an earlier one since
//   matches  oldest first
//   part     1, or higher if it has reopened
//   endId    the ID it ends under: id, or with "-2" and so on once reopened
//   end      how it ended ({ ended_at, manual }), or null if no end is saved or
//            it has reopened since
//   earlier  its previous ends
export function allSessions(db, clubId) {
  const seconds = new Map(db.prepare('SELECT match_id, MAX(seconds_played) AS s FROM player_stats GROUP BY match_id').all().map((r) => [r.match_id, r.s]));
  const groups = [];
  for (const row of recentMatches(db, clubId, -1).reverse()) {
    const m = { ...row, seconds: seconds.get(row.match_id) ?? null };
    const previous = groups.at(-1)?.at(-1);
    if (previous && startOf(m) - previous.timestamp <= SESSION_REOPEN_S) groups.at(-1).push(m);
    else groups.push([m]);
  }

  const ends = savedEnds(db);
  const latestId = getMeta(db, LATEST_ID_KEY);
  return groups.map((matches) => {
    const inGroup = new Set(matches.map((m) => m.match_id));
    const mine = ends.filter((e) => inGroup.has(e.session_id));
    const id = mine[0]?.session_id ?? (inGroup.has(latestId) ? latestId : matches[0].match_id);
    const last = mine.at(-1);
    const end = last && !matches.some((m) => reopens(last, m)) ? last : null;
    const earlier = end ? mine.slice(0, -1) : mine;
    const part = earlier.length + 1;
    return { id, matches, part, endId: end?.end_id ?? (part > 1 ? `${id}-${part}` : id), end, earlier };
  });
}

export const latestSession = (db, clubId) => allSessions(db, clubId).at(-1) ?? null;

// The session an ID or any of its matches belongs to, with its neighbours.
export function findSession(db, clubId, id) {
  const sessions = allSessions(db, clubId);
  const index = sessions.findIndex((s) => s.matches.some((m) => m.match_id === id));
  if (index < 0) return null;
  return { session: sessions[index], older: sessions[index - 1] ?? null, newer: sessions[index + 1] ?? null, latest: index === sessions.length - 1 };
}

export function rememberLatestId(db, clubId) {
  const session = latestSession(db, clubId);
  if (session && getMeta(db, LATEST_ID_KEY) !== session.id) setMeta(db, LATEST_ID_KEY, session.id);
}

// When it ends by itself, in Unix seconds.
export const dueAt = (session) => lastOf(session) + SESSION_END_S;

// Over if an end is saved, or a good check made an hour after its last match
// found nothing newer. Going by the time alone could end a session whose next
// match isn't saved yet.
export function isOver(db, session) {
  return session.end !== null || Number(getMeta(db, LAST_CHECK_KEY) ?? 0) >= dueAt(session);
}

// When it ended, for people: /endsession, or the last match.
export const endOf = (session) => (session.end?.manual ? Math.max(session.end.ended_at, lastOf(session)) : lastOf(session));

// Saves that the session ended. False if this end was already saved.
export function saveEnd(db, session, endedAt, { manual }) {
  return db.prepare('INSERT OR IGNORE INTO session_ends (end_id, session_id, ended_at, manual) VALUES (?, ?, ?, ?)')
    .run(session.endId, session.id, endedAt, manual ? 1 : 0).changes === 1;
}
