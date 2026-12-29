import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { handleInteraction } from '../src/commands.js';
import { GRADE, GRADE_FILE, LETTERS, averageLetter, gradeMatch, letterOf, placeOn } from '../src/grade.js';
import { allMatches } from '../src/queries.js';
import { buildSummary } from '../src/summary.js';
import { CLUB, loadDb, fakeInteraction, report } from './helpers.js';

const FULL = 5400;
const player = (extra = {}) => ({
  club_id: CLUB, player_id: 'P', player_name: 'Al', pos: 'forward', did_not_play: 0, rating: 7, seconds_played: FULL, goals: 0, assists: 0, shots: 0,
  passes_made: 13, pass_attempts: 18, tackles_made: 1, tackle_attempts: 5, saves: 0, red_cards: 0, mom: 0, ...extra,
});
const them = (extra = {}) => player({ club_id: '2', player_id: 'O', player_name: 'Op', pos: 'midfielder', shots: 3, ...extra });
const mate = (extra = {}) => player({ player_id: 'M', player_name: 'Mo', pos: 'midfielder', ...extra });
function match(players, [goals, against] = [0, 0], forfeit = 0) {
  const club = (club_id, name, gf, ga) => ({ club_id, name, goals: gf, goals_against: ga, wins: +(gf > ga), losses: +(gf < ga), ties: +(gf === ga), winner_by_dnf: 0 });
  return { match: { match_id: 'm', forfeit }, clubs: [club(CLUB, 'Us', goals, against), club('2', 'Them', against, goals)], players: [...players, them()] };
}
const gradeOf = (players, score, forfeit) => gradeMatch(match(players, score, forfeit)).get('P');
const lineOf = (players, score) => buildSummary(match(players, score), CLUB).players.find((l) => l.includes('**Al**'));

// If this fails, old grades have changed. Make a new version instead: see src/grade.js.
test('version 1 is locked: the file and the grades of real matches never change', () => {
  assert.equal(GRADE_FILE, 'grade-v1.json');
  const file = readFileSync(new URL('../config/grade-v1.json', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  assert.equal(createHash('sha256').update(file).digest('hex'), '4bae3982a7e882920e77069b5f09e21f14ea087fd0dc65fb539ff0c6c425d25b');
  const store = loadDb();
  const grades = allMatches(store.db).flatMap((d) => [...gradeMatch(d)].map(([id, g]) => `${d.match.match_id} ${id} ${g.none ?? `${g.letter} ${g.points.toFixed(6)}`}`)).sort();
  assert.equal(createHash('sha256').update(grades.join('\n')).digest('hex'), 'ce396a0fab55adec7acff8ddbc0ba3bb2d5bdc4d203b07ecc1039c1828311968');
  store.close();
});

test('the approved weights are in the file and add up to 100', () => {
  assert.deepEqual(GRADE.weights, {
    forward: { goals: 35, assists: 20, finishing: 20, ea: 25 },
    midfielder: { assists: 25, passing: 28, tackling: 22, ea: 25 },
    defender: { tackling: 30, passing: 20, conceded: 25, ea: 25 },
  });
  for (const w of Object.values(GRADE.weights)) assert.equal(Object.values(w).reduce((t, x) => t + x, 0), 100);
});

test('cutoffs sit at the half between letters, and averages get plus or minus', () => {
  const steps = [0, 1, 2, 3, 4, 5];
  assert.deepEqual([-1, 0.5, 1, 1.5, 2, 3.999, 4, 9].map((v) => letterOf(placeOn(steps, v))), ['D', 'D', 'C', 'C', 'B', 'A', 'S', 'S']);
  assert.deepEqual([-0.4, 0.3, 0.6, 1, 1.4, 1.6, 2, 2.4, 3.4, 3.6, 4.4].map(averageLetter), ['D', 'D+', 'C-', 'C', 'C+', 'B-', 'B', 'B+', 'A+', 'S-', 'S']);
});

test('forfeits, early exits, wiped stats, defenders and keepers get no grade, and say why', () => {
  assert.match(gradeOf([player()], [3, 0], 1).none, /forfeit/);
  assert.match(gradeOf([player({ seconds_played: 2000 })]).none, /left early/);
  const wiped = { passes_made: 0, pass_attempts: 0, tackles_made: 0, tackle_attempts: 0 };
  assert.match(gradeOf([player(wiped)]).none, /stats missing/);
  assert.match(gradeOf([player({ rating: null })]).none, /stats missing/);
  assert.equal(gradeOf([player({ did_not_play: 1 })]), undefined);
  assert.match(lineOf([player({ pos: 'defender' })]), /^`–` \(EA 7\.0\) \*\*Al\*\* \(DEF, no grade for defenders yet\): /);
  assert.match(lineOf([player({ pos: 'goalkeeper' })]), /\(GK, no grade for goalkeepers yet\)/);
  assert.match(lineOf([player(wiped)]), /\(FWD, stats missing, no grade\)/);
  assert.match(lineOf([player({ seconds_played: 2000 })]), /^`–` .*\(FWD, no grade\): .*37%/);
  assert.match(buildSummary(match([player()], [3, 0], 1), CLUB).notes[0], /No grades for a forfeit/);
});

test('a red card costs exactly one grade', () => {
  const good = { goals: 1, shots: 3, assists: 1 };
  const clean = gradeOf([player(good)], [1, 0]);
  const sentOff = gradeOf([player({ ...good, red_cards: 1 })], [1, 0]);
  assert.equal(LETTERS.indexOf(sentOff.letter), LETTERS.indexOf(clean.letter) - 1);
  assert.equal(gradeOf([player({ rating: 4, shots: 6, red_cards: 1 })]).letter, 'D', 'never below D');
});

test('only a quiet forward in a team that hardly shot is spared, against other scoreless forwards', () => {
  const quiet = gradeOf([player({ shots: 1 }), mate({ shots: 4 })]);
  assert.equal(quiet.quiet, true);
  assert.deepEqual([quiet.parts.goals, quiet.parts.finishing], [0, 0]);
  const { mean, sd } = GRADE.positions.forward.scorelessEa;
  assert.ok(Math.abs(quiet.parts.ea - (0.25 * (7 - mean)) / sd) < 1e-9);

  const others = {
    'own shots': gradeOf([player({ shots: 2 }), mate({ shots: 3 })]),
    'team shots': gradeOf([player({ shots: 1 }), mate({ shots: 5 })]),
    scored: gradeOf([player({ shots: 1, goals: 1 })], [1, 0]),
    'a goal without a scorer is a shot too': gradeOf([player({ shots: 1 }), mate({ shots: 4 })], [1, 0]),
  };
  const average = GRADE.positions.forward.averages.ea;
  for (const [why, g] of Object.entries(others)) {
    assert.equal(g.quiet, false, why);
    assert.ok(Math.abs(g.parts.ea - (0.25 * (7 - average.mean)) / average.sd) < 1e-9, why);
  }
  assert.ok(quiet.points > others['team shots'].points);
});

test('better numbers never lower a grade, and names play no part', () => {
  const base = gradeOf([player({ shots: 3 })], [1, 0]).points;
  assert.ok(gradeOf([player({ shots: 3, goals: 1 })], [1, 0]).points > base);
  assert.ok(gradeOf([player({ shots: 3, assists: 1 })], [1, 0]).points > base);
  assert.ok(gradeOf([player({ shots: 3, rating: 8 })], [1, 0]).points > base);
  assert.equal(gradeOf([player({ shots: 3, player_name: '2punchz' })], [1, 0]).points, base);
});

test('match lines show the grade with the EA rating beside it, and explain a big gap', () => {
  assert.match(lineOf([player({ goals: 2, shots: 3 }), mate()], [2, 0]), /^`[SABCD]` \(EA 7\.0\) \*\*Al\*\* \(FWD\): /);
  const uses = (players, score) => buildSummary(match(players, score), CLUB).used.map((u) => u.split(':')[0]);
  const quiet = [player({ rating: 6.6, passes_made: 14, assists: 1 }), mate({ shots: 4 })];
  assert.ok(uses(quiet).includes('quietService'));
  assert.match(lineOf(quiet), /4 team shots/);
  const low = [player({ rating: 7.4, shots: 7 })];
  assert.ok(uses(low).includes('belowEa'));
  assert.match(lineOf(low), /no goal from 7 shots/);
  assert.ok(!uses(low).includes('wasteful'), 'and does not say it twice');
  assert.ok(!uses([player({ rating: 7.3, goals: 1, shots: 3 })], [1, 0]).some((u) => ['aboveEa', 'belowEa'].includes(u)));
});

test('real match reports have at most two points per player and no broken text', () => {
  const store = loadDb();
  for (const { match: m } of allMatches(store.db)) {
    const text = report(store, m.match_id).embeds[0].description;
    assert.doesNotMatch(text, /undefined|NaN|null/);
    for (const l of text.split('\n').filter((x) => x.startsWith('`'))) {
      assert.match(l, /^`([SABCD]|–)` \(EA [\d.–]+\) \*\*/);
      assert.ok(l.split('; ').length <= 2, l);
    }
  }
  store.close();
});

test('/grades shows averages, letters, matches graded and an explanation', async () => {
  const store = loadDb();
  const i = fakeInteraction({ command: 'grades' });
  await handleInteraction(i, store.db);
  const [embed] = i.replies[0].embeds;
  const lines = embed.description.split('\n').filter((l) => / graded/.test(l) && !l.startsWith('**Not'));
  const graded = allMatches(store.db).flatMap((d) => d.players.filter((p) => p.club_id === CLUB && gradeMatch(d).get(p.player_id)?.letter)).length;
  assert.equal(lines.reduce((t, l) => t + Number(l.match(/(\d+) match(?:es)? graded/)[1]), 0), graded);
  for (const l of lines.filter((x) => x.startsWith('`'))) {
    const count = Number(l.match(/(\d+) matches graded/)[1]);
    assert.equal([...l.matchAll(/(\d+) [SABCD]\b/g)].reduce((t, m) => t + Number(m[1]), 0), count);
  }
  assert.match(embed.fields[0].value, /B is a normal game/);
  assert.match(embed.fields[1].value, /Chances created/);
  assert.match(embed.footer.text, /^Grade version 1/);
  for (const f of embed.fields) assert.ok(f.value.length <= 1024);
  store.close();
});

test('/form shows the grade and the EA rating', async () => {
  const store = loadDb();
  const i = fakeInteraction({ command: 'form', options: { player: '2punchz' } });
  await handleInteraction(i, store.db);
  const [embed] = i.replies[0].embeds;
  assert.match(embed.description, /`[SABCD]` \(EA \d+\.\d\)/);
  assert.match(embed.description, /\(forfeit\) · `–` \(EA/);
  assert.match(embed.fields.find((f) => f.name === 'Average grade').value, /^[SABCD][+-]?$|^Needs 3/);
  store.close();
});
