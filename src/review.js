// The written review of a session, from fixed rules only. The wordings are in
// review-phrases.js. The same honesty rules as summary.js apply: forfeits, early
// exits and wiped stats are never judged, and guesses are worded as guesses.
import { esc, n, resultOf, POS } from './format.js';
import { displayName } from './players.js';
import { createPhrasebook } from './phrases.js';
import { REVIEW_PHRASES } from './review-phrases.js';
import { MIN_HISTORY, MAX_POINTS, fullTime, leftEarly, statsMissing, teamFacts, inWords, joinList, plural } from './summary.js';

// Fewer full matches than this give no trend and no team pattern.
export const MIN_TREND = 4;
// Average rating of the later matches against the earlier ones.
export const NOTABLE_TREND = 0.8;
// Session average against the player's usual, and the full matches it takes.
export const NOTABLE_GAP = 0.5;
export const MIN_GAP_MATCHES = 2;
// Shots per match in wins over losses that counts as a pattern.
export const NOTABLE_SHOT_GAP = 3;
// A standout has this many goals and assists, at least 1.5 a match, and 1.5
// times anyone else's. Failing that, an average rating a full point clear.
export const STAR_RETURNS = 8;
export const STAR_LEAD = 1.5;
export const STAR_RATING_LEAD = 1;

const mean = (values) => values.reduce((total, v) => total + v, 0) / values.length;
const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);
// Compared as displayed, so the text never contradicts the numbers beside it.
const round1 = (value) => Number(value.toFixed(1));

const avgOf = (person) => (person.judged.length ? mean(person.judged.map((p) => p.rating)) : null);

// Whether a player's match can be judged at all.
export const isJudged = (p, match, fullSeconds) =>
  !match.forfeit && !p.did_not_play && p.rating != null && !leftEarly(p, fullSeconds) && !statsMissing(p);

const judgedRows = ({ match, players }, clubId) => {
  const fullSeconds = fullTime(players);
  return players.filter((p) => p.club_id === clubId && isJudged(p, match, fullSeconds));
};

// Each player's ratings in earlier sessions, in total and per position.
export function createRatings() {
  const ratings = new Map(); // "player" and "player:position" -> { sum, count }
  const add = (key, rating) => {
    const r = ratings.get(key) ?? { sum: 0, count: 0 };
    ratings.set(key, { sum: r.sum + rating, count: r.count + 1 });
  };
  const usual = (key) => {
    const r = ratings.get(key);
    return r && r.count >= MIN_HISTORY ? r.sum / r.count : null;
  };
  return {
    add(details, clubId) {
      for (const p of judgedRows(details, clubId)) {
        add(p.player_id, p.rating);
        add(`${p.player_id}:${p.pos}`, p.rating);
      }
    },
    // The usual for these matches. If the player has enough history in every
    // position played here, it's weighted by how often each was played.
    // Otherwise it's the average across all positions, with no position named.
    // Null without enough history. byMatch holds the position usual per match.
    usual(rows) {
      if (!rows.length) return null;
      const byMatch = rows.map((p) => usual(`${p.player_id}:${p.pos}`));
      if (byMatch.every((u) => u !== null)) {
        const positions = [...new Set(rows.map((p) => POS[p.pos] ?? p.pos))];
        return { avg: mean(byMatch), byMatch, positions };
      }
      const avg = usual(rows[0].player_id);
      return avg === null ? null : { avg, byMatch: null, positions: [] };
    },
  };
}

// Reviews of every session by session ID, or of one. details are all saved
// matches (from allMatches). Replaying in order supplies the averages from
// earlier sessions and which wordings were used recently.
export function replayReviews(sessions, details, clubId, sessionId = null) {
  const byId = new Map(details.map((d) => [d.match.match_id, d]));
  const ratings = createRatings();
  const phrasebook = createPhrasebook(REVIEW_PHRASES);
  const reviews = new Map();
  for (const session of sessions) {
    const matches = session.matches.map((m) => byId.get(m.match_id));
    const review = buildReview(matches, clubId, { ratings, phrasebook });
    if (session.id === sessionId) return review;
    reviews.set(session.id, review);
    phrasebook.endReport();
    for (const d of matches) ratings.add(d, clubId);
  }
  return sessionId === null ? reviews : null;
}

// --- the story ---

const DID = { W: 'won', D: 'drew', L: 'lost' };
const ONE = { W: 'a win', D: 'a draw', L: 'a loss' };
const MANY = { W: 'wins', D: 'draws', L: 'losses' };
const wording = (run) => ({ did: DID[run.result], a: ONE[run.result], many: MANY[run.result], k: inWords(run.length) });

const factsOf = (d, clubId) => ({ ...teamFacts(d, clubId), forfeit: Boolean(d.match.forfeit) });
const scoreline = (f) => `${f.goalsFor}–${f.goalsAgainst}`;
const opponentOf = (f) => esc(f.them?.name);

export function recordText(facts) {
  const count = (result) => facts.filter((f) => f.result === result).length;
  const parts = [[count('W'), 'win'], [count('D'), 'draw'], [count('L'), 'loss']]
    .filter(([c]) => c)
    .map(([c, word]) => `${c} ${c === 1 ? word : word === 'loss' ? 'losses' : `${word}s`}`);
  return `${joinList(parts)} from ${facts.length} matches`;
}

const total = (rows, key) => rows.reduce((t, p) => t + n(p[key]), 0);

// The clause naming the player who clearly led the way, or nothing. Forfeits
// don't help anyone qualify, but the goals shown are all of them.
function standout(people, say) {
  const returns = (person) => total(person.fair, 'goals') + total(person.fair, 'assists');
  const [first, second] = [...people].sort((a, b) => returns(b) - returns(a));
  if (first && returns(first) >= STAR_RETURNS && returns(first) >= STAR_LEAD * first.fair.length && returns(first) >= STAR_LEAD * (second ? returns(second) : 0)) {
    const g = total(first.played, 'goals');
    const a = total(first.played, 'assists');
    const data = { who: first.name, g, a };
    if (g > 1 && a > 1) return `, ${say('starGoalsAssists', data)}`;
    return `, ${g >= a ? say('starGoals', data) : say('starAssists', data)}`;
  }
  const rated = people.filter((person) => person.judged.length >= MIN_GAP_MATCHES)
    .map((person) => ({ name: person.name, avg: round1(avgOf(person)), matches: person.judged.length })).sort((x, y) => y.avg - x.avg);
  return rated.length > 1 && rated[0].matches >= MIN_TREND && round1(rated[0].avg - rated[1].avg) >= STAR_RATING_LEAD
    ? `, ${say('starRating', { who: rated[0].name, avg: rated[0].avg.toFixed(1) })}` : '';
}

function recordSentence(facts, people, say) {
  const wins = facts.filter((f) => f.result === 'W').length;
  const losses = facts.filter((f) => f.result === 'L').length;
  const forfeits = facts.filter((f) => f.forfeit);
  const record = recordText(facts);
  if (forfeits.length === facts.length) return `${say('allForfeits', { record })}.`;
  const share = wins / facts.length;
  const kind = wins > losses ? (share >= 0.75 && facts.length >= MIN_TREND ? 'dominant' : 'good')
    : wins === losses ? 'even'
      : share < 0.25 ? 'tough' : 'poor';
  const won = forfeits.filter((f) => f.result === 'W').length;
  const lost = forfeits.length - won;
  const byForfeit = [won && plural(won, 'win'), lost && (lost === 1 ? '1 loss' : `${lost} losses`)].filter(Boolean);
  return `${say(kind, { record })}${byForfeit.length ? ` (${joinList(byForfeit)} by forfeit)` : ''}${standout(people, say)}.`;
}

// Runs of the same result, in order.
function runsOf(results) {
  const runs = [];
  for (const [index, result] of results.entries()) {
    if (runs.at(-1)?.result === result) runs.at(-1).length++;
    else runs.push({ result, length: 1, index });
  }
  return runs;
}

function longestUnbeaten(results) {
  let best = { length: 0 };
  let current = [];
  for (const [index, result] of [...results, 'L'].entries()) {
    if (result !== 'L') { current.push(result); continue; }
    if (current.length > best.length) best = { length: current.length, mixed: new Set(current).size > 1, whole: index === results.length && current.length === results.length };
    current = [];
  }
  return best;
}

function shapeSentence(facts, say) {
  const results = facts.map((f) => f.result);
  const runs = runsOf(results);
  if (runs.length < 2) return null; // the record already says it all
  const first = runs[0];
  const last = runs.at(-1);
  const ends = first.result === last.result && first.length === 1 && last.length === 1
    ? say('bothEnds', wording(first))
    : `${say(first.length > 1 ? 'startRun' : 'startOne', wording(first))} and ${say(last.length > 1 ? 'finishRun' : 'finishOne', wording(last))}`;
  const middle = runs.slice(1, -1).filter((r) => r.length >= 3 && r.result !== 'D').sort((a, b) => b.length - a.length)[0];
  const unbeaten = longestUnbeaten(results);
  const streak = middle ? `, ${say('streakBetween', wording(middle))}`
    : unbeaten.mixed && unbeaten.length >= 4 && !unbeaten.whole ? `, ${say('unbeatenRun', { k: inWords(unbeaten.length) })}` : '';
  return `We ${ends}${streak}.`;
}

// Forfeits can't be the best or worst result.
function extremesSentence(facts, say) {
  const full = facts.filter((f) => !f.forfeit);
  if (full.length < 2) return null;
  const wins = full.filter((f) => f.result === 'W').sort((a, b) => b.margin - a.margin || b.goalsFor - a.goalsFor);
  const losses = full.filter((f) => f.result === 'L').sort((a, b) => b.margin - a.margin || b.goalsAgainst - a.goalsAgainst);
  const best = wins[0] && `${scoreline(wins[0])} over ${opponentOf(wins[0])}`;
  const worst = losses[0] && `${scoreline(losses[0])} against ${opponentOf(losses[0])}`;
  // facts, not full: a forfeit loss still means it wasn't the only one.
  const count = (result) => facts.filter((f) => f.result === result).length;
  if (worst && wins.length >= 2 && wins[0].margin === 1 && wins.length === count('W')) {
    return `${say('narrowWins', { Wins: wins.length === 2 ? 'Both wins' : `All ${inWords(wins.length)} wins`, worst })}.`;
  }
  if (best && worst) return `${say(count('L') === 1 ? 'bestAndOnlyLoss' : 'bestAndWorst', { best, worst })}.`;
  if (best) return `${say('bestOnly', { best })}.`;
  return worst ? `${say('worstOnly', { worst })}.` : null;
}

// How it went against clubs we played more than once, most matches first.
function repeatsSentence(facts, say) {
  const clubs = new Map();
  for (const f of facts) if (f.them) clubs.set(f.them.club_id, [...(clubs.get(f.them.club_id) ?? []), f]);
  const texts = [...clubs.values()].filter((met) => met.length > 1).sort((a, b) => b.length - a.length).slice(0, 3).map((met) => {
    const count = (result) => met.filter((f) => f.result === result).length;
    const [won, drawn, lost] = [count('W'), count('D'), count('L')];
    const data = {
      opp: opponentOf(met.at(-1)), n: inWords(met.length), k: inWords(won), wins: won === 1 ? 'win' : 'wins',
      times: ['', 'once', 'twice'][won] ?? `${inWords(won)} times`, all: met.length === 2 ? 'both times' : `all ${inWords(met.length)} times`,
    };
    const kind = won === met.length ? 'metAllWon' : lost === met.length ? 'metAllLost' : drawn === met.length ? 'metAllDrawn'
      : met.length === 2 && won === 1 && lost === 1 ? 'metSplit' : won ? 'metSomeWon' : 'metNoneWon';
    const forfeits = met.filter((f) => f.forfeit).length;
    const extras = [
      drawn && drawn < met.length && plural(drawn, 'draw'), forfeits && (forfeits === met.length ? 'all by forfeit' : `${inWords(forfeits)} by forfeit`),
    ].filter(Boolean);
    return `${say(kind, data)}${extras.length ? ` (${extras.join(', ')})` : ''}`;
  });
  return texts.length ? `We ${joinList(texts)}.` : null;
}

// --- one team pattern, or none ---

const redsOf = (f) => f.team.reduce((total, p) => total + n(p.red_cards), 0);

// "Big Randy 2, Ahugaard 1", most first.
function redNames(facts) {
  const reds = new Map();
  for (const p of facts.flatMap((f) => f.team).filter((x) => n(x.red_cards) > 0)) {
    const r = reds.get(p.player_id) ?? { count: 0 };
    reds.set(p.player_id, { name: esc(displayName(p.player_name)), count: r.count + n(p.red_cards) });
  }
  return [...reds.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).map((r) => `${r.name} ${r.count}`).join(', ');
}

function teamPattern(facts, say) {
  const full = facts.filter((f) => !f.forfeit);
  if (full.length < MIN_TREND) return null;

  const withReds = full.filter((f) => redsOf(f) > 0);
  if (withReds.length >= 2) {
    const won = withReds.filter((f) => f.result === 'W').length;
    if (won < withReds.length) {
      return `${say('redCards', {
        who: redNames(withReds),
        cards: inWords(withReds.reduce((total, f) => total + redsOf(f), 0)), matches: inWords(withReds.length), won: won ? inWords(won) : 'none',
      })}.`;
    }
  }

  // A loss counts only if all our shots are accounted for. A win with a goal
  // nobody is credited with has too few shots, which only understates the gap.
  const wiped = (f) => f.team.some((p) => leftEarly(p, f.fullSeconds) || statsMissing(p));
  const lost = full.filter((f) => f.result === 'L' && !wiped(f) && f.credited === f.goalsFor).map((f) => f.shots);
  const won = full.filter((f) => f.result === 'W').map((f) => f.shots);
  if (lost.length >= 2 && won.length >= 2 && round1(mean(won)) - round1(mean(lost)) >= NOTABLE_SHOT_GAP) {
    return `${say('lowShotsInLosses', { lost: mean(lost).toFixed(1), won: mean(won).toFixed(1) })}.`;
  }

  const costly = withReds.find((f) => f.result === 'L');
  if (!costly) return null;
  const sentOff = costly.team.filter((p) => n(p.red_cards) > 0).map((p) => esc(displayName(p.player_name)));
  const red = `${sentOff.length > 1 ? 'red cards' : 'a red card'} for ${joinList(sentOff)}`;
  return `${say('redCardLoss', { who: joinList(sentOff), red, Red: capital(red), loss: `${scoreline(costly)} loss to ${opponentOf(costly)}` })}.`;
}

// --- player lines ---

function returnsPoint(rows, say) {
  const g = total(rows, 'goals');
  const a = total(rows, 'assists');
  if (!g && !a) return null;
  return say(g && a ? 'goalsAndAssists' : g ? 'goalsOnly' : 'assistsOnly', {
    g: g === 1 ? 'one' : g, a: a === 1 ? 'one' : a, goals: g === 1 ? 'a goal' : `${g} goals`, assists: a === 1 ? 'an assist' : `${a} assists`,
  });
}

// Later matches against earlier ones, leaving out the middle one of an odd
// number. Null under MIN_TREND matches. Someone who changed position gets a
// trend only if it also shows against their usual in each position, since some
// positions are simply rated higher. Null if there's no real trend.
export function trendOf(judged, usual) {
  if (judged.length < MIN_TREND) return null;
  const half = Math.floor(judged.length / 2);
  const change = (values) => {
    const from = round1(mean(values.slice(0, half)));
    const to = round1(mean(values.slice(-half)));
    return { from, to, by: round1(to - from) };
  };
  const ratings = judged.map((p) => p.rating);
  const { from, to, by } = change(ratings);
  if (Math.abs(by) < NOTABLE_TREND) return null;
  if (new Set(judged.map((p) => p.pos)).size > 1) {
    const against = usual?.byMatch ? change(ratings.map((r, i) => r - usual.byMatch[i])).by : 0;
    if (Math.sign(against) !== Math.sign(by) || Math.abs(against) < NOTABLE_TREND) return null;
  }
  return { kind: by > 0 ? 'improved' : 'faded', from: from.toFixed(1), to: to.toFixed(1) };
}

function usualText(usual) {
  if (!usual) return 'no usual yet';
  if (!usual.positions.length) return `his usual ${usual.avg.toFixed(1)}`;
  return `usual ${usual.avg.toFixed(1)} ${usual.positions.length > 1 ? 'across' : 'at'} ${joinList(usual.positions)}`;
}

function playerLine({ name, played, judged }, mostPlayed, ratings, say) {
  const points = [returnsPoint(played, say)].filter(Boolean);
  if (!judged.length) return `\`–\` **${name}**: ${[...points, say('notJudged')].join('; ')}.`;

  const usual = ratings.usual(judged);
  const avg = mean(judged.map((p) => p.rating));
  const gap = usual && judged.length >= MIN_GAP_MATCHES ? round1(round1(avg) - round1(usual.avg)) : 0;
  const trend = trendOf(judged, usual);
  const add = (when, key, data) => { if (when && points.length < MAX_POINTS) points.push(say(key, data)); };
  add(trend, trend?.kind, trend);
  add(Math.abs(gap) >= NOTABLE_GAP, gap > 0 ? 'aboveUsual' : 'belowUsual');
  add(!points.length, 'nothing');

  // How many matches the average covers, when that isn't all of them.
  const over = judged.length < mostPlayed ? `${plural(judged.length, 'full match', 'full matches')}, ` : '';
  return `\`${avg.toFixed(1)}\` **${name}** (${over}${usualText(usual)}): ${points.join('; ')}.`;
}

// Returns { story, players, pattern, stats, unjudged, used }. matches are a
// session's in order, as { match, clubs, players }. stats has each player's name,
// average and goals, best average first, for the recap's own fields.
export function buildReview(matches, clubId, { ratings = createRatings(), phrasebook = createPhrasebook(REVIEW_PHRASES) } = {}) {
  const { say } = phrasebook;
  const facts = matches.map((d) => factsOf(d, clubId));

  const people = new Map();
  let unjudged = 0; // early exits and wiped stats, not counting forfeits
  for (const d of matches) {
    const judged = new Set(judgedRows(d, clubId));
    for (const p of d.players.filter((x) => x.club_id === clubId && !x.did_not_play)) {
      const person = people.get(p.player_id) ?? { played: [], fair: [], judged: [] };
      person.name = esc(displayName(p.player_name)); // newest gamertag wins
      person.played.push(p);
      if (!d.match.forfeit) person.fair.push(p);
      if (judged.has(p)) person.judged.push(p);
      else if (!d.match.forfeit) unjudged++;
      people.set(p.player_id, person);
    }
  }
  const ordered = [...people.values()].sort((a, b) => n(avgOf(b)) - n(avgOf(a)) || b.judged.length - a.judged.length || a.name.localeCompare(b.name));
  const fullMatches = facts.filter((f) => !f.forfeit).length;

  let story;
  if (facts.length === 1) {
    const [f] = facts;
    story = `${say('single', { result: `${{ W: 'we beat', D: 'we drew with', L: 'we lost to' }[f.result]} ${opponentOf(f)} ${scoreline(f)}${f.forfeit ? ' by forfeit' : ''}` })}.`;
  } else {
    story = [recordSentence(facts, ordered, say), shapeSentence(facts, say), extremesSentence(facts, say), repeatsSentence(facts, say)].filter(Boolean).join(' ');
  }
  return {
    story,
    players: fullMatches ? ordered.map((person) => playerLine(person, fullMatches, ratings, say)) : [],
    pattern: teamPattern(facts, say),
    stats: ordered.map((person) => ({
      name: person.name, avg: avgOf(person), judged: person.judged.length, goals: person.played.reduce((total, p) => total + n(p.goals), 0),
    })),
    unjudged,
    used: phrasebook.used(),
  };
}
