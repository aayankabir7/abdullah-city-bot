// Where a report or review was opened from, so its Back button can return there.
// Opening something edits the same public message, and the place travels in the
// button and dropdown IDs, so anyone can use them and they survive a restart.
//   m<page>,<result>,<club ID>,<type>   a /matches page with its filters
//   l<page>                             a /sessions page
//   s<session ID>[,l<page>]             a session, and the page it was opened from
import { ButtonStyle, ComponentType } from 'discord.js';

export const button = (custom_id, label, disabled = false) => ({ type: ComponentType.Button, style: ButtonStyle.Secondary, custom_id, label, disabled });

export const matchesPlace = (page, { result, opponent, type } = {}) => `m${page},${result ?? ''},${opponent ?? ''},${type ?? ''}`;
export const sessionsPlace = (page) => `l${page}`;
export const sessionPlace = (id, from = '') => `s${id}${from ? `,${from}` : ''}`;

// { kind: 'matches' | 'sessions' | 'session', ... }, or null if it isn't a place.
export function parsePlace(text = '') {
  let m = /^m(\d+),([WDL]?),([^,]*),(\w*)$/.exec(text);
  if (m) return { kind: 'matches', page: Number(m[1]), filters: { result: m[2] || null, opponent: m[3] || null, type: m[4] || null } };
  m = /^l(\d+)$/.exec(text);
  if (m) return { kind: 'sessions', page: Number(m[1]) };
  m = /^s([^,]+)(?:,(l\d+))?$/.exec(text);
  return m && { kind: 'session', id: m[1], from: m[2] ?? '' };
}

// The Older/Newer ID for something, keeping where it was opened from.
export const stepId = (kind, step, id, from) => `${kind}:${step}:${id}${from ? `:${from}` : ''}`;

const LABEL = { matches: '↩ Back to matches', sessions: '↩ Back to sessions', session: '↩ Back to session' };

// A list with the Back button, or an empty one if it wasn't opened from anywhere.
export function backButtons(from) {
  const place = parsePlace(from);
  return place ? [button(`back:${from}`, LABEL[place.kind])] : [];
}
