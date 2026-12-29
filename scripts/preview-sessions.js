// Prints session reviews from a saved database without touching Discord or EA.
// Usage: node scripts/preview-sessions.js [how many] [database file]
import { DatabaseSync } from 'node:sqlite';
import { CLUB_ID } from '../src/config.js';
import { buildSessionEmbed } from '../src/recap.js';
import { allSessions } from '../src/sessions.js';

const db = new DatabaseSync(process.argv[3] ?? 'matches.db', { readOnly: true });
for (const session of allSessions(db, CLUB_ID).slice(-Number(process.argv[2] ?? 3))) {
  const embed = buildSessionEmbed(db, CLUB_ID, session);
  console.log(`\n=== ${embed.title}\n${embed.description}\n`);
  for (const f of embed.fields) console.log(`${f.name}: ${f.value}`);
  if (embed.footer) console.log(embed.footer.text);
}
db.close();
