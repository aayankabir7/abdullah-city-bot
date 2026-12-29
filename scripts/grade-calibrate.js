// Works out the averages and cutoffs for a new version of the match grade and
// saves them to config/grade-v<version>.json. Never overwrites a version.
// Old grades only change once GRADE_FILE in src/grade.js points at a new file.
// Usage: node scripts/grade-calibrate.js <version> [database file]
import { existsSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const version = Number(process.argv[2]);
const file = fileURLToPath(new URL(`../config/grade-v${version}.json`, import.meta.url));
if (!Number.isInteger(version) || version < 1) throw new Error('Give a version number, e.g. node scripts/grade-calibrate.js 2');
if (existsSync(file)) throw new Error(`Version ${version} is already locked. Use a new number.`);

const SETTINGS = {
  weights: {
    forward: { goals: 35, assists: 20, finishing: 20, ea: 25 },
    midfielder: { assists: 25, passing: 28, tackling: 22, ea: 25 },
    defender: { tackling: 30, passing: 20, conceded: 25, ea: 25 },
  },
  midfielderGoalBonus: 0.25,
  maxBonusGoals: 3,
  cap: 2.5, // no part counts for more standard deviations than this
  quiet: { ownShots: 1, teamShots: 5 },
};
const SHARES = [0.85, 0.6, 0.25, 0.05]; // at or above C, B, A and S
const MIN_ROWS = 30; // a position with fewer gets averages but no grades

// The grade module needs a grade file to load, so for a first version it isn't there yet.
if (!existsSync(fileURLToPath(new URL('../config/grade-v1.json', import.meta.url)))) writeFileSync(file, '{}');
const { MEASURES, fullTime, leftEarly, statsMissing, scoreOf, teamNumbers } = await import('../src/grade.js');
const { allMatches } = await import('../src/queries.js');

const db = new DatabaseSync(process.argv[3] ?? 'matches.db', { readOnly: true });
const rows = allMatches(db).filter((d) => !d.match.forfeit).flatMap((d) => {
  const fullSeconds = fullTime(d.players);
  return d.players
    .filter((p) => !p.did_not_play && p.rating != null && !leftEarly(p, fullSeconds) && !statsMissing(p))
    .map((p) => ({ p, team: teamNumbers(d, p.club_id) }));
});
const last = db.prepare('SELECT MAX(timestamp) AS t FROM matches').get().t;
db.close();

const mean = (values) => values.reduce((t, x) => t + x, 0) / values.length;
const spread = (values) => {
  const m = mean(values);
  return { mean: m, sd: Math.sqrt(mean(values.map((x) => (x - m) ** 2))) || 1 };
};
// The values at the lowest row, each cutoff and the highest row.
const stepsOf = (values) => {
  const sorted = [...values].sort((a, b) => b - a);
  return [sorted.at(-1), ...SHARES.map((share) => sorted[Math.max(0, Math.round(share * sorted.length) - 1)]), sorted[0]];
};

const grade = { version, matchesUpTo: last, players: rows.length, ...SETTINGS, positions: {} };
for (const pos of Object.keys(SETTINGS.weights)) {
  const own = rows.filter((r) => r.p.pos === pos);
  if (!own.length) continue;
  const rate = (made, tried) => own.reduce((t, r) => t + r.p[made], 0) / Math.max(1, own.reduce((t, r) => t + r.p[tried], 0));
  const rates = { shots: rate('goals', 'shots'), passes: rate('passes_made', 'pass_attempts'), tackles: rate('tackles_made', 'tackle_attempts') };
  const averages = Object.fromEntries(Object.entries(MEASURES).map(([key, f]) => [key, spread(own.map((r) => f(r.p, rates, r.team)))]));
  const scoreless = own.filter((r) => !r.p.goals).map((r) => r.p.rating);
  grade.positions[pos] = { players: own.length, rates, averages, scorelessEa: scoreless.length ? spread(scoreless) : averages.ea };
  if (own.length >= MIN_ROWS) grade.positions[pos].steps = stepsOf(own.map((r) => scoreOf(r.p, r.team, grade).score));
}
grade.eaSteps = stepsOf(rows.filter((r) => grade.positions[r.p.pos]?.steps).map((r) => r.p.rating));
writeFileSync(file, `${JSON.stringify(grade, null, 2)}\n`);
console.log(`saved ${file} from ${rows.length} players`);
