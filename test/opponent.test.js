import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MessageFlags } from 'discord.js';
import { handleInteraction } from '../src/commands.js';
import { findOpponent } from '../src/queries.js';
import { opponentRecord, MEETINGS_SHOWN } from '../src/opponent.js';
import { fixture, CLUB, NORMAL_WIN, DRAW, FORFEIT_WIN, loadDb, rematch, report, fakeInteraction } from './helpers.js';

const NADA = Object.keys(fixture.find((m) => m.matchId === NORMAL_WIN).clubs).find((id) => id !== CLUB);
const run = async (store, club) => {
  const i = fakeInteraction({ command: 'opponent', options: { club } });
  await handleInteraction(i, store.db);
  return i.replies[0];
};
// The real 8–3 win, then a made-up 1–2 loss (after a rename) and a 2–2 draw.
const series = () => loadDb(':memory:', [
  ...fixture,
  rematch(NORMAL_WIN, 'fake-loss', { daysLater: 2, us: 1, them: 2, name: 'Nada United' }),
  rematch(NORMAL_WIN, 'fake-draw', { daysLater: 4, us: 2, them: 2, name: 'Nada United' }),
]);

test('/opponent adds up record, goals and top scorer by club ID across a rename', async () => {
  const store = series();
  for (const typed of [NADA, 'El Nadaplete CF', 'nada united']) {
    const embed = (await run(store, typed)).embeds[0];
    assert.equal(embed.title, '🆚 Nada United');
    assert.equal(embed.fields[0].value, '1W 1D 1L in 3 matches');
    assert.equal(embed.fields[1].value, '11 for, 7 against');
    assert.equal(embed.fields[2].value, 'AK7 · 12 goals'); // 4 in each copy of the match
    assert.equal(embed.description.split('\n').length, 3);
    assert.match(embed.description.split('\n')[0], /D 2–2/, 'newest first');
    assert.match(embed.footer.text, /^First met Dec 24, 2026/);
  }
  store.close();
});

test('one meeting is flagged as a small sample, and forfeits are pointed out', async () => {
  const store = loadDb();
  const copium = findOpponent(store.db, CLUB, 'C0PIUM FC');
  const embed = (await run(store, copium.clubId)).embeds[0];
  assert.match(embed.footer.text, /includes 1 forfeit · small sample/);
  assert.match(embed.description, /\(forfeit\)/);
  store.close();
});

test('tied top scorers are all named, and nobody scoring is handled', () => {
  const raw = rematch(DRAW, 'x');
  for (const p of Object.values(raw.players[CLUB])) p.goals = '0';
  const none = loadDb(':memory:', [raw]);
  const calm = findOpponent(none.db, CLUB, 'Calm Down').clubId;
  assert.deepEqual(opponentRecord(none.db, CLUB, calm).topScorers, []);
  none.close();
  const two = structuredClone(raw);
  Object.values(two.players[CLUB]).slice(0, 2).forEach((p) => { p.goals = '1'; });
  const tied = loadDb(':memory:', [two]);
  assert.equal(opponentRecord(tied.db, CLUB, calm).topScorers.length, 2);
  tied.close();
});

test('a long list of meetings is cut with a pointer to /matches', async () => {
  const store = loadDb(':memory:', Array.from({ length: 14 }, (_, k) => rematch(DRAW, `fake${k}`, { daysLater: k })));
  const { description } = (await run(store, 'Calm Down')).embeds[0];
  assert.equal(description.split('\n').length, MEETINGS_SHOWN + 1);
  assert.match(description, /and 4 more/);
  store.close();
});

test('an unknown club gets a private message', async () => {
  const store = loadDb();
  const reply = await run(store, 'Real Madrid');
  assert.equal(reply.flags, MessageFlags.Ephemeral);
  assert.match(reply.content, /no saved match/);
  store.close();
});

test('/opponent autocomplete gives club IDs', async () => {
  const store = series();
  const i = fakeInteraction({ command: 'opponent', autocomplete: true, focused: 'nada' });
  await handleInteraction(i, store.db);
  assert.deepEqual(i.replies[0], [{ name: 'Nada United (3 matches, last Dec 28)', value: NADA }]);
  store.close();
});

test('the match report adds one line on earlier meetings only', () => {
  const store = series();
  const text = (id) => report(store, id).embeds[0].description;
  assert.doesNotMatch(text(NORMAL_WIN), /\dW \dD \dL/, 'first meeting');
  assert.match(text('fake-loss'), /1W 0D 0L.*won 8–3 on Dec 24, 2026/);
  assert.match(text('fake-draw'), /1W 0D 1L.*lost 1–2 on Dec 26, 2026/);
  assert.equal(text('fake-draw').match(/\dW \dD \dL/g).length, 1);
  store.close();
});

test('forfeits stay at one line plus who played, even against a known club', () => {
  const store = loadDb(':memory:', [...fixture, rematch(FORFEIT_WIN, 'again', { daysLater: 1 })]);
  assert.equal(report(store, 'again').embeds[0].description.split('\n\n').length, 2);
  assert.doesNotMatch(report(store, 'again').embeds[0].description, /\dW \dD/);
  store.close();
});
