import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { toNum, parseMatch } from '../src/parse.js';
import { openDb } from '../src/db.js';
import { checkOnce } from '../src/check.js';
import { fetchMatches, fetchMatchesWithRetry, matchesUrl } from '../src/api.js';

// Real response from /clubs/matches?matchType=leagueMatch, saved 2026-12-24.
const fixture = JSON.parse(readFileSync(new URL('./fixtures/leagueMatch.json', import.meta.url)));
const CLUB = '1997197';
const FORFEIT_ID = '276532102610167'; // opponent won by DNF; itzUzy + Sick_Meerkat DNP

const jsonResponse = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const stubFetch = (byType) => async (url) => jsonResponse(byType[new URL(url).searchParams.get('matchType')] ?? []);

const quiet = { log: () => {} };

test('toNum converts numeric strings and rejects junk', () => {
  assert.equal(toNum('2775'), 2775);
  assert.equal(toNum('8.60'), 8.6);
  assert.equal(toNum('0'), 0);
  assert.equal(toNum(''), null);
  assert.equal(toNum(undefined), null);
  assert.equal(toNum('NH'), null);
});

test('parseMatch converts strings to numbers', () => {
  const { match, clubs, players } = parseMatch(fixture[0], 'leagueMatch');
  assert.equal(match.matchId, FORFEIT_ID);
  assert.equal(typeof match.timestamp, 'number');
  const ours = clubs.find((c) => c.clubId === CLUB);
  assert.deepEqual([ours.goals, ours.goalsAgainst, ours.losses], [0, 4, 1]);
  for (const p of players.filter((p) => !p.didNotPlay)) {
    assert.equal(typeof p.rating, 'number');
    assert.equal(typeof p.secondsPlayed, 'number');
  }
});

test('players with secondsPlayed 0 are marked DNP and get no rating', () => {
  const { players } = parseMatch(fixture[0], 'leagueMatch');
  const dnp = players.filter((p) => p.didNotPlay).map((p) => p.playerName).sort();
  assert.deepEqual(dnp, ['Sick_Meerkat', 'itzUzy']);
  for (const p of players.filter((p) => p.didNotPlay)) assert.equal(p.rating, null);
});

test('winnerByDnf is stored per club and as a match forfeit flag', () => {
  const { match, clubs } = parseMatch(fixture[0], 'leagueMatch');
  assert.equal(match.forfeit, 1);
  assert.equal(clubs.find((c) => c.clubId === CLUB).winnerByDnf, 0);
  assert.equal(clubs.find((c) => c.clubId === '2702347').winnerByDnf, 1);

  const normal = parseMatch(fixture.find((m) => m.matchId === '276140761000175'), 'leagueMatch');
  assert.equal(normal.match.forfeit, 0);
});

test('checkOnce saves raw JSON and players, and never saves a match twice', async () => {
  const store = openDb(':memory:');
  const fetchOpts = { fetchImpl: stubFetch({ leagueMatch: fixture }), baseDelayMs: 0, ...quiet };

  assert.equal((await checkOnce(store, { fetchOpts, ...quiet })).saved, 10);
  assert.equal((await checkOnce(store, { fetchOpts, ...quiet })).saved, 0);

  const { db } = store;
  assert.equal(db.prepare('SELECT COUNT(*) n FROM matches').get().n, 10);
  const row = db.prepare('SELECT raw_json, forfeit, match_type FROM matches WHERE match_id = ?').get(FORFEIT_ID);
  assert.deepEqual(JSON.parse(row.raw_json), fixture[0]);
  assert.equal(row.forfeit, 1);
  assert.equal(row.match_type, 'leagueMatch');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM matches WHERE forfeit = 1').get().n, 4);

  const totalPlayers = fixture.reduce((n, m) => n + Object.values(m.players).reduce((k, r) => k + Object.keys(r).length, 0), 0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM player_stats').get().n, totalPlayers);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM player_stats WHERE did_not_play = 1').get().n, 4);
  store.close();
});

test('player_averages leaves out DNP appearances', async () => {
  const store = openDb(':memory:');
  for (const raw of fixture) store.saveMatch(parseMatch(raw, 'leagueMatch'));

  // Expected average computed straight from the fixture, skipping secondsPlayed 0.
  const ratings = fixture
    .flatMap((m) => Object.values(m.players[CLUB] ?? {}))
    .filter((p) => p.playername === 'Sick_Meerkat' && p.secondsPlayed !== '0')
    .map((p) => Number(p.rating));
  const expected = Math.round((ratings.reduce((a, b) => a + b, 0) / ratings.length) * 100) / 100;

  const row = store.db.prepare("SELECT * FROM player_averages WHERE player_name = 'Sick_Meerkat'").get();
  assert.equal(row.matches_played, ratings.length);
  assert.equal(row.avg_rating, expected);
  store.close();
});

test('request uses the right query string and default headers', async () => {
  let seen;
  await fetchMatches('playoffMatch', {
    fetchImpl: async (url, init) => {
      seen = { url, init };
      return jsonResponse([]);
    },
  });
  const params = new URL(seen.url).searchParams;
  assert.equal(params.get('clubIds'), CLUB);
  assert.equal(params.get('platform'), 'common-gen5');
  assert.equal(params.get('matchType'), 'playoffMatch');
  assert.equal(params.get('maxResultCount'), '10');
  assert.equal(seen.init.headers, undefined);
  assert.ok(matchesUrl('leagueMatch').startsWith('https://proclubs.ea.com/api/fc/clubs/matches?'));
});

test('retries with backoff after EA errors, then succeeds', async () => {
  let calls = 0;
  const fetchImpl = async () => (++calls < 3 ? jsonResponse({ error: 'busy' }, 503) : jsonResponse(fixture));
  const result = await fetchMatchesWithRetry('leagueMatch', { fetchImpl, baseDelayMs: 1, ...quiet });
  assert.equal(calls, 3);
  assert.equal(result.length, 10);
});

test('timeouts count as failures and give up after the last attempt', async () => {
  let calls = 0;
  const hang = (url, { signal }) => {
    calls++;
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
  };
  await assert.rejects(
    fetchMatchesWithRetry('leagueMatch', { fetchImpl: hang, timeoutMs: 10, attempts: 2, baseDelayMs: 1, ...quiet }),
    { name: 'TimeoutError' },
  );
  assert.equal(calls, 2);
});

test('one failing match type does not block the others', async () => {
  const store = openDb(':memory:');
  const fetchImpl = async (url) => {
    const type = new URL(url).searchParams.get('matchType');
    return type === 'playoffMatch' ? jsonResponse({}, 500) : jsonResponse(type === 'leagueMatch' ? fixture : []);
  };
  const { saved, errors } = await checkOnce(store, { fetchOpts: { fetchImpl, attempts: 1 }, ...quiet });
  assert.equal(saved, 10);
  assert.deepEqual(errors.map((e) => e.matchType), ['playoffMatch']);
  store.close();
});
