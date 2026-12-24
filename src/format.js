import { escapeMarkdown } from 'discord.js';

export const POS = { goalkeeper: 'GK', defender: 'DEF', midfielder: 'MID', forward: 'FWD' };

export const esc =(text) => escapeMarkdown(String(text ?? 'Unknown'));
export const n = (value) => value ?? 0;
export const pct = (made, attempts) => Math.round((100 * n(made)) / attempts);
export const fmtRating = (rating) => (rating == null ? '–' : rating.toFixed(1));

// Every date the bot shows is US Central (CST/CDT). Discord's own embed
// timestamps render in each viewer's local time, so they aren't used.
export const TIME_ZONE = 'America/Chicago';
const NARROW_SPACE = new RegExp(String.fromCharCode(0x202f), 'g');
const formatter = (options) => {
  const f = new Intl.DateTimeFormat('en-US', { timeZone: TIME_ZONE, ...options });
  // Newer ICU puts a narrow no-break space before AM/PM; use a plain one.
  return (date) => f.format(date).replace(NARROW_SPACE, ' ');
};
export const fromEpoch = (seconds) => new Date(seconds * 1000);
export const fmtDay = formatter({ month: 'short', day: 'numeric' }); // Dec 24
export const fmtDate = formatter({ month: 'short', day: 'numeric', year: 'numeric' }); // Dec 24, 2026
export const fmtDayTime = formatter({ month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); // Dec 24, 3:26 AM
export const fmtDateTime = formatter({
  month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
}); // Dec 24, 2026, 3:26 AM CST
export const fmtTime = formatter({ hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }); // 3:26 AM CST
const logParts = new Intl.DateTimeFormat('en-CA', {
  timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});
export const fmtLogTime = (date) => {
  const p = Object.fromEntries(logParts.formatToParts(date).map(({ type, value }) => [type, value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second} ${zoneName(date)}`;
}; // 2026-12-24 03:26:11 CST
export const zoneName = (date) => fmtTime(date).split(' ').at(-1); // CST or CDT

// Works on a match_clubs row or a /form row (same wins/losses/ties columns).
export function resultOf(row) {
  if (n(row.wins) > 0) return 'W';
  if (n(row.losses) > 0) return 'L';
  return 'D';
}
