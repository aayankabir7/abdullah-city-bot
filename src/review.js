import { esc, n, pct, fmtRating, resultOf } from './format.js';

// A player needs this many earlier played matches before we compare with their usual.
export const MIN_HISTORY = 3;
// Rating gap from a player's usual that counts as notable in sentence 2.
export const NOTABLE_GAP = 1.0;
// Passing or tackling this many percentage points below a player's usual gets flagged.
export const DROP_POINTS = 15;
// A forward's 0 shots is only flagged if they usually average at least this many.
export const USUAL_SHOTS_FOR_FLAG = 1.5;
// Minimum attempts in the match itself, so 1 of 3 doesn't count as a collapse.
const MIN_PASS_ATTEMPTS = 10;
const MIN_TACKLE_ATTEMPTS = 5;

const OUTFIELD = new Set(['defender', 'midfielder', 'forward']);
const TACKLERS = new Set(['defender', 'midfielder']);

const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
const joinList = (items) => (items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);

function contributions(p) {
  const parts = [];
  if (n(p.goals)) parts.push(plural(p.goals, 'goal'));
  if (n(p.assists)) parts.push(plural(p.assists, 'assist'));
  return parts;
}

// history: player_id -> { apps, avgRating, avgShots, passPct, tacklePct } from earlier matches.
function usual(p, history) {
  const h = history.get(p.player_id);
  return h && h.apps >= MIN_HISTORY ? h : null;
}

function vsAverage(p, history) {
  const h = usual(p, history);
  if (!h || h.avgRating == null || p.rating == null) return '';
  const gap = p.rating - h.avgRating;
  if (gap >= NOTABLE_GAP) return `, well above their usual ${h.avgRating.toFixed(1)}`;
  if (gap <= -NOTABLE_GAP) return `, below their usual ${h.avgRating.toFixed(1)}`;
  return '';
}

function overall(us, them, result) {
  const name = esc(us.name);
  const opp = esc(them?.name);
  const gf = n(us.goals);
  const ga = n(us.goals_against);
  const score = `${gf}–${ga}`;
  const margin = Math.abs(gf - ga);
  if (result === 'W') {
    if (margin >= 3) return `${name} won comfortably, beating ${opp} ${score}.`;
    if (margin === 1) return `${name} edged a close match against ${opp}, winning ${score}.`;
    return `${name} beat ${opp} ${score}.`;
  }
  if (result === 'L') {
    if (margin >= 3) return `${name} had a difficult match and lost ${score} to ${opp}.`;
    if (margin === 1) return `${name} lost a close match to ${opp}, ${score}.`;
    return `${name} lost ${score} to ${opp}.`;
  }
  return gf + ga <= 2
    ? `${name} drew ${score} with ${opp} in a tight, low-scoring match.`
    : `${name} drew ${score} with ${opp} in an open match.`;
}

// What a player did well, judged by position. Noun phrases that follow "with".
function highlights(p) {
  const out = contributions(p);
  if (TACKLERS.has(p.pos) && n(p.tackles_made) >= 4 && pct(p.tackles_made, p.tackle_attempts) >= 60) {
    out.push(`${p.tackles_made} of ${p.tackle_attempts} tackles won`);
  }
  if (OUTFIELD.has(p.pos) && n(p.pass_attempts) >= 15 && pct(p.passes_made, p.pass_attempts) >= 90) {
    out.push(`${pct(p.passes_made, p.pass_attempts)}% passing from ${p.pass_attempts} attempts`);
  }
  if (p.pos === 'goalkeeper' && n(p.saves) >= 4) out.push(plural(p.saves, 'save'));
  return out;
}

// Our MOTM, or the top-rated player if the award went to the opposition.
function findStandout(team) {
  return team.find((p) => p.mom)
    ?? [...team].sort((a, b) => n(b.rating) - n(a.rating) || n(b.goals) + n(b.assists) - n(a.goals) - n(a.assists))[0];
}

// Returns the sentence and the IDs of everyone it praises.
function standoutSentence(star, team, history) {
  const parts = highlights(star);
  const rating = `a ${fmtRating(star.rating)} rating`;
  const isTop = team.every((p) => n(p.rating) <= n(star.rating));
  let sentence;
  if (parts.length) {
    sentence = `${esc(star.player_name)} stood out with ${joinList([...parts, rating])}${vsAverage(star, history)}`;
  } else if (isTop) {
    sentence = `${esc(star.player_name)} stood out with a team-high ${fmtRating(star.rating)} rating${vsAverage(star, history)}`;
  } else {
    sentence = `${esc(star.player_name)} took man of the match with ${rating}${vsAverage(star, history)}`;
  }

  // A second player gets a mention only for a big attacking return.
  const second = team.find((p) => p !== star && (n(p.goals) >= 3 || n(p.goals) + n(p.assists) >= 4));
  if (second) sentence += `, while ${esc(second.player_name)} added ${joinList(contributions(second))}`;
  const praised = new Set([star.player_id]);
  if (second) praised.add(second.player_id);
  return { text: `${sentence}.`, praised };
}

// Sentence 3 candidates. Red cards and wasted shots use fixed rules; passing,
// tackling and a forward's 0 shots are flagged only against the player's own
// usual. Defenders are never faulted for shooting, forwards never for tackling.
function improvementCandidates(team, history) {
  const out = [];
  const add = (p, issue, severity, text) => out.push({ playerId: p.player_id, rating: n(p.rating), issue, severity, text });

  for (const p of team) {
    const name = esc(p.player_name);
    if (n(p.red_cards) > 0) {
      add(p, 'red-card', 10, `${name} was sent off, so staying out of reckless challenges is the clearest thing to work on.`);
    }
    if (p.pos === 'forward' && n(p.shots) >= 4 && n(p.goals) === 0) {
      add(p, 'finishing', n(p.shots), `${name} had ${p.shots} shots without scoring, so finishing is the clearest thing to work on.`);
    }

    const h = usual(p, history);
    if (!h) continue;
    if (p.pos === 'forward' && n(p.shots) === 0 && n(h.avgShots) >= USUAL_SHOTS_FOR_FLAG) {
      add(p, 'no-shots', 3, `${name} didn't get a shot away from up front, against their usual ${h.avgShots.toFixed(1)} a match, so getting into shooting positions is the clearest thing to work on.`);
    }
    if (OUTFIELD.has(p.pos) && n(p.pass_attempts) >= MIN_PASS_ATTEMPTS && h.passPct != null) {
      const rate = pct(p.passes_made, p.pass_attempts);
      const drop = h.passPct - rate;
      if (drop >= DROP_POINTS) {
        add(p, 'passing', drop / 5, `${name} completed ${n(p.passes_made)} of ${p.pass_attempts} passes (${rate}%), well below their usual ${Math.round(h.passPct)}%, so keeping the ball is the clearest thing to work on.`);
      }
    }
    if (TACKLERS.has(p.pos) && n(p.tackle_attempts) >= MIN_TACKLE_ATTEMPTS && h.tacklePct != null) {
      const rate = pct(p.tackles_made, p.tackle_attempts);
      const drop = h.tacklePct - rate;
      if (drop >= DROP_POINTS) {
        add(p, 'tackling', drop / 5, `${name} won ${n(p.tackles_made)} of ${p.tackle_attempts} tackles (${rate}%), well below their usual ${Math.round(h.tacklePct)}%, so tackle timing is the clearest thing to work on.`);
      }
    }
  }
  // Ties go to the lower-rated player, then player ID, so the pick never
  // depends on row order.
  return out.sort((a, b) => b.severity - a.severity || a.rating - b.rating || a.playerId.localeCompare(b.playerId));
}

const isForfeit = (us, them) => Boolean(us.winner_by_dnf || them?.winner_by_dnf);

// Works out the review for one match. context.history holds each player's
// usual from earlier matches; context.previousFlag is who the previous
// match's sentence 3 flagged ({ playerId, issue }), so they get a break.
// Returns the text plus this match's flag (or null). Forfeits get no review.
export function analyseMatch({ clubs, players }, clubId, { history = new Map(), previousFlag = null } = {}) {
  const us = clubs.find((c) => c.club_id === clubId);
  const them = clubs.find((c) => c.club_id !== clubId);
  if (isForfeit(us, them)) return { text: null, flag: null };

  // Sorted by ID so every choice below is the same whatever order rows arrive in.
  const team = players
    .filter((p) => p.club_id === clubId && !p.did_not_play)
    .sort((a, b) => a.player_id.localeCompare(b.player_id));

  const sentences = [overall(us, them, resultOf(us))];
  let flag = null;
  if (team.length) {
    const standout = standoutSentence(findStandout(team), team, history);
    sentences.push(standout.text);
    // Nobody praised above, and nobody flagged in the previous match.
    const pick = improvementCandidates(team, history).find((c) =>
      !standout.praised.has(c.playerId) && c.playerId !== previousFlag?.playerId);
    if (pick) {
      sentences.push(pick.text);
      flag = { playerId: pick.playerId, issue: pick.issue };
    }
  }
  return { text: sentences.join(' '), flag };
}

export const buildReview = (details, clubId, context) => analyseMatch(details, clubId, context).text;

// Replays the club's matches oldest first (each { match, clubs, players }) to
// build the context for one match: every player's usual from the matches
// before it, and the flag the previous match's review actually showed.
export function reviewContext(orderedMatches, clubId, matchId) {
  const totals = new Map();
  let previousFlag = null;

  const snapshot = () => new Map([...totals].map(([id, t]) => [id, {
    apps: t.apps,
    avgRating: t.rated ? t.ratingSum / t.rated : null,
    avgShots: t.shots / t.apps,
    passPct: t.passAttempts ? (100 * t.passesMade) / t.passAttempts : null,
    tacklePct: t.tackleAttempts ? (100 * t.tacklesMade) / t.tackleAttempts : null,
  }]));

  for (const details of orderedMatches) {
    const context = { history: snapshot(), previousFlag };
    if (details.match.match_id === matchId) return context;

    previousFlag = analyseMatch(details, clubId, context).flag;
    for (const p of details.players) {
      if (p.club_id !== clubId || p.did_not_play) continue;
      const t = totals.get(p.player_id)
        ?? { apps: 0, rated: 0, ratingSum: 0, shots: 0, passesMade: 0, passAttempts: 0, tacklesMade: 0, tackleAttempts: 0 };
      t.apps++;
      t.shots += n(p.shots);
      if (p.rating != null) { t.rated++; t.ratingSum += p.rating; }
      t.passesMade += n(p.passes_made);
      t.passAttempts += n(p.pass_attempts);
      t.tacklesMade += n(p.tackles_made);
      t.tackleAttempts += n(p.tackle_attempts);
      totals.set(p.player_id, t);
    }
  }
  return { history: snapshot(), previousFlag };
}
