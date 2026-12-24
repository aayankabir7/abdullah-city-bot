import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GatewayIntentBits, MessageFlags } from 'discord.js';
import { openDb } from '../src/db.js';
import { parseMatch } from '../src/parse.js';
import { getMatch, matchesForReview } from '../src/queries.js';
import { buildMatchReport } from '../src/report.js';
import { buildReview, reviewContext, analyseMatch } from '../src/review.js';
import { postNewMatches, afterCheck } from '../src/notify.js';
import { handleInteraction, COMMANDS } from '../src/commands.js';
import { createClient, readDiscordConfig } from '../src/client.js';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/leagueMatch.json', import.meta.url)));
const CLUB = '1997197';
const FORFEIT_LOSS = '276532102610167'; // MCriters won by DNF; itzUzy + Sick_Meerkat DNP
const FORFEIT_WIN = '276026861580201'; // C0PIUM FC quit
const NORMAL_WIN = '276140761000175'; // 8–3 vs El Nadaplete CF
const quiet = { log: () => {} };

function loadDb(path = ':memory:', raws = fixture) {
  const store = openDb(path);
  for (const raw of raws) store.saveMatch(parseMatch(raw, 'leagueMatch'));
  return store;
}

const report = (store, id) => buildMatchReport(getMatch(store.db, id, CLUB), CLUB);
const DRAW = '275928965320465'; // 1–1 vs Calm Down
const embedText = (payload) => JSON.stringify(payload);
const field = (payload, prefix) => payload.embeds[0].fields.find((f) => f.name.includes(prefix));

function fakeChannel({ failOn = new Set() } = {}) {
  const sent = [];
  return {
    sent,
    async send(payload) {
      const id = payload.embeds[0].footer.text.split(' · ')[1];
      if (failOn.has(id)) throw new Error('Discord is down');
      sent.push(id);
    },
  };
}

function fakeInteraction({ command, options = {}, autocomplete = false, focused = '' }) {
  const replies = [];
  return {
    replies,
    commandName: command,
    isAutocomplete: () => autocomplete,
    isChatInputCommand: () => !autocomplete,
    options: { getString: (key) => options[key], getFocused: () => focused },
    deferred: false,
    reply: async (payload) => replies.push(payload),
    respond: async (choices) => replies.push(choices),
    async deferReply() { this.deferred = true; },
    editReply: async (payload) => replies.push(payload),
  };
}

// --- match report ---

test('forfeit loss says so and leaves out players who did not play', () => {
  const store = loadDb();
  const payload = report(store, FORFEIT_LOSS);
  const embed = payload.embeds[0];
  assert.equal(embed.title, '❌ Loss 0–4 vs MCriters (forfeit)');
  assert.match(embed.description, /Forfeit:.*Abdullah City didn't finish the match, so MCriters take the win/);
  const text = embedText(payload);
  assert.doesNotMatch(text, /itzUzy|Sick\\\\_Meerkat|Sick_Meerkat/);
  assert.doesNotMatch(text, /Opponent\d+/, 'opposing players never appear');
  store.close();
});

test('forfeit win credits our club', () => {
  const store = loadDb();
  const embed = report(store, FORFEIT_WIN).embeds[0];
  assert.match(embed.title, /^✅ Win 5–2 vs C0PIUM FC \(forfeit\)$/);
  assert.match(embed.description, /C0PIUM FC didn't finish the match, so the win goes to Abdullah City/);
  store.close();
});

test('normal match lists ratings, goals, assists and MOTM from the real stats', () => {
  const store = loadDb();
  const payload = report(store, NORMAL_WIN);
  const embed = payload.embeds[0];
  assert.equal(embed.title, '✅ Win 8–3 vs El Nadaplete CF');
  assert.equal(embed.description, undefined);
  assert.equal(payload.content, undefined, 'no red card alert');

  const ours = Object.values(fixture.find((m) => m.matchId === NORMAL_WIN).players[CLUB]);
  assert.equal(field(payload, 'Ratings').value.split('\n').length, ours.filter((p) => p.secondsPlayed !== '0').length);
  for (const p of ours) {
    if (Number(p.goals) > 0) assert.ok(field(payload, 'Goals').value.includes(p.playername.replace(/_/g, '\\_')));
    if (Number(p.assists) > 0) assert.ok(field(payload, 'Assists').value.includes(p.playername.replace(/_/g, '\\_')));
  }
  const motm = ours.find((p) => p.mom === '1');
  assert.ok(field(payload, 'MOTM').value.startsWith(motm.playername.replace(/_/g, '\\_')));
  store.close();
});

test('gamertags are escaped so Discord markdown does not mangle them', () => {
  const store = loadDb();
  const match = fixture.find((m) => Object.values(m.players[CLUB]).some((p) => p.playername === 'Sick_Meerkat' && p.secondsPlayed !== '0'));
  assert.ok(field(report(store, match.matchId), 'Ratings').value.includes('Sick\\_Meerkat'));
  store.close();
});

test('one of our players getting a red card triggers the big alert', () => {
  // The fixture has no red card for our club, so give one to a player who played.
  const raw = structuredClone(fixture.find((m) => m.matchId === NORMAL_WIN));
  const [, victim] = Object.entries(raw.players[CLUB]).find(([, p]) => p.secondsPlayed !== '0');
  victim.redcards = '1';
  const store = loadDb(':memory:', [raw]);
  const payload = report(store, NORMAL_WIN);
  const name = victim.playername.replace(/_/g, '\\_');
  assert.match(payload.content, /RED CARD ALERT/);
  assert.ok(payload.content.includes(`**${name}** was sent off against El Nadaplete CF`));
  assert.ok(field(payload, 'Sent off').value.includes(`${name} (Abdullah City)`));
  store.close();
});

test('an opposing red card gets a smaller line naming their club', () => {
  const store = loadDb();
  const row = store.db.prepare(
    'SELECT p.match_id, c.name FROM player_stats p JOIN match_clubs c USING (match_id, club_id) WHERE p.club_id != ? AND p.red_cards > 0').get(CLUB);
  const payload = report(store, row.match_id);
  assert.equal(payload.content, `🟥 ${row.name} had a player sent off.`);
  assert.doesNotMatch(payload.content, /RED CARD ALERT/);
  assert.equal(field(payload, 'Sent off').value, `1 player (${row.name})`);
  assert.doesNotMatch(embedText(payload), /Opponent\d+/, 'opposing players are never named');
  store.close();
});

// --- match review ---

const sentences = (text) => text.split(/(?<=\.)\s+/);

test('every real non-forfeit match gets a 2–3 sentence review that skips players who did not play', () => {
  const store = loadDb();
  const forfeits = new Set(store.db.prepare('SELECT match_id FROM matches WHERE forfeit = 1').all().map((r) => r.match_id));
  for (const raw of fixture.filter((m) => !forfeits.has(m.matchId))) {
    const review = field(report(store, raw.matchId), 'Review').value;
    const count = sentences(review).length;
    assert.ok(count >= 2 && count <= 3, `${raw.matchId}: ${count} sentences: ${review}`);
    const dnp = Object.values(raw.players[CLUB]).filter((p) => p.secondsPlayed === '0');
    for (const p of dnp) assert.ok(!review.includes(p.playername.replace(/_/g, '\\_')), `${raw.matchId}: ${review}`);
    assert.doesNotMatch(review, /Opponent\d+/);
  }
  store.close();
});

test('review of the 8–3 win names the MOTM and the real numbers', () => {
  const store = loadDb();
  const [overall, standout] = sentences(field(report(store, NORMAL_WIN), 'Review').value);
  assert.equal(overall, 'Abdullah City won comfortably, beating El Nadaplete CF 8–3.');
  assert.match(standout, /^itzUzy stood out with 2 goals, 3 assists and a 10\.0 rating/);
  assert.match(standout, /2punchz added 4 goals and 2 assists\.$/);
  store.close();
});

test('forfeits keep the forfeit line and have no review', () => {
  const store = loadDb();
  for (const id of [FORFEIT_LOSS, FORFEIT_WIN]) {
    const payload = report(store, id);
    assert.match(payload.embeds[0].description, /^🏳️ \*\*Forfeit:\*\*/);
    assert.equal(field(payload, 'Review'), undefined);
  }
  store.close();
});

test('Goals and Assists are hidden when there are none, and assists use 👟', () => {
  const store = loadDb();
  const forfeitLoss = report(store, FORFEIT_LOSS); // 0–4, nobody scored or assisted
  assert.equal(field(forfeitLoss, 'Goals'), undefined);
  assert.equal(field(forfeitLoss, 'Assists'), undefined);
  assert.ok(field(forfeitLoss, 'Ratings'));

  const win = report(store, NORMAL_WIN);
  assert.equal(field(win, 'Assists').name, '👟 Assists');
  assert.doesNotMatch(embedText(win), /🅰/);
  store.close();
});

// Synthetic one-match setup for position and average rules.
const player = (overrides) => ({
  match_id: 'm', club_id: CLUB, player_id: '1', player_name: 'Tester', pos: 'midfielder', did_not_play: 0,
  rating: 7, seconds_played: 2700, goals: 0, assists: 0, shots: 1, passes_made: 20, pass_attempts: 22,
  tackles_made: 3, tackle_attempts: 4, saves: 0, red_cards: 0, mom: 0, ...overrides,
});
const clubsFor = (gf, ga) => [
  { club_id: CLUB, name: 'Abdullah City', goals: gf, goals_against: ga, wins: gf > ga ? 1 : 0, losses: gf < ga ? 1 : 0, ties: gf === ga ? 1 : 0, winner_by_dnf: 0 },
  { club_id: '2', name: 'Rivals FC', goals: ga, goals_against: gf, wins: 0, losses: 0, ties: 0, winner_by_dnf: 0 },
];
const review = (players, history = new Map(), previousFlag = null) =>
  buildReview({ clubs: clubsFor(2, 1), players }, CLUB, { history, previousFlag });
// A player's usual from earlier matches.
const usual = (id, { apps = 5, avgRating = 7, avgShots = 2, passPct = 80, tacklePct = 50 } = {}) =>
  [id, { apps, avgRating, avgShots, passPct, tacklePct }];
const star = player({ player_id: 'S', player_name: 'Star', mom: 1, rating: 8.5, passes_made: 16, pass_attempts: 20 });

test('defenders are not faulted for 0 shots, forwards are', () => {
  const defender = player({ player_id: '1', player_name: 'Def', pos: 'defender', shots: 0, rating: 7.5, mom: 1 });
  assert.equal(sentences(review([defender])).length, 2, 'no improvement sentence for a defender with 0 shots');

  const forward = player({ player_id: '2', player_name: 'Fwd', pos: 'forward', shots: 0, rating: 6.5 });
  assert.match(review([defender, forward], new Map([usual('2', { avgShots: 2.4 })])),
    /Fwd didn't get a shot away from up front, against their usual 2\.4 a match/);
});

test('a forward\'s 0 shots is flagged only if they usually average 1.5+ over 3+ matches', () => {
  const fwd = player({ player_id: 'F', player_name: 'Fwd', pos: 'forward', shots: 0, rating: 6.5 });
  const flagged = (h) => sentences(review([star, fwd], new Map([usual('F', h)]))).length === 3;
  assert.equal(flagged({ avgShots: 1.4 }), false, 'usually shoots little');
  assert.equal(flagged({ avgShots: 1.5 }), true);
  assert.equal(flagged({ avgShots: 3, apps: 2 }), false, 'not enough earlier matches');
  assert.equal(sentences(review([star, fwd])).length, 2, 'no history at all');
});

test('players praised in sentence 2 are never flagged', () => {
  // Second is mentioned for 4 goals, so their passing drop is skipped and Other's is used.
  const second = player({ player_id: 'B', player_name: 'Second', goals: 4, passes_made: 8, pass_attempts: 20 });
  const other = player({ player_id: 'O', player_name: 'Other', passes_made: 12, pass_attempts: 20 });
  const history = new Map([usual('B', { passPct: 90 }), usual('O', { passPct: 85 })]);
  const text = review([star, second, other], history);
  assert.match(text, /Second added 4 goals/);
  assert.match(text, /Other completed 12 of 20 passes/);
  assert.doesNotMatch(text, /Second completed/);
});

test('forwards are not faulted for tackling, midfielders are', () => {
  const fwd = player({ player_id: 'F', player_name: 'Fwd', pos: 'forward', shots: 2, tackles_made: 0, tackle_attempts: 6 });
  assert.equal(sentences(review([star, fwd], new Map([usual('F', { tacklePct: 60 })]))).length, 2);

  const mid = player({ player_id: 'M', player_name: 'Mid', tackles_made: 1, tackle_attempts: 6 });
  assert.match(review([star, mid], new Map([usual('M', { tacklePct: 50 })])),
    /Mid won 1 of 6 tackles \(17%\), well below their usual 50%, so tackle timing is the clearest thing to work on\./);
});

test('passing and tackling are judged against the player\'s own usual, not a fixed cutoff', () => {
  // 45% passing is poor in absolute terms, but only 10 points under this player's usual.
  const lowButNormal = player({ player_id: 'P', player_name: 'Passer', passes_made: 9, pass_attempts: 20 });
  assert.equal(sentences(review([star, lowButNormal], new Map([usual('P', { passPct: 55 })]))).length, 2);

  // 75% passing is decent, but exactly 15 points under a usual 90%.
  const dipped = player({ player_id: 'P', player_name: 'Passer', passes_made: 15, pass_attempts: 20 });
  assert.match(review([star, dipped], new Map([usual('P', { passPct: 90 })])),
    /Passer completed 15 of 20 passes \(75%\), well below their usual 90%, so keeping the ball/);

  // 14 points under is not enough.
  const slight = player({ player_id: 'P', player_name: 'Passer', passes_made: 15, pass_attempts: 20 });
  assert.equal(sentences(review([star, slight], new Map([usual('P', { passPct: 89 })]))).length, 2);
});

test('comparisons need 3+ earlier played matches', () => {
  const p = player({ player_id: 'P', player_name: 'Passer', passes_made: 8, pass_attempts: 20 });
  assert.equal(sentences(review([star, p], new Map([usual('P', { apps: 2, passPct: 90 })]))).length, 2);
  assert.equal(sentences(review([star, p], new Map([usual('P', { apps: 3, passPct: 90 })]))).length, 3);
});

test('the standout player is never flagged', () => {
  const flawedStar = { ...star, red_cards: 1, passes_made: 5, pass_attempts: 20 };
  const text = review([flawedStar, player({ player_id: 'X', player_name: 'Quiet' })], new Map([usual('S', { passPct: 90 })]));
  assert.equal(sentences(text).length, 2, text);
});

test('the same player is not flagged two matches in a row, for any issue', () => {
  const p = player({ player_id: 'P', player_name: 'Passer', passes_made: 8, pass_attempts: 20, tackles_made: 1, tackle_attempts: 6 });
  const q = player({ player_id: 'Q', player_name: 'Quinn', passes_made: 13, pass_attempts: 20 });
  const history = new Map([usual('P', { passPct: 90, tacklePct: 50 }), usual('Q', { passPct: 85 })]);
  assert.match(review([star, p, q], history), /Passer completed/, 'Passer has the biggest drop');
  // Passer was flagged last match (for passing), so neither their passing nor tackling is used.
  const next = review([star, p, q], history, { playerId: 'P', issue: 'passing' });
  assert.match(next, /Quinn completed 13 of 20 passes/);
  assert.doesNotMatch(next, /Passer/);
  // With nobody else to flag, sentence 3 is left out.
  assert.equal(sentences(review([star, p], history, { playerId: 'P', issue: 'tackling' })).length, 2);
});

test('player row order never changes a review', () => {
  // Two forwards with 0 shots tie; the lower-rated one is picked either way.
  const a = player({ player_id: 'A', player_name: 'Alpha', pos: 'forward', shots: 0, rating: 7.4 });
  const b = player({ player_id: 'B', player_name: 'Bravo', pos: 'forward', shots: 0, rating: 6.1 });
  const history = new Map([usual('A'), usual('B')]);
  assert.match(review([star, a, b], history), /Bravo didn't get a shot away/);
  assert.equal(review([b, star, a], history), review([star, a, b], history));
  assert.equal(review([a, b, star], history), review([star, a, b], history));
});

test('real reviews match what the replay recorded for the previous match', () => {
  const store = loadDb();
  const ordered = matchesForReview(store.db, CLUB);
  for (let i = 1; i < ordered.length; i++) {
    const prev = getMatch(store.db, ordered[i - 1].match.match_id, CLUB);
    const shown = analyseMatch(prev, CLUB, prev.context).flag;
    const current = getMatch(store.db, ordered[i].match.match_id, CLUB);
    assert.deepEqual(current.context.previousFlag, shown, `match ${i + 1}`);
    const flag = analyseMatch(current, CLUB, current.context).flag;
    if (flag && shown) assert.notEqual(flag.playerId, shown.playerId, `match ${i + 1} flags the same player again`);
  }
  store.close();
});

test('reviewContext uses only earlier matches and remembers the previous flag', () => {
  const match = (id, ts, passesMade) => ({
    match: { match_id: id, timestamp: ts, forfeit: 0 },
    clubs: clubsFor(2, 1),
    players: [
      { ...star, match_id: id },
      player({ match_id: id, player_id: 'P', player_name: 'Passer', passes_made: passesMade, pass_attempts: 20 }),
    ],
  });
  // Three normal games at 90%, then two bad ones in a row at 50%.
  const games = [match('a', 1, 18), match('b', 2, 18), match('c', 3, 18), match('d', 4, 10), match('e', 5, 10)];

  assert.equal(reviewContext(games, CLUB, 'a').history.size, 0, 'first match has no history');
  const d = reviewContext(games, CLUB, 'd');
  assert.equal(d.history.get('P').apps, 3);
  assert.equal(d.history.get('P').passPct, 90);
  assert.match(buildReview(games[3], CLUB, d), /Passer completed 10 of 20 passes/);

  const e = reviewContext(games, CLUB, 'e');
  assert.deepEqual(e.previousFlag, { playerId: 'P', issue: 'passing' });
  assert.equal(sentences(buildReview(games[4], CLUB, e)).length, 2, 'not repeated in match e');
});

test('"team-high" is only claimed when it is true', () => {
  const motm = player({ player_id: '1', player_name: 'Motm', mom: 1, rating: 8.0, passes_made: 16, pass_attempts: 20 });
  const higher = player({ player_id: '2', player_name: 'Higher', rating: 8.6, passes_made: 16, pass_attempts: 20 });
  assert.match(review([motm, higher]), /Motm took man of the match with a 8\.0 rating\./);
  assert.match(review([{ ...motm, rating: 9 }, higher]), /Motm stood out with a team-high 9\.0 rating\./);
});

test('the biggest drop wins when several players qualify', () => {
  const passer = player({ player_id: 'P', player_name: 'Passer', passes_made: 9, pass_attempts: 20 });
  const tackler = player({ player_id: 'T', player_name: 'Tackler', tackles_made: 1, tackle_attempts: 5 });
  const history = new Map([usual('P', { passPct: 80 }), usual('T', { tacklePct: 50 })]);
  // Passing dropped 35 points, tackling 30.
  assert.match(review([star, passer, tackler], history), /Passer completed 9 of 20 passes \(45%\), well below their usual 80%/);
});

test('red cards and forward shooting still use fixed rules', () => {
  const sentOff = player({ player_id: 'R', player_name: 'Red', red_cards: 1 });
  assert.match(review([star, sentOff]), /Red was sent off/);
  const wasteful = player({ player_id: 'W', player_name: 'Wasteful', pos: 'forward', shots: 5, goals: 0 });
  assert.match(review([star, wasteful]), /Wasteful had 5 shots without scoring/);
});

test('ratings are compared with a player\'s usual only when notable and with enough games', () => {
  const p = player({ player_id: '1', player_name: 'Star', mom: 1, rating: 9.1, goals: 2, passes_made: 16, pass_attempts: 20 });
  assert.match(review([p], new Map([usual('1', { avgRating: 7.9 })])), /Star stood out with 2 goals and a 9\.1 rating, well above their usual 7\.9\./);
  assert.doesNotMatch(review([p], new Map([usual('1', { avgRating: 8.5 })])), /usual/, 'gap under 1.0 is not notable');
  assert.doesNotMatch(review([p], new Map([usual('1', { avgRating: 6.0, apps: 2 })])), /usual/, 'too few games to compare');
});

test('no sentence 3 when nothing qualifies', () => {
  const solid = player({ player_id: '2', player_name: 'Solid', pos: 'forward', shots: 3, goals: 1 });
  assert.equal(sentences(review([star, solid])).length, 2);
});

// --- posting and restarts ---

test('first run marks existing matches as posted instead of flooding the channel', async () => {
  const store = loadDb();
  const channel = fakeChannel();
  assert.equal(await afterCheck(store, channel, { errors: [] }, quiet), 0);
  assert.equal(channel.sent.length, 0);
  assert.equal(store.unpostedMatchIds().length, 0);
  assert.ok(store.hasPostedBaseline());
  store.close();
});

test('first run waits for a clean check before setting the baseline', async () => {
  const store = loadDb(':memory:', []);
  await afterCheck(store, fakeChannel(), { errors: [new Error('EA down')] }, quiet);
  assert.equal(store.hasPostedBaseline(), false);
  store.close();
});

test('new matches post once, oldest first, and a restart never reposts', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'acb-'));
  const path = join(dir, 'test.db');
  try {
    const sorted = [...fixture].sort((a, b) => a.timestamp - b.timestamp);
    let store = loadDb(path, sorted.slice(0, 7));
    await afterCheck(store, fakeChannel(), { errors: [] }, quiet); // baseline

    for (const raw of sorted.slice(7)) store.saveMatch(parseMatch(raw, 'leagueMatch'));
    const channel = fakeChannel();
    await afterCheck(store, channel, { errors: [] }, quiet);
    assert.deepEqual(channel.sent, sorted.slice(7).map((m) => m.matchId));
    store.close();

    // Restart: fresh connection to the same file.
    store = openDb(path);
    const afterRestart = fakeChannel();
    await afterCheck(store, afterRestart, { errors: [] }, quiet);
    assert.deepEqual(afterRestart.sent, []);
    store.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a failed Discord send is retried on the next check', async () => {
  const store = loadDb();
  const failing = fakeChannel({ failOn: new Set([NORMAL_WIN]) });
  const before = store.unpostedMatchIds();
  await postNewMatches(store, failing, quiet);
  assert.ok(store.unpostedMatchIds().includes(NORMAL_WIN));
  assert.ok(!failing.sent.includes(NORMAL_WIN));

  const working = fakeChannel();
  await postNewMatches(store, working, quiet);
  assert.ok(working.sent.includes(NORMAL_WIN));
  assert.equal(failing.sent.length + working.sent.length, before.length, 'every match posted exactly once');
  store.close();
});

// --- slash commands ---

test('slash commands are lastmatch, form, leaderboard and season', () => {
  assert.deepEqual(COMMANDS.map((c) => c.name), ['lastmatch', 'form', 'leaderboard', 'season']);
});

test('/lastmatch posts the newest match report', async () => {
  const store = loadDb();
  const i = fakeInteraction({ command: 'lastmatch' });
  await handleInteraction(i, store.db);
  const newest = [...fixture].sort((a, b) => b.timestamp - a.timestamp)[0].matchId;
  assert.ok(i.replies[0].embeds[0].footer.text.endsWith(newest));
  store.close();
});

test('/form skips matches the player did not play and ignores case', async () => {
  const store = loadDb();
  const i = fakeInteraction({ command: 'form', options: { player: 'sick_meerkat' } });
  await handleInteraction(i, store.db);
  const embed = i.replies[0].embeds[0];
  assert.match(embed.title, /^Form: Sick\\_Meerkat \(last 5\)$/);

  const played = [...fixture].sort((a, b) => b.timestamp - a.timestamp)
    .map((m) => m.players[CLUB]?.[Object.keys(m.players[CLUB]).find((id) => m.players[CLUB][id].playername === 'Sick_Meerkat')])
    .filter((p) => p && p.secondsPlayed !== '0')
    .slice(0, 5);
  const expectedAvg = played.reduce((s, p) => s + Number(p.rating), 0) / played.length;
  assert.equal(embed.fields.find((f) => f.name === 'Avg rating').value, expectedAvg.toFixed(2));
  store.close();
});

test('/form with an unknown player replies privately', async () => {
  const store = loadDb();
  const i = fakeInteraction({ command: 'form', options: { player: 'Nobody' } });
  await handleInteraction(i, store.db);
  assert.equal(i.replies[0].flags, MessageFlags.Ephemeral);
  store.close();
});

test('/form autocomplete suggests only our players', async () => {
  const store = loadDb();
  const i = fakeInteraction({ autocomplete: true, focused: 's' });
  await handleInteraction(i, store.db);
  assert.deepEqual(i.replies[0].map((c) => c.value), ['Sick_Meerkat']);
  const all = fakeInteraction({ autocomplete: true, focused: '' });
  await handleInteraction(all, store.db);
  assert.ok(all.replies[0].every((c) => !c.value.startsWith('Opponent')));
  store.close();
});

test('/leaderboard ranks by average rating and leaves out DNP appearances', async () => {
  const store = loadDb();
  const i = fakeInteraction({ command: 'leaderboard' });
  await handleInteraction(i, store.db);
  const [ranked] = i.replies[0].embeds[0].description.split('\n\n');
  const lines = ranked.split('\n');
  const ratings = lines.map((l) => Number(l.match(/`([\d.]+)` avg/)[1]));
  assert.deepEqual(ratings, [...ratings].sort((a, b) => b - a));
  // Sick_Meerkat had 2 DNPs in the fixture, so 7 apps, not 9.
  assert.match(lines.find((l) => l.includes('Sick\\_Meerkat')), / 7 apps /);
  store.close();
});

test('/leaderboard puts players with fewer than 3 matches below the rest', async () => {
  const store = loadDb();
  const i = fakeInteraction({ command: 'leaderboard' });
  await handleInteraction(i, store.db);
  const [ranked, unranked] = i.replies[0].embeds[0].description.split('\n\n');
  // Avy73 averages 7.70 from 1 match, higher than Ahu15's 7.56 from 10.
  assert.ok(!ranked.includes('Avy73'));
  assert.ok(ranked.includes('Ahu15'));
  const [heading, ...rest] = unranked.split('\n');
  assert.equal(heading, '**Not enough games** (fewer than 3 matches)');
  assert.deepEqual(rest, ['· **Avy73** · `7.70` avg · 1 app · 0G 1A · 0 🏅']);
  store.close();
});

test('/leaderboard footer says how many matches it is based on and since when', async () => {
  const store = loadDb();
  const i = fakeInteraction({ command: 'leaderboard' });
  await handleInteraction(i, store.db);
  // Earliest fixture match was played 2026-12-24 06:32 UTC.
  assert.equal(i.replies[0].embeds[0].footer.text, 'Based on 10 matches saved since 24 Dec 2026');
  store.close();
});

test('/season defers, then replies with the cached season stats', async () => {
  const store = loadDb();
  const season = async () => ({ members: [{ name: 'itzUzy', position: 'forward', games: 146, goals: 90, assists: 60, avgRating: 8.1, motm: 30, redCards: 0, winRate: 60, passSuccess: 80, tackleSuccess: 30 }], fetchedAt: 0, stale: false });
  const i = fakeInteraction({ command: 'season' });
  await handleInteraction(i, store.db, { season });
  assert.ok(i.deferred, 'deferred so a slow EA response does not time out');
  assert.match(i.replies[0].embeds[0].description, /\*\*itzUzy\*\* · FWD · 146 games/);
  store.close();
});

test('/season says so when EA cannot be reached', async () => {
  const store = loadDb();
  const i = fakeInteraction({ command: 'season' });
  const quietError = console.error;
  console.error = () => {};
  try {
    await handleInteraction(i, store.db, { season: async () => { throw new Error('EA returned HTTP 503'); } });
  } finally {
    console.error = quietError;
  }
  assert.equal(i.replies[0].content, "Couldn't reach EA for season stats. Try again in a few minutes.");
  store.close();
});

// --- client and config ---

test('the client requests only the Guilds intent', async () => {
  const client = createClient();
  assert.equal(client.options.intents.bitfield, GatewayIntentBits.Guilds);
  await client.destroy();
});

test('missing .env values are named without printing any values', () => {
  assert.throws(
    () => readDiscordConfig({ DISCORD_TOKEN: 'secret-token-value', GUILD_ID: '' }),
    (err) => err.message === 'Missing GUILD_ID, CHANNEL_ID in .env' && !err.message.includes('secret'),
  );
  assert.deepEqual(readDiscordConfig({ DISCORD_TOKEN: ' t ', GUILD_ID: '1', CHANNEL_ID: '2' }), { token: 't', guildId: '1', channelId: '2' });
});
