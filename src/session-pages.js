// The /session and /sessions messages. Button and dropdown IDs carry the
// session or page they mean, so they keep working after a restart.
import { ComponentType } from 'discord.js';
import { EMBED } from './colors.js';
import { n, resultOf, fmtDay, fmtDayTime, fromEpoch, zoneName } from './format.js';
import { backButtons, button, sessionPlace, sessionsPlace, stepId } from './nav.js';
import { buildSessionEmbed } from './recap.js';
import { allSessions, findSession, isOver, latestSession } from './sessions.js';
import { plural } from './summary.js';

const PER_PAGE = 10;
const MAX_OPTIONS = 25; // Discord's limit for a dropdown

const row = (...components) => ({ type: ComponentType.ActionRow, components });
const select = (custom_id, placeholder, options) => row({ type: ComponentType.StringSelect, custom_id, placeholder, options });

export const latestSessionId = (db, clubId) => latestSession(db, clubId)?.id ?? null;

// Plain text, max 100 characters.
function matchLabel(m) {
  const end = `${m.forfeit ? ' (forfeit)' : ''}, ${fmtDay(fromEpoch(m.timestamp))}`;
  return `${resultOf(m)} ${m.goals_for}-${m.goals_against} vs ${m.opponent ?? 'Unknown'}`.slice(0, 100 - end.length) + end;
}

// The review of the session an ID belongs to, or of the one before or after it
// (step 'older' or 'newer'). from is the /sessions page it was opened from, if
// any (see nav.js). Null if there's no such session.
export function sessionReply(db, clubId, id, { step = null, from = '' } = {}) {
  let found = findSession(db, clubId, id);
  if (step && found?.[step]) found = findSession(db, clubId, found[step].id);
  if (!found) return null;
  const { session, older, newer, latest } = found;
  const heading = latest && !isOver(db, session) ? 'Session so far' : 'Session review';
  const matches = session.matches.slice(-MAX_OPTIONS);
  return {
    content: '', // clears a red card alert when coming back from a match
    embeds: [buildSessionEmbed(db, clubId, session, { heading })],
    components: [
      select(`session:match:${sessionPlace(session.id, from)}`, 'Open a match report', matches.map((m) => ({ label: matchLabel(m), value: m.match_id }))),
      row(
        button(stepId('session', 'older', session.id, from), '◀ Older', !older), button(stepId('session', 'newer', session.id, from), 'Newer ▶', !newer),
        ...backButtons(from),
      ),
    ],
    allowedMentions: { parse: [] },
  };
}

function totals({ matches }) {
  const count = (result) => matches.filter((m) => resultOf(m) === result).length;
  const sum = (key) => matches.reduce((total, m) => total + n(m[key]), 0);
  return { record: `${count('W')}W ${count('D')}D ${count('L')}L`, goals: `${sum('goals_for')}–${sum('goals_against')}` };
}

// One page of sessions, newest first. Out-of-range pages are clamped.
export function sessionListReply(db, clubId, page) {
  const sessions = allSessions(db, clubId).reverse();
  const pages = Math.max(1, Math.ceil(sessions.length / PER_PAGE));
  const current = Math.min(Math.max(0, page), pages - 1);
  const shown = sessions.slice(current * PER_PAGE, (current + 1) * PER_PAGE);
  // Start times, since two sessions can begin on the same date.
  const started = (s) => fmtDayTime(fromEpoch(s.matches[0].timestamp));
  const open = (s) => s === sessions[0] && !isOver(db, s);
  const lines = shown.map((s) => {
    const { record, goals } = totals(s);
    return `\`${started(s)}\` **${record}** · goals ${goals} · ${plural(s.matches.length, 'match', 'matches')}${open(s) ? ' · in progress' : ''}`;
  });
  const components = [];
  if (shown.length) {
    components.push(select(`sessions:open:${sessionsPlace(current)}`, 'Open a session review', shown.map((s) => {
      const { record, goals } = totals(s);
      return { label: `${started(s)} · ${record} · goals ${goals}`, value: s.id };
    })));
  }
  if (pages > 1) {
    components.push(row(
      button(`sessions:page:${current - 1}`, '◀ Newer', current === 0), button(`sessions:page:${current + 1}`, 'Older ▶', current >= pages - 1),
    ));
  }
  return {
    content: '',
    embeds: [{
      title: '🗓️ Sessions',
      description: lines.join('\n') || 'No matches saved yet.',
      color: EMBED.matches,
      footer: {
        text: [
          `Page ${current + 1} of ${pages}`, plural(sessions.length, 'session'),
          `US Central (${zoneName(shown.length ? fromEpoch(shown[0].matches[0].timestamp) : new Date())})`,
        ].join(' · '),
      },
    }],
    components,
    allowedMentions: { parse: [] },
  };
}
