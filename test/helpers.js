// Shared test setup: the saved league fixture, an in-memory DB loaded with it,
// and fakes for the Discord objects the bot talks to.
import { readFileSync } from 'node:fs';
import { openDb } from '../src/db.js';
import { parseMatch } from '../src/parse.js';
import { getMatch } from '../src/queries.js';
import { buildMatchReport } from '../src/report.js';

export const fixture = JSON.parse(readFileSync(new URL('./fixtures/leagueMatch.json', import.meta.url)));
export const memberFixture = JSON.parse(readFileSync(new URL('./fixtures/memberStats.json', import.meta.url)));
export const CLUB = '1997197';
export const FORFEIT_LOSS = '276532102610167'; // MCriters won by DNF; itzUzy + Sick_Meerkat DNP
export const FORFEIT_WIN = '276026861580201'; // C0PIUM FC quit
export const NORMAL_WIN = '276140761000175'; // 8–3 vs El Nadaplete CF
export const DRAW = '275928965320465'; // 1–1 vs Calm Down
export const quiet = { log: () => {} };

export function loadDb(path = ':memory:', raws = fixture) {
  const store = openDb(path);
  for (const raw of raws) store.saveMatch(parseMatch(raw, 'leagueMatch'));
  return store;
}

// The fixture repeated with fresh IDs and earlier timestamps, for paging tests.
export function manyMatches(copies) {
  const out = [];
  for (let c = 0; c < copies; c++) {
    for (const raw of fixture) {
      out.push({ ...structuredClone(raw), matchId: `${raw.matchId}${c}`, timestamp: raw.timestamp - c * 86400 });
    }
  }
  return out;
}

// A made-up meeting based on a real one, for repeat opponents. In-memory use only.
export function rematch(id, matchId, { daysLater = 0, us, them, name } = {}) {
  const raw = structuredClone(fixture.find((m) => m.matchId === id));
  const ours = raw.clubs[CLUB];
  const [, theirs] = Object.entries(raw.clubs).find(([key]) => key !== CLUB);
  if (name) theirs.details.name = name;
  if (us !== undefined) {
    const flags = (gf, ga) => ({ goals: String(gf), goalsAgainst: String(ga), wins: String(+(gf > ga)), losses: String(+(gf < ga)), ties: String(+(gf === ga)) });
    Object.assign(ours, flags(us, them));
    Object.assign(theirs, flags(them, us));
  }
  return { ...raw, matchId, timestamp: raw.timestamp + daysLater * 86400 };
}

export const report = (store, id) => buildMatchReport(getMatch(store.db, id, CLUB), CLUB);
export const embedText = (payload) => JSON.stringify(payload);
export const field = (payload, prefix) => payload.embeds[0].fields.find((f) => f.name.includes(prefix));

export const jsonResponse = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

// Records each send; match reports are identified by the ID at the end of the footer.
export function fakeChannel({ failOn = new Set(), failAll = false } = {}) {
  const sent = [];
  const messages = [];
  // Discord's channel.messages.edit; edits are kept by message ID.
  const edits = [];
  let editError = null;
  Object.defineProperty(messages, 'edit', {
    value: async (id, payload) => { if (editError) throw editError; edits.push({ id, payload }); },
  });
  return {
    edits,
    // What each message says now, edits included.
    live: () => messages.map((m, i) => edits.findLast((e) => e.id === `msg${i + 1}`)?.payload ?? m),
    failEdits(err) { editError = err; },
    sent,
    messages,
    async send(payload) {
      const id = payload.embeds?.[0]?.footer?.text?.split(' · ').at(-1);
      if (failAll || failOn.has(id)) throw new Error('Discord is down');
      sent.push(id);
      messages.push(payload);
      return { id: `msg${messages.length}` };
    },
  };
}

export function fakeInteraction({
  command, options = {}, autocomplete = false, focused = '', button = null, select = null, user = { id: 'u1', name: 'Tester' },
}) {
  const replies = [];
  return {
    replies,
    id: `i${Math.random().toString().slice(2, 10)}`,
    commandName: command,
    customId: button ?? select?.id,
    values: select?.values,
    user: { id: user.id, username: user.name, displayName: user.name },
    member: { displayName: user.name },
    isAutocomplete: () => autocomplete,
    isButton: () => button !== null,
    isStringSelectMenu: () => select !== null,
    isChatInputCommand: () => !autocomplete && button === null && select === null,
    options: { getString: (key) => options[key] ?? null, getBoolean: (key) => options[key] ?? null, getFocused: () => focused },
    deferred: false,
    reply: async (payload) => replies.push(payload),
    respond: async (choices) => replies.push(choices),
    update: async (payload) => replies.push(payload),
    async deferReply(options) { this.deferred = true; this.deferOptions = options; },
    async deferUpdate() { this.deferred = true; },
    editReply: async (payload) => replies.push(payload),
  };
}
