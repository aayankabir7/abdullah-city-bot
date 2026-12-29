import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MessageFlags } from 'discord.js';
import { openDb, getMeta } from '../src/db.js';
import { parseMatch } from '../src/parse.js';
import { buildSessionEmbed, createRecapper, RECAP_DELAY_MS } from '../src/recap.js';
import { latestSession } from '../src/sessions.js';
import { recordMilestones, announceMilestones } from '../src/milestones.js';
import { parseMemberStats } from '../src/season.js';
import { parseTonightTime } from '../src/tonight.js';
import { handleInteraction } from '../src/commands.js';
import {
  fixture, CLUB, FORFEIT_LOSS, NORMAL_WIN, DRAW, loadDb, fakeChannel, fakeInteraction, memberFixture,
} from './helpers.js';

const MIN = 60_000;
const byId = (id) => fixture.find((m) => m.matchId === id);
// A fixture match replayed under a new ID at a chosen time (epoch seconds).
const at = (id, timestamp, suffix = timestamp) => ({ ...structuredClone(byId(id)), matchId: `${id}-${suffix}`, timestamp });
const save = (store, raws) => { for (const raw of raws) store.saveMatch(parseMatch(raw, 'leagueMatch')); };

// --- session recap: building it ---

const T = 1_800_000_000; // 2027-01-15 08:00 UTC, 2:00 AM CST

test('a session is the latest run of matches with breaks of 3 hours at most', () => {
  const store = loadDb(':memory:', [
    at(NORMAL_WIN, T - 6 * 3600, 'old'), // separate, earlier session
    at(DRAW, T - 50 * 60), at(NORMAL_WIN, T - 20 * 60), at(FORFEIT_LOSS, T),
  ]);
  const session = latestSession(store.db, CLUB);
  assert.deepEqual(session.matches.map((m) => m.timestamp), [T - 50 * 60, T - 20 * 60, T]);
  store.close();
});

test('the recap has record, goals, best average grade, and top scorer', () => {
  const store = loadDb(':memory:', [at(DRAW, T - 50 * 60), at(NORMAL_WIN, T - 20 * 60), at(FORFEIT_LOSS, T)]);
  const embed = buildSessionEmbed(store.db, CLUB, latestSession(store.db, CLUB));
  const f = (name) => embed.fields.find((x) => x.name === name).value;

  assert.equal(embed.title, '📋 Session recap · 3 matches');
  assert.equal(f('Record'), '1W 1D 1L');
  assert.equal(f('Goals'), '9 for, 8 against'); // 1–1, 8–3, 0–4
  // Only the draw and the 8–3 count (forfeit left out), too few for an average grade.
  assert.equal(f('Best average grade'), 'Nobody has 3 graded matches');
  assert.match(embed.description, /`EA 9\.3` \*\*U\. Tickletop\*\*:/);
  assert.equal(f('Top scorer'), 'AK7 · 4 goals');
  assert.equal(embed.footer.text, 'Grades and EA averages leave out 1 forfeit');
  assert.ok(embed.description.startsWith('Jan 15, 1:10 AM to Jan 15, 2:00 AM CST'), embed.description);
  store.close();
});

// --- session recap: timing ---

function recapSetup({ failSend = false } = {}) {
  let clock = (T + 10 * 60) * 1000;
  const timers = [];
  const channel = fakeChannel({ failAll: failSend });
  const store = loadDb(':memory:', [at(DRAW, T - 3 * 86400, 'history')]);
  let recapper;
  const checks = [];
  recapper = createRecapper({
    store, clubId: CLUB, channel,
    runCheck: async () => { checks.push(clock); return recapper.onCheck({ errors: [] }); },
    now: () => clock,
    setTimer: (fn, ms) => { timers.push({ fn, at: clock + ms }); return timers.length; },
    clearTimer: () => {},
    log: () => {},
  });
  return { store, channel, recapper, timers, checks, setClock: (ms) => { clock = ms; } };
}

test('first run records where to start and posts nothing', async () => {
  const { store, channel, recapper } = recapSetup();
  assert.equal(await recapper.onCheck({ errors: [] }), false);
  assert.equal(getMeta(store.db, 'recap_after'), String(T - 3 * 86400));
  assert.equal(channel.messages.length, 0);
  store.close();
});

test('first run waits for a clean check', async () => {
  const { store, recapper } = recapSetup();
  await recapper.onCheck({ errors: [new Error('EA down')] });
  assert.equal(getMeta(store.db, 'recap_after'), null);
  store.close();
});

test('a recap posts once, 60 minutes after the last match, after a fresh check', async () => {
  const { store, channel, recapper, timers, checks, setClock } = recapSetup();
  await recapper.onCheck({ errors: [] }); // first run

  save(store, [at(NORMAL_WIN, T - 30 * 60), at(DRAW, T)]);
  assert.equal(await recapper.onCheck({ errors: [] }), false, 'not due yet');
  assert.equal(timers.at(-1).at, T * 1000 + RECAP_DELAY_MS);

  setClock(timers.at(-1).at);
  await timers.at(-1).fn();
  assert.deepEqual(checks, [T * 1000 + RECAP_DELAY_MS], 'EA is checked again before the recap');
  assert.equal(channel.messages.length, 1);
  assert.equal(channel.messages[0].embeds[0].title, '📋 Session recap · 2 matches');

  assert.equal(await recapper.onCheck({ errors: [] }), false);
  assert.equal(channel.messages.length, 1, 'never posted twice');
  store.close();
});

test('a single match gets no recap', async () => {
  const { store, channel, recapper, setClock } = recapSetup();
  await recapper.onCheck({ errors: [] });
  save(store, [at(NORMAL_WIN, T)]);
  setClock(T * 1000 + 2 * RECAP_DELAY_MS);
  await recapper.onCheck({ errors: [] });
  assert.equal(channel.messages.length, 0);
  store.close();
});

test('a match that finishes before the recap is due joins the session', async () => {
  const { store, channel, recapper, setClock } = recapSetup();
  await recapper.onCheck({ errors: [] });
  save(store, [at(NORMAL_WIN, T - 30 * 60), at(DRAW, T)]);
  await recapper.onCheck({ errors: [] });
  save(store, [at(FORFEIT_LOSS, T + 40 * 60)]); // played before the first timer fired
  setClock((T + 40 * 60) * 1000 + RECAP_DELAY_MS);
  await recapper.onCheck({ errors: [] });
  assert.equal(channel.messages.length, 1);
  assert.equal(channel.messages[0].embeds[0].title, '📋 Session recap · 3 matches');
  store.close();
});

test('a failed recap send is retried on the next check', async () => {
  const { store, recapper, setClock } = recapSetup({ failSend: true });
  await recapper.onCheck({ errors: [] });
  save(store, [at(NORMAL_WIN, T - 30 * 60), at(DRAW, T)]);
  setClock(T * 1000 + RECAP_DELAY_MS);
  assert.equal(await recapper.onCheck({ errors: [] }), false);
  assert.equal(store.db.prepare('SELECT COUNT(*) n FROM session_recaps').get().n, 0, 'claim released');
  store.close();
});

test('a session that ended over 12 hours ago (bot was off) is not recapped late', async () => {
  const { store, channel, recapper, setClock } = recapSetup();
  await recapper.onCheck({ errors: [] });
  save(store, [at(NORMAL_WIN, T - 30 * 60), at(DRAW, T)]);
  setClock(T * 1000 + 13 * 3600 * 1000);
  await recapper.onCheck({ errors: [] });
  assert.equal(channel.messages.length, 0);
  store.close();
});

// --- milestones ---

const members = () => parseMemberStats(structuredClone(memberFixture));
const withStat = (list, name, stat, value) => list.map((m) => (m.name === name ? { ...m, [stat]: value } : m));

test('the first run saves current totals silently', () => {
  const store = openDb(':memory:');
  assert.deepEqual(recordMilestones(store.db, members()), []);
  const two = store.db.prepare("SELECT level FROM milestones WHERE player_name = '2punchz' AND stat = 'goals'").get();
  assert.equal(two.level, 200); // 249 goals in the fixture
  store.close();
});

test('every 50 goals, assists or games is announced, and never twice', () => {
  const store = openDb(':memory:');
  recordMilestones(store.db, members());
  let list = withStat(members(), '2punchz', 'goals', 251);
  list = withStat(list, 'Ahu15', 'assists', 100);
  list = withStat(list, 'itzUzy', 'games', 150);
  assert.deepEqual(recordMilestones(store.db, list).map(({ name, stat, level }) => ({ name, stat, level })), [
    { name: 'Ahu15', stat: 'assists', level: 100 },
    { name: '2punchz', stat: 'goals', level: 250 },
    { name: 'itzUzy', stat: 'games', level: 150 },
  ]);
  assert.deepEqual(recordMilestones(store.db, list), [], 'same totals again: nothing new');
  store.close();
});

test('skipping past several milestones announces only the highest', () => {
  const store = openDb(':memory:');
  recordMilestones(store.db, members());
  const out = recordMilestones(store.db, withStat(members(), 'Avy73', 'games', 160)); // from 18
  assert.deepEqual(out.map((a) => a.level), [150]);
  store.close();
});

test('a dip and recovery does not repeat a milestone; new players start silently', () => {
  const store = openDb(':memory:');
  recordMilestones(store.db, members());
  recordMilestones(store.db, withStat(members(), '2punchz', 'goals', 120));
  assert.deepEqual(recordMilestones(store.db, members()), [], 'back to 249: 200 was already recorded');

  const joined = [...members(), { name: 'NewGuy', games: 75, goals: 0, assists: 0 }];
  assert.deepEqual(recordMilestones(store.db, joined), []);
  store.close();
});

test('milestones are posted, and a failed send is retried', async () => {
  const store = openDb(':memory:');
  const season = async () => ({ members: current, stale: false });
  let current = members();
  await announceMilestones({ db: store.db, season, channel: fakeChannel(), log: () => {} }); // first run

  current = withStat(members(), '2punchz', 'goals', 250);
  const broken = fakeChannel({ failAll: true });
  await assert.rejects(announceMilestones({ db: store.db, season, channel: broken, log: () => {} }));

  const channel = fakeChannel();
  assert.equal(await announceMilestones({ db: store.db, season, channel, log: () => {} }), 1);
  assert.equal(channel.messages[0].embeds[0].description, '**AK7** scored **250 goals** for the club!');
  assert.equal(await announceMilestones({ db: store.db, season, channel, log: () => {} }), 0);
  store.close();
});

test('stale cached season stats are not used for milestones', async () => {
  const store = openDb(':memory:');
  const channel = fakeChannel();
  assert.equal(await announceMilestones({ db: store.db, season: async () => ({ members: members(), stale: true }), channel }), 0);
  assert.equal(getMeta(store.db, 'milestones_baseline'), null);
  store.close();
});

// --- /tonight ---

test('times are read as US Central evening times', () => {
  const cases = {
    '9': '9:00 PM CT', '9pm': '9:00 PM CT', '9 PM': '9:00 PM CT', '9:30pm': '9:30 PM CT', '9:30 p.m.': '9:30 PM CT',
    '21:00': '9:00 PM CT', '21': '9:00 PM CT', '12': '12:00 AM CT', '12am': '12:00 AM CT', '12pm': '12:00 PM CT',
    '10am': '10:00 AM CT', '0:30': '12:30 AM CT',
  };
  for (const [input, expected] of Object.entries(cases)) assert.equal(parseTonightTime(input), expected, input);
  for (const bad of ['25', '9:75', '13pm', 'tonight', '', '9:3']) assert.equal(parseTonightTime(bad), null, bad);
});

async function startTonight(store, time) {
  const i = fakeInteraction({ command: 'tonight', options: { time }, user: { id: 'host', name: 'Captain' } });
  await handleInteraction(i, store.db);
  return i;
}

const click = async (store, customId, user) => {
  const i = fakeInteraction({ button: customId, user });
  await handleInteraction(i, store.db);
  return i.replies[0];
};

const listed = (message) => Object.fromEntries(message.embeds[0].fields.map((f) => [f.name.replace(/ \(\d+\)$/, ''), f.value]));

test('/tonight posts In, Late and Out buttons with an empty list', async () => {
  const store = openDb(':memory:');
  const i = await startTonight(store, '9pm');
  const message = i.replies[0];
  assert.equal(message.embeds[0].title, '🎮 Tonight at 9:00 PM CT');
  assert.deepEqual(message.components[0].components.map((b) => b.label), ['In', 'Late', 'Out']);
  assert.deepEqual(message.components[0].components.map((b) => b.custom_id), [`tonight:${i.id}:in`, `tonight:${i.id}:late`, `tonight:${i.id}:out`]);
  assert.deepEqual(listed(message), { '✅ In': '—', '⏰ Late': '—', '❌ Out': '—' });

  const noTime = await startTonight(store);
  assert.equal(noTime.replies[0].embeds[0].title, "🎮 Who's on tonight?");
  store.close();
});

test('/tonight rejects a time it cannot read', async () => {
  const store = openDb(':memory:');
  const i = await startTonight(store, 'after dinner');
  assert.equal(i.replies[0].flags, MessageFlags.Ephemeral);
  assert.match(i.replies[0].content, /Couldn't read "after dinner" as a time/);
  store.close();
});

test('buttons update the live list, and changing your answer moves you', async () => {
  const store = openDb(':memory:');
  const { id } = await startTonight(store, '9pm');
  await click(store, `tonight:${id}:in`, { id: 'a', name: 'itzUzy' });
  await click(store, `tonight:${id}:late`, { id: 'b', name: 'Sick_Meerkat' });
  let message = await click(store, `tonight:${id}:in`, { id: 'c', name: '2punchz' });
  assert.deepEqual(listed(message), { '✅ In': 'itzUzy\n2punchz', '⏰ Late': 'Sick\\_Meerkat', '❌ Out': '—' });
  assert.equal(message.embeds[0].fields[0].name, '✅ In (2)');

  message = await click(store, `tonight:${id}:out`, { id: 'a', name: 'itzUzy' });
  assert.deepEqual(listed(message), { '✅ In': '2punchz', '⏰ Late': 'Sick\\_Meerkat', '❌ Out': 'itzUzy' });
  store.close();
});

test('the list keeps working after a restart', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'acb-tonight-'));
  try {
    let store = openDb(join(dir, 'bot.db'));
    const { id } = await startTonight(store, '21:00');
    await click(store, `tonight:${id}:in`, { id: 'a', name: 'itzUzy' });
    store.close();

    store = openDb(join(dir, 'bot.db')); // bot restarted
    const message = await click(store, `tonight:${id}:late`, { id: 'b', name: 'Ahu15' });
    assert.deepEqual(listed(message), { '✅ In': 'itzUzy', '⏰ Late': 'Ahu15', '❌ Out': '—' });
    assert.equal(message.embeds[0].title, '🎮 Tonight at 9:00 PM CT');
    store.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a button for an unknown list replies privately', async () => {
  const store = openDb(':memory:');
  const reply = await click(store, 'tonight:999:in', { id: 'a', name: 'x' });
  assert.equal(reply.flags, MessageFlags.Ephemeral);
  store.close();
});
