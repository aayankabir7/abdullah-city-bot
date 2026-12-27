import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MessageFlags } from 'discord.js';
import { loadImage, createCanvas } from '@napi-rs/canvas';
import { handleInteraction } from '../src/commands.js';
import { ratingSeries, regulars, assignStyles, drawRatings, ratingGraph, STYLES, TEAM } from '../src/graph.js';
import { RED } from '../src/colors.js';
import { playerId } from '../src/queries.js';
import { CLUB, FORFEIT_LOSS, loadDb, manyMatches, fakeInteraction } from './helpers.js';

const run = async (store, spec) => {
  const i = fakeInteraction({ command: 'graph', ...spec });
  await handleInteraction(i, store.db);
  return { i, reply: i.replies[0] };
};
const row = (data, tag) => data.series.find((s) => s.gamertag === tag);

test('ratings run oldest to newest, with gaps where a player did not play', () => {
  const store = loadDb();
  const data = ratingSeries(store.db, CLUB);
  assert.deepEqual(data.dates, [...data.dates].sort((a, b) => a - b));
  const saved = store.db.prepare(`SELECT p.rating FROM matches m LEFT JOIN player_stats p
    ON p.match_id = m.match_id AND p.player_name = 'Sick_Meerkat' ORDER BY m.timestamp`).all().map((r) => r.rating);
  assert.deepEqual(row(data, 'Sick_Meerkat').points.map((p) => p?.rating ?? null), saved);
  assert.ok(saved.includes(null));
  store.close();
});

test('forfeits and early exits are marked as partial', () => {
  const store = loadDb();
  const data = ratingSeries(store.db, CLUB);
  const forfeits = store.db.prepare('SELECT forfeit, match_id FROM matches ORDER BY timestamp').all();
  row(data, '2punchz').points.forEach((p, i) => { if (forfeits[i].forfeit) assert.equal(p.partial, true); });
  assert.equal(forfeits.at(-1).match_id, FORFEIT_LOSS);
  assert.ok(row(data, '2punchz').points.some((p) => p && !p.partial));
  store.close();
});

test('the default is the last 20 matches, and all is available', () => {
  const store = loadDb(':memory:', manyMatches(3));
  assert.equal(ratingSeries(store.db, CLUB).dates.length, 20);
  assert.equal(ratingSeries(store.db, CLUB, null).dates.length, 30);
  assert.equal(ratingSeries(store.db, CLUB).dates.at(-1), ratingSeries(store.db, CLUB, null).dates.at(-1));
  store.close();
});

test('regulars played at least half the matches shown', () => {
  const store = loadDb();
  const data = ratingSeries(store.db, CLUB);
  const tags = regulars(data).map((s) => s.gamertag);
  assert.deepEqual([...tags].sort(), ['2punchz', 'Ahu15', 'Sick_Meerkat', 'YoAviWallinnnn', 'itzUzy'].sort());
  assert.ok(!tags.includes('Avy73'), '1 match of 10');
  store.close();
});

test('every player has a distinct look that does not depend on who else is shown', () => {
  assert.equal(new Set(STYLES.map((s) => JSON.stringify(s))).size, 9);
  const s = (gamertag) => ({ playerId: gamertag, gamertag });
  const full = assignStyles([s('itzUzy'), s('2punchz'), s('New1'), s('New2')]);
  assert.equal(new Set(full.values()).size, 4);
  assert.equal(assignStyles([s('2punchz'), s('Ahu15')]).get('2punchz'), full.get('2punchz'));
});

test('a player on their own is always red, never orange', () => {
  for (const gamertag of ['2punchz', 'Ahu15', 'New1']) {
    assert.equal(assignStyles([{ playerId: 'x', gamertag }]).get('x').color, RED);
  }
});

test('a graph is a PNG on navy, for one match, many matches or long names', async () => {
  const point = (rating) => ({ rating, partial: false });
  const make = (count, points) => drawRatings({
    title: 'X'.repeat(200), subtitle: 'Y'.repeat(300), dates: Array.from({ length: count }, (_, i) => 1798104411 + i * 86400),
    series: Array.from({ length: 9 }, (_, k) => ({ playerId: `${k}`, gamertag: `p${k}`, name: 'W'.repeat(40), apps: 1, average: 7, points })),
  });
  for (const png of [make(1, [point(7)]), make(300, Array.from({ length: 300 }, (_, i) => (i % 7 ? point(3 + (i % 8)) : null)))]) {
    assert.equal(png.subarray(1, 4).toString(), 'PNG');
    const image = await loadImage(png);
    const ctx = createCanvas(image.width, image.height).getContext('2d');
    ctx.drawImage(image, 0, 0);
    assert.deepEqual([...ctx.getImageData(5, 300, 1, 1).data], [11, 27, 58, 255]);
  }
});

test('/graph defers and replies with an image for a player or the team', async () => {
  const store = loadDb();
  for (const who of ['2punchz', 'ak7', 'Team']) {
    const { i, reply } = await run(store, { options: { who } });
    assert.ok(i.deferred);
    assert.equal(reply.files[0].name, 'ratings.png');
    assert.equal(reply.files[0].attachment.subarray(1, 4).toString(), 'PNG');
    assert.ok(reply.files[0].description.length <= 1024);
  }
  store.close();
});

test('unknown players, no recent matches and an empty database are explained', async () => {
  const store = loadDb(':memory:', manyMatches(3));
  const unknown = (await run(store, { options: { who: 'Nobody' } })).reply;
  assert.equal(unknown.flags, MessageFlags.Ephemeral);
  assert.match(unknown.content, /No saved matches found for Nobody/);
  // Avy73 only played the oldest fixture match of each copy.
  const id = playerId(store.db, CLUB, 'Avy73');
  assert.match(ratingGraph(store.db, CLUB, id, 5).message, /didn't play in the last 5 matches.*all/);
  store.close();
  const empty = loadDb(':memory:', []);
  assert.match((await run(empty, { options: { who: TEAM } })).reply.content, /No matches saved yet/);
  empty.close();
});

test('/graph autocomplete offers Team and players by display name', async () => {
  const store = loadDb();
  const all = (await run(store, { autocomplete: true, focused: '' })).reply;
  assert.deepEqual(all[0], { name: 'Team', value: TEAM });
  assert.ok(all.some((c) => c.name === 'AK7 (2punchz)'));
  assert.deepEqual((await run(store, { autocomplete: true, focused: 'ak' })).reply, [{ name: 'AK7 (2punchz)', value: '2punchz' }]);
  store.close();
});
