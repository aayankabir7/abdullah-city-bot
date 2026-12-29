import { EMBED } from './colors.js';
import { esc, n, fmtRating, resultOf, fmtDateTime, fromEpoch } from './format.js';
import { summaryText } from './summary.js';
import { displayName } from './players.js';

const COLORS = { W: EMBED.win, L: EMBED.loss, D: EMBED.draw };
const RESULT_LABEL = { W: '✅ Win', L: '❌ Loss', D: '➖ Draw' };
const MATCH_TYPE_LABEL = { leagueMatch: 'League', playoffMatch: 'Playoff', friendlyMatch: 'Friendly' };

const nameOf = (p) => esc(displayName(p.player_name));

// Builds a Discord message payload ({ content, embeds }) for one match.
// summary comes from getMatch. Forfeits show only the summary and any red cards.
export function buildMatchReport({ match, clubs, players, summary }, clubId) {
  const us = clubs.find((c) => c.club_id === clubId);
  const them = clubs.find((c) => c.club_id !== clubId);
  const result = resultOf(us);
  const team = players
    .filter((p) => p.club_id === clubId && !p.did_not_play)
    .sort((a, b) => n(b.rating) - n(a.rating));

  const title = `${RESULT_LABEL[result]} ${n(us.goals)}–${n(us.goals_against)} vs ${esc(them?.name)}${match.forfeit ? ' (forfeit)' : ''}`;

  const scorers = team.filter((p) => n(p.goals) > 0).sort((a, b) => b.goals - a.goals)
    .map((p) => `${nameOf(p)}${p.goals > 1 ? ` ×${p.goals}` : ''}`);
  const assisters = team.filter((p) => n(p.assists) > 0).sort((a, b) => b.assists - a.assists)
    .map((p) => `${nameOf(p)}${p.assists > 1 ? ` ×${p.assists}` : ''}`);
  const motm = team.find((p) => p.mom);
  const sentOff = team.filter((p) => n(p.red_cards) > 0);
  const theirSentOff = players.filter((p) => p.club_id !== clubId && n(p.red_cards) > 0);

  const fields = [];
  if (scorers.length && !match.forfeit) fields.push({ name: '⚽ Goals', value: scorers.join('\n'), inline: true });
  if (assisters.length && !match.forfeit) fields.push({ name: '👟 Assists', value: assisters.join('\n'), inline: true });
  if (!match.forfeit) fields.push({
    name: '🏅 MOTM',
    value: motm ? `${nameOf(motm)} (EA ${fmtRating(motm.rating)})` : 'Went to the opposition',
    inline: true,
  });
  if (sentOff.length || theirSentOff.length) {
    const lines = sentOff.map((p) => `${nameOf(p)} (${esc(us.name)})`);
    // Opposing players are never named, only counted.
    if (theirSentOff.length) {
      lines.push(`${theirSentOff.length} player${theirSentOff.length === 1 ? '' : 's'} (${esc(them?.name)})`);
    }
    fields.push({ name: '🟥 Sent off', value: lines.join('\n'), inline: false });
  }

  const embed = {
    title,
    description: summaryText(summary),
    color: COLORS[result],
    fields,
    footer: {
      text: [
        `${MATCH_TYPE_LABEL[match.match_type] ?? match.match_type} match`,
        match.timestamp ? fmtDateTime(fromEpoch(match.timestamp)) : null,
        match.match_id,
      ].filter(Boolean).join(' · '),
    },
  };

  // Red cards get a message line above the embed so they stand out in the feed.
  const alerts = [];
  if (sentOff.length) {
    const names = sentOff.map((p) => `**${nameOf(p)}**`).join(', ');
    alerts.push(`🟥 **RED CARD ALERT** 🟥 ${names} ${sentOff.length > 1 ? 'were' : 'was'} sent off against ${esc(them?.name)}!`);
  }
  if (theirSentOff.length) {
    const count = theirSentOff.length;
    alerts.push(`🟥 ${esc(them?.name)} had ${count === 1 ? 'a player' : `${count} players`} sent off.`);
  }

  const payload = { embeds: [embed] };
  if (alerts.length) payload.content = alerts.join('\n');
  return payload;
}
