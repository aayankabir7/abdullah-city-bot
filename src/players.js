import { readFileSync } from 'node:fs';

// Gamertag -> { name, number }, from config/players.json. Gamertags match
// whatever the case. Anyone not listed is shown by gamertag.
export function createRoster(entries) {
  const byTag = new Map(Object.entries(entries).map(([tag, p]) => [tag.toLowerCase(), p]));
  const find = (tag) => byTag.get(String(tag ?? '').toLowerCase());
  return {
    displayName: (tag) => find(tag)?.name ?? tag,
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

export const { displayName, shirtNumber } = loadRoster();
