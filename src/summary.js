// The match story and one line per player, from fixed rules only.
//
// EA's stats cover human players only and don't say who created a chance or
// received a pass, so anything beyond the numbers is worded as a guess
// ("likely", "looks like").
import { esc, n, pct, fmtRating, resultOf, POS } from './format.js';
import { displayName } from './players.js';

// Team shots at or under LOW are few, at or over PLENTY are many.
export const LOW_TEAM_SHOTS = 5;
export const PLENTY_TEAM_SHOTS = 8;
export const MANY_OPPONENT_SHOTS = 9;
// Team passing under this % counts as weak.
export const WEAK_TEAM_PASSING = 67;
// Earlier matches in the same position needed before comparing with a player's usual.
export const MIN_HISTORY = 5;
export const NOTABLE_RATING_GAP = 1.0;
export const NOTABLE_PASS_DROP = 15;
export const LOW_RATING = 6.5;
// Under this share of the match counts as leaving early. EA often wipes the
// stats of someone who leaves, so they are never judged.
export const FULL_MATCH_SHARE = 0.9;

const plural = (count, word, many = `${word}s`) => `${count} ${count === 1 ? word : many}`;
const sum = (rows, key) => rows.reduce((total, row) => total + n(row[key]), 0);
const goalsAndAssists = (p) => [n(p.goals) && plural(p.goals, 'goal'), n(p.assists) && plural(p.assists, 'assist')].filter(Boolean);

export const fullTime = (players) => Math.max(0, ...players.map((p) => n(p.seconds_played)));
export const leftEarly = (p, fullSeconds) => !p.did_not_play && n(p.seconds_played) < FULL_MATCH_SHARE * fullSeconds;
const statsMissing = (p) => ['goals', 'assists', 'shots', 'pass_attempts', 'tackle_attempts', 'saves'].every((key) => !n(p[key]));

const historyKey = (p) => `${p.player_id}:${p.pos}`;

// Each player's averages per position from the matches before matchId.
// orderedMatches is oldest first, each { match, clubs, players } with both
// clubs' players. Forfeits and early exits are left out.
export function positionHistory(orderedMatches, clubId, matchId) {
  const played = new Map();
  for (const { match, players } of orderedMatches) {
    if (match.match_id === matchId) break;
    if (match.forfeit) continue;
    const fullSeconds = fullTime(players);
    for (const p of players) {
      if (p.club_id !== clubId || p.did_not_play || leftEarly(p, fullSeconds)) continue;
      if (!played.has(historyKey(p))) played.set(historyKey(p), []);
      played.get(historyKey(p)).push(p);
    }
  }
  return new Map([...played].map(([key, rows]) => {
    const rated = rows.filter((p) => p.rating != null);
    const attempts = sum(rows, 'pass_attempts');
    return [key, {
      apps: rows.length,
      avgRating: rated.length ? sum(rated, 'rating') / rated.length : null,
      avgShots: sum(rows, 'shots') / rows.length,
      passPct: attempts ? (100 * sum(rows, 'passes_made')) / attempts : null,
    }];
  }));
}

function teamFacts({ clubs, players }, clubId) {
  const us = clubs.find((c) => c.club_id === clubId);
  const them = clubs.find((c) => c.club_id !== clubId);
  const squad = players.filter((p) => p.club_id === clubId);
  const team = squad.filter((p) => !p.did_not_play)
    .sort((a, b) => n(b.rating) - n(a.rating) || a.player_id.localeCompare(b.player_id));
  const opponents = players.filter((p) => p.club_id !== clubId && !p.did_not_play);
  const passing = (rows, minimum) => {
    const attempts = sum(rows, 'pass_attempts');
    return attempts >= minimum ? pct(sum(rows, 'passes_made'), attempts) : null;
  };
  const fullSeconds = fullTime(players);
  return {
    us, them, team, fullSeconds,
    absent: squad.filter((p) => p.did_not_play),
    goalsFor: n(us.goals),
    goalsAgainst: n(us.goals_against),
    credited: sum(team, 'goals'),
    shots: sum(team, 'shots'),
    passPct: passing(team, 30),
    // Someone who left may have taken their shots off the record with them.
    incomplete: team.some((p) => leftEarly(p, fullSeconds) && statsMissing(p)),
    hasOpponentStats: opponents.length > 0,
    opponentGoals: sum(opponents, 'goals'),
    opponentShots: sum(opponents, 'shots'),
    opponentPassPct: passing(opponents, 30),
  };
}

// --- match story ---

function resultText(f) {
  const opp = esc(f.them?.name);
  const score = `${f.goalsFor}–${f.goalsAgainst}`;
  const margin = Math.abs(f.goalsFor - f.goalsAgainst);
  const result = resultOf(f.us);
  if (result === 'W') return margin >= 3 ? `We beat ${opp} comfortably, ${score}` : margin === 1 ? `We edged ${opp} ${score}` : `We beat ${opp} ${score}`;
  if (result === 'L') return margin >= 3 ? `We were well beaten by ${opp}, ${score}` : margin === 1 ? `We narrowly lost to ${opp}, ${score}` : `We lost ${score} to ${opp}`;
  return `We drew ${score} with ${opp}`;
}

// What our own shots say about the result.
function attackReason(f) {
  if (f.incomplete && f.shots <= LOW_TEAM_SHOTS) {
    return f.shots ? `with only ${plural(f.shots, 'shot')} on record` : 'with no shots on record for our players';
  }
  if (f.credited >= 2 && f.credited / f.shots >= 0.5) return `taking our chances well with ${f.credited} goals from ${plural(f.shots, 'shot')}`;
  if (f.shots >= PLENTY_TEAM_SHOTS && f.credited / f.shots <= 0.2) {
    return `with ${f.credited ? `only ${f.credited}` : 'none'} of our ${f.shots} recorded shots going in`;
  }
  if (f.shots <= LOW_TEAM_SHOTS) return f.shots ? `with only ${plural(f.shots, 'shot')} of our own` : 'without a single recorded shot';
  if (f.hasOpponentStats && f.shots >= f.opponentShots + 4) return `with the better of the chances (${f.shots} shots to ${f.opponentShots})`;
  return `with ${plural(f.shots, 'shot')}${f.hasOpponentStats ? ` to their ${f.opponentShots}` : ''}`;
}

// The defensive side, or weak passing if there's nothing to say about that.
function secondSentence(f) {
  const { opponentGoals: goals, opponentShots: shots } = f;
  const weakPassing = f.passPct != null && f.passPct < WEAK_TEAM_PASSING
    ? `passing was a problem at ${f.passPct}%${f.opponentPassPct > f.passPct ? ` to their ${f.opponentPassPct}%` : ''}`
    : null;
  let text = null;
  if (f.hasOpponentStats) {
    if (goals >= 3 && goals / shots >= 0.5) {
      text = `They scored ${goals} from ${shots <= LOW_TEAM_SHOTS ? 'just ' : ''}${plural(shots, 'recorded shot')}, so they likely finished well or we gave up big chances`;
    } else if (shots >= MANY_OPPONENT_SHOTS) {
      text = `The defense was under pressure, facing ${shots} recorded shots`;
    } else if (f.goalsAgainst === 0) {
      text = `The defense held firm, allowing ${shots ? `only ${plural(shots, 'recorded shot')}` : 'no recorded shots'}`;
    }
  }
  if (text && weakPassing) return `${text}, ${f.goalsAgainst === 0 ? 'but' : 'and'} our ${weakPassing}.`;
  if (text) return `${text}.`;
  return weakPassing ? `Our ${weakPassing}.` : null;
}

function matchStory(f) {
  if (f.us.winner_by_dnf || f.them?.winner_by_dnf) {
    const [quit, won] = f.us.winner_by_dnf ? [f.them, f.us] : [f.us, f.them];
    return `🏳️ **Forfeit:** ${esc(quit?.name)} didn't finish the match, so ${esc(won?.name)} take the win. It was cut short, so nobody is judged on it.`;
  }
  if (!f.team.length) return `${resultText(f)}.`;
  return [`${resultText(f)}, ${attackReason(f)}.`, secondSentence(f)].filter(Boolean).join(' ');
}

// --- player lines ---

const tackleText = (p) => `won ${n(p.tackles_made)} of ${plural(n(p.tackle_attempts), 'tackle')}`;
const passText = (p) => `completed ${n(p.passes_made)} of ${plural(n(p.pass_attempts), 'pass', 'passes')}`;

// Goals and shots. Quiet games are only explained for forwards.
function shootingClause(p, f, usual) {
  const goals = n(p.goals);
  const shots = n(p.shots);
  if (goals >= 2) return goals / shots >= 0.5 ? `clinical, ${goals} goals from ${plural(shots, 'shot')}` : `${goals} goals from ${plural(shots, 'shot')}`;
  if (shots >= 4 && goals / shots <= 0.25) {
    return goals ? `got chances but finished only ${goals} of ${shots} shots` : `got chances but didn't finish, no goals from ${shots} shots`;
  }
  if (goals === 1) return `scored from ${plural(shots, 'shot')}`;
  if (p.pos !== 'forward') return null;
  if (shots >= 2) return `${shots} shots without a goal`;

  const own = shots ? '1 shot' : 'no shots';
  const normally = usual && usual.avgShots >= shots + 1.5 ? ` (usually ${usual.avgShots.toFixed(1)})` : '';
  if (f.shots <= LOW_TEAM_SHOTS) {
    if (f.incomplete) return `${own}${normally}, but likely got little service, though EA's shot count is incomplete`;
    const passing = f.passPct != null && f.passPct < WEAK_TEAM_PASSING ? `, with team passing at ${f.passPct}%` : '';
    return `${own}${normally}, but likely got little service: the team managed ${f.shots ? `only ${f.shots}` : 'none'}, so look at the build-up${passing}`;
  }
  if (f.shots >= PLENTY_TEAM_SHOTS) return `${own}${normally}, as most of the team's ${f.shots} went to others`;
  return `${own}${normally} in a team total of ${f.shots}`;
}

function keeperClause(p, f) {
  const saves = n(p.saves);
  if (f.goalsAgainst === 0) return `clean sheet with ${plural(saves, 'save')}`;
  if (saves >= 4) return `kept busy, ${saves} saves with ${f.goalsAgainst} conceded`;
  return `${plural(saves, 'save')}, ${f.goalsAgainst} conceded`;
}

function defenderClause(f) {
  if (!f.hasOpponentStats) return null;
  if (f.opponentShots >= MANY_OPPONENT_SHOTS) return `under pressure at the back against ${f.opponentShots} shots`;
  if (f.goalsAgainst <= 1 && f.opponentShots <= LOW_TEAM_SHOTS) return `part of a defense that allowed only ${plural(f.opponentShots, 'shot')}`;
  return null;
}

// Good tackling or passing, credited in full when the rating is low.
function workClauses(p, usual) {
  const out = [];
  const attempts = n(p.pass_attempts);
  if (n(p.tackles_made) >= 4) out.push(tackleText(p));
  if (attempts >= 10 && pct(p.passes_made, attempts) >= 85) out.push(passText(p));
  const lowRating = p.rating != null && (p.rating < LOW_RATING || (usual?.avgRating != null && usual.avgRating - p.rating >= NOTABLE_RATING_GAP));
  return out.length && lowRating ? [`${out.join(' and ')}, better work than the rating suggests`] : out;
}

function passingDrop(p, usual) {
  const attempts = n(p.pass_attempts);
  if (attempts < 10) return null;
  const rate = pct(p.passes_made, attempts);
  if (usual?.passPct != null && usual.passPct - rate >= NOTABLE_PASS_DROP) return `passing dipped to ${rate}% (usually ${Math.round(usual.passPct)}%)`;
  return attempts >= 15 && rate < 60 ? `${passText(p)}, which needs to be better` : null;
}

function ratingVsUsual(p, usual) {
  if (p.rating == null || usual?.avgRating == null) return null;
  const gap = p.rating - usual.avgRating;
  if (Math.abs(gap) < NOTABLE_RATING_GAP) return null;
  return `${gap > 0 ? 'well above' : 'below'} the usual ${usual.avgRating.toFixed(1)} at ${POS[p.pos] ?? p.pos}`;
}

function playerText(p, f, history, forfeit) {
  const returns = goalsAndAssists(p).join(' and ');
  if (n(p.red_cards) > 0) return `sent off${returns ? ` with ${returns}` : ''} (EA doesn't say when), so no verdict`;
  if (leftEarly(p, f.fullSeconds)) {
    const share = `left early (${pct(p.seconds_played, f.fullSeconds)}% of the match)`;
    const detail = statsMissing(p) ? ' and EA shows no stats' : returns && ` with ${returns}`;
    return `${share}${detail}${forfeit ? '' : ', so no verdict'}`;
  }
  if (forfeit) return returns || 'no goals or assists before it ended';

  const known = history.get(historyKey(p));
  const usual = known && known.apps >= MIN_HISTORY ? known : null;
  const assists = n(p.assists) ? `set up ${plural(p.assists, 'goal')}` : null;
  const shooting = shootingClause(p, f, usual);
  const main = p.pos === 'goalkeeper' ? [keeperClause(p, f), shooting, assists]
    // A quiet forward who set up a goal is credited for that first.
    : n(p.goals) || n(p.shots) >= 4 ? [shooting, assists] : [assists, shooting];
  if (p.pos === 'defender') main.push(defenderClause(f));

  const clauses = [...main, ...workClauses(p, usual), passingDrop(p, usual), ratingVsUsual(p, usual)].filter(Boolean);
  if (!clauses.length) return `${n(p.rating) >= 8 ? 'rated highly without a goal or assist' : 'no goals or assists'}, ${passText(p)} and ${tackleText(p)}`;
  return clauses.slice(0, 3).join('; ');
}

// Returns { story, players, notes }: the story, one line per player who
// played (best rating first) and any footnotes. history comes from positionHistory.
export function buildSummary(details, clubId, history = new Map()) {
  const f = teamFacts(details, clubId);
  const forfeit = Boolean(details.match?.forfeit || f.us.winner_by_dnf || f.them?.winner_by_dnf);
  const players = f.team.map((p) =>
    `\`${fmtRating(p.rating)}\` **${esc(displayName(p.player_name))}** (${POS[p.pos] ?? p.pos ?? '?'}): ${playerText(p, f, history, forfeit)}.`);

  const notes = [];
  if (f.absent.length) notes.push(`Didn't play: ${f.absent.map((p) => esc(displayName(p.player_name))).sort().join(', ')}.`);
  const uncredited = f.goalsFor - f.credited;
  if (uncredited > 0 && !forfeit) notes.push(`EA doesn't credit ${uncredited === f.goalsFor ? (uncredited === 1 ? 'our goal' : 'our goals') : `${uncredited} of our goals`} to any player.`);
  return { story: matchStory(f), players, notes };
}

export const summaryText = ({ story, players, notes }) =>
  [story, players.join('\n'), notes.map((note) => `*${note}*`).join('\n')].filter(Boolean).join('\n\n');
