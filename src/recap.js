import { getMeta, setMeta } from './db.js';
import { recentMatches } from './queries.js';
import { EMBED } from './colors.js';
import { displayName } from './players.js';
import { esc, resultOf, fromEpoch, fmtDayTime, zoneName } from './format.js';

// Matches less than this far apart count as one session.
export const SESSION_GAP_S = 60 * 60;
// The recap goes out this long after the session's last match.
export const RECAP_DELAY_MS = 60 * 60 * 1000;
// A session that ended longer ago than this (bot was off) is skipped, not recapped late.
export const RECAP_MAX_AGE_MS = 12 * 60 * 60 * 1000;
export const MIN_SESSION_MATCHES = 2;

// The most recent run of matches with gaps of an hour or less, oldest first.
export function latestSession(db, clubId) {
  const recent = recentMatches(db, clubId);
  if (!recent.length) return [];
  const session = [recent[0]];
  for (const m of recent.slice(1)) {
    if (session.at(-1).timestamp - m.timestamp > SESSION_GAP_S) break;
    session.push(m);
  }
  return session.reverse();
}

const plural = (count, word, many = `${word}s`) => `${count} ${count === 1 ? word : many}`;

export function buildRecapEmbed(db, clubId, session) {
  const ids = session.map((m) => m.match_id);
  const marks = ids.map(() => '?').join(',');
  const players = db.prepare(`
    SELECT p.player_id, p.player_name, p.rating, p.goals, m.forfeit, m.timestamp
    FROM player_stats p JOIN matches m USING (match_id)
    WHERE p.club_id = ? AND p.did_not_play = 0 AND p.match_id IN (${marks})`).all(clubId, ...ids);

  const record = { W: 0, D: 0, L: 0 };
  for (const m of session) record[resultOf(m)]++;
  const goalsFor = session.reduce((s, m) => s + (m.goals_for ?? 0), 0);
  const goalsAgainst = session.reduce((s, m) => s + (m.goals_against ?? 0), 0);
  const forfeits = session.filter((m) => m.forfeit).length;
  const fullMatches = session.length - forfeits;

  // Latest gamertag per player.
  const names = new Map();
  for (const p of [...players].sort((a, b) => a.timestamp - b.timestamp)) names.set(p.player_id, displayName(p.player_name));

  // Top scorer counts every match, forfeits included.
  const goals = new Map();
  for (const p of players) goals.set(p.player_id, (goals.get(p.player_id) ?? 0) + (p.goals ?? 0));
  const most = Math.max(0, ...goals.values());
  const scorers = [...goals].filter(([, g]) => g === most && most > 0).map(([id]) => esc(names.get(id)));

  // Best average rating leaves forfeits out. With 2+ full matches, a player
  // needs 2+ of them so one cameo can't top the list.
  const ratings = new Map();
  for (const p of players.filter((x) => !x.forfeit && x.rating != null)) {
    const r = ratings.get(p.player_id) ?? { sum: 0, apps: 0 };
    r.sum += p.rating;
    r.apps++;
    ratings.set(p.player_id, r);
  }
  const minApps = fullMatches >= 2 ? 2 : 1;
  const best = [...ratings]
    .filter(([, r]) => r.apps >= minApps)
    .map(([id, r]) => ({ id, avg: r.sum / r.apps, apps: r.apps }))
    .sort((a, b) => b.avg - a.avg || b.apps - a.apps || names.get(a.id).localeCompare(names.get(b.id)))[0];

  const first = fromEpoch(session[0].timestamp);
  const last = fromEpoch(session.at(-1).timestamp);
  const lines = session.map((m) => {
    const r = resultOf(m);
    return `**${r}** ${m.goals_for}–${m.goals_against} vs ${esc(m.opponent)}${m.forfeit ? ' (forfeit)' : ''}`;
  });

  const embed = {
    title: `📋 Session recap · ${plural(session.length, 'match', 'matches')}`,
    description: `${fmtDayTime(first)} to ${fmtDayTime(last)} ${zoneName(last)}\n\n${lines.join('\n')}`,
    color: EMBED.lineups,
    fields: [
      { name: 'Record', value: `${record.W}W ${record.D}D ${record.L}L`, inline: true },
      { name: 'Goals', value: `${goalsFor} for, ${goalsAgainst} against`, inline: true },
      {
        name: 'Best avg rating',
        value: best ? `${esc(names.get(best.id))} · ${best.avg.toFixed(1)} over ${plural(best.apps, 'match', 'matches')}` : 'No full matches',
        inline: false,
      },
      { name: 'Top scorer', value: scorers.length ? `${scorers.join(', ')} · ${plural(most, 'goal')}` : 'Nobody scored', inline: false },
    ],
  };
  if (forfeits) embed.footer = { text: `Ratings leave out ${plural(forfeits, 'forfeit')}` };
  return embed;
}

// After every check, decides whether the latest session needs a recap now,
// later (sets a timer that runs a fresh check first) or never. The first run
// only records where to start, so old sessions are never recapped.
export function createRecapper({
  store, clubId, channel, runCheck, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout, log = console.log,
}) {
  const { db } = store;
  let timer = null;

  async function onCheck({ errors = [] } = {}) {
    clearTimer(timer);
    timer = null;

    if (getMeta(db, 'recap_after') === null) {
      if (errors.length) return false;
      const latest = recentMatches(db, clubId, 1)[0];
      setMeta(db, 'recap_after', latest?.timestamp ?? 0);
      return false;
    }

    const session = latestSession(db, clubId);
    if (session.length < MIN_SESSION_MATCHES) return false;
    const lastMs = session.at(-1).timestamp * 1000;
    if (session.at(-1).timestamp <= Number(getMeta(db, 'recap_after'))) return false;
    if (now() - lastMs > RECAP_MAX_AGE_MS) return false;
    const recapped = db.prepare('SELECT 1 FROM session_recaps WHERE first_match_id = ?').get(session[0].match_id);
    if (recapped) return false;

    const dueAt = lastMs + RECAP_DELAY_MS;
    if (now() < dueAt) {
      // Check EA again at the due time, in case another match finished since.
      timer = setTimer(() => runCheck().catch((err) => log(`recap check failed: ${err.message}`)), dueAt - now());
      return false;
    }

    // Claim before sending so a crash can never post the same recap twice.
    const claimed = db.prepare('INSERT OR IGNORE INTO session_recaps (first_match_id, last_match_id) VALUES (?, ?)')
      .run(session[0].match_id, session.at(-1).match_id).changes === 1;
    if (!claimed) return false;
    try {
      await channel.send({ embeds: [buildRecapEmbed(db, clubId, session)], allowedMentions: { parse: [] } });
      log(`posted recap for ${session.length} matches`);
      return true;
    } catch (err) {
      db.prepare('DELETE FROM session_recaps WHERE first_match_id = ?').run(session[0].match_id);
      log(`could not post recap: ${err.message}`);
      return false;
    }
  }

  return { onCheck, stop: () => clearTimer(timer) };
}
