import { ButtonStyle, ComponentType } from 'discord.js';
import { EMBED } from './colors.js';
import { esc, fmtDay, fromEpoch } from './format.js';

export const STATUSES = {
  in: { label: 'In', icon: '✅', style: ButtonStyle.Success },
  late: { label: 'Late', icon: '⏰', style: ButtonStyle.Primary },
  out: { label: 'Out', icon: '❌', style: ButtonStyle.Danger },
};

// Reads times like "9", "9pm", "9:30 pm", "21:00". A bare hour from 1 to 11
// means evening (it's for tonight); a bare 12 means midnight. Returns a label
// like "9:30 PM CT", or null if it can't be read.
export function parseTonightTime(input) {
  const m = /^\s*(\d{1,2})(?::([0-5]\d))?\s*(?:([ap])\.?\s*m?\.?)?\s*$/i.exec(input ?? '');
  if (!m) return null;
  let hour = Number(m[1]);
  const minute = m[2] ?? '00';
  const half = m[3]?.toLowerCase();
  if (half) {
    if (hour < 1 || hour > 12) return null;
    if (half === 'p' && hour !== 12) hour += 12;
    if (half === 'a' && hour === 12) hour = 0;
  } else {
    if (hour > 23) return null;
    if (hour >= 1 && hour <= 11) hour += 12;
    else if (hour === 12) hour = 0;
  }
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${h12}:${minute} ${hour < 12 ? 'AM' : 'PM'} CT`;
}

export function createPoll(db, { pollId, timeLabel, createdBy, now = Date.now() }) {
  db.prepare('INSERT INTO tonight_polls (poll_id, time_label, created_by, created_at) VALUES (?, ?, ?, ?)')
    .run(pollId, timeLabel, createdBy, Math.floor(now / 1000));
}

export function setResponse(db, { pollId, userId, name, status, now = Date.now() }) {
  db.prepare(`
    INSERT INTO tonight_responses (poll_id, user_id, name, status, updated_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (poll_id, user_id) DO UPDATE SET name = excluded.name, status = excluded.status, updated_at = excluded.updated_at`)
    .run(pollId, userId, name, status, now);
}

export function pollState(db, pollId) {
  const poll = db.prepare('SELECT * FROM tonight_polls WHERE poll_id = ?').get(pollId);
  if (!poll) return null;
  const responses = db.prepare('SELECT * FROM tonight_responses WHERE poll_id = ? ORDER BY updated_at, user_id').all(pollId);
  return { poll, responses };
}

// The message for a list: who's in, late and out, plus the three buttons.
// Button IDs carry the poll ID, so they keep working after a restart.
export function tonightMessage({ poll, responses }) {
  const fields = Object.entries(STATUSES).map(([key, s]) => {
    const names = responses.filter((r) => r.status === key).map((r) => esc(r.name));
    return { name: `${s.icon} ${s.label} (${names.length})`, value: names.join('\n') || '—', inline: true };
  });
  return {
    embeds: [{
      title: poll.time_label ? `🎮 Tonight at ${poll.time_label}` : "🎮 Who's on tonight?",
      description: 'Tap a button to let everyone know. Tap another to change your answer.',
      color: EMBED.tonight,
      fields,
      footer: { text: `Started by ${poll.created_by} · ${fmtDay(fromEpoch(poll.created_at))}` },
    }],
    components: [{
      type: ComponentType.ActionRow,
      components: Object.entries(STATUSES).map(([key, s]) => ({
        type: ComponentType.Button, style: s.style, label: s.label, emoji: { name: s.icon }, custom_id: `tonight:${poll.poll_id}:${key}`,
      })),
    }],
    allowedMentions: { parse: [] },
  };
}

// Server nickname if set, otherwise their Discord display name.
export const displayName = (interaction) =>
  interaction.member?.displayName ?? interaction.user.globalName ?? interaction.user.username;
