import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GatewayIntentBits, MessageFlags } from 'discord.js';
import { openDb } from '../src/db.js';
import { parseMatch } from '../src/parse.js';
import { displayName } from '../src/players.js';
import { postNewMatches, afterCheck } from '../src/notify.js';
import { handleInteraction, COMMANDS } from '../src/commands.js';
import { createClient, readDiscordConfig } from '../src/client.js';
import {
  fixture, CLUB, FORFEIT_LOSS, FORFEIT_WIN, NORMAL_WIN, quiet, loadDb, report, embedText, field,
  fakeChannel, fakeInteraction,
} from './helpers.js';

// --- match report ---

test('forfeit loss gets one line plus who played', () => {
  const store = loadDb();
  const payload = report(store, FORFEIT_LOSS);
  const embed = payload.embeds[0];
  assert.equal(embed.title, '❌ Loss 0–4 vs MCriters (forfeit)');
  assert.match(embed.description, /^🏳️ .*(Abdullah City.*MCriters|MCriters.*Abdullah City)/);
  const text = embedText(payload);
  assert.match(embed.description, /\*Played: AK7, A\. Jr, Ahugaard\.\*$/);
  assert.doesNotMatch(text, /Big Randy|Tickletop/);
  assert.doesNotMatch(text, /Opponent\d+/, 'opposing players never appear');
  store.close();
});

test('forfeit win credits our club', () => {
  const store = loadDb();
  const embed = report(store, FORFEIT_WIN).embeds[0];
  assert.match(embed.title, /^✅ Win 5–2 vs C0PIUM FC \(forfeit\)$/);
  assert.equal(embed.description.split('\n\n').length, 2, 'one line, then who played');
  assert.deepEqual(embed.fields, []);
  store.close();
});

test('normal match has a line per player, goals, assists and MOTM from the real stats', () => {
  const store = loadDb();
  const payload = report(store, NORMAL_WIN);
  const embed = payload.embeds[0];
  assert.equal(embed.title, '✅ Win 8–3 vs El Nadaplete CF');
  assert.equal(payload.content, undefined, 'no red card alert');

  const ours = Object.values(fixture.find((m) => m.matchId === NORMAL_WIN).players[CLUB]);
  assert.equal(embed.description.split('\n').filter((l) => l.startsWith('`')).length, ours.filter((p) => p.secondsPlayed !== '0').length);
  for (const p of ours) {
    if (Number(p.goals) > 0) assert.ok(field(payload, 'Goals').value.includes(displayName(p.playername)));
    if (Number(p.assists) > 0) assert.ok(field(payload, 'Assists').value.includes(displayName(p.playername)));
  }
  const motm = ours.find((p) => p.mom === '1');
  assert.ok(field(payload, 'MOTM').value.startsWith(displayName(motm.playername)));
  store.close();
});

test('a player missing from the config is shown by escaped gamertag', () => {
  const raw = structuredClone(fixture.find((m) => m.matchId === NORMAL_WIN));
  Object.values(raw.players[CLUB])[0].playername = 'New_Guy_1';
  const store = loadDb(':memory:', [raw]);
  assert.ok(report(store, NORMAL_WIN).embeds[0].description.includes('**New\\_Guy\\_1**'));
  store.close();
});

test('one of our players getting a red card triggers the big alert', () => {
  // The fixture has no red card for our club, so give one to a player who played.
  const raw = structuredClone(fixture.find((m) => m.matchId === NORMAL_WIN));
  const [, victim] = Object.entries(raw.players[CLUB]).find(([, p]) => p.secondsPlayed !== '0');
  victim.redcards = '1';
  const store = loadDb(':memory:', [raw]);
  const payload = report(store, NORMAL_WIN);
  const name = displayName(victim.playername);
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

test('Goals and Assists are hidden when there are none, and assists use 👟', () => {
  const store = loadDb();
  const forfeitLoss = report(store, FORFEIT_LOSS); // 0–4, nobody scored or assisted
  assert.equal(field(forfeitLoss, 'Goals'), undefined);
  assert.equal(field(forfeitLoss, 'Assists'), undefined);

  const win = report(store, NORMAL_WIN);
  assert.equal(field(win, 'Assists').name, '👟 Assists');
  assert.doesNotMatch(embedText(win), /🅰/);
  store.close();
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

test('slash commands are registered', () => {
  assert.deepEqual(COMMANDS.map((c) => c.name), ['lastmatch', 'match', 'matches', 'form', 'leaderboard', 'season', 'update', 'tonight']);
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
  assert.match(embed.title, /^Form: Big Randy \(last 5\)$/);

  const played = [...fixture].sort((a, b) => b.timestamp - a.timestamp)
    .map((m) => m.players[CLUB]?.[Object.keys(m.players[CLUB]).find((id) => m.players[CLUB][id].playername === 'Sick_Meerkat')])
    .filter((p) => p && p.secondsPlayed !== '0')
    .slice(0, 5);
  const expectedAvg = played.reduce((s, p) => s + Number(p.rating), 0) / played.length;
  assert.equal(embed.fields.find((f) => f.name === 'Avg rating').value, expectedAvg.toFixed(2));
  store.close();
});

test('/form accepts a display name typed by hand', async () => {
  const store = loadDb();
  const i = fakeInteraction({ command: 'form', options: { player: 'big randy' } });
  await handleInteraction(i, store.db);
  assert.match(i.replies[0].embeds[0].title, /^Form: Big Randy/);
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
  assert.deepEqual(i.replies[0], [{ name: 'Big Randy (Sick_Meerkat)', value: 'Sick_Meerkat' }]);
  const byName = fakeInteraction({ autocomplete: true, focused: 'ak' });
  await handleInteraction(byName, store.db);
  assert.deepEqual(byName.replies[0], [{ name: 'AK7 (2punchz)', value: '2punchz' }]);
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
  assert.match(lines.find((l) => l.includes('Big Randy')), / 7 apps /);
  store.close();
});

test('/leaderboard puts players with fewer than 3 matches below the rest', async () => {
  const store = loadDb();
  const i = fakeInteraction({ command: 'leaderboard' });
  await handleInteraction(i, store.db);
  const [ranked, unranked] = i.replies[0].embeds[0].description.split('\n\n');
  // Avy73 averages 7.70 from 1 match, higher than Ahu15's 7.56 from 10.
  assert.ok(!ranked.includes('Narra'));
  assert.ok(ranked.includes('Ahugaard'));
  const [heading, ...rest] = unranked.split('\n');
  assert.equal(heading, '**Not enough games** (fewer than 3 matches)');
  assert.deepEqual(rest, ['· **Narra** · `7.70` avg · 1 app · 0G 1A · 0 🏅']);
  store.close();
});

test('/leaderboard footer says how many matches it is based on and since when', async () => {
  const store = loadDb();
  const i = fakeInteraction({ command: 'leaderboard' });
  await handleInteraction(i, store.db);
  // Earliest fixture match was played 2026-12-24 06:32 UTC, 12:32 AM Central.
  assert.equal(i.replies[0].embeds[0].footer.text, 'Based on 10 matches saved since Dec 24, 2026');
  store.close();
});

test('/season defers, then replies with the cached season stats', async () => {
  const store = loadDb();
  const season = async () => ({ members: [{ name: 'itzUzy', position: 'forward', games: 146, goals: 90, assists: 60, avgRating: 8.1, motm: 30, redCards: 0, winRate: 60, passSuccess: 80, tackleSuccess: 30 }], fetchedAt: 0, stale: false });
  const i = fakeInteraction({ command: 'season' });
  await handleInteraction(i, store.db, { season });
  assert.ok(i.deferred, 'deferred so a slow EA response does not time out');
  assert.match(i.replies[0].embeds[0].description, /\*\*U\. Tickletop\*\* · FWD · 146 games/);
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
