// Player cards from EA's season totals (the last copy saved in SQLite).
import { createCanvas } from '@napi-rs/canvas';
import { esc, fmtDate, POS } from './format.js';
import { displayName, positionOverride, shirtNumber } from './players.js';
import { NAVY, RED, WHITE, ORANGE, MUTED, LINE, FONT, drawFitted } from './draw.js';

export const FLOOR = 60;
export const CEILING = 99;
export const PROVISIONAL_GAMES = 10;
// EA gives no shot totals, so they're estimated as goals ÷ shot success.
export const MIN_ESTIMATED_SHOTS = 20;
export const RATING_WEIGHT = 0.6;

// The value that scores 60 and the value that scores 99.
export const RANGES = {
  RAT: [5, 10], // average rating
  GOL: [0, 2], // goals per match
  FIN: [0, 60], // shot success %
  AST: [0, 1.2], // assists per match
  PAS: [50, 95], // pass success %
  TAC: [0, 4], // tackles won per match
  CLS: [0, 0.5], // clean sheets per match, keepers only (EA's season totals have no saves)
};
export const LABELS = {
  RAT: 'RATING', GOL: 'GOALS', FIN: 'FINISHING', AST: 'ASSISTS', PAS: 'PASSING', TAC: 'TACKLES', CLS: 'CLEAN SHEETS',
};
// How the other 40% of the overall is made up.
export const MIXES = {
  forward: { GOL: 35, FIN: 25, AST: 20, PAS: 10, TAC: 10 },
  midfielder: { GOL: 10, FIN: 10, AST: 25, PAS: 30, TAC: 25 },
  defender: { GOL: 5, AST: 10, PAS: 35, TAC: 50 },
  goalkeeper: { CLS: 70, PAS: 30 },
};

const score = (key, value) => {
  if (value == null) return null;
  const [low, high] = RANGES[key];
  return Math.min(CEILING, Math.max(FLOOR, FLOOR + ((CEILING - FLOOR) * (value - low)) / (high - low)));
};

export const estimatedShots = (m) => (m.shotSuccess ? m.goals / (m.shotSuccess / 100) : 0);

// Works out a card from one member's season totals. Null without any games
// or a rating. A blank stat is null, and its weight goes to the others.
export function buildCard(m) {
  if (!m.games || m.avgRating == null) return null;
  const known = MIXES[m.position] ? m.position : 'midfielder';
  const position = positionOverride(m.name) ?? known;
  const per = (total) => (total == null ? null : total / m.games);
  const exact = {
    RAT: score('RAT', m.avgRating),
    ...(position === 'goalkeeper' ? { CLS: score('CLS', per(m.cleanSheetsGk)) } : { GOL: score('GOL', per(m.goals)) }),
    FIN: estimatedShots(m) >= MIN_ESTIMATED_SHOTS ? score('FIN', m.shotSuccess) : null,
    AST: score('AST', per(m.assists)),
    PAS: score('PAS', m.passSuccess),
    TAC: score('TAC', per(m.tacklesMade)),
  };
  const mix = Object.entries(MIXES[position]).filter(([key]) => exact[key] != null);
  const weight = mix.reduce((sum, [, w]) => sum + w, 0);
  const rest = weight ? mix.reduce((sum, [key, w]) => sum + w * exact[key], 0) / weight : exact.RAT;
  return {
    name: displayName(m.name),
    number: shirtNumber(m.name),
    position: POS[position],
    overall: Math.round(RATING_WEIGHT * exact.RAT + (1 - RATING_WEIGHT) * rest),
    stats: Object.entries(exact).map(([key, value]) => ({ key, label: LABELS[key], value: value == null ? null : Math.round(value) })),
    games: m.games,
    provisional: m.games < PROVISIONAL_GAMES,
  };
}

const W = 750;
const H = 1050;

function shirtPath(ctx, cx, top) {
  const p = (x, y) => [cx + x, top + y];
  ctx.beginPath();
  ctx.moveTo(...p(-52, 0));
  ctx.quadraticCurveTo(...p(0, 48), ...p(52, 0)); // collar
  ctx.lineTo(...p(98, 14));
  ctx.lineTo(...p(182, 92));
  ctx.lineTo(...p(130, 150));
  ctx.lineTo(...p(104, 128));
  ctx.lineTo(...p(104, 312));
  ctx.lineTo(...p(-104, 312));
  ctx.lineTo(...p(-104, 128));
  ctx.lineTo(...p(-130, 150));
  ctx.lineTo(...p(-182, 92));
  ctx.lineTo(...p(-98, 14));
  ctx.closePath();
}

// Draws the card. Returns a PNG buffer.
export function drawCard(card, updated) {
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = NAVY;
  ctx.fillRect(0, 0, W, H);

  // Diagonal stripes behind the shirt, fading out above the name.
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, W, 505);
  ctx.clip();
  const stripe = (x, width, color) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x + 200, 0);
    ctx.lineTo(x + 200 + width, 0);
    ctx.lineTo(x + width, 505);
    ctx.lineTo(x, 505);
    ctx.closePath();
    ctx.fill();
  };
  stripe(335, 190, '#14284F');
  stripe(545, 16, ORANGE);
  const fade = ctx.createLinearGradient(0, 330, 0, 465);
  fade.addColorStop(0, `${NAVY}00`);
  fade.addColorStop(1, NAVY);
  ctx.fillStyle = fade;
  ctx.fillRect(0, 330, W, 175);
  ctx.restore();

  ctx.strokeStyle = RED;
  ctx.lineWidth = 12;
  ctx.strokeRect(6, 6, W - 12, H - 12);

  // Overall and position.
  ctx.textAlign = 'center';
  ctx.fillStyle = MUTED;
  ctx.font = `600 28px ${FONT}`;
  ctx.fillText('ABDULLAH CITY', 175, 78);
  ctx.fillStyle = WHITE;
  ctx.font = `800 210px ${FONT}`;
  ctx.fillText(String(card.overall), 175, 270);
  ctx.fillStyle = MUTED;
  ctx.font = `600 28px ${FONT}`;
  ctx.fillText('OVERALL', 175, 318);
  ctx.fillStyle = ORANGE;
  ctx.fillRect(105, 345, 140, 66);
  ctx.fillStyle = NAVY;
  ctx.font = `800 44px ${FONT}`;
  ctx.fillText(card.position, 175, 394);

  // Shirt with the number.
  const cx = 525;
  shirtPath(ctx, cx, 100);
  ctx.fillStyle = RED;
  ctx.fill();
  ctx.strokeStyle = WHITE;
  ctx.lineWidth = 8;
  ctx.lineJoin = 'round';
  ctx.stroke();
  if (card.number != null) {
    ctx.fillStyle = WHITE;
    drawFitted(ctx, String(card.number), cx, 338, { width: 184, max: 160, min: 60, weight: 800 });
  }

  // Name.
  ctx.fillStyle = WHITE;
  drawFitted(ctx, card.name, W / 2, 550, { width: W - 90, max: 84, min: 44, weight: 800 });
  ctx.fillStyle = ORANGE;
  ctx.fillRect(W / 2 - 60, 580, 120, 6);

  // Six stats in two columns, each with a bar from 60 to 99.
  card.stats.forEach((stat, i) => {
    const x = i % 2 ? 400 : 55;
    const y = 656 + Math.floor(i / 2) * 100;
    const width = 295;
    ctx.textAlign = 'left';
    ctx.fillStyle = MUTED;
    drawFitted(ctx, stat.label, x, y, { width: 205, max: 30, min: 26, weight: 600 });
    ctx.textAlign = 'right';
    ctx.fillStyle = WHITE;
    ctx.font = `800 60px ${FONT}`;
    ctx.fillText(stat.value == null ? '–' : String(stat.value), x + width, y + 4);
    ctx.fillStyle = LINE;
    ctx.fillRect(x, y + 20, width, 8);
    if (stat.value != null) {
      ctx.fillStyle = RED;
      ctx.fillRect(x, y + 20, Math.max(8, (width * (stat.value - FLOOR)) / (CEILING - FLOOR)), 8);
    }
  });

  // Games, and a clear mark on small samples.
  const games = `${card.games} GAME${card.games === 1 ? '' : 'S'} PLAYED`;
  ctx.textAlign = 'center';
  if (card.provisional) {
    ctx.fillStyle = ORANGE;
    ctx.fillRect(55, 930, 295, 60);
    ctx.fillStyle = NAVY;
    ctx.font = `800 34px ${FONT}`;
    ctx.fillText('PROVISIONAL', 202, 972);
  }
  const fx = card.provisional ? 547 : W / 2;
  ctx.fillStyle = WHITE;
  ctx.font = `700 34px ${FONT}`;
  ctx.fillText(games, fx, 956);
  ctx.fillStyle = MUTED;
  ctx.font = `26px ${FONT}`;
  ctx.fillText(`Season to ${fmtDate(updated)}`, fx, 994);
  return canvas.toBuffer('image/png');
}

// Plain text for screen readers and the message above the image.
export function cardText(card) {
  const stats = card.stats.map((s) => `${s.key} ${s.value ?? '–'}`).join(' · ');
  return `${esc(card.name)} · ${card.position} · ${card.overall} overall${card.provisional ? ` (provisional, under ${PROVISIONAL_GAMES} matches)` : ''} · ${stats}`;
}
