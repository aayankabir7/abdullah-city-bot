import { fetchMemberStats } from './api.js';
import { toNum } from './parse.js';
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
  }));
}

// Fetches at most once per ttl. Callers arriving during a fetch share it. If
// EA fails and an older copy exists, that copy is returned marked stale.
export function createSeasonCache({ fetchStats = fetchMemberStats, now = Date.now, ttlMs = SEASON_CACHE_MS } = {}) {
  let cached = null;
  let inflight = null;

  return async function getSeason() {
    if (cached && now() - cached.fetchedAt < ttlMs) return { ...cached, stale: false };
    inflight ??= fetchStats()
      .then((body) => (cached = { members: parseMemberStats(body), fetchedAt: now() }))
      .finally(() => { inflight = null; });
    try {
      return { ...(await inflight), stale: false };
    } catch (err) {
      if (cached) return { ...cached, stale: true };
      throw err;
    }
  };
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
    color: 0x9b59b6,
    footer: {
      text: stale
        ? `EA isn't responding, so these are the stats from ${fmtDateTime(new Date(fetchedAt))}`
        : `From EA · updated ${fmtDateTime(new Date(fetchedAt))}`,
    },
  };
}
