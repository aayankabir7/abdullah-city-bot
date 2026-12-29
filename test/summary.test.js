import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSummary, createHistory, replaySummaries, summaryText, MIN_HISTORY } from '../src/summary.js';
import { createPhrasebook, PHRASES, REPORT_MEMORY } from '../src/phrases.js';
import { gradeMatch } from '../src/grade.js';
import { createRoster, loadRoster } from '../src/players.js';
import { allMatches } from '../src/queries.js';
import { CLUB, fixture, loadDb, manyMatches, FORFEIT_LOSS } from './helpers.js';

const FULL = 5500;
const player = (overrides) => ({
  match_id: 'm', club_id: CLUB, player_id: 'P', player_name: 'Tester', pos: 'midfielder', did_not_play: 0,
  rating: 7, seconds_played: FULL, goals: 0, assists: 0, shots: 0, passes_made: 7, pass_attempts: 9,
  tackles_made: 1, tackle_attempts: 3, saves: 0, red_cards: 0, mom: 0, ...overrides,
});
const mate = (overrides) => player({ player_id: 'Z', player_name: 'Mate', ...overrides });
const opponent = (overrides) => player({ club_id: '2', player_id: 'O', player_name: 'SecretOpponent', shots: 6, ...overrides });
const crowd = (count) => Array.from({ length: count }, (_, i) => opponent({ player_id: `O${i}`, shots: 0 }));
const WIPED = { seconds_played: 4000, passes_made: 0, pass_attempts: 0, tackles_made: 0, tackle_attempts: 0 };
const clubs = (gf, ga) => [
  { club_id: CLUB, name: 'Abdullah City', goals: gf, goals_against: ga, wins: +(gf > ga), losses: +(gf < ga), ties: +(gf === ga), winner_by_dnf: 0 },
  { club_id: '2', name: 'Rivals FC', goals: ga, goals_against: gf, wins: +(ga > gf), losses: +(ga < gf), ties: +(gf === ga), winner_by_dnf: 0 },
];
const details = (players, score = [0, 0], id = 'm') => ({ match: { match_id: id, forfeit: 0 }, clubs: clubs(...score), players });
const summarise = (players, score, options) => buildSummary(details(players, score), CLUB, options);
const lineOf = (summary, name = 'Tester') => summary.players.find((l) => l.includes(name)).split('): ')[1];
const line = (p, others = [], score = [0, 0], options = {}) => lineOf(summarise([player(p), ...others], score, options));
const usual = (values) => ({ history: { usual: () => ({ points: 2, avgShots: 1, passPct: 78, ...values }) } });

// Which rules fired, whatever wording was picked.
const rules = (players, score, options) => new Set(summarise(players, score, options).used.map((u) => u.split(':')[0]));
const has = (set, ...keys) => { for (const k of keys) assert.ok(set.has(k), `expected ${k} in ${[...set]}`); };
const hasNot = (set, ...keys) => { for (const k of keys) assert.ok(!set.has(k), `unexpected ${k} in ${[...set]}`); };
const COMPARISONS = ['theyFinished', 'underPressure', 'heldFirm', 'moreShots', 'defenderPressure'];
const SERVICE = ['service', 'elsewhere'];

// --- comparing teams ---

test('teams are compared only when human counts are equal or one apart', () => {
  const us = [player({ shots: 6, pos: 'defender' }), mate()];
  has(rules([...us, ...crowd(1)]), 'heldFirm');
  has(rules([...us, ...crowd(2)]), 'heldFirm');
  has(rules([...us, ...crowd(3)]), 'heldFirm');
  const uneven = rules([...us, ...crowd(4)]);
  hasNot(uneven, ...COMPARISONS);
  has(uneven, 'humans');
});

test('uneven teams never get "held firm", "finished well" or a passing comparison', () => {
  const loose = { shots: 6, passes_made: 20, pass_attempts: 40 };
  const theirs = crowd(4).map((o, i) => ({ ...o, goals: i ? 0 : 3, shots: i ? 0 : 4, passes_made: 30, pass_attempts: 33 }));
  const { story } = summarise([player(loose), ...theirs], [0, 3]);
  assert.match(story, /50%/, 'our own passing can still be named');
  assert.doesNotMatch(story, /theirs was|finished well|finishing|held firm|recorded shot/);
  const even = summarise([player(loose), { ...theirs[0] }], [0, 3]).story;
  assert.match(even, /50%.*\(theirs was 91%\)/);
});

test('people who did not play are not counted as humans', () => {
  const absent = crowd(5).map((o) => ({ ...o, did_not_play: 1, seconds_played: 0 }));
  hasNot(rules([player(), opponent(), ...absent]), 'humans');
});

// --- gaps in the data ---

test('no service or chance claims when stats were wiped on either side or a goal has no scorer', () => {
  const quiet = player({ pos: 'forward' });
  has(rules([quiet, mate({ shots: 2 }), opponent()]), 'service');
  has(rules([quiet, mate({ shots: 9 }), opponent()]), 'elsewhere');
  for (const shots of [2, 9]) {
    hasNot(rules([quiet, mate({ shots }), mate({ player_id: 'W', ...WIPED }), opponent()]), ...SERVICE, ...COMPARISONS);
    hasNot(rules([quiet, mate({ shots }), opponent(), opponent({ player_id: 'O2', shots: 0, ...WIPED })]), ...SERVICE, ...COMPARISONS);
    hasNot(rules([quiet, mate({ shots }), opponent()], [1, 0]), ...SERVICE, ...COMPARISONS, 'fewShots', 'wastedShots');
    hasNot(rules([quiet, mate({ shots }), opponent()], [0, 1]), ...SERVICE, ...COMPARISONS);
  }
});

test('goals nobody is credited with are noted', () => {
  assert.match(summarise([player()], [1, 0]).notes[0], /our goal/i);
  assert.match(summarise([player({ goals: 1, shots: 1 })], [2, 0]).notes[0], /one of our goals/i);
  assert.deepEqual(summarise([player({ goals: 1, shots: 1 })], [1, 0]).notes, []);
});

// --- the lead ---

const sentence1 = (players, score) => summarise(players, score).story.split(/(?<=\.) (?=[A-Z])/)[0];

test('a red card leads, with the only goal alongside and no timing', () => {
  const players = [player({ goals: 1, shots: 3, player_name: 'Scorer' }), mate({ red_cards: 1, player_name: 'Hothead' }), opponent()];
  const lead = sentence1(players, [1, 0]);
  assert.match(lead, /red card for Hothead/i);
  assert.match(lead, /Scorer.*only goal|only goal.*Scorer/);
  assert.match(lead, /1–0/);
  assert.doesNotMatch(summarise(players, [1, 0]).story, /minute|half|most of|rest of/);
});

test('then a hat-trick, then the only goal, then who scored twice', () => {
  assert.match(sentence1([player({ goals: 3, shots: 4 }), opponent()], [3, 1]), /^A hat-trick from Tester/);
  assert.match(sentence1([player({ goals: 4, shots: 6 }), mate({ goals: 3, shots: 3 }), opponent()], [7, 0]), /^Four goals from Tester and a hat-trick from Mate/);
  has(rules([player({ goals: 1, shots: 1 }), opponent()], [1, 0]), 'onlyGoalWin');
  assert.match(sentence1([player({ goals: 2, shots: 4 }), mate({ goals: 2, shots: 5 }), opponent({ goals: 3 })], [4, 3]), /Tester and Mate/);
});

test("their red card is mentioned without naming anyone", () => {
  const { story } = summarise([player(), opponent({ red_cards: 1 })], [2, 0]);
  assert.match(story, /sent off|red/);
  assert.doesNotMatch(story, /SecretOpponent/);
});

// --- player lines ---

test('the only goal and margin-deciding goals come before criticism', () => {
  const loose = { goals: 1, shots: 6, passes_made: 8, pass_attempts: 16, pos: 'forward' };
  const [first, second] = line(loose, [], [1, 0]).split('; ');
  assert.ok(PHRASES.onlyGoal.some((w) => w() === first), first);
  assert.match(second, /6/);

  const [decisive] = line({ goals: 2, shots: 9 }, [mate({ goals: 2, shots: 3 })], [4, 3]).split('; ');
  assert.match(decisive, /2 goals.*(one|win)|win.*2 goals/);
  has(rules([player({ goals: 2, shots: 9 })], [4, 3]), 'decisive');
  hasNot(rules([player({ goals: 2, shots: 9 })], [6, 3]), 'decisive');
  hasNot(rules([player({ goals: 2, shots: 9 })], [3, 4]), 'decisive');
});

test('a red card line says it hurt the team and judges nothing else', () => {
  const text = line({ red_cards: 1, pos: 'forward', shots: 6, passes_made: 5, pass_attempts: 20, rating: 5 });
  assert.ok(PHRASES.sentOff.some((w) => `${w()}.` === text), text);
});

// Defenders have no grade, so no grade explanation takes over these wordings.
test('tackles are credit, criticism or left out', () => {
  const tackles = (made, attempts, pos = 'defender') => rules([player({ tackles_made: made, tackle_attempts: attempts, pos })]);
  hasNot(tackles(4, 11), 'strongTackling', 'poorTackling');
  has(tackles(4, 6), 'strongTackling');
  has(tackles(0, 10), 'poorTackling');
  hasNot(tackles(0, 10, 'forward'), 'poorTackling');
});

test('passing is tidy, loose or left out', () => {
  const passing = (made, attempts, options) => rules([player({ pos: 'defender', passes_made: made, pass_attempts: attempts })], [0, 0], options);
  assert.match(line({ pos: 'defender', passes_made: 9, pass_attempts: 17 }), /^loose passing, 9 of 17\.$/);
  has(passing(12, 13), 'tidyPassing');
  hasNot(passing(14, 20), 'tidyPassing', 'loosePassing');
  has(passing(13, 20, usual({ passPct: 80 })), 'loosePassing');
  hasNot(passing(13, 20, usual({ passPct: 79 })), 'loosePassing');
});

test("good work with a low EA rating is credited, or explains the grade", () => {
  has(rules([player({ rating: 6.2, tackles_made: 5, tackle_attempts: 8 })]), 'aboveEa');
  has(rules([player({ pos: 'defender', rating: 6.2, tackles_made: 5, tackle_attempts: 8 })]), 'undersold');
  hasNot(rules([player({ rating: 8, tackles_made: 5, tackle_attempts: 8 })]), 'undersold');
});

test('finishing: many shots few goals, few shots many goals', () => {
  has(rules([player({ shots: 7, goals: 1 })], [2, 5]), 'wasteful');
  has(rules([player({ shots: 3, goals: 2 })], [2, 5]), 'clinical');
});

test('only forwards are asked about not shooting', () => {
  for (const pos of ['midfielder', 'defender']) hasNot(rules([player({ pos }), opponent()]), ...SERVICE);
});

test('weak team passing is named behind the service point only when true', () => {
  const behind = (made) => rules([player({ pos: 'forward' }), mate({ shots: 2, passes_made: made, pass_attempts: 50 }), opponent()]);
  has(behind(25), 'weakPassingBehind');
  hasNot(behind(45), 'weakPassingBehind');
});

test('keepers and defenders are read from their own jobs', () => {
  has(rules([player({ pos: 'goalkeeper', saves: 6 })], [1, 2]), 'busyKeeper');
  has(rules([player({ pos: 'goalkeeper', saves: 2 })], [1, 0]), 'cleanSheet');
  has(rules([player({ pos: 'defender' }), opponent({ shots: 12 })]), 'defenderPressure');
});

test('leaving early means no verdict, and 0 minutes is only noted', () => {
  const text = line({ ...WIPED, pos: 'forward' }, [mate()]);
  assert.match(text, /73% of the match.*stats missing/);
  assert.equal(text.split('; ').length, 1);
  const { players, notes } = summarise([player(), mate({ did_not_play: 1, seconds_played: 0, rating: null })]);
  assert.equal(players.length, 1);
  assert.deepEqual(notes, ["Didn't play: Mate."]);
});

test('forfeits are one line plus who played', () => {
  const store = loadDb();
  const { story, players, notes } = replaySummaries(allMatches(store.db), CLUB, FORFEIT_LOSS);
  assert.match(story, /^🏳️ [^\n]{10,120}$/);
  assert.deepEqual(players, []);
  assert.deepEqual(notes, ['Played: AK7, A. Jr, Ahugaard. No grades for a forfeit.']);
  store.close();
});

// --- wordings ---

test('no wording is reused from the previous 3 reports, over 100 matches', () => {
  const store = loadDb(':memory:', manyMatches(10));
  const reports = [...replaySummaries(allMatches(store.db), CLUB).values()].map((s) => s.used);
  assert.equal(reports.length, 100);
  reports.forEach((used, i) => {
    const recent = new Set(reports.slice(Math.max(0, i - REPORT_MEMORY), i).flat());
    for (const wording of used) assert.ok(!recent.has(wording), `report ${i} reuses ${wording}`);
  });
  store.close();
});

test('every list has enough different wordings, none of them banned', () => {
  const data = new Proxy({}, { get: (_, key) => `<${String(key)}>` });
  for (const [key, list] of Object.entries(PHRASES)) {
    assert.ok(list.length >= REPORT_MEMORY + 1, key);
    const texts = list.map((w) => w(data));
    assert.equal(new Set(texts).size, texts.length, `${key} repeats itself`);
    for (const text of texts) assert.doesNotMatch(text, /needs to be better|undefined|; /, key);
  }
});

test('a phrasebook never runs dry, however much one report uses', () => {
  const book = createPhrasebook({ k: [() => 0, () => 1, () => 2, () => 3] });
  const seen = [];
  for (let r = 0; r < 8; r++) {
    seen.push(new Set([book.say('k'), book.say('k'), book.say('k')]));
    book.endReport();
  }
  for (let r = 1; r < 8; r++) for (const x of seen[r]) assert.ok(!seen.slice(Math.max(0, r - 3), r).some((s) => s.has(x)));
});

// --- every real match ---

test('every real match: 1-2 sentences, at most two points each, same result every time', () => {
  const store = loadDb();
  const ordered = allMatches(store.db);
  const all = replaySummaries(ordered, CLUB);
  assert.equal(all.size, fixture.length);
  const shuffled = replaySummaries(ordered.map((d) => ({ ...d, players: [...d.players].reverse() })), CLUB);
  for (const [id, summary] of all) {
    const text = summaryText(summary);
    assert.ok(summary.story.replace(/\b[AU]\. /g, '').split(/(?<=\.) (?=[A-Z0-9])/).length <= 2, summary.story);
    for (const l of summary.players) assert.ok(l.split('; ').length <= 2 && !l.includes('\n'), l);
    assert.doesNotMatch(text, /Opponent\d+|undefined|NaN|null|Infinity|needs to be better/);
    assert.equal(summaryText(shuffled.get(id)), text, 'row order does not matter');
    assert.equal(summaryText(replaySummaries(ordered, CLUB, id)), text, 'one match reads the same as in the full replay');
  }
  store.close();
});

test('missing stats never break a summary', () => {
  const blank = Object.fromEntries(Object.keys(player()).map((key) => [key, null]));
  const p = { ...blank, club_id: CLUB, player_id: 'P', player_name: 'Tester', did_not_play: 0, seconds_played: FULL };
  assert.doesNotMatch(summaryText(summarise([p], [1, 1])), /undefined|NaN|null|Infinity/);
  assert.match(summarise([], [1, 1]).story, /1–1/);
});

// --- averages ---

test('a usual needs 5 full matches in the same position, without forfeits or early exits', () => {
  const history = createHistory(CLUB);
  const add = (p, forfeit = 0) => history.add({ match: { forfeit }, players: [player(p), opponent()] });
  for (let i = 0; i < MIN_HISTORY - 1; i++) add({ rating: 8 });
  add({ rating: 1 }, 1);
  add({ rating: 1, seconds_played: 1000 });
  add({ rating: 1, pos: 'forward' });
  assert.equal(history.usual(player()), null);
  add({ rating: 8 });
  assert.ok(history.usual(player()).points > 0);
  assert.equal(history.usual(player({ pos: 'forward' })), null);
});

test('our grade, not the rating, is compared with the usual when it is a full grade or more away', () => {
  const { points } = gradeMatch(details([player()])).get('P');
  has(rules([player()], [0, 0], usual({ points: points - 1.1 })), 'aboveUsual');
  has(rules([player()], [0, 0], usual({ points: points + 1.1 })), 'belowUsual');
  hasNot(rules([player()], [0, 0], usual({ points: points - 0.9 })), 'aboveUsual', 'belowUsual');
});

// --- names ---

test('display names ignore case, work both ways and fall back to the gamertag', () => {
  const roster = createRoster({ Sick_Meerkat: { name: 'Big Randy', number: 14 } });
  assert.equal(roster.displayName('sick_meerkat'), 'Big Randy');
  assert.equal(roster.gamertagOf(' big randy '), 'Sick_Meerkat');
  assert.equal(roster.gamertagOf('Someone'), 'Someone');
  assert.equal(roster.shirtNumber('Sick_Meerkat'), 14);
  assert.equal(roster.displayName('Someone'), 'Someone');
  assert.equal(roster.shirtNumber('Someone'), null);
});

test('a missing config file is logged and gamertags are used', () => {
  const logged = [];
  const roster = loadRoster(new URL('./no-such-file.json', import.meta.url), (m) => logged.push(m));
  assert.equal(roster.displayName('Ahu15'), 'Ahu15');
  assert.equal(logged.length, 1);
});
