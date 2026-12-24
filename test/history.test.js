import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MessageFlags } from 'discord.js';
import { handleInteraction, matchChoiceName } from '../src/commands.js';
import { searchMatches, matchPage } from '../src/queries.js';
import { fmtDateTime, fmtDay, fromEpoch } from '../src/format.js';
import { seasonEmbed, parseMemberStats } from '../src/season.js';
import {
  fixture, CLUB, NORMAL_WIN, DRAW, FORFEIT_LOSS, loadDb, manyMatches, report, embedText, fakeInteraction, memberFixture,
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

// --- /matches ---

test('/matches lists the last 10 saved matches, newest first', async () => {
  const store = loadDb();
  const i = fakeInteraction({ command: 'matches' });
  await handleInteraction(i, store.db);
  const { embeds, components } = i.replies[0];
  const lines = embeds[0].description.split('\n');
  assert.equal(lines.length, 10);
  assert.ok(lines[0].includes('❌ **L 0–4** vs MCriters (forfeit)'), lines[0]);
  assert.ok(lines[0].startsWith('`Dec 24, 3:26 AM`'));
  assert.ok(lines.find((l) => l.includes('El Nadaplete CF')).includes('✅ **W 8–3**'));
  assert.equal(embeds[0].footer.text, 'Page 1 of 1 · 10 matches saved · times in US Central (CST)');
  assert.deepEqual(components, [], 'no buttons when everything fits on one page');
  store.close();
});

test('/matches pages through older matches with buttons', async () => {
  const store = loadDb(':memory:', manyMatches(3)); // 30 matches
  const first = fakeInteraction({ command: 'matches' });
  await handleInteraction(first, store.db);
  const [newer, older] = first.replies[0].components[0].components;
  assert.equal(newer.disabled, true);
  assert.equal(older.disabled, false);
  assert.match(first.replies[0].embeds[0].footer.text, /^Page 1 of 3 · 30 matches/);

  const click = fakeInteraction({ button: older.custom_id });
  await handleInteraction(click, store.db);
  const page2 = click.replies[0];
  assert.match(page2.embeds[0].footer.text, /^Page 2 of 3/);
  const page1Lines = first.replies[0].embeds[0].description.split('\n');
  const page2Lines = page2.embeds[0].description.split('\n');
  assert.equal(page2Lines.length, 10);
  assert.ok(page2Lines.every((l) => !page1Lines.includes(l)), 'page 2 shows different matches');

  const last = fakeInteraction({ button: 'matches:page:2' });
  await handleInteraction(last, store.db);
  assert.equal(last.replies[0].components[0].components[1].disabled, true, 'Older disabled on the last page');
  store.close();
});

test('an out-of-range page from an old button is clamped', () => {
  const store = loadDb();
  assert.equal(matchPage(store.db, CLUB, 7).page, 0);
  assert.equal(matchPage(store.db, CLUB, -3).page, 0);
  store.close();
});

// --- /match ---

test('/match autocomplete labels read like "8-3 W vs El Nadaplete CF, Dec 24"', async () => {
  const store = loadDb();
  const i = fakeInteraction({ command: 'match', autocomplete: true, focused: 'nada' });
  await handleInteraction(i, store.db);
  assert.deepEqual(i.replies[0], [{ name: '8-3 W vs El Nadaplete CF, Dec 24', value: NORMAL_WIN }]);
  store.close();
});

test('/match autocomplete searches by opponent, ignoring case, newest first', async () => {
  const store = loadDb();
  const calm = fakeInteraction({ command: 'match', autocomplete: true, focused: 'CALM' });
  await handleInteraction(calm, store.db);
  assert.deepEqual(calm.replies[0].map((c) => c.value), [DRAW]);

  const all = fakeInteraction({ command: 'match', autocomplete: true, focused: '' });
  await handleInteraction(all, store.db);
  assert.deepEqual(all.replies[0].map((c) => c.value), newestFirst.map((m) => m.matchId));
  assert.equal(all.replies[0][0].name, '0-4 L vs MCriters (forfeit), Dec 24');
  store.close();
});

test('/match autocomplete returns at most 25 choices, each 100 chars or fewer', async () => {
  const store = loadDb(':memory:', manyMatches(3));
  const i = fakeInteraction({ command: 'match', autocomplete: true, focused: '' });
  await handleInteraction(i, store.db);
  assert.equal(i.replies[0].length, 25);
  const long = matchChoiceName({ goals_for: 1, goals_against: 0, wins: 1, opponent: 'X'.repeat(150), timestamp: 1798104411, forfeit: 0 });
  assert.equal(long.length, 100);
  assert.ok(long.endsWith(', Dec 24'), 'date is kept when the name is cut');
});

test('/match shows the same report layout as /lastmatch', async () => {
  const store = loadDb();
  const pick = fakeInteraction({ command: 'match', options: { match: FORFEIT_LOSS } });
  await handleInteraction(pick, store.db);
  const last = fakeInteraction({ command: 'lastmatch' });
  await handleInteraction(last, store.db);
  assert.equal(embedText(pick.replies[0]), embedText(last.replies[0]));

  const older = fakeInteraction({ command: 'match', options: { match: NORMAL_WIN } });
  await handleInteraction(older, store.db);
  assert.equal(older.replies[0].embeds[0].title, '✅ Win 8–3 vs El Nadaplete CF');
  assert.ok(older.replies[0].embeds[0].fields.some((f) => f.name.includes('Review')));
  store.close();
});

test('/match with typed text uses the newest match against that opponent', async () => {
  const store = loadDb();
  const typed = fakeInteraction({ command: 'match', options: { match: 'calm down' } });
  await handleInteraction(typed, store.db);
  assert.equal(typed.replies[0].embeds[0].title, '➖ Draw 1–1 vs Calm Down');

  const missing = fakeInteraction({ command: 'match', options: { match: 'Real Madrid' } });
  await handleInteraction(missing, store.db);
  assert.equal(missing.replies[0].flags, MessageFlags.Ephemeral);
  store.close();
});

test('opponent search treats % and _ literally', () => {
  const store = loadDb();
  assert.equal(searchMatches(store.db, CLUB, '%').length, 0);
  assert.equal(searchMatches(store.db, CLUB, '_').length, 0);
  store.close();
});
