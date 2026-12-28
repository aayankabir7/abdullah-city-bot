import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import { checkOnce, LAST_CHECK_KEY } from '../src/check.js';
import { clockFeed, startClockFeed } from '../src/clock.js';
import { openDb, setMeta } from '../src/db.js';
import { parseMatch } from '../src/parse.js';
import { parseMemberStats, saveSeason } from '../src/season.js';
import { fixture, memberFixture, CLUB, FORFEIT_LOSS, NORMAL_WIN, quiet, loadDb, manyMatches, rematch, jsonResponse } from './helpers.js';

// A copy of abdullah-clock/test/sample-clock.json, which the clock's own tests read.
const sample = JSON.parse(readFileSync(new URL('./fixtures/clock.json', import.meta.url)));
const HOUR = 3600;
const LAST = Math.max(...fixture.map((m) => m.timestamp));

function fullDb(raws = fixture) {
  const store = loadDb(':memory:', raws);
  saveSeason(store.db, { members: parseMemberStats(memberFixture), fetchedAt: 1 });
  setMeta(store.db, LAST_CHECK_KEY, LAST + HOUR);
  return store;
}

async function serve(t, db, options = {}) {
  const logs = [];
  const server = startClockFeed(db, { port: 0, log: (line) => logs.push(line), ...options });
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  return { server, logs, port: server.address().port };
}

// node:http rather than fetch, to see the headers exactly as sent.
const request = (port, path = '/clock', method = 'GET') => new Promise((resolve, reject) => {
  http.request({ host: '127.0.0.1', port, path, method, agent: false }, async (res) => {
    const chunks = [];
    for await (const chunk of res) chunks.push(chunk);
    resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) });
  }).on('error', reject).end();
});

// The only fields that may be null.
const NULLABLE = new Set(['matches[].motm', 'matches[].players[].rating', 'session']);

function assertShape(actual, expected, path = '') {
  if (actual === null && NULLABLE.has(path)) return;
  if (Array.isArray(expected)) {
    assert.ok(Array.isArray(actual), `${path} is a list`);
    const example = expected.find((x) => x.motm !== null) ?? expected[0];
    for (const item of actual) assertShape(item, example, `${path}[]`);
  } else if (expected !== null && typeof expected === 'object') {
    assert.deepEqual(Object.keys(actual), Object.keys(expected), `field names in ${path || 'the feed'}`);
    for (const key of Object.keys(expected)) assertShape(actual[key], expected[key], path ? `${path}.${key}` : key);
  } else {
    assert.equal(typeof actual, typeof expected, `type of ${path}`);
  }
}

test('field names and types match the sample file', () => {
  const store = fullDb();
  const feed = JSON.parse(JSON.stringify(clockFeed(store.db)));
  assert.ok(feed.matches.length && feed.squad.length && feed.session, 'every part has something to compare');
  assertShape(feed, sample);
  store.close();
});

test('the same matches give the same numbers as the sample file', () => {
  const store = fullDb();
  const feed = clockFeed(store.db);
  const plain = ({ id, players, ...match }) => ({
    ...match, players: players.filter((p) => p.rating !== null).sort((a, b) => a.name.localeCompare(b.name)),
  });
  const expected = sample.matches.map(plain);
  // The sample has this one wrong: EA's saved record says Pasaditos FC quit.
  expected.find((m) => m.opponent === 'Pasaditos FC').forfeit = true;
  assert.deepEqual(feed.matches.map(plain), expected);
  assert.deepEqual({ ...feed.session, id: 's1' }, sample.session);
  store.close();
});

test('an empty database still gives a valid feed', () => {
  const store = openDb(':memory:');
  const feed = clockFeed(store.db);
  assertShape(feed, sample);
  assert.deepEqual(feed, {
    v: 1, checkedAt: 0, club: { division: 0, bestDivision: 0, won: 0, drawn: 0, lost: 0, goalsFor: 0, goalsAgainst: 0 }, matches: [], squad: [], session: null,
  });
  store.close();
});

test('only the newest 10 matches are sent, newest first, while club counts them all', () => {
  const store = fullDb(manyMatches(3));
  const { matches, club } = clockFeed(store.db);
  assert.equal(matches.length, 10);
  assert.equal(matches[0].at, LAST);
  assert.deepEqual(matches.map((m) => m.at), matches.map((m) => m.at).sort((a, b) => b - a));
  assert.equal(club.won + club.drawn + club.lost, 30);
  store.close();
});

test('anyone who did not play has a null rating and comes last', () => {
  const store = fullDb();
  const { players, motm } = clockFeed(store.db).matches.find((m) => m.id === FORFEIT_LOSS);
  assert.deepEqual(players.filter((p) => p.rating === null).map((p) => p.name).sort(), ['Big Randy', 'U. Tickletop']);
  assert.deepEqual(players.slice(0, 3).map((p) => p.rating), [6.1, 5.9, 5.6]);
  assert.equal(motm, null, 'the MOTM was not ours');
  store.close();
});

test('squad is at most 9, highest rating first, and copes with an unlisted player', () => {
  const store = fullDb();
  const [member] = parseMemberStats(memberFixture);
  const members = Array.from({ length: 11 }, (_, i) => ({ ...member, name: `New_${i}`, avgRating: 5 + i / 10 }));
  members.push({ ...member, name: 'NoStats', avgRating: null, passSuccess: null });
  saveSeason(store.db, { members, fetchedAt: 2 });
  const { squad } = clockFeed(store.db);
  assert.deepEqual(squad.map((p) => p.rating), [6, 5.9, 5.8, 5.7, 5.6, 5.5, 5.4, 5.3, 5.2]);
  assert.deepEqual([squad[0].name, squad[0].tag, squad[0].number], ['New_10', 'New_10', 0]);
  store.close();
});

test('a session is over only after a check an hour past its last match, and keeps its ID', () => {
  const store = fullDb();
  const at = (checkedAt) => { setMeta(store.db, LAST_CHECK_KEY, checkedAt); return clockFeed(store.db).session; };
  const { id } = at(LAST + HOUR - 1);
  assert.equal(at(LAST + HOUR - 1).over, false);
  assert.equal(at(LAST + HOUR).over, true);
  assert.equal(at(LAST + 50 * HOUR).id, id);

  // Another match inside the hour carries the session on under the same ID.
  const add = (matchId, timestamp) => store.saveMatch(parseMatch({ ...rematch(NORMAL_WIN, matchId), timestamp }, 'leagueMatch'));
  add('later', LAST + HOUR);
  assert.deepEqual([at(LAST + HOUR + 60).id, at(LAST + HOUR + 60).over, at(LAST + HOUR + 60).played], [id, false, 11]);
  add('next-day', LAST + 24 * HOUR);
  assert.notEqual(at(LAST + 25 * HOUR).id, id, 'a new session gets a new ID');
  store.close();
});

test('a goalless session has blank leaders instead of null', () => {
  const raw = structuredClone(fixture.find((m) => m.matchId === NORMAL_WIN));
  for (const p of Object.values(raw.players[CLUB])) Object.assign(p, { goals: '0', assists: '0', mom: '0' });
  const store = fullDb([raw]);
  const { topGoals, topMotm } = clockFeed(store.db).session;
  assert.deepEqual([topGoals, topMotm], [{ name: '', value: 0 }, { name: '', value: 0 }]);
  store.close();
});

test('checkedAt moves only when every match type was fetched', async () => {
  const store = openDb(':memory:');
  const check = (seconds, failing) => checkOnce(store, {
    ...quiet,
    now: () => seconds * 1000,
    fetchOpts: { attempts: 1, fetchImpl: async (url) => (failing && url.includes(failing) ? jsonResponse({}, 503) : jsonResponse([])) },
  });
  await check(1000);
  assert.equal(clockFeed(store.db).checkedAt, 1000);
  await check(2000, 'friendlyMatch');
  assert.equal(clockFeed(store.db).checkedAt, 1000);
  await check(3000);
  assert.equal(clockFeed(store.db).checkedAt, 3000);
  store.close();
});

test('GET /clock sends JSON with its exact length and never contacts EA', async (t) => {
  t.mock.method(globalThis, 'fetch', () => { throw new Error('the feed must not make requests'); });
  const store = fullDb();
  t.after(() => store.close());
  const { port } = await serve(t, store.db);
  const res = await request(port);
  assert.equal(res.status, 200);
  assert.match(res.headers['content-type'], /^application\/json/);
  assert.equal(Number(res.headers['content-length']), res.body.length);
  assert.equal(res.headers['transfer-encoding'], undefined);
  assert.ok(res.body.length < 32768, "fits the clock's limit");
  assert.deepEqual(JSON.parse(res.body), clockFeed(store.db));
  assert.equal(globalThis.fetch.mock.callCount(), 0);
});

test('any other path or method is a 404', async (t) => {
  const store = fullDb();
  t.after(() => store.close());
  const { port } = await serve(t, store.db);
  for (const [path, method] of [['/', 'GET'], ['/clock/', 'GET'], ['/clock/x', 'GET'], ['/.env', 'GET'], ['/../.env', 'GET'],
    ['/clock', 'POST'], ['/clock', 'PUT'], ['/clock', 'DELETE'], ['/clock', 'HEAD'], ['/clock', 'OPTIONS']]) {
    assert.equal((await request(port, path, method)).status, 404, `${method} ${path}`);
  }
});

test('no secrets, Discord IDs or opposing players are sent', async (t) => {
  const secrets = { DISCORD_TOKEN: 'secret-token-value', GUILD_ID: '111222333444555666', CHANNEL_ID: '777888999000111222' };
  const before = Object.fromEntries(Object.keys(secrets).map((key) => [key, process.env[key]]));
  Object.assign(process.env, secrets);
  t.after(() => {
    for (const [key, value] of Object.entries(before)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
  });
  const store = fullDb();
  t.after(() => store.close());
  store.db.prepare("INSERT INTO tonight_polls VALUES ('poll-1', '9 PM', 'Discord Person', 1)").run();
  store.db.prepare("INSERT INTO tonight_responses VALUES ('poll-1', '123456789012345678', 'Discord Person', 'in', 1)").run();
  const { port } = await serve(t, store.db);
  const text = (await request(port)).body.toString();
  for (const hidden of [...Object.values(secrets), '123456789012345678', 'poll-1', 'Discord Person']) assert.ok(!text.includes(hidden));
  assert.doesNotMatch(text, /Opponent\d+/);
});

test('a taken port is logged and nothing throws', async (t) => {
  const store = fullDb();
  t.after(() => store.close());
  const { port } = await serve(t, store.db);
  const logs = [];
  const second = startClockFeed(store.db, { port, log: (line) => logs.push(line) });
  await new Promise((resolve) => second.once('error', resolve));
  assert.deepEqual(logs, [`clock feed is off: port ${port} is already in use`]);
  assert.equal((await request(port)).status, 200, 'the first server is unaffected');
});

test('a failing feed answers 500, logs a repeated error once and keeps serving', async (t) => {
  const store = fullDb();
  t.after(() => store.close());
  let broken = true;
  const db = { prepare: (sql) => { if (broken) throw new Error('disk trouble'); return store.db.prepare(sql); } };
  const { port, logs } = await serve(t, db);
  const res = await request(port);
  assert.equal(res.status, 500);
  assert.doesNotMatch(res.body.toString(), /disk trouble/);
  await request(port);
  assert.deepEqual(logs, ['clock feed failed: disk trouble']);
  broken = false;
  assert.equal((await request(port)).status, 200);
});
