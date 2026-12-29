import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MessageFlags } from 'discord.js';
import { LAST_CHECK_KEY } from '../src/check.js';
import { clockFeed } from '../src/clock.js';
import { handleInteraction } from '../src/commands.js';
import { openDb, setMeta } from '../src/db.js';
import { createSessionEnder } from '../src/endsession.js';
import { parseMatch } from '../src/parse.js';
import { SESSION_REOPEN_S } from '../src/config.js';
import { createRecapper, CONTINUED } from '../src/recap.js';
import { allSessions, latestSession, isOver } from '../src/sessions.js';
import { fixture, CLUB, NORMAL_WIN, DRAW, FORFEIT_LOSS, loadDb, fakeChannel, fakeInteraction } from './helpers.js';

const T = 1_800_000_000; // 2027-01-15 2:00 AM CST
const MIN = 60;
const HOUR = 3600;
// A fixture match replayed under a new ID, ending at the given time.
const at = (id, timestamp, matchId = `m${timestamp}`) => ({ ...structuredClone(fixture.find((m) => m.matchId === id)), matchId, timestamp });
const save = (store, ...raws) => { for (const raw of raws) store.saveMatch(parseMatch(raw, 'leagueMatch')); };
const ids = (session) => session.matches.map((m) => m.match_id);
const times = (db) => allSessions(db, CLUB).map((s) => s.matches.map((m) => m.timestamp));

// A bot with two matches played: at T - 20 min and T. EA is a queue of matches
// that the next check finds, or a list of failing match types.
function setup({ path = ':memory:', matches = [at(DRAW, T - 20 * MIN), at(NORMAL_WIN, T)], channel = fakeChannel(), timeoutMs } = {}) {
  const store = loadDb(path, matches);
  setMeta(store.db, 'recap_after', 0);
  const bot = { store, db: store.db, channel, nowS: T + 10 * MIN, pending: [], errors: [], checks: 0, hang: false };
  const recapper = createRecapper({
    store, clubId: CLUB, channel, runCheck: () => bot.check(), now: () => bot.nowS * 1000, setTimer: () => 1, clearTimer: () => {}, log: () => {},
  });
  bot.check = async () => {
    bot.checks++;
    if (bot.hang) return new Promise(() => {});
    save(store, ...bot.pending.splice(0));
    const errors = bot.errors.map((matchType) => ({ matchType }));
    if (!errors.length) setMeta(store.db, LAST_CHECK_KEY, bot.nowS);
    await recapper.onCheck({ errors });
    return { saved: 0, errors };
  };
  bot.sessionEnder = createSessionEnder({ store, clubId: CLUB, recapper, runCheck: () => bot.check(), channelId: '42', now: () => bot.nowS * 1000, timeoutMs });
  bot.run = async (interaction) => { await handleInteraction(interaction, store.db, { sessionEnder: bot.sessionEnder }); return interaction; };
  bot.end = () => bot.run(fakeInteraction({ command: 'endsession' }));
  bot.click = (customId) => bot.run(fakeInteraction({ button: customId }));
  bot.pick = (id, value) => bot.run(fakeInteraction({ select: { id, values: [value] } }));
  return bot;
}
const title = (payload) => payload.embeds[0].title;
const anywayButton = (i) => i.replies[0].components[0].components[0].custom_id;

// --- grouping ---

test('a break of up to 3 hours keeps one session, a longer one starts another', () => {
  const played = (...ends) => { const store = loadDb(':memory:', ends.map((t) => at(NORMAL_WIN, t))); const out = times(store.db); store.close(); return out; };
  assert.equal(played(T, T + 2 * HOUR).length, 1);
  assert.equal(played(T, T + 4 * HOUR).length, 2);
  // It's the kick-off that counts, about 15 minutes before the end.
  assert.equal(played(T, T + SESSION_REOPEN_S + 15 * MIN).length, 1);
  assert.equal(played(T, T + SESSION_REOPEN_S + 16 * MIN).length, 2);
});

test('a session keeps its ID when EA adds an earlier match, before and after it ends', async () => {
  const bot = setup();
  await bot.check();
  const { id } = clockFeed(bot.db).session;
  save(bot.store, at(DRAW, T - 40 * MIN));
  assert.equal(clockFeed(bot.db).session.id, id);
  await bot.end();
  save(bot.store, at(DRAW, T - 60 * MIN));
  const { session } = clockFeed(bot.db);
  assert.deepEqual([session.id, session.played, session.over], [id, 4, true]);
  bot.store.close();
});

// --- /endsession ---

test('/endsession checks EA first, posts one recap and replies only to whoever ran it', async () => {
  const bot = setup();
  bot.pending = [at(DRAW, T + 8 * MIN)];
  const before = clockFeed(bot.db).session;
  assert.equal(before.over, false);
  const i = await bot.end();
  assert.equal(bot.checks, 1);
  assert.equal(i.deferOptions.flags, MessageFlags.Ephemeral);
  assert.match(i.replies[0].content, /^Session ended: 3 matches, 1W 2D 0L\. The recap is in <#42>\.\nIf a match is in progress/);
  assert.equal(bot.channel.messages.length, 1);
  assert.equal(title(bot.channel.messages[0]), '📋 Session recap · 3 matches');
  const { id, over } = clockFeed(bot.db).session;
  assert.deepEqual([id, over], [before.id, true]);
  bot.store.close();
});

test('the note about a match in progress is left out right after a match', async () => {
  const bot = setup();
  bot.nowS = T + MIN;
  assert.doesNotMatch((await bot.end()).replies[0].content, /in progress/);
  bot.store.close();
});

test('running it twice, even at once, posts one recap', async () => {
  const bot = setup();
  const [a, b] = await Promise.all([bot.end(), bot.end()]);
  assert.deepEqual([a, b].map((i) => /^Session ended/.test(i.replies[0].content)).sort(), [false, true]);
  const second = [a, b].find((i) => !/^Session ended/.test(i.replies[0].content));
  assert.match(second.replies[0].content, /The last one ended Jan 15, 2:10 AM CST/);
  const again = await bot.end();
  assert.match(again.replies[0].content, /^No session is open\. The last one ended Jan 15, 2:10 AM CST \(2 matches, 1W 1D 0L\)\.$/);
  bot.nowS = T + 3 * 3600;
  await bot.check();
  assert.equal(bot.channel.messages.length, 1);
  bot.store.close();
});

test('a session that already ended by itself is reported, not ended again', async () => {
  const bot = setup();
  bot.nowS = T + 61 * MIN;
  assert.match((await bot.end()).replies[0].content, /^No session is open\. The last one ended Jan 15, 2:00 AM CST/);
  assert.equal(bot.channel.messages.length, 1, 'the automatic recap, from the check');
  assert.equal(latestSession(bot.db, CLUB).end.manual, 0);
  bot.store.close();
});

test('with nothing saved it says so', async () => {
  const bot = setup({ matches: [] });
  assert.match((await bot.end()).replies[0].content, /none has been saved yet/);
  bot.store.close();
});

test('a single match gets a recap when ended by hand', async () => {
  const bot = setup({ matches: [at(NORMAL_WIN, T)] });
  await bot.end();
  assert.equal(title(bot.channel.messages[0]), '📋 Session recap · 1 match');
  bot.store.close();
});

test('if EA cannot be reached it asks, and End anyway works once, also after a restart', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'acb-end-'));
  try {
    const path = join(dir, 'bot.db');
    let bot = setup({ path });
    bot.errors = ['leagueMatch', 'playoffMatch', 'friendlyMatch'];
    const asked = await bot.end();
    assert.match(asked.replies[0].content, /^Couldn't reach EA\..*End the session anyway\?/s);
    assert.equal(bot.channel.messages.length, 0);
    assert.equal(clockFeed(bot.db).session.over, false);
    bot.store.close();

    bot = setup({ path, matches: [] }); // restarted
    const done = await bot.click(anywayButton(asked));
    assert.match(done.replies[0].content, /^Session ended/);
    assert.deepEqual(done.replies[0].components, [], 'the button goes away');
    assert.equal(bot.channel.messages.length, 1);
    assert.equal(clockFeed(bot.db).session.over, true, 'without a good check');
    assert.match((await bot.click(anywayButton(asked))).replies[0].content, /^No session is open/);
    assert.equal(bot.channel.messages.length, 1);
    bot.store.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('one failing match type, or a slow EA, also asks first', async () => {
  const bot = setup({ timeoutMs: 20 });
  bot.errors = ['friendlyMatch'];
  assert.match((await bot.end()).replies[0].content, /^EA didn't respond for friendly matches\./);
  bot.hang = true;
  assert.match((await bot.end()).replies[0].content, /^EA is taking too long/);
  assert.equal(latestSession(bot.db, CLUB).end, null);
  bot.store.close();
});

test('an old End anyway button never ends a later session', async () => {
  const bot = setup();
  bot.errors = ['leagueMatch'];
  const asked = await bot.end();
  save(bot.store, at(NORMAL_WIN, T + 5 * 3600));
  assert.match((await bot.click(anywayButton(asked))).replies[0].content, /^That button is for a session that already ended/);
  assert.equal(latestSession(bot.db, CLUB).end, null);
  assert.equal(bot.channel.messages.length, 0);
  bot.store.close();
});

// --- after a manual end ---

test('a late match edits the recap once instead of posting another', async () => {
  const bot = setup();
  await bot.end();
  bot.pending = [at(DRAW, T - 40 * MIN)];
  await bot.check();
  await bot.check();
  assert.equal(bot.channel.messages.length, 1);
  assert.deepEqual(bot.channel.edits.map((e) => [e.id, title(e.payload)]), [['msg1', '📋 Session recap · 3 matches']]);
  bot.store.close();
});

test('a failed edit is retried, but not for a deleted recap', async () => {
  const bot = setup();
  await bot.end();
  bot.pending = [at(DRAW, T - 40 * MIN)];
  bot.channel.failEdits(new Error('Discord is down'));
  await bot.check();
  bot.channel.failEdits(null);
  await bot.check();
  assert.equal(bot.channel.edits.length, 1);

  bot.pending = [at(DRAW, T - 55 * MIN)];
  bot.channel.failEdits(Object.assign(new Error('Unknown Message'), { code: 10008 }));
  await bot.check();
  bot.channel.failEdits(null);
  await bot.check();
  assert.equal(bot.channel.edits.length, 1);
  assert.equal(bot.channel.messages.length, 1, 'and it is not posted again');
  bot.store.close();
});

test('a recap that failed to send is posted after the next check', async () => {
  let down = true;
  const channel = fakeChannel();
  const send = channel.send.bind(channel);
  channel.send = async (payload) => { if (down) throw new Error('Discord is down'); return send(payload); };
  const bot = setup({ channel });
  assert.match((await bot.end()).replies[0].content, /couldn't be posted\. The bot will try again/);
  down = false;
  await bot.check();
  await bot.check();
  assert.equal(channel.messages.length, 1);
  bot.store.close();
});

// --- reopening ---

const full = (bot) => bot.channel.live().filter((m) => m.embeds.length);
const later = async (bot, minutes, ...matches) => { bot.nowS = T + minutes * MIN; bot.pending = matches; await bot.check(); };
const feed = (bot) => { const { id, over, played } = clockFeed(bot.db).session; return [id, over, played]; };

for (const manual of [true, false]) {
  const how = manual ? '/endsession' : 'an automatic end';
  const endFirst = async (bot) => { if (manual) await bot.end(); else await later(bot, 61); };

  test(`after ${how}, a match 2 hours later reopens the session`, async () => {
    const bot = setup();
    await endFirst(bot);
    const [id] = feed(bot);
    assert.deepEqual(feed(bot), [id, true, 2]);
    assert.equal(full(bot).length, 1);

    await later(bot, 125, at(DRAW, T + 120 * MIN));
    assert.deepEqual(feed(bot), [`${id}-2`, false, 3], 'a new ID as soon as it reopens');
    assert.equal(bot.channel.messages.length, 1);
    assert.deepEqual(bot.channel.live()[0], { content: CONTINUED, embeds: [], allowedMentions: { parse: [] } });
    assert.ok(!CONTINUED.includes('\n'));

    await later(bot, 181);
    assert.deepEqual(feed(bot), [`${id}-2`, true, 3], 'the same ID once it ends');
    assert.equal(bot.channel.messages.length, 2);
    assert.equal(title(full(bot)[0]), '📋 Session recap · 3 matches');
    assert.equal(full(bot).length, 1, 'only one full recap');
    await later(bot, 400);
    assert.deepEqual([bot.channel.messages.length, bot.channel.edits.length], [2, 1]);
    bot.store.close();
  });

  test(`after ${how}, a match 4 hours later is a new session`, async () => {
    const bot = setup();
    await endFirst(bot);
    const [id] = feed(bot);
    await later(bot, 245, at(DRAW, T + 240 * MIN));
    const [next, over, played] = feed(bot);
    assert.notEqual(next, id);
    assert.ok(!next.endsWith('-2'));
    assert.deepEqual([over, played, bot.channel.edits.length], [false, 1, 0]);
    assert.equal(allSessions(bot.db, CLUB).length, 2);
    bot.store.close();
  });
}

test('a match within the hour after /endsession reopens it too', async () => {
  const bot = setup();
  await bot.end(); // at T + 10
  await later(bot, 32, at(DRAW, T + 30 * MIN));
  assert.equal(allSessions(bot.db, CLUB).length, 1);
  assert.deepEqual([bot.channel.live()[0].content, feed(bot)[1]], [CONTINUED, false]);
  bot.store.close();
});

test('it can reopen twice, by either kind of end, and only the last recap is full', async () => {
  const bot = setup();
  await bot.end();
  const [id] = feed(bot);
  await later(bot, 125, at(DRAW, T + 120 * MIN));
  await later(bot, 181); // ends by itself
  await later(bot, 245, at(NORMAL_WIN, T + 240 * MIN));
  assert.deepEqual(feed(bot), [`${id}-3`, false, 4]);
  assert.equal(full(bot).length, 0);
  await bot.end();
  assert.deepEqual(feed(bot), [`${id}-3`, true, 4]);
  assert.equal(bot.channel.messages.length, 3);
  assert.deepEqual(bot.channel.live().map((m) => m.content), [CONTINUED, CONTINUED, undefined]);
  assert.equal(title(full(bot)[0]), '📋 Session recap · 4 matches');
  const list = (await bot.run(fakeInteraction({ command: 'sessions' }))).replies[0];
  assert.equal(list.embeds[0].description.split('\n').length, 1, '/sessions shows one');
  assert.equal(title((await bot.run(fakeInteraction({ command: 'session' }))).replies[0]), '📋 Session review · 4 matches');
  bot.store.close();
});

test('a restart while reopened carries on where it was', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'acb-reopen-'));
  try {
    const path = join(dir, 'bot.db');
    const channel = fakeChannel();
    let bot = setup({ path, channel });
    await bot.end();
    const [id] = feed(bot);
    await later(bot, 125, at(DRAW, T + 120 * MIN));
    bot.store.close();

    bot = setup({ path, channel, matches: [] });
    assert.deepEqual(feed(bot), [`${id}-2`, false, 3]);
    await later(bot, 130);
    assert.deepEqual([channel.messages.length, channel.edits.length], [1, 1], 'nothing repeated');
    await later(bot, 181);
    assert.deepEqual(feed(bot), [`${id}-2`, true, 3]);
    assert.deepEqual([channel.messages.length, full(bot).length], [2, 1]);
    bot.store.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a late match from before the end does not reopen the session, whichever way it ended', async () => {
  for (const manual of [true, false]) {
    const bot = setup();
    if (manual) await bot.end(); else await later(bot, 61);
    const [id] = feed(bot);
    await later(bot, 62, at(DRAW, T - 40 * MIN), at(DRAW, T + 9 * MIN)); // both over before either end
    assert.deepEqual(feed(bot), [id, true, 4]);
    assert.equal(bot.channel.messages.length, 1);
    // Only a recap from /endsession is updated.
    assert.deepEqual(bot.channel.edits.map((e) => title(e.payload)), manual ? ['📋 Session recap · 4 matches'] : []);
    bot.store.close();
  }
});

test('a match under way at /endsession joins without reopening', async () => {
  const bot = setup();
  await bot.end(); // at T + 10
  const [id] = feed(bot);
  await later(bot, 22, at(DRAW, T + 20 * MIN)); // kicked off about T + 5
  assert.deepEqual(feed(bot), [id, true, 3]);
  assert.equal(title(full(bot)[0]), '📋 Session recap · 3 matches');
  bot.store.close();
});

test('if the old recap cannot be cut down, the new one waits', async () => {
  const bot = setup();
  await bot.end();
  bot.channel.failEdits(new Error('Discord is down'));
  await later(bot, 125, at(DRAW, T + 120 * MIN));
  await later(bot, 181);
  assert.equal(bot.channel.messages.length, 1, 'never two full recaps');
  bot.channel.failEdits(null);
  await later(bot, 211);
  assert.deepEqual([bot.channel.messages.length, full(bot).length], [2, 1]);
  bot.store.close();
});

test('a reopened session still gets its recap if the bot was off for a day', async () => {
  const bot = setup();
  await bot.end();
  await later(bot, 125, at(DRAW, T + 120 * MIN));
  await later(bot, 30 * 60);
  assert.equal(full(bot).length, 1);
  bot.store.close();
});

test('a recap posted before ends were saved also counts as an end', async () => {
  const bot = setup();
  bot.db.prepare('INSERT INTO session_recaps (first_match_id, last_match_id) VALUES (?, ?)').run(`m${T - 20 * MIN}`, `m${T}`);
  const [id, over] = feed(bot);
  assert.equal(over, true);
  await later(bot, 125, at(DRAW, T + 120 * MIN));
  assert.deepEqual(feed(bot), [`${id}-2`, false, 3]);
  bot.store.close();
});

test('an End anyway button from before the session reopened does nothing', async () => {
  const bot = setup();
  bot.errors = ['leagueMatch'];
  const asked = await bot.end();
  await bot.click(anywayButton(asked));
  bot.errors = [];
  await later(bot, 125, at(DRAW, T + 120 * MIN));
  assert.match((await bot.click(anywayButton(asked))).replies[0].content, /session that already ended/);
  assert.equal(feed(bot)[1], false);
  bot.store.close();
});

test('clock IDs stay under 32 characters with real match IDs', () => {
  const store = loadDb();
  const session = latestSession(store.db, CLUB);
  for (let i = 0; i < 12; i++) store.db.prepare('INSERT INTO session_ends VALUES (?, ?, 1, 0)').run(i ? `${session.id}-${i + 1}` : session.id, session.id);
  const { id } = clockFeed(store.db).session;
  assert.equal(id, `s${session.id}-13`);
  assert.ok(id.length < 32);
  store.close();
});

test('a late match does not touch an automatic recap', async () => {
  const bot = setup();
  bot.nowS = T + 61 * MIN;
  await bot.check();
  bot.pending = [at(DRAW, T - 40 * MIN)];
  await bot.check();
  assert.deepEqual([bot.channel.messages.length, bot.channel.edits.length], [1, 0]);
  bot.store.close();
});

// --- /session and /sessions ---

const threeSessions = () => [
  at(DRAW, T - 48 * 3600, 'a1'), at(NORMAL_WIN, T - 47.5 * 3600, 'a2'), at(FORFEIT_LOSS, T - 24 * 3600, 'b1'), at(DRAW, T, 'c1'),
];

test('/session opens the latest, and Older and Newer step through them', async () => {
  const bot = setup({ matches: threeSessions() });
  const shown = (await bot.run(fakeInteraction({ command: 'session' }))).replies[0];
  assert.equal(title(shown), '📋 Session so far · 1 match');
  const [older, newer] = shown.components[1].components;
  assert.deepEqual([older.custom_id, older.disabled, newer.disabled], ['session:older:c1', false, true]);
  const oldest = (await bot.click('session:older:b1')).replies[0];
  assert.equal(title(oldest), '📋 Session review · 2 matches');
  assert.equal(oldest.components[1].components[0].disabled, true);
  assert.equal(title((await bot.click('session:newer:a1')).replies[0]), '📋 Session review · 1 match');
  bot.store.close();
});

test('/sessions lists newest first, and opening one edits the same message', async () => {
  const bot = setup({ matches: threeSessions() });
  const list = (await bot.run(fakeInteraction({ command: 'sessions' }))).replies[0];
  const lines = list.embeds[0].description.split('\n');
  assert.equal(lines.length, 3);
  assert.equal(lines[0], '`Jan 15, 2:00 AM` **0W 1D 0L** · goals 1–1 · 1 match · in progress');
  assert.equal(lines[2], '`Jan 13, 2:00 AM` **1W 1D 0L** · goals 9–4 · 2 matches');
  const menu = list.components[0].components[0];
  assert.deepEqual(menu.options.map((o) => o.value), ['c1', 'b1', 'a1']);

  const opened = await bot.pick(menu.custom_id, 'a1');
  assert.deepEqual([opened.deferred, opened.deferOptions], [true, undefined]);
  assert.equal(title(opened.replies[0]), '📋 Session review · 2 matches');

  const matchMenu = opened.replies[0].components[0].components[0];
  assert.deepEqual(matchMenu.options.map((o) => o.label), ['D 1-1 vs Calm Down, Jan 13', 'W 8-3 vs El Nadaplete CF, Jan 13']);
  const report = await bot.pick(matchMenu.custom_id, 'a2');
  assert.deepEqual([report.deferred, report.deferOptions], [true, undefined]);
  assert.match(title(report.replies[0]), /8–3 vs El Nadaplete CF/);
  bot.store.close();
});

test('sessions are paged by 10, and page buttons work', async () => {
  const bot = setup({ matches: Array.from({ length: 23 }, (_, i) => at(DRAW, T - i * 86400)) });
  const list = (await bot.run(fakeInteraction({ command: 'sessions' }))).replies[0];
  assert.match(list.embeds[0].footer.text, /^Page 1 of 3 · 23 sessions/);
  const [, next] = list.components[1].components;
  assert.match((await bot.click(next.custom_id)).replies[0].embeds[0].footer.text, /^Page 2 of 3/);
  const last = (await bot.click('sessions:page:99')).replies[0];
  assert.equal(last.embeds[0].description.split('\n').length, 3);
  assert.equal(last.components[1].components[1].disabled, true);
  bot.store.close();
});

test('buttons for something that is gone reply privately', async () => {
  const bot = setup();
  for (const [i, command] of [[await bot.click('session:older:gone'), '/session'], [await bot.pick('sessions:open', 'gone'), '/sessions'], [await bot.pick('session:match', 'gone'), '/session']]) {
    assert.equal(i.replies[0].flags, MessageFlags.Ephemeral);
    assert.ok(i.replies[0].content.includes(`Run ${command} again`), i.replies[0].content);
  }
  bot.store.close();
});

test('with nothing saved, or while starting up, the commands answer privately', async () => {
  const bot = setup({ matches: [] });
  for (const command of ['session', 'sessions']) {
    const i = await bot.run(fakeInteraction({ command }));
    assert.deepEqual([i.replies[0].content, i.replies[0].flags], ['No matches saved yet.', MessageFlags.Ephemeral]);
  }
  const early = fakeInteraction({ command: 'endsession' });
  await handleInteraction(early, bot.db);
  assert.match(early.replies[0].content, /Still starting up/);
  bot.store.close();
});

test("a very long session stays inside Discord's limits", async () => {
  const long = Array.from({ length: 60 }, (_, i) => {
    const raw = at(NORMAL_WIN, T - i * 20 * MIN);
    for (const [clubId, club] of Object.entries(raw.clubs)) if (clubId !== CLUB) club.details.name = `*_${'x'.repeat(28)}_*`;
    return raw;
  });
  const bot = setup({ matches: long });
  const { embeds: [embed], components } = (await bot.run(fakeInteraction({ command: 'session' }))).replies[0];
  assert.ok(embed.description.length <= 4096, `${embed.description.length}`);
  assert.match(embed.description, /35 earlier, not listed/);
  const { options } = components[0].components[0];
  assert.ok(options.length <= 25 && options.every((o) => o.label.length <= 100));
  bot.store.close();
});

test('the fixture is one session, over by the clock rule', () => {
  const store = loadDb();
  const session = latestSession(store.db, CLUB);
  assert.equal(ids(session).length, fixture.length);
  assert.equal(isOver(store.db, session), false, 'no good check yet');
  setMeta(store.db, LAST_CHECK_KEY, session.matches.at(-1).timestamp + 3600);
  assert.equal(isOver(store.db, session), true);
  store.close();
});
