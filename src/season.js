import { fetchMemberStats } from './api.js';
import { toNum } from './parse.js';
import { EMBED } from './colors.js';
import { displayName } from './players.js';
import { esc, POS, fmtDateTime } from './format.js';

export const SEASON_CACHE_MS = 15 * 60 * 1000;

// EA's members/stats, strings converted. proName is left out on purpose:
// players often put their real name there.
export function parseMemberStats(body) {
  return body.members.map((m) => ({
    name: m.name,
    position: m.favoritePosition ?? null,
    games: toNum(m.gamesPlayed) ?? 0,
    winRate: toNum(m.winRate),
    goals: toNum(m.goals) ?? 0,
    assists: toNum(m.assists) ?? 0,
    avgRating: toNum(m.ratingAve),
    motm: toNum(m.manOfTheMatch) ?? 0,
    redCards: toNum(m.redCards) ?? 0,
    passSuccess: toNum(m.passSuccessRate),
    tackleSuccess: toNum(m.tackleSuccessRate),
    shotSuccess: toNum(m.shotSuccessRate),
    tacklesMade: toNum(m.tacklesMade),
    cleanSheetsGk: toNum(m.cleanSheetsGK),
  }));
}

// Fetches at most once per ttl. Callers arriving during a fetch share it. If
// EA fails and an older copy exists, that copy is returned marked stale. onFetch
// gets each fresh copy (the bot saves it for /card); if it fails, that's only logged.
export function createSeasonCache({ fetchStats = fetchMemberStats, now = Date.now, ttlMs = SEASON_CACHE_MS, onFetch = () => {} } = {}) {
  let cached = null;
  let inflight = null;

  return async function getSeason() {
    if (cached && now() - cached.fetchedAt < ttlMs) return { ...cached, stale: false };
    inflight ??= fetchStats()
      .then((body) => {
        cached = { members: parseMemberStats(body), fetchedAt: now() };
        try {
          onFetch(cached);
        } catch (err) {
          console.error(`could not save season totals: ${err.message}`);
        }
        return cached;
      })
      .finally(() => { inflight = null; });
    try {
      return { ...(await inflight), stale: false };
    } catch (err) {
      if (cached) return { ...cached, stale: true };
      throw err;
    }
  };
}

const SEASON_COLUMNS = {
  player_name: 'name', position: 'position', games: 'games', win_rate: 'winRate', goals: 'goals', assists: 'assists',
  avg_rating: 'avgRating', motm: 'motm', red_cards: 'redCards', pass_success: 'passSuccess', tackle_success: 'tackleSuccess',
  shot_success: 'shotSuccess', tackles_made: 'tacklesMade', clean_sheets_gk: 'cleanSheetsGk',
};

// Replaces the saved season totals with a fresh copy. An empty list from EA
// never wipes what's there.
export function saveSeason(db, { members, fetchedAt }) {
  if (!members.length) return;
  const columns = Object.keys(SEASON_COLUMNS);
  const insert = db.prepare(`INSERT OR REPLACE INTO season_stats (${columns.join(', ')}, fetched_at)
    VALUES (${columns.map(() => '?').join(', ')}, ?)`);
  db.exec('BEGIN');
  try {
    db.exec('DELETE FROM season_stats');
    for (const m of members) insert.run(...Object.values(SEASON_COLUMNS).map((key) => m[key] ?? null), fetchedAt);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

// The last saved copy as { members, fetchedAt }, most games first, or null.
export function savedSeason(db) {
  const rows = db.prepare('SELECT * FROM season_stats ORDER BY games DESC, player_name').all();
  if (!rows.length) return null;
  const members = rows.map((r) => Object.fromEntries(Object.entries(SEASON_COLUMNS).map(([column, key]) => [key, r[column]])));
  return { members, fetchedAt: rows[0].fetched_at };
}

const pctText = (value) => (value == null ? '–' : `${value}%`);

export function seasonEmbed({ members, fetchedAt, stale }) {
  const sorted = [...members].sort((a, b) => b.games - a.games || (b.avgRating ?? 0) - (a.avgRating ?? 0));
  const lines = sorted.map((m) => [
    `**${esc(displayName(m.name))}** · ${POS[m.position] ?? m.position ?? '?'} · ${m.games} game${m.games === 1 ? '' : 's'} · \`${m.avgRating?.toFixed(1) ?? '–'}\` avg`,
    `${m.goals}G ${m.assists}A · ${m.motm} 🏅 · win ${pctText(m.winRate)} · pass ${pctText(m.passSuccess)} · tackle ${pctText(m.tackleSuccess)}${m.redCards ? ` · ${m.redCards} 🟥` : ''}`,
  ].join('\n'));
  return {
    title: '📅 Season stats',
    description: lines.join('\n\n') || 'No members found.',
    color: EMBED.season,
    footer: {
      text: stale
        ? `EA isn't responding, so these are the stats from ${fmtDateTime(new Date(fetchedAt))}`
        : `From EA · updated ${fmtDateTime(new Date(fetchedAt))}`,
    },
  };
}
