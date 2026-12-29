// Wordings for the match summaries, and the rule for choosing between them.
// Each list holds interchangeable templates. The rules that decide which list
// applies are in summary.js; nothing here may add a claim of its own.

// A wording is never reused within this many following reports.
export const REPORT_MEMORY = 3;

export const PHRASES = {
  // --- match story: result ---
  winBig: [
    (d) => `We beat ${d.opp} comfortably, ${d.score}`, (d) => `We cruised past ${d.opp}, ${d.score}`,
    (d) => `We were far too good for ${d.opp}, winning ${d.score}`, (d) => `We swept ${d.opp} aside, ${d.score}`,
  ],
  win: [
    (d) => `We beat ${d.opp} ${d.score}`, (d) => `We saw off ${d.opp}, ${d.score}`,
    (d) => `We took the win over ${d.opp}, ${d.score}`, (d) => `We got the better of ${d.opp}, ${d.score}`,
  ],
  winClose: [
    (d) => `We edged ${d.opp} ${d.score}`, (d) => `We squeezed past ${d.opp}, ${d.score}`,
    (d) => `We came out on top of a tight one with ${d.opp}, ${d.score}`, (d) => `We narrowly beat ${d.opp}, ${d.score}`,
  ],
  draw: [
    (d) => `We drew ${d.score} with ${d.opp}`, (d) => `We shared the points with ${d.opp}, ${d.score}`,
    (d) => `We finished level with ${d.opp}, ${d.score}`, (d) => `Nothing could separate us and ${d.opp}, ${d.score}`,
  ],
  lossClose: [
    (d) => `We narrowly lost to ${d.opp}, ${d.score}`, (d) => `We came up just short against ${d.opp}, ${d.score}`,
    (d) => `We lost a tight one to ${d.opp}, ${d.score}`, (d) => `We were edged out by ${d.opp}, ${d.score}`,
  ],
  loss: [
    (d) => `We lost ${d.score} to ${d.opp}`, (d) => `We were beaten ${d.score} by ${d.opp}`,
    (d) => `We went down ${d.score} to ${d.opp}`, (d) => `We fell to ${d.opp}, ${d.score}`,
  ],
  lossBig: [
    (d) => `We were well beaten by ${d.opp}, ${d.score}`, (d) => `We took a heavy loss to ${d.opp}, ${d.score}`,
    (d) => `We were second best by a distance against ${d.opp}, ${d.score}`, (d) => `We were soundly beaten by ${d.opp}, ${d.score}`,
  ],

  // --- match story: the biggest event. d.who is a list of names, d.haul e.g. "a hat-trick from AK7" ---
  redWin: [
    (d) => `We beat ${d.opp} ${d.score} despite ${d.red}`, (d) => `Even with ${d.red}, we beat ${d.opp} ${d.score}`,
    (d) => `We overcame ${d.red} to beat ${d.opp} ${d.score}`, (d) => `${d.Red} didn't stop us beating ${d.opp} ${d.score}`,
  ],
  redDraw: [
    (d) => `We drew ${d.score} with ${d.opp} despite ${d.red}`, (d) => `Even with ${d.red}, we drew ${d.score} with ${d.opp}`,
    (d) => `We overcame ${d.red} to draw ${d.score} with ${d.opp}`, (d) => `${d.Red} didn't stop us drawing ${d.score} with ${d.opp}`,
  ],
  redLoss: [
    (d) => `${d.Red} hurt us in the ${d.score} loss to ${d.opp}`, (d) => `We lost ${d.score} to ${d.opp} in a match marked by ${d.red}`,
    (d) => `${d.Red} made it harder as we lost ${d.score} to ${d.opp}`, (d) => `We were beaten ${d.score} by ${d.opp}, with ${d.red} not helping`,
  ],
  haulWin: [
    (d) => `${d.Haul} drove the ${d.score} win over ${d.opp}`, (d) => `${d.Haul} powered us past ${d.opp}, ${d.score}`,
    (d) => `${d.Haul} lit up the ${d.score} win over ${d.opp}`, (d) => `${d.Haul} did the damage as we beat ${d.opp} ${d.score}`,
  ],
  haulDraw: [
    (d) => `${d.Haul} earned us the ${d.score} draw with ${d.opp}`, (d) => `${d.Haul} got us level with ${d.opp}, ${d.score}`,
    (d) => `${d.Haul} secured a point against ${d.opp}, ${d.score}`, (d) => `${d.Haul} brought a draw with ${d.opp}, ${d.score}`,
  ],
  haulLoss: [
    (d) => `${d.Haul} wasn't enough as we lost ${d.score} to ${d.opp}`, (d) => `${d.Haul} went unrewarded in the ${d.score} loss to ${d.opp}`,
    (d) => `${d.Haul} couldn't save us against ${d.opp}, ${d.score}`, (d) => `${d.Haul} came in a losing cause against ${d.opp}, ${d.score}`,
  ],
  onlyGoalWin: [
    (d) => `${d.who} scored the only goal as we beat ${d.opp} ${d.score}`, (d) => `One goal from ${d.who} was enough to beat ${d.opp} ${d.score}`,
    (d) => `${d.who} settled it against ${d.opp}, ${d.score}`, (d) => `${d.who}'s goal was the difference against ${d.opp}, ${d.score}`,
  ],

  // --- match story: clauses added to the lead ---
  withOnlyGoal: [
    (d) => `with ${d.who} scoring the only goal`, (d) => `thanks to the only goal, from ${d.who}`,
    (d) => `${d.who} getting the only goal`, (d) => `the only goal coming from ${d.who}`,
  ],
  withOurOnlyGoal: [
    (d) => `with ${d.who} scoring our only goal`, (d) => `our one goal coming from ${d.who}`,
    (d) => `${d.who} getting our goal`, (d) => `with our goal scored by ${d.who}`,
  ],
  withBraces: [
    (d) => `with ${d.who} scoring twice${d.each}`, (d) => `with two goals${d.each} from ${d.who}`,
    (d) => `${d.who} getting two${d.each}`, (d) => `helped by two goals${d.each} from ${d.who}`,
  ],
  withHaul: [
    (d) => `with ${d.haul}`, (d) => `helped by ${d.haul}`, (d) => `featuring ${d.haul}`, (d) => `lit up by ${d.haul}`,
  ],
  theyHadRed: [
    (d) => `and they had ${d.players} sent off`, (d) => `with ${d.players} of theirs sent off`,
    (d) => `and they lost ${d.players} to a red card`, (d) => `with ${d.players} on their side seeing red`,
  ],
  someoneLeft: [
    (d) => `and ${d.who} left early`, (d) => `and ${d.who} didn't play the whole match`,
    (d) => `and ${d.who} went before the end`, (d) => `and we didn't have ${d.who} for all of it`,
  ],

  // --- match story: second sentence ---
  theyFinished: [
    (d) => `They scored ${d.goals} from ${d.shots}, so they likely finished well or we gave up big chances`,
    (d) => `${d.goals} goals from ${d.shots} for them: likely good finishing, or big chances we gave up`,
    (d) => `They needed only ${d.shots} for ${d.goals} goals, which looks like sharp finishing or big chances given away`,
    (d) => `It took them ${d.shots} to score ${d.goals}, so either they finished well or we likely left big chances open`,
  ],
  underPressure: [
    (d) => `The defense was under pressure, facing ${d.shots}`, (d) => `The defense had a lot to deal with, ${d.shots} in all`,
    (d) => `They kept our defense busy with ${d.shots}`, (d) => `Our defense had to live with ${d.shots}`,
  ],
  heldFirm: [
    (d) => `The defense held firm, allowing ${d.shots}`, (d) => `The defense gave little away, just ${d.shots}`,
    (d) => `The defense kept them quiet, with ${d.shots}`, (d) => `The defense stood up well and allowed ${d.shots}`,
  ],
  moreShots: [
    (d) => `We had more of the shooting, ${d.shots} to their ${d.theirs}`, (d) => `We outshot them ${d.shots} to ${d.theirs}`,
    (d) => `The shot count favored us, ${d.shots} to ${d.theirs}`, (d) => `We were ahead on shots, ${d.shots} to ${d.theirs}`,
  ],
  fewShots: [
    (d) => `We only managed ${d.shots}`, (d) => `We rarely got a shot away, with ${d.shots}`,
    (d) => `Going forward we only got to ${d.shots}`, (d) => `We finished with just ${d.shots}`,
  ],
  wastedShots: [
    (d) => `Finishing let us down, ${d.goals} from ${d.shots}`, (d) => `We got ${d.shots} away but scored ${d.goals}`,
    (d) => `The shots were there but not the finishing, ${d.goals} from ${d.shots}`, (d) => `${d.shots} brought us ${d.goals}, so finishing was the issue`,
  ],
  tookChances: [
    (d) => `We finished well, ${d.goals} goals from ${d.shots}`, (d) => `Our finishing was sharp, ${d.goals} goals from ${d.shots}`,
    (d) => `We made our shots count, scoring ${d.goals} from ${d.shots}`, (d) => `We were efficient up front, ${d.goals} goals from ${d.shots}`,
  ],
  humans: [
    (d) => `They had ${d.theirs} human players to our ${d.ours}`, (d) => `It was ${d.ours} human players against their ${d.theirs}`,
    (d) => `We had ${d.ours} human players and they had ${d.theirs}`, (d) => `Human players were ${d.ours} for us and ${d.theirs} for them`,
  ],
  teamPassing: [
    (d) => `our passing was loose at ${d.rate}`, (d) => `we gave the ball away too often, completing ${d.rate} of passes`,
    (d) => `keeping the ball was a problem at ${d.rate}`, (d) => `our passing was off at ${d.rate}`,
  ],
  uncredited: [
    (d) => `EA doesn't credit ${d.goals} to any player.`, (d) => `${d.Goals} has no scorer in EA's data.`,
    (d) => `EA lists no scorer for ${d.goals}.`, (d) => `No player is credited with ${d.goals} by EA.`,
  ],
  metBefore: [
    (d) => `We've faced them ${d.times} before: ${d.record}. Last time: ${d.last}.`,
    (d) => `Our earlier record against them is ${d.record}. We ${d.last} most recently.`,
    (d) => `Not our first meeting: ${d.record} before this. Last time we ${d.last}.`,
    (d) => `Before this we were ${d.record} against them, and we ${d.last} last time.`,
  ],
  forfeit: [
    (d) => `🏳️ Forfeit win for ${d.won}: ${d.quit} didn't finish the match.`, (d) => `🏳️ ${d.quit} quit early, so ${d.won} win by forfeit.`,
    (d) => `🏳️ ${d.won} win by forfeit after ${d.quit} left the match.`, (d) => `🏳️ Cut short: ${d.quit} forfeited to ${d.won}.`,
  ],

  // --- player lines: goals and assists. d.returns e.g. "2 goals and an assist" ---
  onlyGoal: [
    () => 'scored the only goal', () => 'got the goal that won it', () => 'the match winner with the only goal', () => 'decided it with the only goal',
  ],
  ourOnlyGoal: [
    () => 'scored our only goal', () => 'got our one goal', () => 'our only scorer', () => 'on the scoresheet with our one goal',
  ],
  decisive: [
    (d) => `${d.returns} in a ${d.margin}-goal win`, (d) => `${d.returns}, and we won by ${d.margin}`,
    (d) => `decisive with ${d.returns} in a ${d.margin}-goal win`, (d) => `key to winning by ${d.margin} with ${d.returns}`,
    (d) => `${d.returns} when we only won by ${d.margin}`, (d) => `made the difference with ${d.returns}, as we won by ${d.margin}`,
    (d) => `${d.returns}, vital in a ${d.margin}-goal win`, (d) => `we needed every bit of ${d.returns} to win by ${d.margin}`,
  ],
  clinical: [
    (d) => `clinical, ${d.returns}`, (d) => `ruthless, ${d.returns}`, (d) => `sharp finishing, ${d.returns}`, (d) => `took the shots well, ${d.returns}`,
    (d) => `deadly in front of goal, ${d.returns}`, (d) => `made the shots count, ${d.returns}`, (d) => `efficient, ${d.returns}`, (d) => `cool finishing, ${d.returns}`,
  ],
  scored: [
    (d) => `chipped in with ${d.returns}`, (d) => `finished with ${d.returns}`, (d) => `contributed ${d.returns}`, (d) => `on the scoresheet with ${d.returns}`,
    (d) => `ended up with ${d.returns}`, (d) => `delivered ${d.returns}`, (d) => `came away with ${d.returns}`, (d) => `helped out with ${d.returns}`,
  ],
  assisted: [
    (d) => `set up ${d.goals}`, (d) => `provided ${d.assists}`, (d) => `got ${d.assists}`, (d) => `credited with ${d.assists}`,
    (d) => `laid on ${d.goals}`, (d) => `supplied ${d.assists}`, (d) => `teed up ${d.goals}`, (d) => `chipped in with ${d.assists}`,
    (d) => `put ${d.goals} on a plate`, (d) => `added ${d.assists}`, (d) => `picked up ${d.assists}`, (d) => `came up with ${d.assists}`,
  ],
  wasteful: [
    (d) => `finished only ${d.goals} of ${d.shots} shots`, (d) => `finishing was off, ${d.goals} from ${d.shots} shots`,
    (d) => `${d.shots} shots brought ${d.goals}`, (d) => `needed to do more with ${d.shots} shots, scoring ${d.goals}`,
  ],

  // --- player lines: quiet forwards. Only used when the shot count is complete ---
  service: [
    (d) => `${d.own}, likely short of service with only ${d.team} as a team, so look at the build-up`,
    (d) => `likely starved of service, ${d.own} in a team total of ${d.total}, so the build-up is the issue`,
    (d) => `${d.own}, but it looks like the build-up didn't get the ball forward (${d.team} in all)`,
    (d) => `little to work with, it looks like: ${d.own}, and the build-up only led to ${d.team}`,
    (d) => `${d.own}, which looks like a build-up problem as the team had just ${d.total}`,
    (d) => `likely isolated, ${d.own} with the build-up producing just ${d.team}`,
    (d) => `${d.own} from a build-up that only led to ${d.team}, so likely little service`,
    (d) => `the build-up likely let the front line down, ${d.own} from a team total of ${d.total}`,
  ],
  elsewhere: [
    (d) => `${d.own}, with most of the team's ${d.total} going to others`, (d) => `the team's ${d.total} shots mostly fell to others (${d.own} here)`,
    (d) => `${d.own} on a day when others took most of the team's ${d.total}`, (d) => `others did most of the shooting, ${d.own} here out of ${d.total}`,
    (d) => `most of our ${d.total} shots came from elsewhere, ${d.own} here`, (d) => `${d.own}, with the shooting left to others (${d.total} team shots)`,
    (d) => `the shots went elsewhere, ${d.own} from a team total of ${d.total}`, (d) => `${d.own} while teammates took most of the ${d.total}`,
  ],

  // Added to service when team passing was weak.
  weakPassingBehind: [
    (d) => `, with team passing at ${d.rate}`, (d) => ` (team passing was only ${d.rate})`,
    (d) => `, and we completed just ${d.rate} of passes`, (d) => `, not helped by ${d.rate} team passing`,
  ],

  // --- player lines: passing, tackling, keeping, rating ---
  tidyPassing: [
    (d) => `tidy passing, ${d.of}`, (d) => `kept the ball well, ${d.of} passes`, (d) => `accurate on the ball, ${d.of} passes`, (d) => `reliable passing, ${d.of}`,
    (d) => `rarely gave it away, ${d.of} passes`, (d) => `clean passing, ${d.of}`, (d) => `neat in possession, ${d.of} passes`, (d) => `safe on the ball, ${d.of} passes`,
    (d) => `passed it well, ${d.of}`, (d) => `sharp passing, ${d.of}`, (d) => `looked after the ball, ${d.of} passes`, (d) => `secure passing, ${d.of}`,
  ],
  loosePassing: [
    (d) => `loose passing, ${d.of}`, (d) => `gave the ball away too often, ${d.of} passes`, (d) => `passing was off, ${d.of}`, (d) => `sloppy on the ball, ${d.of} passes`,
    (d) => `wasteful in possession, ${d.of} passes`, (d) => `too many stray passes, ${d.of}`, (d) => `struggled to keep the ball, ${d.of} passes`, (d) => `untidy passing, ${d.of}`,
    (d) => `passes went astray, ${d.of}`, (d) => `inaccurate passing, ${d.of}`, (d) => `lost the ball too much, ${d.of} passes`, (d) => `erratic passing, ${d.of}`,
  ],
  strongTackling: [
    (d) => `strong in the tackle, ${d.of}`, (d) => `won the ball back well, ${d.of} tackles`, (d) => `good defensive work, ${d.of} tackles`, (d) => `tackled well, ${d.of}`,
    (d) => `put in a shift defensively, ${d.of} tackles`, (d) => `timed the tackles well, ${d.of}`, (d) => `a strong ball-winner, ${d.of} tackles`, (d) => `won plenty of tackles, ${d.of}`,
  ],
  poorTackling: [
    (d) => `mistimed tackles, ${d.of}`, (d) => `kept missing in the tackle, ${d.of}`, (d) => `tackling was off, ${d.of}`, (d) => `couldn't win the ball back, ${d.of} tackles`,
  ],
  // Added to good work when EA's rating is low.
  undersold: [
    (d) => `, better than EA's ${d.rating} suggests`, (d) => `, which EA's ${d.rating} undersells`,
    (d) => `, worth more than EA's ${d.rating}`, (d) => `, more than EA's ${d.rating} shows`,
  ],
  // Our grade is a long way from EA's rating. d.why is the numbers behind it.
  aboveEa: [
    (d) => `graded above EA for ${d.why}`, (d) => `our grade is higher than EA's: ${d.why}`,
    (d) => `gets more from us than from EA for ${d.why}`, (d) => `better here than with EA, thanks to ${d.why}`,
  ],
  belowEa: [
    (d) => `graded below EA for ${d.why}`, (d) => `our grade is lower than EA's: ${d.why}`,
    (d) => `gets less from us than from EA for ${d.why}`, (d) => `lower here than with EA, down to ${d.why}`,
  ],
  quietService: [
    (d) => `quiet service, only ${d.shots}`, (d) => `little service, with only ${d.shots}`,
    (d) => `only ${d.shots}, so not marked down for a quiet game`, (d) => `not blamed for a quiet game with only ${d.shots}`,
  ],
  aboveUsual: [
    (d) => `well above the usual ${d.usual} at ${d.pos}`, (d) => `a big step up from the usual ${d.usual} at ${d.pos}`,
    (d) => `far better than the usual ${d.usual} at ${d.pos}`, (d) => `beat the usual ${d.usual} at ${d.pos} by a distance`,
  ],
  belowUsual: [
    (d) => `below the usual ${d.usual} at ${d.pos}`, (d) => `down on the usual ${d.usual} at ${d.pos}`,
    (d) => `short of the usual ${d.usual} at ${d.pos}`, (d) => `off the usual ${d.usual} at ${d.pos}`,
  ],
  cleanSheet: [
    (d) => `clean sheet with ${d.saves}`, (d) => `kept them out, ${d.saves}`, (d) => `nothing got past, ${d.saves}`, (d) => `shut them out with ${d.saves}`,
  ],
  busyKeeper: [
    (d) => `kept busy with ${d.saves}`, (d) => `kept us in it with ${d.saves}`, (d) => `did plenty in goal, ${d.saves}`, (d) => `worked hard in goal, ${d.saves}`,
  ],
  defenderPressure: [
    (d) => `under pressure at the back against ${d.shots}`, (d) => `had a lot to defend, ${d.shots}`,
    (d) => `part of a defense that faced ${d.shots}`, (d) => `kept busy at the back by ${d.shots}`,
  ],

  // --- player lines: no verdict, or nothing stands out ---
  sentOff: [
    () => 'sent off, which hurt the team', () => 'the red card hurt the team', () => 'a red card that cost the team', () => 'left the team a player down with a red card',
  ],
  leftEarly: [
    (d) => `left early (${d.share} of the match${d.wiped}), so no verdict`, (d) => `only there for ${d.share} of the match${d.wiped}, so not judged`,
    (d) => `gone after ${d.share} of the match${d.wiped}, too little to judge`, (d) => `played ${d.share} of the match before leaving${d.wiped}, so no read`,
  ],
  motm: [
    () => 'man of the match', () => 'took the MOTM award', () => 'named man of the match', () => 'our MOTM',
  ],
  highlyRated: [
    () => 'rated highly without a goal or assist', () => 'a strong rating without a goal or assist',
    () => 'high marks from EA despite no goal or assist', () => 'did well by rating, even with no goal or assist',
  ],
  quiet: [
    () => 'a quiet game', () => 'nothing stands out in the numbers', () => 'little to report', () => 'no standout numbers',
    () => 'an uneventful game', () => 'not much either way', () => 'kept a low profile', () => 'a game without headlines',
  ],
};

// Hands out wordings report by report. Each report may use at most a quarter of
// a list, so the three reports before it can never have used the whole list.
// Everything is in order and nothing is random, so replaying the same matches
// always gives the same text.
export function createPhrasebook(phrases = PHRASES) {
  const previous = []; // Map of key -> Set of indexes, one per earlier report
  const next = new Map(); // key -> index to try first
  let current = new Map();

  function choose(key) {
    const total = phrases[key].length;
    const mine = current.get(key) ?? new Set();
    current.set(key, mine);
    const limit = Math.max(1, Math.floor(total / (REPORT_MEMORY + 1)));
    if (mine.size >= limit) {
      // This report's share is used up, so it repeats its own, oldest first.
      const again = mine.values().next().value;
      mine.delete(again);
      mine.add(again);
      return again;
    }
    const taken = (i) => mine.has(i) || previous.some((report) => report.get(key)?.has(i));
    let index = next.get(key) ?? 0;
    while (taken(index)) index = (index + 1) % total;
    mine.add(index);
    next.set(key, (index + 1) % total);
    return index;
  }

  return {
    say: (key, data = {}) => phrases[key][choose(key)](data),
    // Which wordings this report has used so far, as "key:index".
    used: () => [...current].flatMap(([key, set]) => [...set].map((i) => `${key}:${i}`)),
    endReport() {
      previous.push(current);
      if (previous.length > REPORT_MEMORY) previous.shift();
      current = new Map();
    },
  };
}
