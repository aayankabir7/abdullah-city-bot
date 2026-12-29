// /grades: everyone's average grade across all saved matches.
import { EMBED } from './colors.js';
import { esc, fmtDate } from './format.js';
import { GRADE, LETTERS, MIN_GRADED, averageLetter, gradeMatch } from './grade.js';
import { displayName } from './players.js';
import { plural } from './summary.js';

// { name, graded, average, counts }, best average first. details come from allMatches.
export function gradeTable(details, clubId) {
  const people = new Map();
  for (const d of details) {
    const grades = gradeMatch(d);
    for (const p of d.players.filter((x) => x.club_id === clubId && !x.did_not_play)) {
      const person = people.get(p.player_id) ?? { graded: 0, points: 0, counts: Object.fromEntries(LETTERS.map((l) => [l, 0])) };
      person.name = displayName(p.player_name); // oldest first, so the newest gamertag wins
      const { letter, points } = grades.get(p.player_id);
      if (letter) { person.graded++; person.points += points; person.counts[letter]++; }
      people.set(p.player_id, person);
    }
  }
  return [...people.values()]
    .map(({ points, ...person }) => ({ ...person, average: person.graded ? points / person.graded : null }))
    .sort((a, b) => (b.graded >= MIN_GRADED) - (a.graded >= MIN_GRADED) || (b.average ?? -1) - (a.average ?? -1) || a.name.localeCompare(b.name));
}

const HOW = [
  'Each match is compared with others in the same position. **B is a normal game**, A is a good one and S is rare, about 1 in 20.',
  '• **Forwards:** goals, assists and finishing. A quiet game in a team that hardly shot isn\'t marked down.',
  '• **Midfielders:** assists, passing and tackles, with goals as a bonus.',
  '• EA\'s rating counts for a quarter. A red card costs one grade.',
  '• No grade for forfeits, early exits or missing stats, and none yet for defenders and goalkeepers.',
].join('\n');
const UNSEEN = "Chances created or missed, passes received, runs, positioning, pressing, or how good the opponent was. EA doesn't share those.";

export function gradesEmbed(table, { count, since }) {
  const letters = [...LETTERS].reverse();
  const line = (p) => `${p.graded >= MIN_GRADED ? `\`${averageLetter(p.average).padEnd(2)}\` ` : ''}**${esc(p.name)}** · ${plural(p.graded, 'match', 'matches')} graded${
    p.graded ? ` · ${letters.map((l) => `${p.counts[l]} ${l}`).join(', ')}` : ''}`;
  const shown = table.filter((p) => p.graded >= MIN_GRADED);
  const rest = table.filter((p) => p.graded < MIN_GRADED);
  const lines = shown.map(line);
  if (rest.length) lines.push(...(lines.length ? [''] : []), `**Not enough yet** (fewer than ${MIN_GRADED} graded matches)`, ...rest.map(line));
  return {
    title: '🎓 Match grades',
    description: lines.join('\n'),
    color: EMBED.leaderboard,
    fields: [{ name: 'How it works', value: HOW, inline: false }, { name: "What it can't see", value: UNSEEN, inline: false }],
    footer: { text: `Grade version ${GRADE.version} · ${plural(count, 'match', 'matches')} saved since ${fmtDate(since)}` },
  };
}
