import { MATCH_TYPES } from './config.js';
import { fetchMatchesWithRetry } from './api.js';
import { parseMatch } from './parse.js';
import { setMeta } from './db.js';

// Saved setting: when the last fully successful check started, in Unix seconds.
export const LAST_CHECK_KEY = 'last_check_at';

// Fetches every match type and saves new matches. A failing match type doesn't
// stop the others; failures are returned so the caller can back off.
export async function checkOnce(store, { fetchOpts = {}, log = console.log, now = Date.now } = {}) {
  const startedAt = Math.round(now() / 1000);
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

  if (!errors.length) setMeta(store.db, LAST_CHECK_KEY, startedAt);
  log(`${new Date().toISOString()} saved ${saved} new match${saved === 1 ? '' : 'es'}`);
  return { saved, errors };
}
