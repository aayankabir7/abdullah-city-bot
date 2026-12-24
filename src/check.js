import { MATCH_TYPES } from './config.js';
import { fetchMatchesWithRetry } from './api.js';
import { parseMatch } from './parse.js';

// Fetches every match type and saves new matches. A failing match type doesn't
// stop the others; failures are returned so the caller can back off.
export async function checkOnce(store, { fetchOpts = {}, log = console.log } = {}) {
  let saved = 0;
  const errors = [];

  for (const matchType of MATCH_TYPES) {
    let matches;
    try {
      matches = await fetchMatchesWithRetry(matchType, fetchOpts);
    } catch (err) {
      errors.push({ matchType, err });
      log(`${matchType}: giving up for this check: ${err.message}`);
      continue;
    }
    for (const raw of matches) {
      if (store.saveMatch(parseMatch(raw, matchType))) saved++;
    }
  }

  log(`${new Date().toISOString()} saved ${saved} new match${saved === 1 ? '' : 'es'}`);
  return { saved, errors };
}
