// How we do with each exact group of players, and with each pair.
import { EMBED } from './colors.js';
import { esc, resultOf } from './format.js';
import { displayName } from './players.js';
import { allMatches } from './queries.js';

export const MIN_MATCHES = 3;
export const SMALL_SAMPLE = 10;
const MAX_GROUPS = 10;
const MAX_PAIRS = 15;

const pairsOf = (ids) => ids.flatMap((a, i) => ids.slice(i + 1).map((b) => [a, b]));

// Counts only players who got on the pitch. Forfeits are left out unless asked for.
export function lineupStats(db, clubId, { forfeits = false } = {}) {
  const names = new Map();
  const groups = new Map();
  const pairs = new Map();
  let counted = 0;
  let forfeitsLeftOut = 0;

  const add = (map, ids, us) => {
    const key = ids.join('+');
    const g = map.get(key) ?? { ids, matches: 0, W: 0, D: 0, L: 0, goalsFor: 0, goalsAgainst: 0 };
    g.matches++;
    g[resultOf(us)]++;
    g.goalsFor += us.goals ?? 0;
    g.goalsAgainst += us.goals_against ?? 0;
    map.set(key, g);
  };

  for (const { match, clubs, players } of allMatches(db)) {
    const us = clubs.find((c) => c.club_id === clubId);
    if (!us) continue;
    if (match.forfeit && !forfeits) { forfeitsLeftOut++; continue; }
    const team = players.filter((p) => p.club_id === clubId && !p.did_not_play);
    for (const p of team) names.set(p.player_id, displayName(p.player_name));
    counted++;
    const ids = team.map((p) => p.player_id).sort();
    if (ids.length > 1) add(groups, ids, us);
    for (const pair of pairsOf(ids)) add(pairs, pair, us);
  }

  const finish = (map) => {
    const all = [...map.values()].map(({ ids, ...g }) => ({
      ...g,
      names: ids.map((id) => names.get(id)).sort((a, b) => a.localeCompare(b)),
      winPct: Math.round((100 * g.W) / g.matches),
      smallSample: g.matches < SMALL_SAMPLE,
    }));
    const shown = all.filter((g) => g.matches >= MIN_MATCHES)
      .sort((a, b) => b.W / b.matches - a.W / a.matches || b.matches - a.matches
        || (b.goalsFor - b.goalsAgainst) / b.matches - (a.goalsFor - a.goalsAgainst) / a.matches
        || a.names.join().localeCompare(b.names.join()));
    return { shown, hidden: all.length - shown.length };
  };
  return { groups: finish(groups), pairs: finish(pairs), counted, forfeitsLeftOut };
}

const matches = (count) => `${count} match${count === 1 ? '' : 'es'}`;

function statLine(g) {
  const per = (goals) => (goals / g.matches).toFixed(1);
  return `${matches(g.matches)}${g.smallSample ? ' ⚠️ small sample' : ''} · ${g.W}W ${g.D}D ${g.L}L · ${g.winPct}% wins · ${per(g.goalsFor)} for, ${per(g.goalsAgainst)} against`;
}

const section = ({ shown, hidden }, limit, what) => {
  const lines = shown.slice(0, limit).map((g) => `**${g.names.map(esc).join(what === 'pair' ? ' + ' : ', ')}**\n${statLine(g)}`);
  const left = [];
  if (shown.length > limit) left.push(`${shown.length - limit} more not shown`);
  if (hidden) left.push(`${hidden} ${what}${hidden === 1 ? '' : 's'} under ${MIN_MATCHES} matches hidden`);
  if (left.length) lines.push(`*${left.join(' · ')}*`);
  return lines.join('\n') || `*No ${what} yet.*`;
};

export function lineupsMessage(stats, { forfeits = false } = {}) {
  const footer = [`From ${matches(stats.counted)}`];
  if (stats.forfeitsLeftOut) footer.push(`${stats.forfeitsLeftOut} forfeit${stats.forfeitsLeftOut === 1 ? '' : 's'} left out`);
  if (forfeits) footer.push('forfeits included');
  footer.push(`small sample means under ${SMALL_SAMPLE} matches`, 'goals are per match');
  // Two embeds, because groups and pairs together could pass the size limit of one.
  return {
    embeds: [
      { title: '👥 Lineups', description: section(stats.groups, MAX_GROUPS, 'group'), color: EMBED.lineups },
      { title: '🤝 Pairs', description: section(stats.pairs, MAX_PAIRS, 'pair'), color: EMBED.lineups, footer: { text: footer.join(' · ') } },
    ],
  };
}
