// The match story and one line per player, from fixed rules only. The wordings
// are in phrases.js.
//
// EA's stats cover human players only and don't say who created a chance,
// received a pass or when anything happened. So teams are only compared when
// they had about the same number of humans, and guesses are worded as guesses.
import { esc, n, pct, fmtRating, resultOf, fmtDate, fromEpoch, POS } from './format.js';
import { fullTime, leftEarly, statsMissing, gradeMatch, averageLetter } from './grade.js';
import { displayName } from './players.js';
import { createPhrasebook } from './phrases.js';

// Team shots at or under LOW are few, at or over PLENTY are many.
export const LOW_TEAM_SHOTS = 5;
export const PLENTY_TEAM_SHOTS = 8;
export const MANY_OPPONENT_SHOTS = 9;
// Teams are compared only if their human counts are at most this far apart.
export const MAX_HUMAN_GAP = 1;
// Team passing under this % counts as weak.
export const WEAK_TEAM_PASSING = 67;
// Earlier matches in the same position needed before comparing with a player's usual.
export const MIN_HISTORY = 5;
// In grades: this far from the player's usual, or from EA's view, gets a mention.
export const NOTABLE_GRADE_GAP = 1.0;
export const NOTABLE_EA_GAP = 1.0;
export const NOTABLE_PASS_DROP = 15;
export const LOW_RATING = 6.5;
export const MAX_POINTS = 2;

export { fullTime, leftEarly };

const NUMBER = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
export const inWords = (count) => NUMBER[count] ?? String(count);
export const plural = (count, word, many = `${word}s`) => `${count} ${count === 1 ? word : many}`;
export const joinList = (items) => (items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);
const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);
const sum = (rows, key) => rows.reduce((total, row) => total + n(row[key]), 0);
const nameOf = (p) => esc(displayName(p.player_name));


const historyKey = (p) => `${p.player_id}:${p.pos}`;

// Running averages per player and position from full matches. Forfeits and
// early exits are left out.
export function createHistory(clubId) {
  const totals = new Map();
  return {
    add(details) {
      const { match, players } = details;
      if (match.forfeit) return;
      const grades = gradeMatch(details);
      const fullSeconds = fullTime(players);
      for (const p of players) {
        if (p.club_id !== clubId || p.did_not_play || leftEarly(p, fullSeconds)) continue;
        const key = historyKey(p);
        const t = totals.get(key) ?? { apps: 0, graded: 0, points: 0, shots: 0, made: 0, attempts: 0 };
        t.apps++;
        const { points } = grades.get(p.player_id);
        if (points !== undefined) { t.graded++; t.points += points; }
        t.shots += n(p.shots);
        t.made += n(p.passes_made);
        t.attempts += n(p.pass_attempts);
        totals.set(key, t);
      }
    },
    // The player's usual at this match's position, or null before MIN_HISTORY matches.
    usual(p) {
      const t = totals.get(historyKey(p));
      if (!t || t.apps < MIN_HISTORY) return null;
      return {
        points: t.graded >= MIN_HISTORY ? t.points / t.graded : null, // the average grade
        avgShots: t.shots / t.apps,
        passPct: t.attempts ? (100 * t.made) / t.attempts : null,
      };
    },
  };
}

// Replays matches oldest first (each { match, clubs, players } with both clubs'
// players) and returns the summary of matchId, or of every match as a Map. The
// replay supplies players' averages, earlier meetings with the same club and
// which wordings recent reports used.
export function replaySummaries(orderedMatches, clubId, matchId = null) {
  const history = createHistory(clubId);
  const phrasebook = createPhrasebook();
  const summaries = new Map();
  const meetings = new Map(); // opponent club ID -> earlier matches, oldest first
  for (const details of orderedMatches) {
    const us = details.clubs.find((c) => c.club_id === clubId);
    const opponentId = details.clubs.find((c) => c.club_id !== clubId)?.club_id;
    const earlier = meetings.get(opponentId) ?? [];
    const summary = buildSummary(details, clubId, { history, phrasebook, earlier });
    if (details.match.match_id === matchId) return summary;
    summaries.set(details.match.match_id, summary);
    phrasebook.endReport();
    history.add(details);
    meetings.set(opponentId, [...earlier, { us, timestamp: details.match.timestamp }]);
  }
  return matchId === null ? summaries : null;
}

export function teamFacts({ clubs, players }, clubId) {
  const us = clubs.find((c) => c.club_id === clubId);
  const them = clubs.find((c) => c.club_id !== clubId);
  const squad = players.filter((p) => p.club_id === clubId);
  const team = squad.filter((p) => !p.did_not_play)
    .sort((a, b) => n(b.rating) - n(a.rating) || a.player_id.localeCompare(b.player_id));
  const opponents = players.filter((p) => p.club_id !== clubId && !p.did_not_play);
  const passing = (rows) => {
    const attempts = sum(rows, 'pass_attempts');
    return attempts >= 30 ? pct(sum(rows, 'passes_made'), attempts) : null;
  };
  const fullSeconds = fullTime(players);
  const wiped = [...team, ...opponents].some((p) => leftEarly(p, fullSeconds) && statsMissing(p));
  const goalsFor = n(us.goals);
  const goalsAgainst = n(us.goals_against);
  const credited = sum(team, 'goals');
  // A goal nobody is credited with means there was a shot nobody is credited with.
  const shotsComplete = !wiped && credited === goalsFor && sum(opponents, 'goals') === goalsAgainst;
  const evenHumans = opponents.length > 0 && Math.abs(team.length - opponents.length) <= MAX_HUMAN_GAP;
  return {
    us, them, team, fullSeconds, goalsFor, goalsAgainst, credited, shotsComplete, evenHumans,
    result: resultOf(us),
    margin: Math.abs(goalsFor - goalsAgainst),
    absent: squad.filter((p) => p.did_not_play),
    shots: sum(team, 'shots'),
    passPct: passing(team),
    theirCount: opponents.length,
    theirShots: sum(opponents, 'shots'),
    theirPassPct: passing(opponents),
    theirReds: opponents.filter((p) => n(p.red_cards) > 0).length,
    compareShots: evenHumans && shotsComplete,
    comparePassing: evenHumans && !wiped,
  };
}

// --- match story ---

// The biggest event comes first: a red card, then a hat-trick, then the only
// goal. EA gives no goal or card times, so comebacks can't be seen and the
// story never says when something happened.
function leadSentence(f, say) {
  const data = { opp: esc(f.them?.name), score: `${f.goalsFor}–${f.goalsAgainst}` };
  const outcome = { W: 'Win', D: 'Draw', L: 'Loss' }[f.result];
  const sentOff = f.team.filter((p) => n(p.red_cards) > 0).map(nameOf);
  const hauls = f.team.filter((p) => n(p.goals) >= 3).sort((a, b) => b.goals - a.goals);
  const braces = f.team.filter((p) => n(p.goals) === 2).map(nameOf);
  const onlyScorer = f.goalsFor === 1 && f.credited === 1 ? nameOf(f.team.find((p) => n(p.goals) === 1)) : null;
  const wonByOnlyGoal = onlyScorer && f.goalsAgainst === 0;
  const haul = joinList(hauls.map((p) => `${p.goals === 3 ? 'a hat-trick' : `${inWords(p.goals)} goals`} from ${nameOf(p)}`));

  // Who scored, for when something else leads.
  const scoring = () => {
    if (haul) return `, ${say('withHaul', { haul })}`;
    if (onlyScorer) return `, ${say(wonByOnlyGoal ? 'withOnlyGoal' : 'withOurOnlyGoal', { who: onlyScorer })}`;
    return braces.length ? `, ${say('withBraces', { who: joinList(braces), each: braces.length > 1 ? ' each' : '' })}` : '';
  };

  if (sentOff.length) {
    const red = `${sentOff.length > 1 ? 'red cards' : 'a red card'} for ${joinList(sentOff)}`;
    return `${say(`red${outcome}`, { ...data, red, Red: capital(red) })}${scoring()}.`;
  }
  const theirRed = () => (f.theirReds ? `, ${say('theyHadRed', { players: f.theirReds === 1 ? 'a player' : `${f.theirReds} players` })}` : '');
  if (haul) return `${say(`haul${outcome}`, { ...data, Haul: capital(haul) })}${theirRed()}.`;
  if (wonByOnlyGoal) return `${say('onlyGoalWin', { ...data, who: onlyScorer })}${theirRed()}.`;

  const size = f.margin >= 3 ? 'Big' : f.margin === 1 ? 'Close' : '';
  const early = f.team.filter((p) => leftEarly(p, f.fullSeconds)).map(nameOf);
  return [
    say(f.result === 'D' ? 'draw' : `${f.result === 'W' ? 'win' : 'loss'}${size}`, data),
    scoring(),
    theirRed() || (early.length ? `, ${say('someoneLeft', { who: joinList(early) })}` : ''),
    '.',
  ].join('');
}

function reasonSentence(f, say) {
  const shots = plural(f.shots, 'recorded shot');
  const theirShots = plural(f.theirShots, 'recorded shot');
  let main = null;
  if (f.compareShots) {
    if (f.goalsAgainst >= 3 && f.goalsAgainst / f.theirShots >= 0.5) main = say('theyFinished', { goals: f.goalsAgainst, shots: theirShots });
    else if (f.theirShots >= MANY_OPPONENT_SHOTS) main = say('underPressure', { shots: theirShots });
    else if (f.goalsAgainst === 0 && f.theirShots <= LOW_TEAM_SHOTS) main = say('heldFirm', { shots: f.theirShots ? theirShots : 'no recorded shots' });
    else if (f.shots >= f.theirShots + 4) main = say('moreShots', { shots: f.shots, theirs: f.theirShots });
  }
  if (!main && f.shotsComplete) {
    if (f.shots <= LOW_TEAM_SHOTS) main = say('fewShots', { shots: f.shots ? shots : 'no recorded shots' });
    else if (f.shots >= PLENTY_TEAM_SHOTS && f.goalsFor / f.shots <= 0.2) main = say('wastedShots', { goals: f.goalsFor ? plural(f.goalsFor, 'goal') : 'no goals', shots });
    else if (f.goalsFor >= 3 && f.goalsFor / f.shots >= 0.5) main = say('tookChances', { goals: f.goalsFor, shots });
  }
  if (!main && f.theirCount && !f.evenHumans) main = say('humans', { ours: f.team.length, theirs: f.theirCount });

  if (f.passPct == null || f.passPct >= WEAK_TEAM_PASSING) return main && `${main}.`;
  const compared = f.comparePassing && f.theirPassPct > f.passPct ? ` (theirs was ${f.theirPassPct}%)` : '';
  const passing = `${say('teamPassing', { rate: `${f.passPct}%` })}${compared}`;
  if (!main) return `${capital(passing)}.`;
  return `${main}, ${f.goalsAgainst === 0 && f.compareShots ? 'but' : 'and'} ${passing}.`;
}

// --- player lines ---

// "2 goals and an assist", with the shots if they're the point.
function returnsText(p, { withShots = false } = {}) {
  const goals = n(p.goals) && `${n(p.goals) === 1 ? 'a goal' : `${p.goals} goals`}${withShots ? ` from ${plural(p.shots, 'shot')}` : ''}`;
  const assists = n(p.assists) && (n(p.assists) === 1 ? 'an assist' : `${p.assists} assists`);
  return [goals, assists].filter(Boolean).join(' and ');
}

function attackingPoints(p, f, say) {
  const goals = n(p.goals);
  const shots = n(p.shots);
  const assists = n(p.assists);
  const points = [];
  if (goals) {
    const clinical = goals >= 2 && shots >= goals && goals / shots >= 0.5;
    const returns = returnsText(p, { withShots: clinical });
    if (f.goalsFor === 1) points.push(say(f.goalsAgainst === 0 ? 'onlyGoal' : 'ourOnlyGoal'));
    else if (f.result === 'W' && goals >= f.margin) points.push(say('decisive', { returns, margin: inWords(f.margin) }));
    else if (clinical) points.push(say('clinical', { returns }));
    else if (shots < 4 || goals / shots > 0.25 || assists) points.push(say('scored', { returns }));
  } else if (assists) {
    points.push(say('assisted', {
      goals: assists === 1 ? 'a goal' : `${assists} goals`, assists: assists === 1 ? 'an assist' : `${assists} assists`,
    }));
  }
  if (shots >= 4 && goals / shots <= 0.25) points.push(say('wasteful', { goals: goals || 'none', shots }));
  return points;
}

// Why a forward hardly shot. Never guessed when the shot count has gaps.
function quietForwardPoint(p, f, usual, say) {
  if (p.pos !== 'forward' || n(p.goals) || n(p.shots) > 1 || !f.shotsComplete) return null;
  const normally = usual && usual.avgShots >= n(p.shots) + 1.5 ? ` (usually ${usual.avgShots.toFixed(1)})` : '';
  const own = `${p.shots ? '1 shot' : 'no shots'}${normally}`;
  if (f.shots <= LOW_TEAM_SHOTS) {
    const passing = f.passPct != null && f.passPct < WEAK_TEAM_PASSING ? say('weakPassingBehind', { rate: `${f.passPct}%` }) : '';
    return say('service', { own, team: f.shots ? plural(f.shots, 'shot') : 'no shots', total: f.shots || 'none' }) + passing;
  }
  return f.shots >= PLENTY_TEAM_SHOTS ? say('elsewhere', { own, total: f.shots }) : null;
}

function passingPoint(p, usual, say) {
  const attempts = n(p.pass_attempts);
  if (attempts < 10) return null;
  const rate = pct(p.passes_made, attempts);
  const of = `${n(p.passes_made)} of ${attempts}`;
  const dipped = usual?.passPct != null && usual.passPct - rate >= NOTABLE_PASS_DROP;
  if (dipped || (attempts >= 15 && rate < 60)) {
    return { good: false, text: say('loosePassing', { of }) + (dipped ? ` (${rate}%, usually ${Math.round(usual.passPct)}%)` : '') };
  }
  return rate >= 85 ? { good: true, text: say('tidyPassing', { of }) } : null;
}

// Tackles are mentioned only as clear credit or clear criticism. Forwards are
// credited but never criticised for them.
function tacklingPoint(p, say) {
  const attempts = n(p.tackle_attempts);
  if (!attempts) return null;
  const rate = pct(p.tackles_made, attempts);
  const of = `${n(p.tackles_made)} of ${attempts}`;
  if (n(p.tackles_made) >= 4 && rate >= 45) return { good: true, text: say('strongTackling', { of }) };
  if (p.pos !== 'forward' && attempts >= 8 && rate <= 10) return { good: false, text: say('poorTackling', { of }) };
  return null;
}

function keepingPoint(p, f, say) {
  if (p.pos === 'goalkeeper') {
    const saves = plural(n(p.saves), 'save');
    if (f.goalsAgainst === 0) return say('cleanSheet', { saves: n(p.saves) ? saves : 'no saves needed' });
    return n(p.saves) >= 4 ? say('busyKeeper', { saves }) : null;
  }
  if (p.pos === 'defender' && f.compareShots && f.theirShots >= MANY_OPPONENT_SHOTS) {
    return say('defenderPressure', { shots: plural(f.theirShots, 'recorded shot') });
  }
  return null;
}

// Where our grade is far from EA's view, what made the difference. topics are
// what it covers, so the rest of the line doesn't repeat it.
function gradePoint(p, grade, say) {
  const gap = grade.points - grade.eaPoints;
  if (Math.abs(gap) < NOTABLE_EA_GAP) return null;
  if (gap > 0 && grade.quiet) {
    return { text: say('quietService', { shots: plural(grade.team.shots, 'team shot') }), topics: ['returns', 'service'] };
  }
  const { parts } = grade;
  const goals = n(p.goals);
  const assists = n(p.assists);
  const shots = n(p.shots);
  const scoring = n(parts.goals) + n(parts.finishing) + n(parts.goalBonus);
  const goalText = goals ? `${goals === 1 ? 'a goal' : `${goals} goals`}${shots >= goals ? ` from ${plural(shots, 'shot')}` : ''}` : `no goal${shots ? ` from ${plural(shots, 'shot')}` : ''}`;
  const reasons = [
    { by: scoring, topic: 'returns', text: goalText },
    { by: n(parts.assists), topic: 'returns', text: assists ? plural(assists, 'assist') : 'no assists' },
    { by: n(parts.passing), topic: 'passing', text: `${n(p.passes_made)} of ${n(p.pass_attempts)} passes` },
    // A miss or two is too little to blame.
    { by: gap < 0 && n(p.tackle_attempts) < 3 ? 0 : n(parts.tackling), topic: 'tackling', text: `${n(p.tackles_made)} of ${n(p.tackle_attempts)} tackles` },
  ].filter((r) => r.by * Math.sign(gap) >= 0.1).sort((a, b) => Math.abs(b.by) - Math.abs(a.by)).slice(0, 2);
  if (!reasons.length) return null;
  return { text: say(gap > 0 ? 'aboveEa' : 'belowEa', { why: joinList(reasons.map((r) => r.text)) }), topics: reasons.map((r) => r.topic) };
}

function playerText(p, f, grade, history, say) {
  const returns = returnsText(p);
  // The card and any goals are facts; nothing else is judged.
  if (n(p.red_cards) > 0) return `${say('sentOff')}${returns ? `; ${say('scored', { returns })}` : ''}`;
  if (leftEarly(p, f.fullSeconds)) {
    const line = say('leftEarly', { share: `${pct(p.seconds_played, f.fullSeconds)}%`, wiped: statsMissing(p) ? ', stats missing' : '' });
    return `${returns ? `${say('scored', { returns })}; ` : ''}${line}`;
  }

  const usual = history.usual(p);
  const graded = grade.points !== undefined;
  const gap = graded && usual?.points != null ? grade.points - usual.points : 0;
  // Good work EA's rating doesn't show, unless our own grade is low too.
  const lowRating = p.rating != null && p.rating < LOW_RATING && (!graded || grade.points >= 1.5);
  const explained = graded ? gradePoint(p, grade, say) : null;
  const covered = (topic) => explained?.topics.includes(topic);

  // In order of importance. Each is worked out only while there's room, so
  // unused wordings aren't spent.
  const points = explained ? [explained.text] : [];
  if (!covered('returns')) points.push(...attackingPoints(p, f, say));
  const add = (make) => {
    if (points.length >= MAX_POINTS) return;
    const point = make();
    if (!point) return;
    points.push(typeof point === 'string' ? point : `${point.text}${point.good && lowRating ? say('undersold', { rating: fmtRating(p.rating) }) : ''}`);
  };
  add(() => keepingPoint(p, f, say));
  if (!covered('service')) add(() => quietForwardPoint(p, f, usual, say));
  if (!covered('passing')) add(() => passingPoint(p, usual, say));
  if (!covered('tackling')) add(() => tacklingPoint(p, say));
  if (Math.abs(gap) >= NOTABLE_GRADE_GAP && averageLetter(usual.points) !== grade.letter) {
    add(() => say(gap > 0 ? 'aboveUsual' : 'belowUsual', { usual: averageLetter(usual.points), pos: POS[p.pos] ?? p.pos }));
  }
  if (!points.length) add(() => say(p.mom ? 'motm' : n(p.rating) >= 8 && !(graded && grade.points < 2.5) ? 'highlyRated' : 'quiet'));
  return points.slice(0, MAX_POINTS).join('; ');
}

// "`A` (EA 7.4) **AK7** (FWD): ..." or, without a grade, why there's none.
function playerLine(p, f, grade, history, say) {
  // A line about leaving early already gives the reason.
  const none = grade.none && (leftEarly(p, f.fullSeconds) && !n(p.red_cards) ? 'no grade' : grade.none);
  const about = [POS[p.pos] ?? p.pos ?? '?', none].filter(Boolean).join(', ');
  return `\`${grade.letter ?? '–'}\` (EA ${fmtRating(p.rating)}) **${nameOf(p)}** (${about}): ${playerText(p, f, grade, history, say)}.`;
}

// One line on earlier meetings with this club.
function metBeforeNote(earlier, say) {
  const count = (result) => earlier.filter((m) => resultOf(m.us) === result).length;
  const { us, timestamp } = earlier.at(-1);
  return say('metBefore', {
    times: earlier.length === 1 ? 'once' : earlier.length === 2 ? 'twice' : `${earlier.length} times`,
    record: `${count('W')}W ${count('D')}D ${count('L')}L`,
    last: `${{ W: 'won', D: 'drew', L: 'lost' }[resultOf(us)]} ${n(us.goals)}–${n(us.goals_against)} on ${fmtDate(fromEpoch(timestamp))}`,
  });
}

// Returns { story, players, notes, used }: the story, one line per player who
// played (best grade first), footnotes, and which wordings were used.
export function buildSummary(details, clubId, { history = createHistory(clubId), phrasebook = createPhrasebook(), earlier = [] } = {}) {
  const f = teamFacts(details, clubId);
  const { say } = phrasebook;

  if (details.match?.forfeit || f.us.winner_by_dnf || f.them?.winner_by_dnf) {
    const [won, quit] = f.us.winner_by_dnf ? [f.us, f.them] : [f.them, f.us];
    const story = say('forfeit', { won: esc(won?.name), quit: esc(quit?.name) });
    return { story, players: [], notes: f.team.length ? [`Played: ${f.team.map(nameOf).join(', ')}. No grades for a forfeit.`] : [], used: phrasebook.used() };
  }

  const story = [leadSentence(f, say), f.team.length ? reasonSentence(f, say) : null].filter(Boolean).join(' ');
  // Best grade first, then anyone without one.
  const grades = gradeMatch(details);
  const order = (p) => grades.get(p.player_id).points ?? -1;
  const players = [...f.team].sort((a, b) => order(b) - order(a)).map((p) => playerLine(p, f, grades.get(p.player_id), history, say));
  const notes = [];
  if (f.absent.length) notes.push(`Didn't play: ${f.absent.map(nameOf).sort().join(', ')}.`);
  const missing = f.goalsFor - f.credited;
  if (missing > 0) {
    const goals = missing === f.goalsFor ? (missing === 1 ? 'our goal' : `all ${missing} of our goals`) : `${inWords(missing)} of our goals`;
    notes.push(say('uncredited', { goals, Goals: capital(goals) }));
  }
  if (earlier.length) notes.push(metBeforeNote(earlier, say));
  return { story, players, notes, used: phrasebook.used() };
}

export const summaryText = ({ story, players, notes }) =>
  [story, players.join('\n'), notes.map((note) => `*${note}*`).join('\n')].filter(Boolean).join('\n\n');
