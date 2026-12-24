import { escapeMarkdown } from 'discord.js';

export const POS = { goalkeeper: 'GK', defender: 'DEF', midfielder: 'MID', forward: 'FWD' };

export const esc =(text) => escapeMarkdown(String(text ?? 'Unknown'));
export const n = (value) => value ?? 0;
export const pct = (made, attempts) => Math.round((100 * n(made)) / attempts);
export const fmtRating = (rating) => (rating == null ? '–' : rating.toFixed(1));

// Works on a match_clubs row or a /form row (same wins/losses/ties columns).
export function resultOf(row) {
  if (n(row.wins) > 0) return 'W';
  if (n(row.losses) > 0) return 'L';
  return 'D';
}
