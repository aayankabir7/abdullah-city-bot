import { readFileSync } from 'node:fs';
import { POS } from './format.js';

// Gamertag -> { name, number, position }, from config/players.json. position is
// optional and overrides EA's season position on /card. Gamertags match
// whatever the case. Anyone not listed is shown by gamertag.
export function createRoster(entries) {
  const byTag = new Map(Object.entries(entries).map(([tag, p]) => [tag.toLowerCase(), p]));
  const order = [...byTag.keys()];
  const tagByName = new Map(Object.entries(entries).map(([tag, p]) => [p.name.toLowerCase(), tag]));
  // Accepts EA's names ("midfielder") or the short ones ("MID").
  const readPosition = (value) => Object.entries(POS)
    .find(([long, short]) => [long, short.toLowerCase()].includes(String(value ?? '').trim().toLowerCase()))?.[0] ?? null;
  const find = (tag) => byTag.get(String(tag ?? '').toLowerCase());
  return {
    displayName: (tag) => find(tag)?.name ?? tag,
    // Accepts what someone typed: a display name becomes the gamertag.
    gamertagOf: (typed) => tagByName.get(String(typed ?? '').trim().toLowerCase()) ?? typed,
    // Place in the config file, or null.
    rosterIndex: (tag) => { const i = order.indexOf(String(tag ?? '').toLowerCase()); return i < 0 ? null : i; },
    positionOverride: (tag) => readPosition(find(tag)?.position),
    shirtNumber: (tag) => find(tag)?.number ?? null,
  };
}

// A typo in the config file must not stop the bot, so it falls back to gamertags.
export function loadRoster(file = new URL('../config/players.json', import.meta.url), log = console.error) {
  try {
    return createRoster(JSON.parse(readFileSync(file, 'utf8')));
  } catch (err) {
    log(`could not read config/players.json, using gamertags: ${err.message}`);
    return createRoster({});
  }
}

export const { displayName, gamertagOf, positionOverride, rosterIndex, shirtNumber } = loadRoster();
