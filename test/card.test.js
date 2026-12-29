import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MessageFlags } from 'discord.js';
import { loadImage, createCanvas } from '@napi-rs/canvas';
import { openDb } from '../src/db.js';
import { ensureDailyBackup } from '../src/backup.js';
import { buildCard, drawCard, MIXES, RANGES } from '../src/card.js';
import { NAVY, RED, WHITE, ORANGE, LINE } from '../src/colors.js';
import { createRoster } from '../src/players.js';
import { createSeasonCache, parseMemberStats, saveSeason, savedSeason } from '../src/season.js';
import { handleInteraction } from '../src/commands.js';
import { loadDb, memberFixture, fakeInteraction } from './helpers.js';

const members = () => parseMemberStats(structuredClone(memberFixture));
const member = (name) => members().find((m) => m.name === name);
const made = (overrides) => ({
  name: 'Someone', position: 'midfielder', games: 50, goals: 25, assists: 30, avgRating: 7.5, shotSuccess: 50, passSuccess: 72.5,
  tacklesMade: 100, cleanSheetsGk: 0, ...overrides,
});
const stat = (card, key) => card.stats.find((s) => s.key === key)?.value;
const run = async (store, spec) => {
  const i = fakeInteraction({ command: 'card', ...spec });
  await handleInteraction(i, store.db);
  return { i, reply: i.replies[0] };
};

// --- the numbers ---

test('overalls from the saved season response', () => {
  const overall = (name) => buildCard(member(name)).overall;
  assert.equal(overall('2punchz'), 83);
  assert.equal(overall('itzUzy'), 82);
  for (const m of members()) assert.ok(overall(m.name) >= 65 && overall(m.name) <= 90, m.name);
});

test('every stat runs from 60 to 99 and never outside', () => {
  const low = buildCard(made({ goals: 0, assists: 0, avgRating: 3, passSuccess: 10, tacklesMade: 0 }));
  for (const key of ['RAT', 'GOL', 'AST', 'PAS', 'TAC']) assert.equal(stat(low, key), 60, key);
  const top = buildCard(made({ goals: 100, assists: 60, avgRating: 10, passSuccess: 95, tacklesMade: 200, shotSuccess: 60 }));
  for (const s of top.stats) assert.equal(s.value, 99, s.key);
  assert.equal(top.overall, 99);
  assert.equal(stat(buildCard(made({ goals: 500 })), 'GOL'), 99);
  const half = buildCard(made({ goals: 50 }));
  assert.equal(stat(half, 'GOL'), Math.round(60 + 39 / 2), '1 goal per match is halfway to 2');
});

test('position mixes add up to 100 and only use known stats', () => {
  for (const mix of Object.values(MIXES)) {
    assert.equal(Object.values(mix).reduce((a, b) => a + b), 100);
    assert.ok(Object.keys(mix).every((key) => RANGES[key]));
  }
});

test('finishing needs 20 estimated shots, and a blank does not drag the overall', () => {
  assert.equal(stat(buildCard(made({ goals: 10, shotSuccess: 50 })), 'FIN') != null, true, '20 shots');
  assert.equal(stat(buildCard(made({ goals: 9, shotSuccess: 50 })), 'FIN'), null, '18 shots');
  assert.equal(stat(buildCard(made({ goals: 0, shotSuccess: 0 })), 'FIN'), null);
  // All other stats at 99, so the overall stays 99 without finishing.
  const rest = { goals: 100, assists: 60, avgRating: 10, passSuccess: 95, tacklesMade: 200, position: 'forward' };
  assert.equal(buildCard(made({ ...rest, shotSuccess: null })).overall, 99);
});

test('keepers get clean sheets instead of goals', () => {
  const card = buildCard(made({ position: 'goalkeeper', cleanSheetsGk: 25 }));
  assert.equal(card.position, 'GK');
  assert.equal(stat(card, 'CLS'), 99);
  assert.equal(stat(card, 'GOL'), undefined);
  assert.equal(card.stats.length, 6);
});

test('under 10 matches is provisional; no games means no card', () => {
  assert.equal(buildCard(made({ games: 9 })).provisional, true);
  assert.equal(buildCard(made({ games: 10 })).provisional, false);
  assert.equal(buildCard(made({ games: 0 })), null);
  assert.equal(buildCard(made({ avgRating: null })), null);
});

test('the config can override the season position, and nonsense is ignored', () => {
  const roster = createRoster({ A: { name: 'A', position: 'MID' }, B: { name: 'B', position: 'defender' }, C: { name: 'C', position: 'libero' }, D: { name: 'D' } });
  assert.deepEqual(['A', 'b', 'C', 'D', 'E'].map(roster.positionOverride), ['midfielder', 'defender', null, null, null]);
});

// --- the image ---

test('cards draw as portrait PNGs, including long names and missing numbers', async () => {
  const base = buildCard(made());
  for (const card of [base, { ...base, name: 'W'.repeat(60), number: 1234, overall: 99 }, { ...base, number: null, provisional: true, games: 1 }]) {
    const image = await loadImage(drawCard(card, new Date()));
    assert.ok(image.height > image.width);
  }
});

test('the card uses the club red with no orange, and bars fill from 0 to 99', async () => {
  const card = buildCard(member('2punchz'));
  const image = await loadImage(drawCard({ ...card, provisional: true }, new Date()));
  const ctx = createCanvas(image.width, image.height).getContext('2d');
  ctx.drawImage(image, 0, 0);
  const at = (x, y) => `#${[...ctx.getImageData(x, y, 1, 1).data].slice(0, 3).map((v) => v.toString(16).padStart(2, '0')).join('')}`.toUpperCase();
  assert.equal(at(3, 500), RED, 'border');
  assert.equal(at(525, 390), RED, 'shirt');
  assert.equal(at(375, 583), RED, 'line under the name');
  assert.equal(at(110, 350), WHITE, 'position badge');
  assert.equal(at(60, 935), WHITE, 'provisional badge');
  assert.equal(at(30, 500), NAVY);
  // Tackles is the last stat: 68 of 99 fills 203 of the bar's 295 pixels.
  assert.equal(stat(card, 'TAC'), 68);
  assert.equal(at(400 + 200, 880), RED);
  assert.equal(at(400 + 206, 880), LINE);

  const { data } = ctx.getImageData(0, 0, image.width, image.height);
  const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(ORANGE.slice(i, i + 2), 16));
  for (let i = 0; i < data.length; i += 4) assert.ok(!(data[i] === r && data[i + 1] === g && data[i + 2] === b), 'no orange');
});

test('colors are only defined in colors.js', () => {
  const src = new URL('../src/', import.meta.url);
  for (const file of readdirSync(src).filter((f) => f !== 'colors.js')) {
    assert.doesNotMatch(readFileSync(new URL(file, src), 'utf8'), /#[0-9a-f]{6}\b|0x[0-9a-f]{6}\b/i, file);
  }
});

// --- saving season totals ---

test('season totals are saved only when the bot fetches them, and replace the old copy', async () => {
  const store = loadDb();
  let calls = 0;
  let clock = 1_000;
  let body = structuredClone(memberFixture);
  const season = createSeasonCache({ fetchStats: async () => { calls++; return body; }, now: () => clock, onFetch: (d) => saveSeason(store.db, d) });
  assert.equal(savedSeason(store.db), null);
  await season();
  assert.equal(savedSeason(store.db).fetchedAt, 1_000);
  const byName = (list) => [...list].sort((a, b) => a.name.localeCompare(b.name)).map((m) => ({ ...m }));
  assert.deepEqual(byName(savedSeason(store.db).members), byName(members()), 'nothing is lost on the way through SQLite');

  await run(store, { options: { player: 'AK7' } });
  await run(store, { autocomplete: true, focused: '' });
  assert.equal(calls, 1, '/card never fetches');

  clock += 16 * 60 * 1000;
  body = { members: body.members.slice(0, 3) };
  await season();
  assert.equal(savedSeason(store.db).members.length, 3);
  saveSeason(store.db, { members: [], fetchedAt: 5 });
  assert.equal(savedSeason(store.db).members.length, 3, 'an empty answer from EA wipes nothing');
  store.close();
});

test('a failed save does not break /season', async () => {
  const quiet = console.error;
  const logged = [];
  console.error = (m) => logged.push(m);
  try {
    const season = createSeasonCache({ fetchStats: async () => memberFixture, onFetch: () => { throw new Error('disk full'); } });
    assert.equal((await season()).members.length, memberFixture.members.length);
  } finally {
    console.error = quiet;
  }
  assert.match(logged[0], /disk full/);
});

// --- the command ---

test('/card replies with an image, by display name or gamertag', async () => {
  const store = loadDb();
  saveSeason(store.db, { members: members(), fetchedAt: Date.now() });
  for (const player of ['AK7', '2PUNCHZ']) {
    const { i, reply } = await run(store, { options: { player } });
    assert.ok(i.deferred);
    assert.equal(reply.files[0].name, 'card.png');
    assert.match(reply.files[0].description, /^AK7 · FWD · 83 overall · RAT 83/);
  }
  const { reply } = await run(store, { options: { player: 'Shoiab' } });
  assert.match(reply.files[0].description, /provisional.*FIN –/);
  const choices = (await run(store, { autocomplete: true, focused: 'sho' })).reply;
  assert.deepEqual(choices, [{ name: 'Shoiab (Rivertuba004)', value: 'Rivertuba004' }], 'also players with no saved match');
  store.close();
});

test('/card explains when nothing is saved or the player is unknown', async () => {
  const store = loadDb();
  const none = (await run(store, { options: { player: 'AK7' } })).reply;
  assert.equal(none.flags, MessageFlags.Ephemeral);
  assert.match(none.content, /No season totals saved yet/);
  saveSeason(store.db, { members: [...members(), { ...made({ name: 'Bench', games: 0 }) }], fetchedAt: 1 });
  assert.match((await run(store, { options: { player: 'Nobody' } })).reply.content, /Nobody isn't in the saved season totals/);
  assert.match((await run(store, { options: { player: 'Bench' } })).reply.content, /no games/);
  store.close();
});

// --- the migration ---

const version = (db) => db.prepare('PRAGMA user_version').get().user_version;
// Turns a database back into one from before the migration.
function oldDatabase(path) {
  loadDb(path).close();
  const db = new DatabaseSync(path);
  db.exec('DROP TABLE season_stats; DROP TABLE club_record; DROP TABLE session_ends; DROP TABLE recap_messages; PRAGMA user_version = 0');
  db.close();
}

test('an existing database is backed up once, then updated without losing anything', () => {
  const dir = mkdtempSync(join(tmpdir(), 'acb-'));
  try {
    const path = join(dir, 'test.db');
    const backupDir = join(dir, 'saved');
    oldDatabase(path);
    const store = openDb(path, { backupDir, log: () => {} });
    assert.equal(version(store.db), 3);
    assert.equal(savedSeason(store.db), null);
    const count = store.db.prepare('SELECT COUNT(*) AS n FROM matches').get().n;

    const files = readdirSync(backupDir);
    assert.equal(files.length, 1);
    assert.match(files[0], /^before-migration-1-/);
    const backup = new DatabaseSync(join(backupDir, files[0]), { readOnly: true });
    assert.equal(version(backup), 0, 'taken before the change');
    assert.equal(backup.prepare('SELECT COUNT(*) AS n FROM matches').get().n, count);
    backup.close();

    ensureDailyBackup(store.db, { dir: backupDir, keep: 0 });
    assert.ok(existsSync(join(backupDir, files[0])), 'daily clean-up leaves it alone');
    store.close();
    openDb(path, { backupDir, log: () => {} }).close();
    assert.equal(readdirSync(backupDir).length, 1, 'opening again does nothing');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('if the backup fails, the database is left as it was', () => {
  const dir = mkdtempSync(join(tmpdir(), 'acb-'));
  try {
    const path = join(dir, 'test.db');
    oldDatabase(path);
    const blocked = join(dir, 'blocked');
    writeFileSync(blocked, 'a file, not a folder');
    assert.throws(() => openDb(path, { backupDir: blocked, log: () => {} }));
    const db = new DatabaseSync(path, { readOnly: true });
    assert.equal(version(db), 0);
    db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a new database needs no backup', () => {
  const dir = mkdtempSync(join(tmpdir(), 'acb-'));
  try {
    openDb(join(dir, 'new.db')).close();
    assert.equal(existsSync(join(dir, 'backups')), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
