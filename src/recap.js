import { SESSION_END_S } from './config.js';
import { getMeta, setMeta } from './db.js';
import { allMatches, recentMatches } from './queries.js';
import { EMBED } from './colors.js';
import { esc, n, resultOf, fromEpoch, fmtDayTime, zoneName } from './format.js';
import { replayReviews } from './review.js';
import { allSessions, latestSession, rememberLatestId, dueAt, saveEnd } from './sessions.js';
import { joinList, plural } from './summary.js';

// The recap goes out this long after the session's last match.
export const RECAP_DELAY_MS = SESSION_END_S * 1000;
// A session that ended longer ago than this (bot was off) is skipped, not recapped late.
export const RECAP_MAX_AGE_MS = 12 * 60 * 60 * 1000;
export const MIN_SESSION_MATCHES = 2;
// Only the latest matches are listed in a very long session, to stay inside
// Discord's 4096 characters.
const MAX_LISTED = 25;
const UNKNOWN_MESSAGE = 10008; // Discord's code for a deleted message
// What an earlier recap becomes when its session reopens.
export const CONTINUED = '📋 This session continued after a break, so its full recap comes later.';

const count = (matches) => plural(matches.length, 'match', 'matches');

// The review of a session from allSessions: the recap post and the /session page.
export function buildSessionEmbed(db, clubId, session, { heading = 'Session recap' } = {}) {
  const { matches } = session;
  const review = replayReviews(allSessions(db, clubId), allMatches(db), clubId, session.id);
  const record = { W: 0, D: 0, L: 0 };
  for (const m of matches) record[resultOf(m)]++;
  const total = (key) => matches.reduce((sum, m) => sum + n(m[key]), 0);
  const forfeits = matches.filter((m) => m.forfeit).length;

  // Top scorer counts every match, forfeits included.
  const most = Math.max(0, ...review.stats.map((p) => p.goals));
  const scorers = review.stats.filter((p) => p.goals === most && most > 0).map((p) => p.name);
  // Best average leaves out whatever the review doesn't judge. With 2+ full
  // matches, a player needs 2+ of them so one cameo can't top the list.
  const minApps = matches.length - forfeits >= 2 ? 2 : 1;
  const best = review.stats.find((p) => p.judged >= minApps); // already best first

  const listed = matches.slice(-MAX_LISTED);
  const lines = listed.map((m) =>
    `**${resultOf(m)}** ${m.goals_for}–${m.goals_against} vs ${esc(m.opponent)}${m.forfeit ? ' (forfeit)' : ''}`);
  if (listed.length < matches.length) lines.unshift(`*${matches.length - listed.length} earlier, not listed*`);

  const first = fromEpoch(matches[0].timestamp);
  const last = fromEpoch(matches.at(-1).timestamp);
  const embed = {
    title: `📋 ${heading} · ${count(matches)}`,
    description: [
      `${fmtDayTime(first)} to ${fmtDayTime(last)} ${zoneName(last)}`,
      review.story, lines.join('\n'), review.players.join('\n'), review.pattern,
    ].filter(Boolean).join('\n\n'),
    color: EMBED.lineups,
    fields: [
      { name: 'Record', value: `${record.W}W ${record.D}D ${record.L}L`, inline: true },
      { name: 'Goals', value: `${total('goals_for')} for, ${total('goals_against')} against`, inline: true },
      {
        name: 'Best avg rating',
        value: best ? `${best.name} · ${best.avg.toFixed(1)} over ${plural(best.judged, 'match', 'matches')}` : 'No full matches',
        inline: false,
      },
      { name: 'Top scorer', value: scorers.length ? `${scorers.join(', ')} · ${plural(most, 'goal')}` : 'Nobody scored', inline: false },
    ],
  };
  const leftOut = [
    forfeits && plural(forfeits, 'forfeit'), review.unjudged && plural(review.unjudged, 'early exit or wiped stat line', 'early exits or wiped stat lines'),
  ].filter(Boolean);
  if (leftOut.length) embed.footer = { text: `Ratings leave out ${joinList(leftOut)}` };
  return embed;
}

const matchIds = (session) => session.matches.map((m) => m.match_id).join(',');

// Posts recaps. After every check it decides whether the latest session has
// ended, will end later (sets a timer that runs a fresh check first) or needs
// nothing. The first run only records where to start, so old sessions are never
// recapped.
export function createRecapper({
  store, clubId, channel, runCheck, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout, log = console.log,
}) {
  const { db } = store;
  let timer = null;
  const isRecapped = (endId) => Boolean(db.prepare('SELECT 1 FROM session_recaps WHERE first_match_id = ?').get(endId));
  const messageOf = (endId) => db.prepare('SELECT * FROM recap_messages WHERE end_id = ?').get(endId);
  const payload = (session) => ({ embeds: [buildSessionEmbed(db, clubId, session)], allowedMentions: { parse: [] } });
  const tooOld = (seconds) => now() - seconds * 1000 > RECAP_MAX_AGE_MS;

  // True if the message now says this, or was deleted. False to try again later.
  async function editMessage(id, content) {
    try {
      await channel.messages.edit(id, content);
      return true;
    } catch (err) {
      log(`could not update recap: ${err.message}`);
      return err.code === UNKNOWN_MESSAGE;
    }
  }

  // Cuts down the recaps from before a session reopened. False if one couldn't be.
  async function cutEarlier(session) {
    for (const { end_id: endId } of session.earlier) {
      const message = messageOf(endId);
      if (!message || message.continued) continue;
      if (!(await editMessage(message.message_id, { content: CONTINUED, embeds: [], allowedMentions: { parse: [] } }))) return false;
      db.prepare('UPDATE recap_messages SET continued = 1 WHERE end_id = ?').run(endId);
      log('session reopened: its earlier recap now says it continued');
    }
    return true;
  }

  // 'posted', 'already' or 'failed' (retried after the next check).
  async function post(session) {
    if (isRecapped(session.endId)) return 'already';
    // A session never has two full recaps, so the old one goes first.
    if (!(await cutEarlier(session))) return 'failed';
    // Claim before sending so a crash can never post the same recap twice.
    const claimed = db.prepare('INSERT OR IGNORE INTO session_recaps (first_match_id, last_match_id) VALUES (?, ?)')
      .run(session.endId, session.matches.at(-1).match_id).changes === 1;
    if (!claimed) return 'already';
    let message;
    try {
      message = await channel.send(payload(session));
    } catch (err) {
      db.prepare('DELETE FROM session_recaps WHERE first_match_id = ?').run(session.endId);
      log(`could not post recap: ${err.message}`);
      return 'failed';
    }
    log(`posted recap for ${count(session.matches)}`);
    if (message?.id) {
      db.prepare('INSERT OR REPLACE INTO recap_messages (end_id, message_id, match_ids) VALUES (?, ?, ?)')
        .run(session.endId, message.id, matchIds(session));
    }
    return 'posted';
  }

  // Whether an ended session should get a recap. Automatic ones need 2 matches,
  // none from before the first run. Old sessions are skipped, unless their
  // earlier recap was already cut down.
  function wantsRecap(session) {
    if (!session.end || isRecapped(session.endId)) return false;
    const last = session.matches.at(-1).timestamp;
    if (!session.end.manual && (session.matches.length < MIN_SESSION_MATCHES || last <= Number(getMeta(db, 'recap_after') ?? Infinity))) return false;
    return !tooOld(session.end.manual ? session.end.ended_at : last) || session.earlier.some((e) => messageOf(e.end_id)?.continued);
  }

  // Catches recaps up with the saved matches. True if one was posted.
  async function sync() {
    let posted = false;
    for (const session of allSessions(db, clubId)) {
      if (session.earlier.length && !tooOld(session.matches.at(-1).timestamp)) await cutEarlier(session);
      if (wantsRecap(session)) {
        if ((await post(session)) === 'posted') posted = true;
        continue;
      }
      // EA added a match from before /endsession. Automatic recaps stay as posted.
      const message = session.end?.manual ? messageOf(session.endId) : null;
      if (!message || message.match_ids === matchIds(session)) continue;
      if (!(await editMessage(message.message_id, payload(session)))) continue;
      db.prepare('UPDATE recap_messages SET match_ids = ? WHERE end_id = ?').run(matchIds(session), session.endId);
      log(`updated recap: now ${count(session.matches)}`);
    }
    return posted;
  }

  async function onCheck({ errors = [] } = {}) {
    clearTimer(timer);
    timer = null;
    rememberLatestId(db, clubId);

    if (getMeta(db, 'recap_after') === null && !errors.length) {
      setMeta(db, 'recap_after', recentMatches(db, clubId, 1)[0]?.timestamp ?? 0);
    }

    const session = latestSession(db, clubId);
    if (session && !session.end) {
      const left = dueAt(session) * 1000 - now();
      if (left <= 0) saveEnd(db, session, dueAt(session), { manual: false });
      // Check EA again at the due time, in case another match finished since.
      else timer = setTimer(() => runCheck().catch((err) => log(`recap check failed: ${err.message}`)), left);
    }
    return sync();
  }

  return { onCheck, post, stop: () => clearTimer(timer) };
}
