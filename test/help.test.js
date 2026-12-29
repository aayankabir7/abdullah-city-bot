import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { ApplicationCommandOptionType as Type, MessageFlags } from 'discord.js';
import { COMMANDS, DISCORD_COMMANDS, GROUPS, handleInteraction } from '../src/commands.js';
import { footedChannel, withHelpFooter, HELP_FOOTER } from '../src/footer.js';
import { helpCommandReply, helpReply } from '../src/help.js';
import { announceMilestones, recordMilestones } from '../src/milestones.js';
import { afterCheck } from '../src/notify.js';
import { createRecapper, CONTINUED } from '../src/recap.js';
import { createCooldown } from '../src/runner.js';
import { parseMemberStats, saveSeason } from '../src/season.js';
import { latestSession } from '../src/sessions.js';
import { parseMatch } from '../src/parse.js';
import { CLUB, fixture, quiet, loadDb, manyMatches, memberFixture, fakeChannel, fakeInteraction } from './helpers.js';

// --- definitions ---

test('every command has a group and a description, and an example if it takes options', () => {
  for (const c of COMMANDS) {
    const fix = `/${c.name}: add this to its definition in src/commands.js`;
    assert.ok(GROUPS.includes(c.group), `${fix}: group, one of ${GROUPS.join(', ')}`);
    assert.ok(c.description?.trim(), `${fix}: description`);
    assert.ok(c.description.length <= 100, `${fix}: description of 100 characters at most`);
    if (!c.options?.length) continue;
    assert.ok(c.example?.startsWith(`/${c.name} `), `${fix}: example`);
    const used = [...c.example.matchAll(/(\w+): /g)].map((m) => m[1]);
    assert.ok(used.length, `${fix}: example that uses an option`);
    for (const name of used) assert.ok(c.options.some((o) => o.name === name), `${fix}: example with real options, not "${name}"`);
    for (const o of c.options) {
      assert.ok(o.description?.trim(), `${fix}: description for ${o.name}`);
      if (o.required) assert.ok(used.includes(o.name), `${fix}: example with the required ${o.name}`);
      const value = c.example.match(new RegExp(`${o.name}: (.+?)(?= \\w+: |$)`))?.[1];
      if (value && o.choices) assert.ok(o.choices.some((x) => x.name === value), `${fix}: example with a real choice, not "${value}"`);
    }
  }
});

test('the README lists every command', () => {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  for (const { name } of COMMANDS) assert.match(readme, new RegExp(`\\| \`/${name}[ \`]`), `/${name} is missing from the README`);
});

test('Discord gets the same commands without the /help parts', () => {
  assert.deepEqual(DISCORD_COMMANDS.map((c) => c.name), COMMANDS.map((c) => c.name));
  for (const c of DISCORD_COMMANDS) assert.ok(Object.keys(c).every((k) => ['name', 'description', 'options'].includes(k)), c.name);
});

// --- /help ---

const menu = (message) => message.components[0].components[0];
const click = async (spec, db = null) => {
  const i = fakeInteraction({ ...spec, user: { id: 'someone', name: 'Else' } });
  await handleInteraction(i, db);
  return i;
};

test('/help is public and lists every command by group, with examples', async () => {
  const i = await click({ command: 'help' });
  const [message] = i.replies;
  assert.equal(message.flags, undefined);
  const { description } = message.embeds[0];
  for (const c of COMMANDS) {
    assert.ok(description.includes(`**/${c.name}** · ${c.description}`));
    if (c.example) assert.ok(description.includes(c.example));
  }
  const at = GROUPS.map((g) => description.indexOf(`**${g}**`));
  assert.ok(at.every((x, k) => x >= 0 && (k === 0 || x > at[k - 1])));
  assert.deepEqual(new Set(menu(message).options.map((o) => o.value)), new Set(COMMANDS.map((c) => c.name)));
});

test('a new command shows up by itself, and more than 25 get a second dropdown', () => {
  const extra = Array.from({ length: 30 }, (_, k) => ({ name: `new${k}`, group: 'Club', description: `Thing ${k}` }));
  const message = helpReply([...COMMANDS, ...extra], GROUPS);
  assert.match(message.embeds[0].description, /\*\*\/new29\*\* · Thing 29/);
  assert.deepEqual(message.components.map((r) => r.components[0].options.length), [25, COMMANDS.length + 5]);
  assert.notEqual(message.components[0].components[0].custom_id, message.components[1].components[0].custom_id);
  assert.ok(message.embeds[0].description.length <= 4096);
});

test('the dropdown opens each command in the same message, and Back returns to the list', async () => {
  const [list] = (await click({ command: 'help' })).replies;
  for (const c of COMMANDS) {
    // Every click is a fresh call with only the ID to go on, as after a restart.
    const opened = await click({ select: { id: menu(list).custom_id, values: [c.name] } });
    assert.deepEqual([opened.deferred, opened.deferOptions, opened.replies.length], [true, undefined, 1]);
    const { embeds: [embed], components } = opened.replies[0];
    assert.equal(embed.title, `📖 /${c.name}`);
    assert.ok(embed.description.startsWith(`${c.description}.`));
    const [options, example] = embed.fields.map((f) => f.value);
    for (const o of c.options ?? []) assert.ok(options.includes(`**${o.name}**`) && options.includes(o.description));
    assert.ok(example.includes(c.example ?? `/${c.name}`));
    assert.ok(embed.fields.every((f) => f.value.length <= 1024));
    const back = await click({ button: components[0].components[0].custom_id });
    assert.deepEqual(back.replies[0], list);
  }
  const { embeds: [matches] } = helpCommandReply(COMMANDS, 'matches');
  assert.match(matches.fields[0].value, /\*\*result\*\* \(optional\) · Only wins, draws or losses\. Choices: Wins, Draws, Losses\./);
  const gone = (await click({ select: { id: 'help:open:0', values: ['gone'] } })).replies[0];
  assert.equal(gone.flags, MessageFlags.Ephemeral);
  assert.match(gone.content, /Run \/help again/);
});

// --- the reminder ---

const reminders = (payload) => JSON.stringify([payload.content, payload.embeds]).split(HELP_FOOTER).length - 1;
const assertReminded = (payload, what) => {
  assert.equal(reminders(payload), 1, `${what} should have the /help reminder once`);
  if (payload.embeds?.length && !payload.files) {
    assert.ok(payload.embeds.at(-1).footer.text.endsWith(HELP_FOOTER), what);
  }
};

test('the reminder goes after a footer, under text or below an image, and only once', () => {
  assert.equal(withHelpFooter({ embeds: [{ title: 'x', footer: { text: 'Page 1 of 2' } }] }).embeds[0].footer.text, `Page 1 of 2 · ${HELP_FOOTER}`);
  assert.equal(withHelpFooter({ embeds: [{ title: 'x' }] }).embeds[0].footer.text, HELP_FOOTER);
  assert.equal(withHelpFooter({ content: 'Hi' }).content, `Hi\n-# ${HELP_FOOTER}`);
  assert.deepEqual(withHelpFooter({ files: ['png'] }), { files: ['png'], embeds: [{ description: `-# ${HELP_FOOTER}` }] });
  const alert = withHelpFooter({ content: '🟥', embeds: [{ title: 'a' }, { title: 'b' }] });
  assert.deepEqual([alert.content, alert.embeds[0].footer, alert.embeds[1].footer.text], ['🟥', undefined, HELP_FOOTER]);
  assert.deepEqual(withHelpFooter(alert), alert);
  const original = { embeds: [{ title: 'x' }] };
  withHelpFooter(original);
  assert.equal(original.embeds[0].footer, undefined, 'the payload passed in is not changed');
});

// Everything the handler might need, with all of it answering.
function setup() {
  const store = loadDb(':memory:', manyMatches(3));
  const members = parseMemberStats(memberFixture);
  saveSeason(store.db, { members, fetchedAt: Date.now() });
  const session = latestSession(store.db, CLUB);
  return {
    store,
    services: {
      season: async () => ({ members, fetchedAt: Date.now(), stale: false }),
      update: async () => ({ saved: 0, posted: 0, errors: [] }),
      updateCooldown: createCooldown(0),
      sessionEnder: { end: async () => ({ status: 'ended', session, recap: 'posted', channelId: '1' }) },
    },
    card: members.find((m) => m.games > 0).name,
  };
}
// A value for any option, so a new command is covered without changing this test.
const valueFor = (command, o, card) => {
  if (o.choices) return o.choices[0].value;
  if (o.type === Type.Boolean) return true;
  if (command.name === 'card') return card;
  if (o.name === 'player' || o.name === 'who') return '2punchz';
  if (o.name === 'opponent' || o.name === 'club') return 'El Nadaplete CF';
  return command.example.match(new RegExp(`${o.name}: (.+?)(?= \\w+: |$)`))?.[1];
};

test('every command, and everything reached from its buttons and dropdowns, has the reminder', async () => {
  const { store, services, card } = setup();
  const run = async (spec) => { const i = fakeInteraction(spec); await handleInteraction(i, store.db, services); return i.replies[0]; };
  for (const command of COMMANDS.filter((c) => c.name !== 'help')) {
    for (const given of [command.options?.filter((o) => o.required) ?? [], command.options ?? []]) {
      const options = Object.fromEntries(given.map((o) => [o.name, valueFor(command, o, card)]));
      let message = await run({ command: command.name, options });
      assert.equal(message.flags, undefined, `/${command.name} ${JSON.stringify(options)} worked: ${message.content}`);
      assertReminded(message, `/${command.name}`);
      const queue = [message];
      for (let opened = 0; queue.length && opened < 6; opened++) {
        message = queue.shift();
        for (const c of (message.components ?? []).flatMap((r) => r.components).filter((x) => !x.disabled)) {
          const next = await run(c.options ? { select: { id: c.custom_id, values: [c.options[0].value] } } : { button: c.custom_id });
          assertReminded(next, c.custom_id);
          queue.push(next);
        }
      }
    }
  }
  store.close();
});

test('everything the bot posts by itself has the reminder: reports, recaps, edits and milestones', async () => {
  const store = loadDb(':memory:', fixture.slice(0, 1));
  const channel = fakeChannel();
  const wrapped = footedChannel({ id: '1', send: (p) => channel.send(p), messages: channel.messages });
  await afterCheck(store, wrapped, { errors: [] }, quiet); // the first run posts nothing
  for (const raw of fixture) store.saveMatch(parseMatch(raw, 'leagueMatch'));
  await afterCheck(store, wrapped, { errors: [] }, quiet);
  const reports = channel.messages.length;
  assert.ok(reports > 0, 'match reports were posted');
  const session = latestSession(store.db, CLUB);
  const recapper = createRecapper({ store, clubId: CLUB, channel: wrapped, runCheck: async () => {}, setTimer: () => 1, clearTimer: () => {}, log: () => {} });
  assert.equal(await recapper.post(session), 'posted');
  await wrapped.messages.edit('msg1', { content: CONTINUED, embeds: [] });
  recordMilestones(store.db, [{ name: 'Al', goals: 40, assists: 0, games: 0 }]);
  await announceMilestones({ db: store.db, season: async () => ({ members: [{ name: 'Al', goals: 51, assists: 0, games: 0 }] }), channel: wrapped, log: () => {} });
  assert.equal(channel.messages.length, reports + 2);
  for (const m of [...channel.messages, ...channel.edits.map((e) => e.payload)]) assertReminded(m, m.embeds[0]?.title ?? m.content);
  store.close();
});

test('nothing can go around it: the bot only posts through the wrapped channel', () => {
  const bot = readFileSync(new URL('../src/bot.js', import.meta.url), 'utf8');
  assert.match(bot, /const channel = footedChannel\(found\);/);
  assert.equal(bot.match(/\bfound\b/g).length, 4, 'the raw channel is only fetched, checked and wrapped');
  for (const file of readdirSync(new URL('../src/', import.meta.url)).filter((f) => f !== 'footer.js')) {
    const code = readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8');
    for (const [, target] of code.matchAll(/(\w+)\.(?:send|messages\.edit)\(/g)) assert.equal(target, 'channel', `${file} posts through ${target}`);
    if (file !== 'commands.js') assert.doesNotMatch(code, /\.(?:reply|editReply|followUp)\(/, `${file} replies outside handleInteraction`);
  }
});

test('private errors and /help leave it out, but /endsession confirms with it', async () => {
  const { store, services } = setup();
  const run = async (spec, extra = {}, message) => {
    const i = Object.assign(fakeInteraction(spec), { message });
    await handleInteraction(i, store.db, { ...services, ...extra });
    return i.replies[0];
  };
  const none = [
    { command: 'match', options: { opponent: 'Real Madrid' } }, { command: 'matches', options: { type: 'friendlyMatch' } },
    { command: 'form', options: { player: 'Nobody' } }, { button: 'match:older:gone' }, { command: 'help' },
    { button: 'help:list' }, { select: { id: 'help:open:0', values: ['match'] } },
  ];
  for (const spec of none) assert.equal(reminders(await run(spec)), 0, JSON.stringify(spec));

  const failing = { sessionEnder: { end: async () => { throw new Error('x'); }, endAnyway: async () => ({ status: 'stale' }) } };
  const { error } = console;
  console.error = () => {};
  try { assert.equal(reminders(await run({ command: 'endsession' }, failing)), 0); } finally { console.error = error; }
  // Pressing a button on a private message keeps it private.
  const privateMessage = { flags: { bitfield: MessageFlags.Ephemeral } };
  assert.equal(reminders(await run({ button: 'endsession:anyway:x:1' }, failing, privateMessage)), 0);
  assert.equal(reminders(await run({ command: 'endsession' })), 1);
  store.close();
});
