// Wordings for the session reviews. The rules that decide which list applies are
// in review.js; nothing here may add a claim of its own. Every list needs at
// least 4 wordings, so none is reused within 3 sessions (see createPhrasebook).
export const REVIEW_PHRASES = {
  // --- the record. d.record e.g. "8 wins and 1 loss from 9 matches" ---
  dominant: [
    (d) => `A session to enjoy: ${d.record}`, (d) => `Results went our way nearly every time: ${d.record}`,
    (d) => `This was one of the good ones, with ${d.record}`, (d) => `Not much went wrong here: ${d.record}`,
  ],
  good: [
    (d) => `A good session overall: ${d.record}`, (d) => `We came out ahead, with ${d.record}`,
    (d) => `More good than bad: ${d.record}`, (d) => `We finished on the right side of it: ${d.record}`,
  ],
  even: [
    (d) => `An even session: ${d.record}`, (d) => `It balanced out, with ${d.record}`,
    (d) => `Nothing in it either way: ${d.record}`, (d) => `We broke even: ${d.record}`,
  ],
  poor: [
    (d) => `Not our best session: ${d.record}`, (d) => `We came up short overall, with ${d.record}`,
    (d) => `More losses than wins this time: ${d.record}`, (d) => `This one went against us: ${d.record}`,
  ],
  tough: [
    (d) => `A tough session: ${d.record}`, (d) => `Results were hard to come by: ${d.record}`,
    (d) => `This was a difficult one, with ${d.record}`, (d) => `Wins were scarce: ${d.record}`,
  ],
  single: [
    (d) => `Just the one match: ${d.result}`, (d) => `A short session, one match: ${d.result}`,
    (d) => `Only one match this time: ${d.result}`, (d) => `One and done: ${d.result}`,
  ],
  allForfeits: [
    (d) => `Nothing to judge here: ${d.record}, all by forfeit`, (d) => `Forfeits only this time, ${d.record}`,
    (d) => `No match went the distance: ${d.record}, all forfeits`, (d) => `Every match ended in a forfeit: ${d.record}`,
  ],

  // --- start and finish. d.did "won", d.a "a win", d.many "wins", d.k "three" ---
  startOne: [(d) => `${d.did} the opener`, (d) => `started with ${d.a}`, (d) => `${d.did} the first match`, (d) => `opened with ${d.a}`],
  startRun: [
    (d) => `${d.did} the first ${d.k}`, (d) => `opened with ${d.k} straight ${d.many}`,
    (d) => `started with ${d.k} ${d.many} in a row`, (d) => `${d.did} our first ${d.k}`,
  ],
  finishOne: [(d) => `finished with ${d.a}`, (d) => `${d.did} the last one`, (d) => `closed with ${d.a}`, (d) => `ended on ${d.a}`],
  finishRun: [
    (d) => `${d.did} the last ${d.k}`, (d) => `finished with ${d.k} straight ${d.many}`,
    (d) => `closed with ${d.k} ${d.many} in a row`, (d) => `${d.did} the final ${d.k}`,
  ],
  // The first and last results are the same.
  bothEnds: [
    (d) => `started and finished with ${d.a}`, (d) => `opened and closed with ${d.a}`,
    (d) => `${d.did} the first and the last`, (d) => `began and ended with ${d.a}`,
  ],
  streakBetween: [
    (d) => `with ${d.k} straight ${d.many} in between`, (d) => `with a run of ${d.k} ${d.many} along the way`,
    (d) => `and had ${d.k} ${d.many} in a row in the middle`, (d) => `with a streak of ${d.k} ${d.many} in there too`,
  ],
  unbeatenRun: [
    (d) => `with a run of ${d.k} unbeaten`, (d) => `going ${d.k} matches without a loss at one point`,
    (d) => `with ${d.k} in a row without losing`, (d) => `and put together ${d.k} unbeaten in a row`,
  ],

  // --- best and worst result. d.best "5–0 over X", d.worst "0–3 against X" ---
  bestAndWorst: [
    (d) => `The best result was ${d.best}, the worst ${d.worst}`, (d) => `The high point was ${d.best} and the low point ${d.worst}`,
    (d) => `Our best was ${d.best}; the heaviest loss was ${d.worst}`, (d) => `It ranged from ${d.best} at best to ${d.worst} at worst`,
  ],
  bestAndOnlyLoss: [
    (d) => `The best result was ${d.best}, and the only loss was ${d.worst}`, (d) => `The high point was ${d.best}; only the ${d.worst} got away`,
    (d) => `The pick of the wins was ${d.best}, with the one loss ${d.worst}`, (d) => `Our best was ${d.best}, and we lost just once, ${d.worst}`,
  ],
  narrowWins: [
    (d) => `${d.Wins} were by a single goal, and the worst result was ${d.worst}`, (d) => `${d.Wins} came by one goal; the low point was ${d.worst}`,
    (d) => `We won by one goal each time, and our worst was ${d.worst}`, (d) => `The wins were all one-goal games, while the heaviest loss was ${d.worst}`,
  ],
  bestOnly: [
    (d) => `The best result was ${d.best}`, (d) => `The high point was ${d.best}`,
    (d) => `The pick of the results was ${d.best}`, (d) => `Our best was ${d.best}`,
  ],
  worstOnly: [
    (d) => `The low point was ${d.worst}`, (d) => `The worst result was ${d.worst}`,
    (d) => `The hardest one to take was ${d.worst}`, (d) => `The heaviest loss was ${d.worst}`,
  ],

  // --- one team pattern ---
  lowShotsInLosses: [
    (d) => `We averaged ${d.lost} recorded shots in the losses and ${d.won} in the wins, so getting shots away was likely the difference`,
    (d) => `The losses came with fewer shots: ${d.lost} recorded per match, against ${d.won} in the wins`,
    (d) => `Shots dropped off in the losses, ${d.lost} recorded per match compared with ${d.won} in the wins`,
    (d) => `We shot less when we lost: ${d.lost} recorded per match, ${d.won} when we won`,
  ],
  redCards: [
    (d) => `Discipline stands out: ${d.cards} red cards across ${d.matches} matches (${d.who}), and we won ${d.won} of those`,
    (d) => `We picked up ${d.cards} red cards in ${d.matches} matches and won ${d.won} of them (${d.who})`,
    (d) => `Red cards kept coming up, ${d.cards} in ${d.matches} matches (${d.who}), of which we won ${d.won}`,
    (d) => `There were ${d.cards} red cards over ${d.matches} matches (${d.who}), with ${d.won} of those won`,
  ],
  redCardLoss: [
    (d) => `${d.Red} in the ${d.loss} likely hurt us there`, (d) => `We had ${d.who} sent off in the ${d.loss}, which likely made it harder`,
    (d) => `${d.Red} likely played a part in the ${d.loss}`, (d) => `The ${d.loss} included ${d.red}, which likely didn't help`,
  ],

  // --- the standout player, added to the record. d.g and d.a are goals and assists ---
  starGoalsAssists: [
    (d) => `with ${d.who} scoring ${d.g} and setting up ${d.a}`, (d) => `led by ${d.who} with ${d.g} goals and ${d.a} assists`,
    (d) => `and ${d.who} stood out with ${d.g} goals and ${d.a} assists`, (d) => `with ${d.who} the standout, scoring ${d.g} and setting up ${d.a}`,
  ],
  starGoals: [
    (d) => `with ${d.who} scoring ${d.g}`, (d) => `led by ${d.who} with ${d.g} goals`,
    (d) => `and ${d.who} stood out with ${d.g} goals`, (d) => `with ${d.who} the standout, scoring ${d.g}`,
  ],
  starAssists: [
    (d) => `with ${d.who} setting up ${d.a}`, (d) => `led by ${d.who} with ${d.a} assists`,
    (d) => `and ${d.who} stood out with ${d.a} assists`, (d) => `with ${d.who} the standout, setting up ${d.a}`,
  ],
  starRating: [
    (d) => `with ${d.who} well clear of the rest on average rating, ${d.avg}`, (d) => `and ${d.who} stood out with an average rating of ${d.avg}`,
    (d) => `led by ${d.who}, who averaged ${d.avg}`, (d) => `with ${d.who} the standout, averaging ${d.avg}`,
  ],

  // --- a club we played more than once. d.k and d.n are words, e.g. "twice" and "three" ---
  metAllWon: [(d) => `beat ${d.opp} ${d.all}`, (d) => `won ${d.all} against ${d.opp}`, (d) => `got past ${d.opp} ${d.all}`, (d) => `saw off ${d.opp} ${d.all}`],
  metAllLost: [(d) => `lost to ${d.opp} ${d.all}`, (d) => `fell to ${d.opp} ${d.all}`, (d) => `were beaten by ${d.opp} ${d.all}`, (d) => `lost ${d.all} against ${d.opp}`],
  metAllDrawn: [(d) => `drew with ${d.opp} ${d.all}`, (d) => `drew ${d.all} against ${d.opp}`, (d) => `finished level with ${d.opp} ${d.all}`, (d) => `were level with ${d.opp} ${d.all}`],
  metSplit: [(d) => `split two matches with ${d.opp}`, (d) => `beat ${d.opp} once and lost to them once`, (d) => `won one and lost one against ${d.opp}`, (d) => `shared two matches with ${d.opp}, one win each`],
  metSomeWon: [
    (d) => `beat ${d.opp} ${d.times} in ${d.n} tries`, (d) => `won ${d.k} of ${d.n} against ${d.opp}`,
    (d) => `beat ${d.opp} in ${d.k} of ${d.n} matches`, (d) => `got ${d.k} ${d.wins} from ${d.n} against ${d.opp}`,
  ],
  metNoneWon: [
    (d) => `couldn't beat ${d.opp} in ${d.n} tries`, (d) => `went without a win in ${d.n} against ${d.opp}`,
    (d) => `didn't beat ${d.opp} in ${d.n} matches`, (d) => `had no win from ${d.n} against ${d.opp}`,
  ],

  // --- player lines. d.g and d.a are numbers, or "one" ---
  goalsAndAssists: [
    (d) => `scored ${d.g} and set up ${d.a}`, (d) => `${d.goals} and ${d.assists}`, (d) => `got ${d.goals} and ${d.assists}`, (d) => `scored ${d.g}, with ${d.assists}`,
    (d) => `netted ${d.g} and set up ${d.a}`, (d) => `had ${d.goals} and ${d.assists}`, (d) => `scored ${d.g} and assisted ${d.a}`, (d) => `finished with ${d.goals} and ${d.assists}`,
    (d) => `set up ${d.a} and scored ${d.g}`, (d) => `${d.goals}, plus ${d.assists}`, (d) => `netted ${d.g} and assisted ${d.a}`, (d) => `got ${d.assists} to go with ${d.goals}`,
  ],
  goalsOnly: [
    (d) => `scored ${d.g}`, (d) => d.goals, (d) => `got ${d.goals}`, (d) => `netted ${d.g}`,
    (d) => `had ${d.goals}`, (d) => `finished with ${d.goals}`, (d) => `${d.goals}, no assists`, (d) => `scored ${d.g}, no assists`,
  ],
  assistsOnly: [
    (d) => `set up ${d.a}`, (d) => d.assists, (d) => `got ${d.assists}`, (d) => `assisted ${d.a}`,
    (d) => `had ${d.assists}`, (d) => `finished with ${d.assists}`, (d) => `${d.assists}, no goals`, (d) => `set up ${d.a}, no goals`,
  ],
  improved: [
    (d) => `got better as it went on, ${d.from} early to ${d.to} late`, (d) => `grew into it, from ${d.from} to ${d.to}`,
    (d) => `stronger in the later matches, ${d.to} after ${d.from}`, (d) => `picked up as the matches went by, ${d.from} to ${d.to}`,
    (d) => `improved from ${d.from} early on to ${d.to} late`, (d) => `warmed up along the way, ${d.from} to ${d.to}`,
    (d) => `the later matches were better, ${d.to} after ${d.from}`, (d) => `built up from ${d.from} to ${d.to}`,
  ],
  faded: [
    (d) => `dipped as it went on, ${d.from} early to ${d.to} late`, (d) => `stronger early, ${d.from}, than late, ${d.to}`,
    (d) => `tailed off a little, from ${d.from} to ${d.to}`, (d) => `the earlier matches were better, ${d.from} before ${d.to}`,
    (d) => `started at ${d.from} and slipped to ${d.to}`, (d) => `ratings came down along the way, ${d.from} to ${d.to}`,
    (d) => `best work came early, ${d.from} then ${d.to}`, (d) => `eased off from ${d.from} to ${d.to}`,
  ],
  aboveUsual: [
    () => 'better than usual', () => 'a step up on the usual', () => 'above the usual level', () => 'beat the usual mark',
    () => 'up on a normal session', () => 'a better session than most', () => 'rated higher than usual', () => 'ahead of the usual standard',
    () => 'did better than normal', () => 'over the usual average', () => 'an improvement on the usual', () => 'topped the usual average',
    () => 'higher marks than normal', () => 'outdid the usual', () => 'on the good side of the usual', () => 'a notch above normal',
  ],
  belowUsual: [
    () => 'below the usual level', () => 'a little down on the usual', () => 'short of the usual mark', () => 'not quite at the usual level',
    () => 'rated lower than usual', () => 'under the usual standard', () => 'not up to the usual level', () => 'down on a normal session',
    () => 'a notch below normal', () => 'under the usual average', () => 'lower marks than normal', () => 'a bit less than the usual',
    () => 'behind the usual pace', () => 'on the low side of the usual', () => 'did not match the usual', () => 'a little under par',
  ],
  nothing: [
    () => 'no goals or assists', () => "didn't score or assist", () => 'no goals and no assists', () => 'without a goal or assist',
    () => 'no goals or assists this time', () => 'not on the scoresheet, and no assists', () => 'finished without a goal or assist', () => 'neither scored nor assisted',
  ],
  notJudged: [
    () => 'no full match, so no verdict', () => 'no full match to judge', () => 'not judged without a full match', () => 'too little to judge, with no full match',
  ],
};
