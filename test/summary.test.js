import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSummary, positionHistory, summaryText, MIN_HISTORY } from '../src/summary.js';
import { createRoster, loadRoster } from '../src/players.js';
import { getMatch } from '../src/queries.js';
import { CLUB, fixture, loadDb, FORFEIT_LOSS } from './helpers.js';

const FULL = 5500;
const player = (overrides) => ({
  match_id: 'm', club_id: CLUB, player_id: 'P', player_name: 'Tester', pos: 'midfielder', did_not_play: 0,
  rating: 7, seconds_played: FULL, goals: 0, assists: 0, shots: 0, passes_made: 7, pass_attempts: 9,
  tackles_made: 1, tackle_attempts: 3, saves: 0, red_cards: 0, mom: 0, ...overrides,
});
// A teammate whose numbers top up the team totals.
const mate = (overrides) => player({ player_id: 'Z', player_name: 'Mate', ...overrides });
const opponent = (overrides) => player({ club_id: '2', player_id: 'O', player_name: 'SecretOpponent', shots: 6, ...overrides });
const clubs = (gf, ga) => [
  { club_id: CLUB, name: 'Abdullah City', goals: gf, goals_against: ga, wins: +(gf > ga), losses: +(gf < ga), ties: +(gf === ga), winner_by_dnf: 0 },
  { club_id: '2', name: 'Rivals FC', goals: ga, goals_against: gf, wins: +(ga > gf), losses: +(ga < gf), ties: +(gf === ga), winner_by_dnf: 0 },
];
const usual = (overrides, id = 'P', pos = 'forward') =>
  new Map([[`${id}:${pos}`, { apps: MIN_HISTORY, avgRating: 7, avgShots: 1, passPct: 78, ...overrides }]]);
const summarise = (players, { score = [1, 1], history, match = { match_id: 'm', forfeit: 0 } } = {}) =>
  buildSummary({ match, clubs: clubs(...score), players }, CLUB, history);
const line = (p, others = [], options) => summarise([player(p), ...others], options).players.find((l) => l.includes('Tester'));

// --- forwards and shots ---

test('a quiet forward in a team with few shots is put down to service, as a guess', () => {
  const text = line({ pos: 'forward', shots: 1 }, [mate({ shots: 2 }), opponent()]);
  assert.match(text, /1 shot, but likely got little service: the team managed only 3, so look at the build-up\./);
  assert.doesNotMatch(text, /passing/);
});

test('weak team passing is named only when the numbers show it', () => {
  const passing = (made) => line({ pos: 'forward' }, [mate({ shots: 2, passes_made: made, pass_attempts: 50 }), opponent()]);
  assert.match(passing(25), /with team passing at 54%/);
  assert.doesNotMatch(passing(45), /team passing/);
});

test('a quiet forward while the team had plenty of shots is described neutrally', () => {
  const text = line({ pos: 'forward', shots: 1 }, [mate({ shots: 9 }), opponent()]);
  assert.match(text, /1 shot, as most of the team's 10 went to others\.$/);
  assert.doesNotMatch(text, /service|build-up|better/);
});

test('team shot totals of 5 are low, 6 and 7 get no explanation, 8 is plenty', () => {
  const total = (shots) => line({ pos: 'forward' }, [mate({ shots }), opponent()]);
  assert.match(total(5), /little service/);
  assert.match(total(6), /no shots in a team total of 6/);
  assert.match(total(7), /no shots in a team total of 7/);
  assert.match(total(8), /went to others/);
});

test('midfielders and defenders are never questioned for not shooting', () => {
  for (const pos of ['midfielder', 'defender']) assert.doesNotMatch(line({ pos }, [opponent()]), /shot[^s]|service/, pos);
});

test('finishing: many shots few goals, few shots many goals', () => {
  assert.match(line({ pos: 'forward', shots: 6 }), /got chances but didn't finish, no goals from 6 shots/);
  assert.match(line({ pos: 'forward', shots: 7, goals: 1 }), /got chances but finished only 1 of 7 shots/);
  assert.match(line({ pos: 'forward', shots: 3, goals: 2 }), /clinical, 2 goals from 3 shots/);
  assert.match(line({ pos: 'forward', shots: 8, goals: 3 }), /: 3 goals from 8 shots/);
});

// --- credit, usual and keepers ---

test('good tackling or passing with a low rating is credited', () => {
  assert.match(line({ rating: 6.2, tackles_made: 5, tackle_attempts: 8 }), /won 5 of 8 tackles, better work than the rating suggests/);
  assert.match(line({ rating: 6.2, passes_made: 19, pass_attempts: 20 }), /completed 19 of 20 passes, better work/);
  assert.doesNotMatch(line({ rating: 8, tackles_made: 5, tackle_attempts: 8 }), /better work/);
});

test('comparisons need 5 earlier matches in the same position', () => {
  const at = (history) => line({ pos: 'forward', rating: 8.5, shots: 2, goals: 1 }, [], { history });
  assert.match(at(usual({ avgRating: 7 })), /well above the usual 7\.0 at FWD/);
  assert.doesNotMatch(at(usual({ avgRating: 7, apps: 4 })), /usual/);
  assert.doesNotMatch(at(usual({ avgRating: 7 }, 'P', 'midfielder')), /usual/, 'other position');
  assert.doesNotMatch(at(usual({ avgRating: 7.6 })), /usual/, 'gap too small');
});

test('a passing dip is measured against the usual', () => {
  const p = { passes_made: 13, pass_attempts: 20 };
  assert.match(line(p, [], { history: usual({ passPct: 80 }, 'P', 'midfielder') }), /passing dipped to 65% \(usually 80%\)/);
  assert.doesNotMatch(line(p, [], { history: usual({ passPct: 79 }, 'P', 'midfielder') }), /dipped/);
});

test('keepers are judged on saves and goals conceded', () => {
  const gk = { pos: 'goalkeeper' };
  assert.match(line({ ...gk, saves: 6 }, [], { score: [1, 2] }), /kept busy, 6 saves with 2 conceded/);
  assert.match(line({ ...gk, saves: 2 }, [], { score: [1, 0] }), /clean sheet with 2 saves/);
});

test('defenders get the pressure they were under', () => {
  assert.match(line({ pos: 'defender' }, [opponent({ shots: 12 })]), /under pressure at the back against 12 shots/);
});

// --- players who should not be judged ---

test('red cards, early exits and 0 minutes are stated without a verdict', () => {
  assert.match(line({ pos: 'forward', red_cards: 1, shots: 5 }), /: sent off \(EA doesn't say when\), so no verdict\.$/);
  const wiped = { pos: 'forward', seconds_played: 1650, passes_made: 0, pass_attempts: 0, tackles_made: 0, tackle_attempts: 0 };
  assert.match(line(wiped, [mate()]), /: left early \(30% of the match\) and EA shows no stats, so no verdict\.$/);
  assert.match(line({ seconds_played: 2750, goals: 1, shots: 6 }, [mate()]), /: left early \(50% of the match\) with 1 goal, so no verdict\.$/);

  const { players, notes } = summarise([player(), mate({ did_not_play: 1, seconds_played: 0, rating: null })]);
  assert.equal(players.length, 1);
  assert.ok(notes.includes("Didn't play: Mate."));
});

test("someone's wiped stats make the team shot count incomplete, and that is said", () => {
  const gone = mate({ seconds_played: 4000, passes_made: 0, pass_attempts: 0, tackles_made: 0, tackle_attempts: 0 });
  assert.match(line({ pos: 'forward' }, [gone]), /likely got little service, though EA's shot count is incomplete/);
});

test('forfeits judge nobody', () => {
  const store = loadDb();
  const details = getMatch(store.db, FORFEIT_LOSS, CLUB);
  const { story, players } = buildSummary(details, CLUB, details.history);
  assert.match(story, /^🏳️ \*\*Forfeit:\*\*.*nobody is judged on it\.$/);
  assert.doesNotMatch(players.join(), /service|finish|usual|better/);
  store.close();
});

// --- match story ---

test('the story explains the defensive side from opponent shots', () => {
  const story = (goals, shots, ga = goals) => summarise([player(), opponent({ goals, shots })], { score: [1, ga] }).story;
  assert.match(story(1, 11), /The defense was under pressure, facing 11 recorded shots\./);
  assert.match(story(3, 4), /They scored 3 from just 4 recorded shots, so they likely finished well or we gave up big chances\./);
  assert.match(story(0, 2), /The defense held firm, allowing only 2 recorded shots\./);
});

test('the story explains the attack', () => {
  const story = (p, score) => summarise([player(p), opponent()], { score }).story;
  assert.match(story({ goals: 4, shots: 6 }, [4, 0]), /taking our chances well with 4 goals from 6 shots/);
  assert.match(story({ goals: 1, shots: 10 }, [1, 2]), /with only 1 of our 10 recorded shots going in/);
  assert.match(story({ goals: 0, shots: 2 }, [0, 1]), /with only 2 shots of our own/);
});

test('goals nobody is credited with are noted, not assigned', () => {
  assert.deepEqual(summarise([player()], { score: [1, 0] }).notes, ["EA doesn't credit our goal to any player."]);
  assert.deepEqual(summarise([player({ goals: 1, shots: 1 })], { score: [2, 0] }).notes, ["EA doesn't credit 1 of our goals to any player."]);
  assert.deepEqual(summarise([player({ goals: 1, shots: 1 })], { score: [1, 0] }).notes, []);
});

// --- every real match ---

test('every real match gets a 1-2 sentence story and one line per player, whatever the row order', () => {
  const store = loadDb();
  for (const raw of fixture) {
    const details = getMatch(store.db, raw.matchId, CLUB);
    const summary = buildSummary(details, CLUB, details.history);
    const text = summaryText(summary);
    if (!details.match.forfeit) assert.ok(summary.story.split(/(?<=\.)\s+/).length <= 2, summary.story);
    const played = details.players.filter((p) => p.club_id === CLUB && !p.did_not_play);
    assert.equal(summary.players.length, played.length);
    for (const l of summary.players) assert.ok(l.length < 240 && !l.includes('\n'), l);
    assert.doesNotMatch(text, /Opponent\d+|undefined|NaN|null|Infinity|chances created|passes received/, text);
    const shuffled = { ...details, players: [...details.players].reverse() };
    assert.equal(summaryText(buildSummary(shuffled, CLUB, details.history)), text);
  }
  store.close();
});

test('missing stats never break a summary', () => {
  const blank = Object.fromEntries(Object.keys(player()).map((key) => [key, null]));
  const p = { ...blank, club_id: CLUB, player_id: 'P', player_name: 'Tester', did_not_play: 0, seconds_played: FULL };
  assert.doesNotMatch(summaryText(summarise([p])), /undefined|NaN|null|Infinity/);
  assert.match(summarise([]).story, /^We drew 1–1 with Rivals FC\.$/);
});

// --- history ---

test('averages use only earlier full matches, per position', () => {
  const game = (id, p = {}, forfeit = 0) => ({ match: { match_id: id, forfeit }, clubs: clubs(1, 1), players: [player(p), opponent()] });
  const games = [
    game('a', { rating: 6 }), game('b', { rating: 8 }), game('c', { rating: 10 }, 1),
    game('d', { rating: 2, seconds_played: 1000 }), game('e', { rating: 9, pos: 'forward' }), game('f', { rating: 1 }),
  ];
  const history = positionHistory(games, CLUB, 'f');
  assert.equal(history.get('P:midfielder').apps, 2);
  assert.equal(history.get('P:midfielder').avgRating, 7);
  assert.equal(history.get('P:forward').apps, 1);
  assert.equal(history.has('O:midfielder'), false, 'opponents are not tracked');
  assert.equal(positionHistory(games, CLUB, 'a').size, 0);
});

// --- names ---

test('display names ignore case and fall back to the gamertag', () => {
  const roster = createRoster({ Sick_Meerkat: { name: 'Big Randy', number: 14 } });
  assert.equal(roster.displayName('sick_meerkat'), 'Big Randy');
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
