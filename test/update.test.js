import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MessageFlags } from 'discord.js';
import { POLL_INTERVAL_MS, UPDATE_FETCH_OPTS } from '../src/config.js';
import { startPolling } from '../src/poller.js';
import { createCheckRunner, createCooldown } from '../src/runner.js';
import { handleInteraction, updateMessage } from '../src/commands.js';
import { afterCheck } from '../src/notify.js';
import { fixture, loadDb, fakeChannel, fakeInteraction, jsonResponse, quiet } from './helpers.js';

const MIN = 60_000;

function fakeClock(start = 1_000_000) {
  let t = start;
  return { now: () => t, advance: (ms) => { t += ms; } };
}

// --- polling every 30 minutes ---

test('EA is checked every 30 minutes', () => {
  assert.equal(POLL_INTERVAL_MS, 30 * MIN);
});

test('the poller waits 30 minutes after a good check and backs off after failures', async () => {
  const delays = [];
  let next;
  const results = [{ errors: [] }, { errors: [new Error('EA down')] }, { errors: [new Error('EA down')] }, { errors: [] }];
  const stop = startPolling(async () => results.shift(), {
    log: () => {},
    setTimer: (fn, ms) => { delays.push(ms); next = fn; return 1; },
    clearTimer: () => {},
  });
  await new Promise((r) => setImmediate(r));
  for (let i = 0; i < 3; i++) {
    await next();
  }
  stop();
  assert.deepEqual(delays, [30 * MIN, 60 * MIN, 120 * MIN, 30 * MIN]);
});

// --- one check at a time ---

test('a check requested mid-run shares that run instead of starting another', async () => {
  let calls = 0;
  let release;
  const run = createCheckRunner({}, {
    check: () => { calls++; return new Promise((r) => { release = () => r({ saved: 1, errors: [] }); }); },
    afterCheck: async () => ({ posted: 1 }),
  });
  const a = run();
  const b = run();
  release();
  assert.deepEqual(await a, { saved: 1, errors: [], posted: 1 });
  assert.equal(await b, await a);
  assert.equal(calls, 1);

  const later = run();
  release();
  await later;
  assert.equal(calls, 2, 'a later request starts a new run');
});

test('a failed run does not block the next one', async () => {
  let calls = 0;
  const run = createCheckRunner({}, { check: async () => { calls++; if (calls === 1) throw new Error('boom'); return { saved: 0, errors: [] }; } });
  await assert.rejects(run(), /boom/);
  assert.deepEqual(await run(), { saved: 0, errors: [] });
});

test('the cooldown allows one use per minute', () => {
  const clock = fakeClock();
  const cd = createCooldown(MIN, clock.now);
  assert.equal(cd.tryStart(), 0);
  clock.advance(20_000);
  assert.equal(cd.tryStart(), 40_000);
  assert.equal(cd.sinceLast(), 20_000);
  clock.advance(40_000);
  assert.equal(cd.tryStart(), 0);
});

// --- /update ---

test('/update checks now, posts and says how many new matches were found', async () => {
  const store = loadDb(':memory:', fixture.slice(0, 7));
  const channel = fakeChannel();
  await afterCheck(store, channel, { errors: [] }, quiet); // first-run baseline

  // EA now has all 10 league matches; the other match types are empty.
  const fetchImpl = async (url) => jsonResponse(new URL(url).searchParams.get('matchType') === 'leagueMatch' ? fixture : []);
  const runCheck = createCheckRunner(store, {
    afterCheck: async (result) => ({ posted: await afterCheck(store, channel, result, quiet) }),
  });
  const update = () => runCheck({ fetchOpts: { ...UPDATE_FETCH_OPTS, fetchImpl, log: () => {} }, log: () => {} });

  const i = fakeInteraction({ command: 'update' });
  await handleInteraction(i, store.db, { update, updateCooldown: createCooldown(MIN) });
  assert.ok(i.deferred);
  assert.equal(i.replies[0].content, 'Checked EA: found 3 new matches and posted 3 reports.\n-# Type /help for all commands');
  assert.equal(channel.sent.length, 3);
  store.close();
});

test('/update is limited to once a minute', async () => {
  const clock = fakeClock();
  const updateCooldown = createCooldown(MIN, clock.now);
  let runs = 0;
  const update = async () => { runs++; return { saved: 0, posted: 0, errors: [] }; };

  const first = fakeInteraction({ command: 'update' });
  await handleInteraction(first, null, { update, updateCooldown });
  assert.equal(first.replies[0].content, 'Checked EA: no new matches.\n-# Type /help for all commands');

  clock.advance(25_000);
  const second = fakeInteraction({ command: 'update' });
  await handleInteraction(second, null, { update, updateCooldown });
  assert.equal(second.replies[0].flags, MessageFlags.Ephemeral);
  assert.equal(second.replies[0].content, 'EA was checked 25 seconds ago. Try /update again in 35 seconds.');
  assert.equal(runs, 1);

  clock.advance(35_000);
  const third = fakeInteraction({ command: 'update' });
  await handleInteraction(third, null, { update, updateCooldown });
  assert.equal(runs, 2);
});

test('/update before the bot is ready says so', async () => {
  const i = fakeInteraction({ command: 'update' });
  await handleInteraction(i, null, { update: null });
  assert.equal(i.replies[0].content, 'Still starting up. Try again in a moment.');
});

test('/update reply covers partial and total EA failures', () => {
  assert.equal(updateMessage({ saved: 1, posted: 1, errors: [] }), 'Checked EA: found 1 new match and posted 1 report.');
  assert.equal(updateMessage({ saved: 2, posted: 0, errors: [] }), 'Checked EA: found 2 new matches.');
  assert.equal(
    updateMessage({ saved: 0, errors: [{ matchType: 'friendlyMatch' }] }),
    "Checked EA: no new matches. EA didn't respond for friendly matches, so those weren't checked.",
  );
  const all = ['leagueMatch', 'playoffMatch', 'friendlyMatch'].map((matchType) => ({ matchType }));
  assert.equal(updateMessage({ saved: 0, errors: all }), "Couldn't reach EA right now. Try again in a minute.");
});
