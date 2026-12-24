import { esc, n, fmtRating, resultOf, POS, fmtDateTime, fromEpoch } from './format.js';
import { buildReview } from './review.js';

const COLORS = { W: 0x2ecc71, L: 0xe74c3c, D: 0x95a5a6 };
const RESULT_LABEL = { W: '✅ Win', L: '❌ Loss', D: '➖ Draw' };
const MATCH_TYPE_LABEL = { leagueMatch: 'League', playoffMatch: 'Playoff', friendlyMatch: 'Friendly' };

const list = (items) => (items.length ? items.join('\n') : 'None');

// Builds a Discord message payload ({ content, embeds }) for one match.
// Players who did not play are left out entirely. context comes from
// getMatch and feeds the review's comparisons.
export function buildMatchReport({ match, clubs, players, context }, clubId) {
  const us = clubs.find((c) => c.club_id === clubId);
  const them = clubs.find((c) => c.club_id !== clubId);
  const result = resultOf(us);
  const team = players
    .filter((p) => p.club_id === clubId && !p.did_not_play)
    .sort((a, b) => n(b.rating) - n(a.rating));

  const title = `${RESULT_LABEL[result]} ${n(us.goals)}–${n(us.goals_against)} vs ${esc(them?.name)}${match.forfeit ? ' (forfeit)' : ''}`;

  let description = '';
  if (us.winner_by_dnf) {
    description = `🏳️ **Forfeit:** ${esc(them?.name)} didn't finish the match, so the win goes to ${esc(us.name)}.`;
  } else if (them?.winner_by_dnf) {
    description = `🏳️ **Forfeit:** ${esc(us.name)} didn't finish the match, so ${esc(them.name)} take the win.`;
  }

  const ratings = team.map((p) => `\`${fmtRating(p.rating)}\` ${esc(p.player_name)} · ${POS[p.pos] ?? p.pos ?? '?'}`);
  const scorers = team.filter((p) => n(p.goals) > 0).sort((a, b) => b.goals - a.goals)
    .map((p) => `${esc(p.player_name)}${p.goals > 1 ? ` ×${p.goals}` : ''}`);
  const assisters = team.filter((p) => n(p.assists) > 0).sort((a, b) => b.assists - a.assists)
    .map((p) => `${esc(p.player_name)}${p.assists > 1 ? ` ×${p.assists}` : ''}`);
  const motm = team.find((p) => p.mom);
  const sentOff = team.filter((p) => n(p.red_cards) > 0);
  const theirSentOff = players.filter((p) => p.club_id !== clubId && n(p.red_cards) > 0);

  // Forfeits keep only the forfeit line above; a cut-short match gets no review.
  const review = match.forfeit ? null : buildReview({ clubs, players }, clubId, context);
  const fields = [];
  if (review) fields.push({ name: '📝 Review', value: review, inline: false });
  fields.push({ name: '📊 Ratings', value: list(ratings), inline: false });
  if (scorers.length) fields.push({ name: '⚽ Goals', value: scorers.join('\n'), inline: true });
  if (assisters.length) fields.push({ name: '👟 Assists', value: assisters.join('\n'), inline: true });
  fields.push({
    name: '🏅 MOTM',
    value: motm ? `${esc(motm.player_name)} (${fmtRating(motm.rating)})` : 'Went to the opposition',
    inline: true,
  });
  if (sentOff.length || theirSentOff.length) {
    const lines = sentOff.map((p) => `${esc(p.player_name)} (${esc(us.name)})`);
    // Opposing players are never named, only counted.
    if (theirSentOff.length) {
      lines.push(`${theirSentOff.length} player${theirSentOff.length === 1 ? '' : 's'} (${esc(them?.name)})`);
    }
    fields.push({ name: '🟥 Sent off', value: lines.join('\n'), inline: false });
  }

  const embed = {
    title,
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
  if (description) embed.description = description;

  // Red cards get a message line above the embed so they stand out in the feed.
  const alerts = [];
  if (sentOff.length) {
    const names = sentOff.map((p) => `**${esc(p.player_name)}**`).join(', ');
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
