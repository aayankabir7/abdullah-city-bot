import { test } from 'node:test';
import assert from 'node:assert/strict';
import { REVIEW_PHRASES } from '../src/review-phrases.js';
import { REPORT_MEMORY } from '../src/phrases.js';
import { buildReview, createUsuals, replayReviews, trendOf } from '../src/review.js';
import { averageLetter, gradeMatch, LETTERS } from '../src/grade.js';
import { CLUB } from './helpers.js';

// Made-up players and matches. One player each side unless given.
let nextId = 0;
const player = (name, rating, extra = {}) => ({
  club_id: CLUB, player_id: name, player_name: name, pos: 'midfielder', did_not_play: 0, rating, seconds_played: 5400,
  goals: 0, assists: 0, shots: 0, passes_made: 10, pass_attempts: 12, tackles_made: 1, tackle_attempts: 2, saves: 0, red_cards: 0, mom: 0, ...extra,
});
function match(score, team = [player('Al', 7)], { forfeit = 0, opp = 'Rivals' } = {}) {
  const [goals, against] = score.split('-').map(Number);
  const them = `id-${opp}`;
  const club = (club_id, name, gf, ga) => ({ club_id, name, goals: gf, goals_against: ga, wins: +(gf > ga), losses: +(gf < ga), ties: +(gf === ga), winner_by_dnf: 0 });
  // Goals nobody else has go to a scorer, so the shot count is complete.
  const credited = team.reduce((t, p) => t + p.goals, 0);
  const squad = team.map((p, i) => (i === 0 ? { ...p, goals: p.goals + goals - credited, shots: Math.max(p.shots, p.goals + goals - credited) } : p));
  return {
    match: { match_id: `r${nextId++}`, timestamp: nextId * 1200, forfeit },
    clubs: [club(CLUB, 'Us', goals, against), club(them, opp, against, goals)],
    players: [...squad, { ...player('them', 7, { goals: against, shots: against }), club_id: them }],
  };
}
const review = (matches, options) => buildReview(matches, CLUB, options);
const rated = (...ratings) => ratings.map((r) => match('1-0', [player('Al', r)]));
const history = (...entries) => {
  const usuals = createUsuals();
  for (const [rating, pos] of entries) usuals.add(match('0-0', [player('Al', rating, { pos })]), CLUB);
  return usuals;
};
const usesOf = (r, key) => r.used.filter((u) => u.startsWith(`${key}:`)).length;

test('the story covers the record, start, finish, streak, best and worst', () => {
  const r = review(['2-1', '0-1', '3-0', '2-0', '4-1', '1-1', '0-4', '1-2'].map((s, i) => match(s, undefined, { opp: `Club${i}` })));
  assert.match(r.story, /4 wins, 1 draw and 3 losses from 8 matches/);
  assert.equal(usesOf(r, 'startOne') + usesOf(r, 'finishRun') + usesOf(r, 'streakBetween'), 3);
  assert.match(r.story, /three/);
  assert.match(r.story, /4–1 over Club4/, 'same margin as 3–0, more goals');
  assert.match(r.story, /0–4 against Club6/);
  const sentences = r.story.match(/\.(\s|$)/g).length;
  assert.ok(sentences >= 2 && sentences <= 4);
});

test('one loss is called the only loss, and one-goal wins have no best', () => {
  assert.equal(usesOf(review([match('3-0'), match('1-0'), match('0-1')]), 'bestAndOnlyLoss'), 1);
  const narrow = review([match('1-0'), match('2-1'), match('0-1'), match('0-3')]);
  assert.match(narrow.story, /Both wins were by a single goal/);
});

test('forfeits count in the record but are never the best or worst, or a rating', () => {
  const r = review([
    match('9-0', [player('Al', 10)], { forfeit: 1, opp: 'Quit' }), match('2-0', [player('Al', 7)]), match('1-0', [player('Al', 7)]),
    match('0-7', [player('Al', 3)], { forfeit: 1, opp: 'Quitters' }),
  ]);
  assert.match(r.story, /3 wins and 1 loss from 4 matches \(1 win and 1 loss by forfeit\)/);
  assert.doesNotMatch(r.story, /Quit/);
  assert.match(r.players[0], /^`EA 7\.0` \*\*Al\*\*:/, 'two graded matches are too few for a grade');
  assert.match(r.players[0], /12/, 'goals include forfeits');
});

test('only forfeits: no player lines and no judgment', () => {
  const r = review([match('3-0', undefined, { forfeit: 1 }), match('3-0', undefined, { forfeit: 1 })]);
  assert.deepEqual([r.players, r.pattern, usesOf(r, 'allForfeits')], [[], null, 1]);
});

test('a single match is stated plainly', () => {
  assert.match(review([match('2-1')]).story, /we beat Rivals 2–1\.$/);
});

test('early exits and wiped stats are never judged', () => {
  const wiped = { goals: 0, assists: 0, shots: 0, passes_made: 0, pass_attempts: 0, tackle_attempts: 0 };
  const r = review([
    match('1-0', [player('Al', 7), player('Bo', 2, { seconds_played: 2000 })]),
    match('1-0', [player('Al', 7), player('Bo', 3, wiped)]),
  ]);
  const bo = r.players.find((line) => line.includes('Bo'));
  assert.match(bo, /^`–` \*\*Bo\*\*: .*full match/);
  assert.equal(r.unjudged, 2);
  assert.equal(r.stats.find((p) => p.name === 'Bo').graded, 0);
});

// The average grade of matches with these ratings, as the review would show it.
const pointsOf = (rating, pos = 'midfielder', score = '0-0') => gradeMatch(match(score, [player('Al', rating, { pos })])).get('Al').points;
const letterFor = (...points) => averageLetter(points.reduce((t, x) => t + x, 0) / points.length);

test('usual is at the same position with 5 earlier matches there', () => {
  const usuals = history(...Array(5).fill([8, 'midfielder']), [5, 'forward']);
  assert.ok(review(rated(7, 7, 7), { usuals }).players[0].includes(`(usual ${letterFor(pointsOf(8))} at MID)`));
});

test('otherwise it is the average across positions, named only "his usual"', () => {
  const usuals = history([8, 'midfielder'], [8, 'midfielder'], [6, 'forward'], [6, 'forward'], [7, 'forward']);
  const expected = letterFor(pointsOf(8), pointsOf(8), pointsOf(6, 'forward'), pointsOf(6, 'forward'), pointsOf(7, 'forward'));
  assert.ok(review(rated(7, 7, 7), { usuals }).players[0].includes(`(his usual ${expected})`));
  const few = history([8, 'midfielder'], [8, 'midfielder'], [6, 'forward'], [6, 'forward']);
  assert.match(review(rated(7, 7, 7), { usuals: few }).players[0], /\(no usual yet\)/);
});

test('someone who played two positions is compared with the usual in each', () => {
  const usuals = history(...Array(5).fill([8, 'midfielder']), ...Array(5).fill([6, 'forward']));
  const r = review([match('1-0', [player('Al', 7)]), ...[1, 2, 3].map(() => match('1-0', [player('Al', 7, { pos: 'forward' })]))], { usuals });
  const f = pointsOf(6, 'forward');
  assert.ok(r.players[0].includes(`(usual ${letterFor(pointsOf(8), f, f, f)} across MID and FWD)`));
});

test('an average grade needs 3 graded matches, otherwise only the EA average is shown', () => {
  assert.match(review(rated(7, 7)).players[0], /^`EA 7\.0` \*\*Al\*\*: /);
  assert.match(review(rated(7, 7, 7)).players[0], /^`[SABCD][+-]?` \(EA 7\.0\) \*\*Al\*\* \(/);
  const defender = review([1, 2, 3].map(() => match('1-0', [player('Al', 7, { pos: 'defender' })])));
  assert.match(defender.players[0], /^`EA 7\.0`/, 'defenders have no grade');
});

test('no trend from fewer than 4 full matches', () => {
  assert.equal(trendOf([1, 2, 3].map((points) => ({ points }))), null);
  const r = review([...rated(5, 7, 9), match('1-0', [player('Al', 10)], { forfeit: 1 })]);
  for (const key of ['improved', 'faded']) assert.equal(usesOf(r, key), 0, key);
});

test('a trend compares later matches with earlier ones, by grade', () => {
  const rows = (...points) => points.map((p) => ({ points: p }));
  assert.deepEqual(trendOf(rows(1, 1, 4, 3, 3)), { kind: 'improved', from: 'C', to: 'A' });
  assert.equal(trendOf(rows(3, 3, 1, 1)).kind, 'faded');
  assert.equal(trendOf(rows(2, 2, 2.7, 2.7)), null, 'nothing is said about a small change');
});

test('better or worse than usual always agrees with the grades shown', () => {
  for (const now of [5.5, 6, 6.5, 7, 7.5, 8, 8.5, 9, 9.5, 10]) {
    for (const before of [5.5, 6.5, 7.5, 8.5, 9.5]) {
      const r = review(rated(now, now, now), { usuals: history(...Array(5).fill([before, 'midfielder'])) });
      const [, avg, usual] = r.players[0].match(/^`(.+?)`.*usual (\S+) at MID/);
      const value = (l) => LETTERS.indexOf(l[0]) + (l[1] === '+' ? 0.3 : l[1] === '-' ? -0.3 : 0);
      if (usesOf(r, 'aboveUsual')) assert.ok(value(avg) > value(usual), r.players[0]);
      if (usesOf(r, 'belowUsual')) assert.ok(value(avg) < value(usual), r.players[0]);
    }
  }
});

test('a player line makes at most two points', () => {
  const usuals = history(...Array(5).fill([9, 'midfielder']));
  const matches = [5, 5, 10, 10].map((r) => match('1-0', [player('Al', r, { assists: 1 })]));
  assert.equal(review(matches, { usuals }).players[0].split(';').length, 2);
});

const shooting = (score, shots) => match(score, [player('Al', 7, { shots })]);

test('low shots in the losses are pointed out, with the numbers', () => {
  const { pattern } = review([shooting('0-1', 2), shooting('0-2', 4), shooting('2-0', 9), shooting('3-0', 11)]);
  assert.match(pattern, /3\.0/);
  assert.match(pattern, /10\.0/);
  assert.equal(review([shooting('0-1', 8), shooting('0-2', 8), shooting('2-0', 9), shooting('3-0', 9)]).pattern, null);
});

test('a loss with gaps in its shot count is not used as evidence', () => {
  const gone = match('1-3', [player('Al', 7), player('Bo', 5, { seconds_played: 500 })]);
  assert.equal(review([gone, shooting('0-2', 2), shooting('2-0', 12), shooting('3-0', 12)]).pattern, null);
});

test('red cards: repeated ones stand out, one in a loss likely hurt, one in a win is left out', () => {
  const red = (score) => match(score, [player('Al', 7, { red_cards: 1, shots: 5 })]);
  const calm = (score) => shooting(score, 5);
  const { pattern } = review([red('0-1'), red('1-1'), calm('1-0'), calm('1-0')]);
  assert.match(pattern, /two red cards .*two matches/i);
  assert.match(pattern, /\(Al 2\)/, 'says who');
  const single = review([red('0-1'), calm('1-0'), calm('1-0'), calm('1-0')]).pattern;
  assert.match(single, /likely/);
  assert.match(single, /Al/);
  assert.equal(review([red('1-0'), calm('1-0'), calm('1-0'), calm('1-0')]).pattern, null);
  assert.equal(review([red('0-1'), calm('1-0'), calm('1-0')]).pattern, null, 'under 4 matches');
});

// Everyone here plays every match; scorers is a list of [name, goals, assists, rating].
const squadMatches = (count, score, scorers, options) => Array.from({ length: count }, () =>
  match(score, scorers.map(([name, goals, assists, rating = 7]) => player(name, rating, { goals, assists, shots: goals })), options));

test('a clear standout is named in the opening', () => {
  const opening = (...args) => review(squadMatches(...args)).story.split('. ')[0];
  assert.match(opening(4, '2-0', [['Al', 2, 0], ['Bo', 0, 1]]), /Al.*8/);
  assert.match(opening(4, '2-0', [['Al', 2, 1], ['Bo', 0, 1]]), /Al.*8.*4/);
  assert.doesNotMatch(opening(4, '4-0', [['Al', 2, 0], ['Bo', 2, 0]]), /Al|Bo/, 'nobody clearly ahead');
  assert.doesNotMatch(opening(2, '2-0', [['Al', 2, 0], ['Bo', 0, 0]]), /Al|Bo/, 'too few goals');
  assert.match(opening(4, '0-0', [['Al', 0, 0, 10], ['Bo', 0, 0, 5]]), /Al/, 'a full grade clear');
  assert.doesNotMatch(opening(4, '0-0', [['Al', 0, 0, 7.5], ['Bo', 0, 0, 7.3]]), /Al|Bo/);
});

test('goals from forfeits do not make a standout', () => {
  const r = review([...squadMatches(3, '3-0', [['Al', 3, 0], ['Bo', 0, 1]], { forfeit: 1 }), ...squadMatches(2, '1-0', [['Al', 1, 0], ['Bo', 0, 1]])]);
  assert.doesNotMatch(r.story.split('. ')[0], /Al/);
});

test('clubs played more than once get an overall result', () => {
  const last = (...scores) => review([...scores.map((s) => (Array.isArray(s) ? match(s[0], undefined, { forfeit: 1 }) : match(s))), match('1-0', undefined, { opp: 'Other' })]);
  const kinds = { metAllWon: ['1-0', '2-0'], metAllLost: ['0-1', '0-2'], metAllDrawn: ['1-1', '0-0'], metSplit: ['1-0', '0-1'], metSomeWon: ['1-0', '0-1', '2-0'], metNoneWon: ['0-1', '1-1'] };
  for (const [kind, scores] of Object.entries(kinds)) assert.equal(usesOf(last(...scores), kind), 1, kind);
  assert.match(last('1-0', '0-1', '2-0').story, /We beat Rivals twice in three tries\.$/);
  assert.match(last('1-0', ['3-0']).story, /We beat Rivals both times \(one by forfeit\)\.$/);
  assert.match(last('1-0', '1-1').story, /Rivals.*\(1 draw\)\.$/);
  assert.ok(last('1-0', '0-1', '0-3').story.split(/\.(?:\s|$)/).filter(Boolean).length <= 4, 'still at most 4 sentences');
});

test('without a trend, a player line is just the goals and assists', () => {
  const [line] = review(squadMatches(4, '1-0', [['Al', 1, 1]])).players;
  assert.match(line, /^`[SABCD][+-]?` \(EA 7\.0\) \*\*Al\*\* \(no usual yet\): scored 4 and set up 4\.$/);
});

test('names and clubs are escaped', () => {
  const r = review([match('2-0', [player('a_b_c', 7)], { opp: '*x*' }), match('1-0', [player('a_b_c', 7)])]);
  assert.ok(r.players[0].includes('a\\_b\\_c'));
  assert.ok(r.story.includes('\\*x\\*'));
});

test('wordings vary: none is reused within 3 sessions, and a replay gives the same text', () => {
  const details = [];
  const sessions = Array.from({ length: 9 }, (_, i) => {
    const matches = ['3-0', '0-2', '2-0', '1-2', '1-0'].map((s) => match(s, [player('Al', 7), player('Bo', 8, { assists: 1 })]));
    details.push(...matches);
    return { id: `s${i}`, matches: matches.map((m) => m.match) };
  });
  const reviews = [...replayReviews(sessions, details, CLUB).values()];
  for (const [i, r] of reviews.entries()) {
    for (const before of reviews.slice(Math.max(0, i - REPORT_MEMORY), i)) {
      assert.deepEqual(r.used.filter((u) => before.used.includes(u)), []);
    }
  }
  assert.deepEqual(replayReviews(sessions, details, CLUB, 's5'), reviews[5]);
});

test('every list has enough wordings, and none claims anything about chances', () => {
  const data = new Proxy({}, { get: () => 'X' });
  for (const [key, list] of Object.entries(REVIEW_PHRASES)) {
    assert.ok(list.length > REPORT_MEMORY, key);
    const texts = list.map((phrase) => phrase(data));
    assert.equal(new Set(texts).size, list.length, `${key} has a repeat`);
    for (const text of texts) assert.doesNotMatch(text, /chance|creat|service|undefined|returned|registered|chalked|credited|managed/i, key);
  }
});
