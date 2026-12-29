import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MessageFlags } from 'discord.js';
import { handleInteraction } from '../src/commands.js';
import { matchesPlace, parsePlace, sessionPlace, sessionsPlace } from '../src/nav.js';
import { fixture, DRAW, FORFEIT_LOSS, NORMAL_WIN, loadDb, manyMatches, fakeInteraction } from './helpers.js';

const T = 1_800_000_000;
const DAY = 86400;
const at = (id, timestamp, matchId) => ({ ...structuredClone(fixture.find((m) => m.matchId === id)), matchId, timestamp });
const parts = (message) => message.components.flatMap((row) => row.components);
const byLabel = (message, label) => parts(message).find((c) => c.label?.includes(label));
const menuOf = (message) => parts(message).find((c) => c.options);
const footer = (message) => message.embeds[0].footer.text;
const matchId = (message) => footer(message).split(' · ').at(-2); // before the /help reminder

// One channel message that anyone can click. Each click is made by someone
// else, and must edit this message without sending or hiding anything.
function channelMessage(store) {
  let clicks = 0;
  const m = {
    store,
    now: null,
    async run(command, options) {
      const i = fakeInteraction({ command, options });
      await handleInteraction(i, m.store.db);
      m.now = i.replies[0];
      return m.now;
    },
    async use(spec) {
      const i = fakeInteraction({ ...spec, user: { id: `u${++clicks}`, name: `Person ${clicks}` } });
      i.deferUpdate = async () => { i.updating = true; };
      i.deferReply = async () => assert.fail('a new message was posted');
      i.reply = async () => assert.fail('a new message was posted');
      await handleInteraction(i, m.store.db);
      assert.equal(i.updating, true);
      assert.equal(i.replies.length, 1);
      assert.equal(i.replies[0].flags, undefined);
      // Discord keeps whatever an edit leaves out.
      m.now = { ...m.now, ...i.replies[0] };
      return m.now;
    },
    click: (label) => m.use({ button: byLabel(m.now, label).custom_id }),
    pick: (value) => m.use({ select: { id: menuOf(m.now).custom_id, values: [value] } }),
  };
  return m;
}
const privateReply = async (store, spec) => {
  const i = fakeInteraction(spec);
  await handleInteraction(i, store.db);
  assert.equal(i.deferred, false, 'the public message is left alone');
  assert.equal(i.replies[0].flags, MessageFlags.Ephemeral);
  return i.replies[0].content;
};

test('a report from /matches opens in the same message, and Back returns to the same page and filters', async () => {
  const m = channelMessage(loadDb(':memory:', manyMatches(6)));
  await m.run('matches', { result: 'W', type: 'leagueMatch' });
  const list = await m.click('Next');
  assert.match(footer(list), /^Page 2 of/);
  const chosen = menuOf(list).options[3].value;
  assert.equal(matchId(await m.pick(chosen)), chosen);
  assert.equal(menuOf(m.now), undefined, 'the list is replaced');
  assert.deepEqual(await m.click('Back'), list);
  m.store.close();
});

test('the club filter is kept too', async () => {
  const m = channelMessage(loadDb());
  const list = await m.run('matches', { opponent: 'Calm Down' });
  await m.pick(DRAW);
  assert.deepEqual(await m.click('Back to matches'), list);
  m.store.close();
});

test('Older and Newer work on an opened report and keep the way back', async () => {
  const m = channelMessage(loadDb(':memory:', manyMatches(3)));
  await m.run('matches', {});
  const list = await m.click('Next');
  const options = menuOf(list).options.map((o) => o.value);
  await m.pick(options[4]);
  assert.equal(matchId(await m.click('Older')), options[5]);
  await m.click('Newer');
  assert.equal(matchId(await m.click('Newer')), options[3]);
  assert.deepEqual(await m.click('Back'), list);
  m.store.close();
});

const sessions = () => [
  at(DRAW, T - 2 * DAY, 'a1'), at(NORMAL_WIN, T - 2 * DAY + 1800, 'a2'), at(FORFEIT_LOSS, T - DAY, 'b1'), at(DRAW, T, 'c1'),
];

test('/sessions to a review to a match, and Back twice', async () => {
  const m = channelMessage(loadDb(':memory:', sessions()));
  const list = await m.run('sessions');
  const review = await m.pick('a1');
  assert.match(review.embeds[0].title, /Session review · 2 matches/);
  assert.match((await m.pick('a2')).embeds[0].title, /8–3/);
  await m.click('Newer'); // into the next session
  assert.deepEqual(await m.click('Back to session'), review, 'back to the session it was opened from');
  assert.deepEqual(await m.click('Back to sessions'), list);
  m.store.close();
});

test('stepping to another session, Back from its match goes to that one, then to the list', async () => {
  const m = channelMessage(loadDb(':memory:', sessions()));
  const list = await m.run('sessions');
  await m.pick('a1');
  const next = await m.click('Newer');
  await m.pick('b1');
  assert.deepEqual(await m.click('Back'), next);
  assert.deepEqual(await m.click('Back'), list);
  m.store.close();
});

test('Back returns to the same page of /sessions', async () => {
  const m = channelMessage(loadDb(':memory:', Array.from({ length: 23 }, (_, k) => at(DRAW, T - k * DAY, `m${k}`))));
  await m.run('sessions');
  const list = await m.click('Older');
  assert.match(footer(list), /^Page 2 of 3/);
  await m.pick('m14');
  assert.deepEqual(await m.click('Back'), list);
  m.store.close();
});

test('/session and /match have no Back until something is opened', async () => {
  const m = channelMessage(loadDb(':memory:', sessions()));
  await m.run('match');
  assert.equal(byLabel(m.now, 'Back'), undefined);
  const latest = await m.run('session');
  assert.equal(byLabel(latest, 'Back'), undefined);
  await m.pick('c1');
  assert.deepEqual(await m.click('Back'), latest);
  m.store.close();
});

test('a red card alert is gone after Back, for both lists and sessions', async () => {
  const store = loadDb();
  const red = store.db.prepare('SELECT match_id FROM player_stats WHERE red_cards > 0').get().match_id;
  const m = channelMessage(store);
  for (const command of ['matches', 'session']) {
    await m.run(command, {});
    assert.match((await m.pick(red)).content, /🟥/, command);
    assert.equal((await m.click('Back')).content, '', command);
  }
  store.close();
});

test('every step still works after a restart', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nav-'));
  const path = join(dir, 'matches.db');
  try {
    const m = channelMessage(loadDb(path, sessions()));
    const restart = () => { m.store.close(); m.store = loadDb(path, []); };
    const list = await m.run('sessions');
    restart();
    const review = await m.pick('a1');
    restart();
    await m.pick('a2');
    restart();
    await m.click('Older');
    restart();
    assert.deepEqual(await m.click('Back'), review);
    restart();
    assert.deepEqual(await m.click('Back'), list);
    m.store.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('messages from before this update still work, or say to run the command again', async () => {
  const store = loadDb(':memory:', sessions());
  const m = channelMessage(store);
  await m.use({ button: 'match:older:b1' });
  assert.equal(matchId(m.now), 'a2');
  assert.equal(byLabel(m.now, 'Back'), undefined);
  await m.use({ button: 'session:newer:a1' });
  assert.match(m.now.embeds[0].title, /1 match$/);
  await m.use({ button: 'sessions:page:0' });
  await m.use({ button: 'matches:page:0:W::' });
  assert.match(m.now.embeds[0].title, /wins/);

  await m.use({ select: { id: 'session:match', values: ['a2'] } });
  assert.match((await m.click('Back to session')).embeds[0].title, /2 matches/);
  await m.use({ select: { id: 'sessions:open', values: ['a1'] } });
  assert.match((await m.click('Back to sessions')).embeds[0].title, /Sessions/);

  // An old list never recorded its page and filters, so Back couldn't be right.
  assert.match(await privateReply(store, { select: { id: 'matches:open', values: ['a1'] } }), /Run \/matches again/);
  store.close();
});

test('things that are gone, broken IDs and errors reply privately', async () => {
  const store = loadDb(':memory:', sessions());
  for (const [spec, command] of [
    [{ select: { id: 'matches:open:m0,,,', values: ['gone'] } }, '/matches'],
    [{ select: { id: 'session:match:sa1', values: ['gone'] } }, '/session'],
    [{ select: { id: 'sessions:open:l0', values: ['gone'] } }, '/sessions'],
    [{ button: 'back:sgone,l0' }, '/session'],
    [{ button: 'back:nonsense' }, 'the command'],
    [{ button: 'back' }, 'the command'],
    [{ button: 'match:older:gone:m0,,,' }, '/match'],
  ]) assert.ok((await privateReply(store, spec)).endsWith(`Run ${command} again.`), JSON.stringify(spec));
  store.close();

  const { error } = console;
  console.error = () => {};
  try { // the database is closed, so reading it throws
    assert.match(await privateReply(store, { button: 'back:m0,,,' }), /Something went wrong/);
  } finally { console.error = error; }
});

test('/matches with nothing to show replies privately', async () => {
  const store = loadDb();
  assert.equal(await privateReply(store, { command: 'matches', options: { type: 'friendlyMatch' } }), 'No saved matches fit those filters.');
  store.close();
});

test('places survive the trip through an ID, and IDs fit and never repeat', async () => {
  const filters = { result: 'W', opponent: '1234567890', type: 'playoffMatch' };
  assert.deepEqual(parsePlace(matchesPlace(12, filters)), { kind: 'matches', page: 12, filters });
  assert.deepEqual(parsePlace(matchesPlace(0)), { kind: 'matches', page: 0, filters: { result: null, opponent: null, type: null } });
  assert.deepEqual(parsePlace(sessionPlace('290950161680367', sessionsPlace(3))), { kind: 'session', id: '290950161680367', from: 'l3' });
  assert.equal(parsePlace(undefined), null);
  assert.ok(`matches:open:${matchesPlace(9999, filters)}`.length <= 100);
  assert.ok(`match:older:290950161680367:${matchesPlace(9999, filters)}`.length <= 100);

  const m = channelMessage(loadDb(':memory:', manyMatches(3)));
  const check = () => {
    const ids = parts(m.now).map((c) => c.custom_id);
    assert.equal(new Set(ids).size, ids.length, ids.join(' '));
    assert.ok(ids.every((id) => id.length <= 100));
    assert.ok(m.now.components.every((r) => r.components.length <= 5));
  };
  for (const command of ['matches', 'sessions', 'session']) {
    await m.run(command, {});
    check();
    while (menuOf(m.now)) { await m.pick(menuOf(m.now).options[0].value); check(); }
  }
  m.store.close();
});
