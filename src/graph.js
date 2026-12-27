// Rating graphs as PNGs, drawn from saved matches only.
import { createCanvas } from '@napi-rs/canvas';
import { displayName, rosterIndex } from './players.js';
import { fmtDay, fromEpoch } from './format.js';
import { fullTime, leftEarly } from './summary.js';
import { allMatches } from './queries.js';

export const DEFAULT_RANGE = 20;
export const TEAM = 'team';
// A regular played at least this share of the matches shown.
export const REGULAR_SHARE = 0.5;

const W = 1200;
const H = 675;
const NAVY = '#0B1B3A';
const GRID = '#24365C';
const INK = '#FFFFFF';
const MUTED = '#A9B7D4';
const FONT = '"Segoe UI", Arial, sans-serif';
const COLORS = ['#FF4D5E', '#FFFFFF', '#FF9F1C']; // red, white, orange
const DASHES = [[], [14, 9], [2, 8]];
const SHAPES = ['circle', 'square', 'triangle'];

// Nine distinct looks: three colors, each with three line styles and markers.
export const STYLES = DASHES.flatMap((dash, d) => COLORS.map((color, c) => ({ color, dash, shape: SHAPES[(c + d) % 3] })));

// Points for the most recent matches (all if range is null), oldest to newest.
// Each point is null where the player didn't play. partial marks forfeits and
// early exits, whose ratings cover only part of a match.
export function ratingSeries(db, clubId, range = DEFAULT_RANGE) {
  const all = allMatches(db);
  const window = range ? all.slice(-range) : all;
  const names = new Map();
  const points = new Map();
  window.forEach(({ match, players }, i) => {
    const fullSeconds = fullTime(players);
    for (const p of players) {
      if (p.club_id !== clubId || p.did_not_play || p.rating == null) continue;
      if (!points.has(p.player_id)) points.set(p.player_id, Array(window.length).fill(null));
      points.get(p.player_id)[i] = { rating: p.rating, partial: Boolean(match.forfeit) || leftEarly(p, fullSeconds) };
      names.set(p.player_id, p.player_name);
    }
  });
  const series = [...points].map(([playerId, row]) => {
    const played = row.filter(Boolean);
    return {
      playerId, gamertag: names.get(playerId), name: displayName(names.get(playerId)), points: row,
      apps: played.length, average: played.reduce((sum, p) => sum + p.rating, 0) / played.length,
    };
  });
  return { dates: window.map(({ match }) => match.timestamp), saved: all.length, series };
}

// Players who played at least half the matches shown, most matches first, up
// to the number of distinct styles.
export function regulars({ dates, series }) {
  return series.filter((s) => s.apps >= dates.length * REGULAR_SHARE)
    .sort((a, b) => b.apps - a.apps || b.average - a.average || a.playerId.localeCompare(b.playerId))
    .slice(0, STYLES.length);
}

// Each player keeps the look of their place in config/players.json, so a
// graph with different people in it never repaints anyone.
export function assignStyles(series) {
  const taken = new Set();
  const styles = new Map();
  for (const s of series) {
    const i = rosterIndex(s.gamertag);
    if (i !== null && i < STYLES.length) { styles.set(s.playerId, STYLES[i]); taken.add(i); }
  }
  for (const s of series.filter((x) => !styles.has(x.playerId))) {
    const i = STYLES.findIndex((_, k) => !taken.has(k));
    taken.add(i);
    styles.set(s.playerId, STYLES[i]);
  }
  return styles;
}

function drawMarker(ctx, x, y, { color, shape }, hollow, r = 6) {
  const path = (size) => {
    ctx.beginPath();
    if (shape === 'circle') ctx.arc(x, y, size, 0, Math.PI * 2);
    else if (shape === 'square') ctx.rect(x - size * 0.9, y - size * 0.9, size * 1.8, size * 1.8);
    else {
      ctx.moveTo(x, y - size * 1.2);
      ctx.lineTo(x + size * 1.1, y + size * 0.8);
      ctx.lineTo(x - size * 1.1, y + size * 0.8);
      ctx.closePath();
    }
  };
  ctx.setLineDash([]);
  path(r + 2); // ring in the background color keeps overlapping markers apart
  ctx.fillStyle = NAVY;
  ctx.fill();
  path(hollow ? r - 1 : r);
  if (hollow) { ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.stroke(); } else { ctx.fillStyle = color; ctx.fill(); }
}

// Shortens text until it fits.
function fit(ctx, text, width) {
  if (ctx.measureText(text).width <= width) return text;
  let cut = [...text];
  while (cut.length && ctx.measureText(`${cut.join('')}…`).width > width) cut = cut.slice(0, -1);
  return `${cut.join('')}…`;
}

// Draws the graph. Returns a PNG buffer.
export function drawRatings({ title, subtitle, dates, series }) {
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  const styles = assignStyles(series);
  const legend = series.length > 1;
  const left = 70;
  const right = W - (legend ? 270 : 60);
  const top = 135;
  const bottom = H - 95;

  ctx.fillStyle = NAVY;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = COLORS[0];
  ctx.fillRect(0, 0, W, 6);
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = INK;
  ctx.font = `600 32px ${FONT}`;
  ctx.fillText(fit(ctx, title, W - 110), left - 25, 58);
  ctx.fillStyle = MUTED;
  ctx.font = `18px ${FONT}`;
  ctx.fillText(fit(ctx, subtitle, W - 110), left - 25, 88);

  // Whole-number axis with room around the data; ratings run from 0 to 10.
  const ratings = series.flatMap((s) => s.points.filter(Boolean).map((p) => p.rating));
  const low = Math.max(0, Math.min(5, Math.floor(Math.min(...ratings))));
  const y = (rating) => bottom - ((rating - low) / (10 - low)) * (bottom - top);
  const step = (right - left - 40) / Math.max(1, dates.length - 1);
  const x = (i) => (dates.length === 1 ? (left + right) / 2 : left + 20 + i * step);

  ctx.font = `16px ${FONT}`;
  ctx.textAlign = 'right';
  for (let r = low; r <= 10; r++) {
    ctx.strokeStyle = GRID;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(left, Math.round(y(r)) + 0.5);
    ctx.lineTo(right, Math.round(y(r)) + 0.5);
    ctx.stroke();
    ctx.fillStyle = MUTED;
    ctx.fillText(String(r), left - 14, y(r) + 5);
  }

  // A date under the first match of each day, skipping any that would collide.
  ctx.textAlign = 'center';
  let lastLabelEnd = -Infinity;
  dates.forEach((timestamp, i) => {
    const day = fmtDay(fromEpoch(timestamp));
    if (i > 0 && day === fmtDay(fromEpoch(dates[i - 1]))) return;
    const half = ctx.measureText(day).width / 2;
    if (x(i) - half < lastLabelEnd + 14) return;
    ctx.strokeStyle = MUTED;
    ctx.beginPath();
    ctx.moveTo(x(i), bottom + 4);
    ctx.lineTo(x(i), bottom + 10);
    ctx.stroke();
    ctx.fillText(day, x(i), bottom + 30);
    lastLabelEnd = x(i) + half;
  });

  const marker = Math.max(3, Math.min(6, step / 3));
  for (const s of series) {
    const style = styles.get(s.playerId);
    ctx.strokeStyle = style.color;
    ctx.lineWidth = legend ? 2.5 : 3;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.setLineDash(style.dash);
    ctx.beginPath();
    s.points.forEach((p, i) => {
      if (!p) return; // a missed match breaks the line
      if (s.points[i - 1]) ctx.lineTo(x(i), y(p.rating));
      else ctx.moveTo(x(i), y(p.rating));
    });
    ctx.stroke();
  }
  for (const s of series) {
    s.points.forEach((p, i) => { if (p) drawMarker(ctx, x(i), y(p.rating), styles.get(s.playerId), p.partial, marker); });
  }

  if (legend) {
    ctx.textAlign = 'left';
    series.forEach((s, k) => {
      const lx = right + 28;
      const ly = top + 14 + k * 46;
      const style = styles.get(s.playerId);
      ctx.strokeStyle = style.color;
      ctx.lineWidth = 2.5;
      ctx.setLineDash(style.dash);
      ctx.beginPath();
      ctx.moveTo(lx, ly);
      ctx.lineTo(lx + 44, ly);
      ctx.stroke();
      drawMarker(ctx, lx + 22, ly, style, false);
      ctx.fillStyle = INK;
      ctx.font = `600 18px ${FONT}`;
      ctx.fillText(fit(ctx, s.name, 145), lx + 58, ly);
      ctx.fillStyle = MUTED;
      ctx.font = `15px ${FONT}`;
      ctx.fillText(`avg ${s.average.toFixed(1)} in ${s.apps}`, lx + 58, ly + 19);
    });
  } else {
    // One player: name the best, the worst and the latest rating.
    const played = series[0].points.map((p, i) => (p ? { ...p, i } : null)).filter(Boolean);
    const best = played.reduce((a, b) => (b.rating > a.rating ? b : a));
    const worst = played.reduce((a, b) => (b.rating < a.rating ? b : a));
    ctx.fillStyle = INK;
    ctx.font = `600 18px ${FONT}`;
    ctx.textAlign = 'center';
    const labels = new Map([[worst.i, { p: worst, dy: 28 }], [played.at(-1).i, { p: played.at(-1), dy: played.length > 1 && played.at(-2).rating > played.at(-1).rating ? 28 : -16 }], [best.i, { p: best, dy: -16 }]]);
    if (labels.has(worst.i) && worst.i !== best.i) labels.get(worst.i).dy = 28;
    for (const { p, dy } of labels.values()) ctx.fillText(p.rating.toFixed(1), x(p.i), y(p.rating) + dy);
  }

  ctx.textAlign = 'left';
  ctx.fillStyle = MUTED;
  ctx.font = `15px ${FONT}`;
  ctx.fillText('Hollow marker: forfeit or left early. Gap: didn\'t play. Dates in US Central.', left - 25, H - 24);
  return canvas.toBuffer('image/png');
}

// Works out and draws a graph for a player ID or the team. Returns
// { png, text }, or { message } when there's nothing to draw.
export function ratingGraph(db, clubId, who, range = DEFAULT_RANGE) {
  const data = ratingSeries(db, clubId, range);
  const shown = data.dates.length;
  const cut = range && data.saved > shown;
  const span = cut ? `the last ${shown} matches` : `all ${shown} saved match${shown === 1 ? '' : 'es'}`;
  const small = (apps) => (apps < 5 ? ' · small sample' : '');
  if (who === TEAM) {
    const series = regulars(data);
    if (!series.length) return { message: 'No saved matches to graph yet.' };
    return {
      png: drawRatings({ title: 'Team match ratings', subtitle: `Players in at least half of ${span}${small(shown)}`, dates: data.dates, series }),
      text: `Team ratings, ${span}: ${series.map((s) => `${s.name} ${s.average.toFixed(1)}`).join(', ')}`,
    };
  }
  const player = data.series.find((s) => s.playerId === who);
  if (!player) return { message: `They didn't play in ${span}.${range ? ' Try again with range set to all.' : ''}` };
  const subtitle = `Average ${player.average.toFixed(2)} · played ${player.apps} of ${cut ? span : `${shown} saved match${shown === 1 ? '' : 'es'}`}${small(player.apps)}`;
  return {
    png: drawRatings({ title: `${player.name}: match ratings`, subtitle, dates: data.dates, series: [player] }),
    text: `${player.name} ratings, ${span}: average ${player.average.toFixed(2)} in ${player.apps}`,
  };
}
