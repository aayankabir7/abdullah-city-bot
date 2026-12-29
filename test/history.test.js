import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MessageFlags } from 'discord.js';
import { handleInteraction, matchChoiceName } from '../src/commands.js';
import { matchPage, neighbours, opponentClubs, findOpponent, recentMatches } from '../src/queries.js';
import { COMMANDS } from '../src/commands.js';
import { fmtDateTime, fmtDay, fromEpoch } from '../src/format.js';
import { seasonEmbed, parseMemberStats } from '../src/season.js';
import {
  fixture, CLUB, NORMAL_WIN, DRAW, FORFEIT_LOSS, loadDb, manyMatches, report, fakeInteraction, memberFixture,
} from './helpers.js';

const newestFirst = [...fixture].sort((a, b) => b.timestamp - a.timestamp);

// --- Central time ---

test('dates are shown in US Central, including daylight saving', () => {
  const winter = fromEpoch(1798104411); // 2026-12-24 09:26 UTC
  assert.equal(fmtDateTime(winter), 'Dec 24, 2026, 3:26 AM CST');
  const summer = new Date('2026-07-04T02:00:00Z');
  assert.equal(fmtDateTime(summer), 'Jul 3, 2026, 9:00 PM CDT');
  assert.equal(fmtDay(summer), 'Jul 3', 'late evening Central is still the previous day');
});

test('match reports show the Central date in the footer and no viewer-local timestamp', () => {
  const store = loadDb();
  const embed = report(store, FORFEIT_LOSS).embeds[0];
  assert.equal(embed.footer.text, `League match · Dec 24, 2026, 3:26 AM CST · ${FORFEIT_LOSS}`);
  assert.equal(embed.timestamp, undefined);
  store.close();
});

test('season stats show their fetch time in Central', () => {
  const embed = seasonEmbed({ members: parseMemberStats(memberFixture), fetchedAt: Date.parse('2026-12-24T15:00:00Z'), stale: false });
  assert.equal(embed.footer.text, 'From EA · updated Dec 24, 2026, 9:00 AM CST');
  assert.equal(embed.timestamp, undefined);
});

const run = async (store, spec) => {
  const i = fakeInteraction(spec);
  await handleInteraction(i, store.db);
  return { i, reply: i.replies[0] };
};
const lines = (reply) => reply.embeds[0].description.split('\n');
const component = (reply, label) => reply.components.flatMap((r) => r.components).find((c) => c.label === label);
const dropdown = (reply) => reply.components.flatMap((r) => r.components).find((c) => c.custom_id.startsWith('matches:open:'));
const footerId = (reply) => reply.embeds[0].footer.text.split(' · ').at(-2); // before the /help reminder
const changed = (id, matchId, daysAgo, edit) => {
  const raw = structuredClone(fixture.find((m) => m.matchId === id));
  const copy = { ...raw, matchId, timestamp: raw.timestamp - daysAgo * 86400 };
  edit?.(copy);
  return copy;
};

// --- /matches ---

test('/matches lists saved matches newest first, with the date history starts', async () => {
  const store = loadDb();
  const { i, reply } = await run(store, { command: 'matches' });
  assert.ok(i.deferred);
  assert.equal(lines(reply).length, 10);
  assert.ok(lines(reply)[0].startsWith('`Dec 24, 3:26 AM` ❌ **L 0–4** vs MCriters (forfeit)'));
  assert.equal(reply.embeds[0].footer.text, 'Page 1 of 1 · 10 matches · saved since Dec 24, 2026 · US Central (CST) · Type /help for all commands');
  assert.equal(component(reply, 'Next ▶'), undefined, 'no buttons when everything fits on one page');
  assert.deepEqual(dropdown(reply).options.map((o) => o.value), newestFirst.map((m) => m.matchId));
  store.close();
});

test('/matches pages with Previous and Next', async () => {
  const store = loadDb(':memory:', manyMatches(3)); // 30 matches
  const { reply: first } = await run(store, { command: 'matches' });
  assert.equal(component(first, '◀ Previous').disabled, true);
  const { reply: second } = await run(store, { button: component(first, 'Next ▶').custom_id });
  assert.match(second.embeds[0].footer.text, /^Page 2 of 3 · 30 matches/);
  assert.ok(lines(second).every((l) => !lines(first).includes(l)));
  const { reply: last } = await run(store, { button: component(second, 'Next ▶').custom_id });
  assert.equal(component(last, 'Next ▶').disabled, true);
  const { reply: back } = await run(store, { button: component(second, '◀ Previous').custom_id });
  assert.deepEqual(lines(back), lines(first));
  store.close();
});

test('/matches filters by result, club and type, alone or together', async () => {
  const store = loadDb();
  for (const [value, icon] of [['W', '✅'], ['D', '➖'], ['L', '❌']]) {
    const { reply } = await run(store, { command: 'matches', options: { result: value } });
    const expected = recentMatches(store.db, CLUB).filter((m) => (value === 'W' ? m.wins : value === 'L' ? m.losses : !m.wins && !m.losses));
    assert.equal(lines(reply).length, expected.length, value);
    assert.ok(lines(reply).every((l) => l.includes(icon)));
  }
  const calm = findOpponent(store.db, CLUB, 'Calm Down');
  const { reply } = await run(store, { command: 'matches', options: { result: 'D', opponent: calm.clubId, type: 'leagueMatch' } });
  assert.equal(reply.embeds[0].title, '🗂️ Match history · draws · league · vs Calm Down');
  assert.match(reply.embeds[0].footer.text, /1 of 10 matches/);
  const { reply: none } = await run(store, { command: 'matches', options: { type: 'friendlyMatch' } });
  assert.equal(none.content, 'No saved matches fit those filters.');
  assert.equal(none.flags, MessageFlags.Ephemeral);
  store.close();
});

test('filters survive paging, even through a restart', async () => {
  const raws = manyMatches(4);
  const { reply } = await run(loadDb(':memory:', raws), { command: 'matches', options: { result: 'W' } });
  const restarted = loadDb(':memory:', raws);
  const { reply: next } = await run(restarted, { button: component(reply, 'Next ▶').custom_id });
  assert.match(next.embeds[0].title, /wins/);
  assert.match(next.embeds[0].footer.text, /^Page 2/);
  assert.ok(lines(next).every((l) => l.includes('✅')));
  restarted.close();
});

test('page buttons from before v2 still work', async () => {
  const store = loadDb(':memory:', manyMatches(3));
  const { reply } = await run(store, { button: 'matches:page:2' });
  assert.match(reply.embeds[0].footer.text, /^Page 3 of 3/);
  assert.equal(matchPage(store.db, CLUB, 99).page, 2, 'too far is clamped');
  assert.equal(matchPage(store.db, CLUB, -3).page, 0);
  store.close();
});

test('the dropdown opens the full report in the same message', async () => {
  const store = loadDb();
  const { i, reply } = await run(store, { select: { id: 'matches:open:m0,,,', values: [NORMAL_WIN] } });
  assert.equal(i.deferOptions, undefined, 'an edit, not a new reply');
  assert.equal(footerId(reply), NORMAL_WIN);
  assert.equal(reply.embeds[0].description, report(store, NORMAL_WIN).embeds[0].description, 'same summary as the match report');
  store.close();
});

// --- /match ---

test('/match opens the latest match', async () => {
  const store = loadDb();
  const { i, reply } = await run(store, { command: 'match' });
  assert.ok(i.deferred);
  assert.equal(footerId(reply), newestFirst[0].matchId);
  assert.equal(component(reply, 'Newer ▶').disabled, true);
  assert.equal(component(reply, '◀ Older').disabled, false);
  store.close();
});

test('Older and Newer step through every match and back, after a restart too', async () => {
  let store = loadDb();
  let { reply } = await run(store, { command: 'match' });
  const seen = [footerId(reply)];
  while (!component(reply, '◀ Older').disabled) {
    store.close();
    store = loadDb();
    ({ reply } = await run(store, { button: component(reply, '◀ Older').custom_id }));
    seen.push(footerId(reply));
  }
  assert.deepEqual(seen, newestFirst.map((m) => m.matchId));
  ({ reply } = await run(store, { button: component(reply, 'Newer ▶').custom_id }));
  assert.equal(footerId(reply), seen.at(-2));
  store.close();
});

test('matches with the same timestamp are both reachable', () => {
  const store = loadDb(':memory:', [changed(DRAW, 'a', 0), changed(DRAW, 'b', 0)]);
  assert.deepEqual({ ...neighbours(store.db, 'b') }, { older: 'a', newer: null });
  assert.deepEqual({ ...neighbours(store.db, 'a') }, { older: null, newer: 'b' });
  store.close();
});

test('stepping away from a red card match clears its alert', async () => {
  const store = loadDb();
  const red = store.db.prepare('SELECT match_id FROM player_stats WHERE red_cards > 0').get().match_id;
  assert.match((await run(store, { select: { id: 'matches:open:m0,,,', values: [red] } })).reply.content, /🟥/);
  const { reply } = await run(store, { button: `match:newer:${red}` });
  assert.equal(reply.content, '');
  store.close();
});

test('/match <opponent> jumps to the most recent meeting, by club ID even after a rename', async () => {
  const rename = (raw) => { Object.entries(raw.clubs).find(([id]) => id !== CLUB)[1].details.name = 'Old Name FC'; };
  const store = loadDb(':memory:', [...fixture, changed(DRAW, 'earlier', 5, rename)]);
  const club = findOpponent(store.db, CLUB, 'Calm Down');
  assert.equal(club.meetings, 2);
  for (const opponent of [club.clubId, 'calm down', 'old name']) {
    assert.equal(footerId((await run(store, { command: 'match', options: { opponent } })).reply), DRAW, opponent);
  }
  store.close();
});

test('club autocomplete searches names and returns club IDs, for /match and /matches', async () => {
  const store = loadDb();
  for (const command of ['match', 'matches']) {
    const { reply } = await run(store, { command, autocomplete: true, focused: 'NADA' });
    assert.deepEqual(reply, [{ name: 'El Nadaplete CF (Dec 24)', value: findOpponent(store.db, CLUB, 'nada').clubId }]);
  }
  assert.equal(opponentClubs(store.db, CLUB, '%').length, 0, '% is not a wildcard');
  store.close();
});

test('autocomplete and dropdown stay inside Discord limits', async () => {
  const raws = Array.from({ length: 40 }, (_, k) => changed(DRAW, `c${k}`, k, (raw) => {
    const [id, club] = Object.entries(raw.clubs).find(([key]) => key !== CLUB);
    club.details.name = `${k} ${'X'.repeat(150)}`;
    delete raw.clubs[id];
    raw.clubs[`9${k}`] = club;
  }));
  const store = loadDb(':memory:', raws);
  const { reply: choices } = await run(store, { command: 'match', autocomplete: true, focused: '' });
  assert.equal(choices.length, 25);
  assert.ok(choices.every((c) => c.name.length <= 100 && c.name.endsWith(')')));
  const { reply } = await run(store, { command: 'matches', options: { result: 'D', opponent: '91', type: 'leagueMatch' } });
  assert.ok(dropdown(reply).options.every((o) => o.label.length <= 100));
  assert.ok(reply.embeds[0].title.length <= 256);
  const { reply: all } = await run(store, { command: 'matches' });
  assert.ok(all.components.flatMap((r) => r.components).every((c) => c.custom_id.length <= 100));
  const label = matchChoiceName({ goals_for: 1, goals_against: 0, wins: 1, opponent: 'X'.repeat(150), timestamp: 1798104411, forfeit: 0 });
  assert.equal(label.length, 100);
  assert.ok(label.endsWith(', Dec 24'), 'date is kept when the name is cut');
  store.close();
});

// --- nothing to show ---

test('unknown clubs and an empty database get a clear private message', async () => {
  const store = loadDb();
  const empty = loadDb(':memory:', []);
  for (const command of ['match', 'matches']) {
    const unknown = (await run(store, { command, options: { opponent: 'Real Madrid' } })).reply;
    assert.match(unknown.content, /no saved match against "Real Madrid"/);
    assert.equal(unknown.flags, MessageFlags.Ephemeral);
    assert.match((await run(empty, { command })).reply.content, /No matches saved yet/);
  }
  store.close();
  empty.close();
});

test('buttons and dropdowns that no longer work say to run the command again', async () => {
  const store = loadDb();
  assert.match((await run(store, { button: 'match:older:gone' })).reply.content, /Run \/match again/);
  assert.match((await run(store, { select: { id: 'matches:open', values: ['gone'] } })).reply.content, /Run \/matches again/);
  assert.match((await run(store, { button: 'something:else' })).reply.content, /Run the command again/);
  store.close();
});

test('/lastmatch is gone', () => {
  assert.ok(!COMMANDS.some((c) => c.name === 'lastmatch'));
});
