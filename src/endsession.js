// /endsession: ends the open session by hand and posts its recap.
import { ButtonStyle, ComponentType } from 'discord.js';
import { esc, resultOf, fmtDayTime, fromEpoch, zoneName } from './format.js';
import { withHelpFooter } from './footer.js';
import { latestSession, isOver, saveEnd, endOf } from './sessions.js';
import { joinList, plural } from './summary.js';

// Someone is waiting on the reply, so a slow EA counts as not reached.
export const CHECK_TIMEOUT_MS = 60_000;
// Sooner than this after a match, the next one can't have kicked off yet.
export const NEXT_MATCH_S = 2 * 60;

export function createSessionEnder({ store, clubId, recapper, runCheck, channelId = null, now = Date.now, timeoutMs = CHECK_TIMEOUT_MS }) {
  const { db } = store;

  // Resolves to the match types EA didn't answer for, or 'slow'.
  async function checkEa() {
    let timer;
    const slow = new Promise((resolve) => { timer = setTimeout(resolve, timeoutMs, 'slow'); });
    const check = runCheck().then(({ errors }) => errors.map((e) => e.matchType));
    check.catch(() => {}); // a failure after the timeout has nobody waiting for it
    try {
      return await Promise.race([check, slow]);
    } finally {
      clearTimeout(timer);
    }
  }

  async function finish(session) {
    const nowS = Math.floor(now() / 1000);
    if (!saveEnd(db, session, Math.max(nowS, session.matches.at(-1).timestamp), { manual: true })) return { status: 'none', last: latestSession(db, clubId) };
    const recap = await recapper.post(session);
    return { status: 'ended', session, recap, channelId, maybePlaying: nowS - session.matches.at(-1).timestamp >= NEXT_MATCH_S };
  }

  return {
    // status: 'ended', 'none' (nothing open) or 'unreachable' (ask first).
    async end() {
      const failed = await checkEa();
      const session = latestSession(db, clubId);
      if (!session || isOver(db, session)) return { status: 'none', last: session, failed };
      return failed.length ? { status: 'unreachable', session, failed } : finish(session);
    },
    // Ends the session the button was made for, never a later one or the same
    // one after it reopened.
    async endAnyway(id, part) {
      const session = latestSession(db, clubId);
      if (!session || isOver(db, session)) return { status: 'none', last: session };
      return session.part === part && session.matches.some((m) => m.match_id === id) ? finish(session) : { status: 'stale' };
    },
  };
}

const TYPE = { leagueMatch: 'league', playoffMatch: 'playoff', friendlyMatch: 'friendly' };
const failure = (failed) => (failed === 'slow' ? 'EA is taking too long to answer.'
  : failed.length === 3 ? "Couldn't reach EA."
    : `EA didn't respond for ${joinList(failed.map((type) => TYPE[type] ?? type))} matches.`);

const recordOf = ({ matches }) => {
  const count = (result) => matches.filter((m) => resultOf(m) === result).length;
  return `${plural(matches.length, 'match', 'matches')}, ${count('W')}W ${count('D')}D ${count('L')}L`;
};

const reply = (content, components = []) => ({ content, components, allowedMentions: { parse: [] } });

export function endedReply({ status, session, last, recap, channelId, maybePlaying, failed = [] }) {
  if (status === 'stale') return reply('That button is for a session that already ended. Run /endsession to end the current one.');
  if (status === 'none') {
    const missing = failed.length ? ` ${failure(failed)} A newer match could be missing.` : '';
    if (!last) return reply(`No session is open, and none has been saved yet.${missing}`);
    const ended = fromEpoch(endOf(last));
    return reply(`No session is open. The last one ended ${fmtDayTime(ended)} ${zoneName(ended)} (${recordOf(last)}).${missing}`);
  }
  const where = channelId ? ` in <#${channelId}>` : '';
  const lines = [`Session ended: ${recordOf(session)}. ${{
    posted: `The recap is${where || ' in the channel'}.`,
    already: 'Its recap was already posted.',
    failed: "The recap couldn't be posted. The bot will try again after its next check.",
  }[recap]}`];
  if (maybePlaying) lines.push("If a match is in progress, it'll be added to this session and the recap when EA posts it.");
  return withHelpFooter(reply(lines.join('\n'))); // private, but not an error
}

export function unreachableReply({ session, failed }) {
  const last = session.matches.at(-1);
  return reply(
    `${failure(failed)} The last saved match is ${last.goals_for}–${last.goals_against} vs ${esc(last.opponent)}, ${fmtDayTime(fromEpoch(last.timestamp))} ${zoneName(fromEpoch(last.timestamp))}. `
    + 'End the session anyway? Any match EA adds later that was played before the end will still be added.',
    [{
      type: ComponentType.ActionRow,
      components: [{ type: ComponentType.Button, style: ButtonStyle.Danger, custom_id: `endsession:anyway:${session.id}:${session.part}`, label: 'End anyway' }],
    }],
  );
}
