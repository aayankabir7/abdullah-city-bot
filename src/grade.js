// Our own match grade, S to D. Every number it uses (weights, averages, cutoffs)
// is locked in one file, so a saved match always gets the same grade. To
// recalculate, make a new version with scripts/grade-calibrate.js and point
// GRADE_FILE at it.
//
// Each part is measured in standard deviations from the average of the player's
// own position, then weighted into a score.
import { readFileSync } from 'node:fs';
import { n } from './format.js';

export const GRADE_FILE = 'grade-v1.json';
export const GRADE = JSON.parse(readFileSync(new URL(`../config/${GRADE_FILE}`, import.meta.url), 'utf8'));
export const LETTERS = ['D', 'C', 'B', 'A', 'S'];
// Graded matches needed before an average is shown.
export const MIN_GRADED = 3;
// Under this share of the match counts as leaving early. EA often wipes the
// stats of someone who leaves, so they are never judged.
export const FULL_MATCH_SHARE = 0.9;

const PASS_PAD = 10; // percentages are pulled towards average when there were few attempts
const TACKLE_PAD = 5;

export const fullTime = (players) => Math.max(0, ...players.map((p) => n(p.seconds_played)));
export const leftEarly = (p, fullSeconds) => !p.did_not_play && n(p.seconds_played) < FULL_MATCH_SHARE * fullSeconds;
export const statsMissing = (p) => ['goals', 'assists', 'shots', 'pass_attempts', 'tackle_attempts', 'saves'].every((key) => !n(p[key]));

// What each part measures. rates are the position's average success rates.
export const MEASURES = {
  goals: (p) => n(p.goals),
  assists: (p) => n(p.assists),
  finishing: (p, rates) => n(p.goals) - rates.shots * n(p.shots), // goals above what the shots usually bring
  passPct: (p, rates) => (n(p.passes_made) + PASS_PAD * rates.passes) / (n(p.pass_attempts) + PASS_PAD),
  passes: (p) => n(p.passes_made),
  tacklePct: (p, rates) => (n(p.tackles_made) + TACKLE_PAD * rates.tackles) / (n(p.tackle_attempts) + TACKLE_PAD),
  tackles: (p) => n(p.tackles_made),
  conceded: (p, rates, team) => -team.goalsAgainst,
  ea: (p) => p.rating,
};

// A team's own numbers in a match. A goal nobody is credited with was a shot too.
export function teamNumbers({ clubs, players }, clubId) {
  const club = clubs?.find((c) => c.club_id === clubId);
  const team = players.filter((p) => p.club_id === clubId && !p.did_not_play);
  const sum = (key) => team.reduce((t, p) => t + n(p[key]), 0);
  return { goalsAgainst: n(club?.goals_against), shots: sum('shots') + Math.max(0, n(club?.goals) - sum('goals')) };
}

// A forward who hardly shot in a team that hardly shot isn't marked down for it.
export const isQuiet = (p, team, quiet) =>
  p.pos === 'forward' && !n(p.goals) && n(p.shots) <= quiet.ownShots && team.shots <= quiet.teamShots;

// { parts, score, quiet }: each part's weighted share, and their total.
export function scoreOf(p, team, grade = GRADE) {
  const { rates, averages, scorelessEa } = grade.positions[p.pos];
  const z = (key, against = averages[key]) =>
    Math.max(-grade.cap, Math.min(grade.cap, (MEASURES[key](p, rates, team) - against.mean) / against.sd));
  const quiet = isQuiet(p, team, grade.quiet);
  const all = {
    goals: quiet ? 0 : z('goals'),
    assists: z('assists'),
    finishing: quiet ? 0 : z('finishing'),
    passing: 0.6 * z('passPct') + 0.4 * z('passes'),
    tackling: 0.4 * z('tacklePct') + 0.6 * z('tackles'),
    conceded: z('conceded'),
    ea: z('ea', quiet ? scorelessEa : averages.ea), // quiet forwards against other scoreless forwards
  };
  const parts = Object.fromEntries(Object.entries(grade.weights[p.pos]).map(([key, weight]) => [key, (all[key] * weight) / 100]));
  if (p.pos === 'midfielder' && n(p.goals)) parts.goalBonus = grade.midfielderGoalBonus * Math.min(grade.maxBonusGoals, p.goals);
  return { parts, quiet, score: Object.values(parts).reduce((t, x) => t + x, 0) };
}

// Places a value on the grade scale: D is around 0, C 1, B 2, A 3 and S 4, with
// a letter's cutoff at the half. steps are the values at -0.5, 0.5 ... 4.5.
export function placeOn(steps, value) {
  const v = value + 1e-9;
  if (v <= steps[0]) return -0.5;
  if (v >= steps.at(-1)) return 4.5;
  const i = steps.findLastIndex((step) => v >= step);
  return i - 0.5 + Math.min(1 - 1e-6, (v - steps[i]) / (steps[i + 1] - steps[i]));
}

export const letterOf = (points) => LETTERS[Math.max(0, Math.min(4, Math.floor(points + 0.5)))];

// An average as a letter with plus or minus, like B+. No S+ or D-.
export function averageLetter(points) {
  const letter = letterOf(points);
  const rest = points - LETTERS.indexOf(letter);
  if (rest > 1 / 6 && letter !== 'S') return `${letter}+`;
  return rest < -1 / 6 && letter !== 'D' ? `${letter}-` : letter;
}

const NO_POSITION = { defender: 'no grade for defenders yet', goalkeeper: 'no grade for goalkeepers yet' };

// Every player who played, by player ID: { points, letter, eaPoints, quiet, parts,
// team } or, without a grade, { none: 'why' }. points is the grade's underlying
// score on the scale above; a red card takes one off, which is one letter.
export function gradeMatch(details, grade = GRADE) {
  const fullSeconds = fullTime(details.players);
  const teams = new Map();
  const grades = new Map();
  for (const p of details.players.filter((x) => !x.did_not_play)) {
    const none = details.match?.forfeit ? 'forfeit, no grade'
      : leftEarly(p, fullSeconds) ? 'left early, no grade'
        : statsMissing(p) || p.rating == null ? 'stats missing, no grade'
          : !grade.positions[p.pos]?.steps ? NO_POSITION[p.pos] ?? 'no grade for this position' : null;
    if (none) { grades.set(p.player_id, { none }); continue; }
    if (!teams.has(p.club_id)) teams.set(p.club_id, teamNumbers(details, p.club_id));
    const team = teams.get(p.club_id);
    const { parts, quiet, score } = scoreOf(p, team, grade);
    const points = Math.max(-0.5, placeOn(grade.positions[p.pos].steps, score) - (n(p.red_cards) > 0 ? 1 : 0));
    grades.set(p.player_id, { points, letter: letterOf(points), eaPoints: placeOn(grade.eaSteps, p.rating), quiet, parts, team });
  }
  return grades;
}
