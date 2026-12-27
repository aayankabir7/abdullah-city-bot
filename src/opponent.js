import { EMBED } from './colors.js';
import { esc, resultOf, fmtDate, fmtDayTime, fromEpoch } from './format.js';
import { displayName } from './players.js';
import { matchPage } from './queries.js';

export const MEETINGS_SHOWN = 10;
const RESULT_ICON = { W: '✅', D: '➖', L: '❌' };

// Everything saved about one club, matched by club ID. Forfeits count, as they
// do in the table.
export function opponentRecord(db, clubId, opponentId) {
  const { rows: meetings } = matchPage(db, clubId, 0, -1, { opponent: opponentId });
  const record = { W: 0, D: 0, L: 0 };
  let goalsFor = 0;
  let goalsAgainst = 0;
  for (const m of meetings) {
    record[resultOf(m)]++;
    goalsFor += m.goals_for ?? 0;
    goalsAgainst += m.goals_against ?? 0;
  }
  const scorers = db.prepare(`
    SELECT p.player_id, SUM(p.goals) AS goals,
           (SELECT player_name FROM player_stats p2 JOIN matches m USING (match_id)
            WHERE p2.player_id = p.player_id ORDER BY m.timestamp DESC LIMIT 1) AS player_name
    FROM player_stats p JOIN match_clubs opp ON opp.match_id = p.match_id AND opp.club_id = ?
    WHERE p.club_id = ? AND p.goals > 0
    GROUP BY p.player_id ORDER BY goals DESC, player_name`).all(opponentId, clubId);
  const topScorers = scorers.filter((s) => s.goals === scorers[0].goals);
  return { meetings, record, goalsFor, goalsAgainst, topScorers, forfeits: meetings.filter((m) => m.forfeit).length };
}

const plural = (count, word, many = `${word}s`) => `${count} ${count === 1 ? word : many}`;

export function opponentEmbed(name, { meetings, record, goalsFor, goalsAgainst, topScorers, forfeits }) {
  const lines = meetings.slice(0, MEETINGS_SHOWN).map((m) => {
    const r = resultOf(m);
    return `\`${fmtDayTime(fromEpoch(m.timestamp))}\` ${RESULT_ICON[r]} **${r} ${m.goals_for}–${m.goals_against}**${m.forfeit ? ' (forfeit)' : ''}`;
  });
  if (meetings.length > MEETINGS_SHOWN) lines.push(`…and ${meetings.length - MEETINGS_SHOWN} more. Use /matches with this opponent to see them all.`);
  const footer = [`First met ${fmtDate(fromEpoch(meetings.at(-1).timestamp))}`];
  if (forfeits) footer.push(`includes ${plural(forfeits, 'forfeit')}`);
  if (meetings.length < 3) footer.push('small sample');
  footer.push('US Central');
  return {
    title: `🆚 ${esc(name)}`,
    description: lines.join('\n'),
    color: EMBED.opponent,
    fields: [
      { name: 'Record', value: `${record.W}W ${record.D}D ${record.L}L in ${plural(meetings.length, 'match', 'matches')}`, inline: true },
      { name: 'Goals', value: `${goalsFor} for, ${goalsAgainst} against`, inline: true },
      {
        name: 'Top scorer against them',
        value: topScorers.length ? `${topScorers.map((s) => esc(displayName(s.player_name))).join(', ')} · ${plural(topScorers[0].goals, 'goal')}` : 'Nobody has scored yet',
        inline: false,
      },
    ],
    footer: { text: footer.join(' · ') },
  };
}
