import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { clubSearchUrl, clubStatsUrl } from '../src/api.js';
import { clockFeed } from '../src/clock.js';
import { CLUB_REFRESH_MS, createClubUpdater, parseClubRecord, saveClubRecord, savedClubRecord } from '../src/club.js';
import { openDb } from '../src/db.js';
import { saveSeason, savedSeason, parseMemberStats } from '../src/season.js';
import { CLUB, jsonResponse, loadDb, memberFixture } from './helpers.js';

// The fields used from EA's real answers on 2026-12-27.
const STATS = [{ clubId: CLUB, bestDivision: '2', gamesPlayed: '174', goals: '449', goalsAgainst: '373', losses: '66', ties: '17', wins: '91' }];
// The search's wins and goals cover one season, so they must not be used.
const SEARCH = [
  { clubId: '5', clubName: 'Abdullah City', currentDivision: '9', bestDivision: '9', wins: '1' },
  { clubId: CLUB, clubName: 'Abdullah City', currentDivision: '4', bestDivision: '3', wins: '42', losses: '39', ties: '11', goals: '207', goalsAgainst: '195' },
];
const RECORD = { division: 4, bestDivision: 2, won: 91, drawn: 17, lost: 66, goalsFor: 449, goalsAgainst: 373 };

function setup({ stats = () => STATS, search = () => SEARCH } = {}) {
  const store = loadDb();
  const logs = [];
  const urls = [];
  let time = 1_000_000;
  const answer = async (body) => { const b = await body(); return b instanceof Response ? b : jsonResponse(b); };
  const updater = createClubUpdater(store.db, {
    now: () => time, log: (line) => logs.push(line), retryDelayMs: 1,
    fetchOpts: { fetchImpl: (url) => { urls.push(url); return answer(url.includes('overallStats') ? stats : search); } },
  });
  // refresh() while idle would fetch, so wait on the event loop instead.
  const settle = () => new Promise((r) => setTimeout(r, 30));
  return { store, updater, logs, urls, settle, advance: (ms) => { time += ms; } };
}
const down = () => jsonResponse({}, 503);

test('club URLs ask for our club and platform', () => {
  const stats = new URL(clubStatsUrl());
  assert.equal(stats.pathname, '/api/fc/clubs/overallStats');
  assert.deepEqual([stats.searchParams.get('clubIds'), stats.searchParams.get('platform')], [CLUB, 'common-gen5']);
  const search = new URL(clubSearchUrl('A & B'));
  assert.equal(search.pathname, '/api/fc/currentSeasonLeaderboard/search');
  assert.deepEqual([search.searchParams.get('clubName'), search.searchParams.get('platform')], ['A & B', 'common-gen5']);
});

test('the all-time record and current division are read for our club only', () => {
  assert.deepEqual(parseClubRecord(STATS, SEARCH), RECORD);
  assert.throws(() => parseClubRecord(STATS, [SEARCH[0]]), /missing from EA's club search/);
  assert.throws(() => parseClubRecord([], SEARCH), /missing from EA's club stats/);
  assert.throws(() => parseClubRecord([{ ...STATS[0], goals: '' }], SEARCH), /no goalsFor/);
});

test('/clock uses the saved record, and the saved matches until there is one', async () => {
  const { store, updater } = setup();
  const before = clockFeed(store.db).club;
  assert.deepEqual([before.division, before.won + before.drawn + before.lost], [0, 10]);
  await updater.refresh();
  assert.deepEqual(clockFeed(store.db).club, RECORD);
  assert.deepEqual(Object.keys(clockFeed(store.db).club), Object.keys(before));
  store.close();
});

test('it fetches at startup, after a new match, and otherwise once a day', async () => {
  const { store, updater, urls, settle, advance } = setup();
  const fetches = () => urls.length / 2;
  await updater.refresh();
  assert.equal(fetches(), 1);
  assert.ok(urls.some((url) => url.includes('clubName=Abdullah+City')));
  updater.onCheck({ saved: 0 });
  await settle();
  assert.equal(fetches(), 1, 'nothing new');
  updater.onCheck({ saved: 2 });
  await settle();
  assert.equal(fetches(), 2, 'a new match');
  advance(CLUB_REFRESH_MS - 1);
  updater.onCheck({ saved: 0 });
  await settle();
  assert.equal(fetches(), 2, 'under a day');
  advance(1);
  updater.onCheck({ saved: 0 });
  await settle();
  assert.equal(fetches(), 3, 'a day later');
  store.close();
});

test('a failure of either request keeps the old copy and waits for the next turn', async () => {
  for (const broken of ['stats', 'search']) {
    let failing = false;
    const { store, updater, logs, urls, settle } = setup({ [broken]: () => (failing ? down() : { stats: STATS, search: SEARCH }[broken]) });
    await updater.refresh();
    failing = true;
    await updater.refresh();
    assert.deepEqual(savedClubRecord(store.db), RECORD);
    assert.match(logs.at(-1), /keeping the last one: EA returned HTTP 503/);
    const count = urls.length;
    updater.onCheck({ saved: 0 });
    await settle();
    assert.equal(urls.length, count, 'no retry on every check');
    store.close();
  }
});

test('one quick retry covers a brief failure', async () => {
  let calls = 0;
  const { store, updater } = setup({ stats: () => (++calls === 1 ? down() : STATS) });
  await updater.refresh();
  assert.deepEqual(savedClubRecord(store.db), RECORD);
  store.close();
});

test('a check never waits for the club request, and a match found mid-request fetches again', async () => {
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  const { store, updater, urls } = setup({ stats: () => held });
  const running = updater.refresh();
  assert.equal(updater.onCheck({ saved: 1 }), undefined, 'returns at once');
  assert.equal(savedClubRecord(store.db), null);
  assert.equal(urls.length, 2, 'no second request alongside the first');
  release(STATS);
  await running;
  assert.equal(urls.length, 4);
  assert.deepEqual(savedClubRecord(store.db), RECORD);
  store.close();
});

test('updating a live database backs it up first and keeps everything', () => {
  const dir = mkdtempSync(join(tmpdir(), 'acb-'));
  try {
    const path = join(dir, 'test.db');
    const backupDir = join(dir, 'saved');
    const old = loadDb(path);
    saveSeason(old.db, { members: parseMemberStats(memberFixture), fetchedAt: 1 });
    old.markAllPosted();
    old.db.exec('DROP TABLE club_record; DROP TABLE session_ends; DROP TABLE recap_messages; PRAGMA user_version = 1');
    old.close();

    const store = openDb(path, { backupDir, log: () => {} });
    assert.equal(store.db.prepare('PRAGMA user_version').get().user_version, 3);
    assert.equal(savedClubRecord(store.db), null);
    assert.ok(savedSeason(store.db).members.length);
    assert.deepEqual(store.unpostedMatchIds(), [], 'nothing becomes unposted');
    saveClubRecord(store.db, RECORD);
    store.close();

    const files = readdirSync(backupDir);
    assert.equal(files.length, 1);
    assert.match(files[0], /^before-migration-2-/);
    const backup = new DatabaseSync(join(backupDir, files[0]), { readOnly: true });
    assert.equal(backup.prepare('PRAGMA user_version').get().user_version, 1);
    assert.equal(backup.prepare('SELECT COUNT(*) AS n FROM matches').get().n, 10);
    backup.close();
    assert.ok(existsSync(path));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
