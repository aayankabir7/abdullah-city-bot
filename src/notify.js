import { CLUB_ID } from './config.js';
import { getMatch } from './queries.js';
import { buildMatchReport } from './report.js';

// Posts every match not yet announced, oldest first. A match is claimed in
// the DB before sending; if the send fails the claim is released and posting
// stops so the next check retries in order.
export async function postNewMatches(store, channel, { log = console.log } = {}) {
  let posted = 0;
  for (const matchId of store.unpostedMatchIds()) {
    if (!store.claimPost(matchId)) continue;
    try {
      await channel.send({ ...buildMatchReport(getMatch(store.db, matchId, CLUB_ID), CLUB_ID), allowedMentions: { parse: [] } });
      posted++;
    } catch (err) {
      store.releasePost(matchId);
      log(`could not post match ${matchId}: ${err.message}`);
      break;
    }
  }
  if (posted) log(`posted ${posted} match report${posted === 1 ? '' : 's'} to Discord`);
  return posted;
}

// Runs after each logger check. The very first time the bot runs, everything
// already saved (including that first check) is marked as posted instead of
// flooding the channel. Waits for a clean check so an EA outage on first run
// can't leave an empty baseline.
export async function afterCheck(store, channel, { errors }, { log = console.log } = {}) {
  if (!store.hasPostedBaseline()) {
    if (errors.length) return 0;
    const marked = store.markAllPosted();
    log(`first run: marked ${marked} existing match${marked === 1 ? '' : 'es'} as already posted`);
    return 0;
  }
  return postNewMatches(store, channel, { log });
}
