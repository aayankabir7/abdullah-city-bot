// Prints match summaries from a saved database without touching Discord or EA.
// Usage: node scripts/preview.js [how many] [database file]
import { DatabaseSync } from 'node:sqlite';
import { CLUB_ID } from '../src/config.js';
import { getMatch, recentMatches } from '../src/queries.js';
import { buildMatchReport } from '../src/report.js';

const db = new DatabaseSync(process.argv[3] ?? 'matches.db', { readOnly: true });
for (const { match_id: id } of recentMatches(db, CLUB_ID, Number(process.argv[2] ?? 5))) {
  const { embeds: [embed] } = buildMatchReport(getMatch(db, id, CLUB_ID), CLUB_ID);
  console.log(`\n${embed.title}  [${embed.footer.text}]\n${embed.description}`);
}
db.close();
