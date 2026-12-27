import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleInteraction } from '../src/commands.js';
import { lineupStats, lineupsMessage } from '../src/lineups.js';
import { fixture, CLUB, FORFEIT_LOSS, NORMAL_WIN, loadDb, manyMatches, rematch, fakeInteraction } from './helpers.js';

const run = async (store, options = {}) => {
  const i = fakeInteraction({ command: 'lineups', options });
  await handleInteraction(i, store.db);
  return i.replies[0];
};
// Copies of the 8–3 win with chosen players and scores.
const ALL = ['Ahu15', '2punchz', 'YoAviWallinnnn', 'itzUzy', 'Sick_Meerkat'];
const game = (id, us, them, playing) => {
  const raw = rematch(NORMAL_WIN, id, { daysLater: Number(id.slice(1)), us, them });
  for (const p of Object.values(raw.players[CLUB])) p.secondsPlayed = playing.includes(p.playername) ? '5500' : '0';
  return raw;
};
const find = (list, ...names) => list.shown.find((g) => g.names.join() === [...names].sort((a, b) => a.localeCompare(b)).join());

test('groups are the exact players who got on the pitch', () => {
  const trio = ['Ahu15', '2punchz', 'itzUzy'];
  const store = loadDb(':memory:', [
    game('g1', 3, 1, trio), game('g2', 0, 2, trio), game('g3', 2, 2, trio), game('g4', 5, 0, ALL),
  ]);
  const { groups, pairs, counted } = lineupStats(store.db, CLUB);
  assert.equal(counted, 4);
  const g = find(groups, 'Ahugaard', 'AK7', 'U. Tickletop');
  assert.deepEqual([g.matches, g.W, g.D, g.L, g.winPct, g.goalsFor, g.goalsAgainst], [3, 1, 1, 1, 33, 5, 5]);
  assert.equal(groups.hidden, 1, 'the full five only played once');
  const pair = find(pairs, 'AK7', 'Ahugaard');
  assert.deepEqual([pair.matches, pair.W, pair.winPct], [4, 2, 50], 'a pair counts in any lineup');
  assert.equal(find(pairs, 'A. Jr', 'Big Randy'), undefined);
  assert.equal(pairs.hidden, 7);
  store.close();
});

test('under 10 matches is a small sample, 10 is not', () => {
  const duo = ['Ahu15', '2punchz'];
  const games = Array.from({ length: 10 }, (_, k) => game(`g${k + 1}`, 1, 0, duo));
  for (const [count, small] of [[9, true], [10, false]]) {
    const store = loadDb(':memory:', games.slice(0, count));
    const stats = lineupStats(store.db, CLUB);
    assert.equal(stats.groups.shown[0].smallSample, small);
    const text = lineupsMessage(stats).embeds.map((e) => e.description).join('\n');
    assert.equal((text.match(/⚠️ small sample/g) ?? []).length, small ? 2 : 0, 'groups and pairs are labelled the same way');
    assert.equal((text.match(new RegExp(`${count} matches`, 'g')) ?? []).length, 2, 'match count is always shown');
    store.close();
  }
});

test('forfeits are left out unless asked for', async () => {
  const store = loadDb();
  const forfeits = store.db.prepare('SELECT COUNT(*) AS n FROM matches WHERE forfeit = 1').get().n;
  assert.equal(lineupStats(store.db, CLUB).counted, fixture.length - forfeits);
  assert.equal(lineupStats(store.db, CLUB, { forfeits: true }).counted, fixture.length);
  assert.match((await run(store)).embeds[1].footer.text, new RegExp(`${forfeits} forfeits left out`));
  assert.match((await run(store, { forfeits: true })).embeds[1].footer.text, /forfeits included/);
  store.close();
});

test('someone playing alone is not a lineup', () => {
  const store = loadDb(':memory:', [1, 2, 3].map((k) => game(`g${k}`, 1, 0, ['Ahu15'])));
  const { groups, pairs } = lineupStats(store.db, CLUB);
  assert.deepEqual([groups.shown.length, pairs.shown.length], [0, 0]);
  assert.match(lineupsMessage(lineupStats(store.db, CLUB)).embeds[0].description, /No group yet/);
  store.close();
});

test('opponents never appear, and long lists stay inside Discord limits', async () => {
  const raws = manyMatches(3);
  // Eleven made-up long names give 55 pairs.
  for (const raw of raws) {
    const template = Object.values(raw.players[CLUB])[0];
    raw.players[CLUB] = Object.fromEntries(Array.from({ length: 11 }, (_, k) => [`9${k}`, { ...template, playername: `Player_With_Long_Name_${k}`, secondsPlayed: '5500' }]));
  }
  const store = loadDb(':memory:', raws);
  const { embeds } = await run(store);
  assert.doesNotMatch(JSON.stringify(embeds), /Opponent\d+/);
  assert.match(embeds[1].description, /40 more not shown/);
  for (const e of embeds) assert.ok(e.description.length <= 4096);
  assert.ok(embeds.reduce((s, e) => s + e.title.length + e.description.length + (e.footer?.text.length ?? 0), 0) <= 6000);
  store.close();
});

test('nothing saved, or only forfeits, is explained', async () => {
  const empty = loadDb(':memory:', []);
  assert.match((await run(empty)).content, /No matches saved yet/);
  empty.close();
  const only = loadDb(':memory:', fixture.filter((m) => m.matchId === FORFEIT_LOSS));
  assert.match((await run(only)).content, /Only forfeits/);
  only.close();
});
