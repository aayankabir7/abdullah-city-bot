import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseMemberStats, createSeasonCache, seasonEmbed, SEASON_CACHE_MS } from '../src/season.js';
import { displayName } from '../src/players.js';
import { fetchMemberStats, memberStatsUrl } from '../src/api.js';

// Real members/stats response, saved 2026-12-24, with pro names replaced.
const fixture = JSON.parse(readFileSync(new URL('./fixtures/memberStats.json', import.meta.url)));

const jsonResponse = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

test('member stats URL uses the club ID and platform', () => {
  const url = new URL(memberStatsUrl());
  assert.equal(url.origin + url.pathname, 'https://proclubs.ea.com/api/fc/members/stats');
  assert.equal(url.searchParams.get('clubId'), '1997197');
  assert.equal(url.searchParams.get('platform'), 'common-gen5');
});

test('fetchMemberStats rejects errors and unexpected bodies', async () => {
  await assert.rejects(fetchMemberStats({ fetchImpl: async () => jsonResponse({}, 503) }), /HTTP 503/);
  await assert.rejects(fetchMemberStats({ fetchImpl: async () => jsonResponse({ nope: 1 }) }), /no members list/);
  const body = await fetchMemberStats({ fetchImpl: async () => jsonResponse(fixture) });
  assert.equal(body.members.length, fixture.members.length);
});

test('parseMemberStats converts strings and leaves out pro names', () => {
  const members = parseMemberStats(fixture);
  const ahu = members.find((m) => m.name === 'Ahu15');
  const raw = fixture.members.find((m) => m.name === 'Ahu15');
  assert.equal(ahu.games, Number(raw.gamesPlayed));
  assert.equal(ahu.avgRating, Number(raw.ratingAve));
  assert.equal(ahu.goals, Number(raw.goals));
  assert.equal(ahu.position, raw.favoritePosition);
  for (const m of members) assert.equal('proName' in m, false);
});

test('season embed lists every member, most games first, without pro names', () => {
  const embed = seasonEmbed({ members: parseMemberStats(fixture), fetchedAt: 0, stale: false });
  const names = [...embed.description.matchAll(/^\*\*(.+?)\*\*/gm)].map((m) => m[1].replace(/\\_/g, '_'));
  const expected = [...fixture.members].sort((a, b) => b.gamesPlayed - a.gamesPlayed || b.ratingAve - a.ratingAve).map((m) => displayName(m.name));
  assert.deepEqual(names, expected);
  assert.doesNotMatch(embed.description, /Pro \d/);
  assert.ok(embed.description.length <= 4096, 'fits in a Discord embed');
});

function fakeClock() {
  let t = 1_000_000;
  return { now: () => t, advance: (ms) => { t += ms; } };
}

test('season stats are cached for 15 minutes', async () => {
  const clock = fakeClock();
  let calls = 0;
  const get = createSeasonCache({ fetchStats: async () => { calls++; return fixture; }, now: clock.now });

  await get();
  clock.advance(SEASON_CACHE_MS - 1);
  await get();
  assert.equal(calls, 1, 'second call inside 15 minutes uses the cache');

  clock.advance(1);
  await get();
  assert.equal(calls, 2, 'refetched once 15 minutes have passed');
});

test('requests that arrive during a fetch share it', async () => {
  let calls = 0;
  let release;
  const get = createSeasonCache({ fetchStats: () => { calls++; return new Promise((r) => { release = () => r(fixture); }); } });
  const both = Promise.all([get(), get()]);
  release();
  await both;
  assert.equal(calls, 1);
});

test('if EA fails, the last stats are shown marked stale; with none, it throws', async () => {
  const clock = fakeClock();
  let fail = false;
  const get = createSeasonCache({
    fetchStats: async () => { if (fail) throw new Error('EA down'); return fixture; },
    now: clock.now,
  });

  const fresh = await get();
  fail = true;
  clock.advance(SEASON_CACHE_MS);
  const stale = await get();
  assert.equal(stale.stale, true);
  assert.equal(stale.fetchedAt, fresh.fetchedAt);
  assert.match(seasonEmbed(stale).footer.text, /EA isn't responding/);

  const empty = createSeasonCache({ fetchStats: async () => { throw new Error('EA down'); } });
  await assert.rejects(empty(), /EA down/);
});
