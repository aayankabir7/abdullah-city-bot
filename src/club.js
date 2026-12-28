import { fetchClubSearch, fetchClubStats, sleep } from './api.js';
import { CLUB_ID } from './config.js';
import { toNum } from './parse.js';

export const CLUB_REFRESH_MS = 24 * 60 * 60 * 1000;

// Combines EA's two answers. Throws if any number is missing, so a partial
// answer never replaces a good saved copy.
export function parseClubRecord(stats, search, clubId = CLUB_ID) {
  const ours = (list) => list.find((c) => String(c.clubId) === clubId);
  const overall = ours(stats);
  const season = ours(search);
  if (!overall || !season) throw new Error(`our club is missing from EA's ${overall ? 'club search' : 'club stats'}`);
  const record = {
    division: toNum(season.currentDivision),
    bestDivision: toNum(overall.bestDivision),
    won: toNum(overall.wins),
    drawn: toNum(overall.ties),
    lost: toNum(overall.losses),
    goalsFor: toNum(overall.goals),
    goalsAgainst: toNum(overall.goalsAgainst),
  };
  const missing = Object.keys(record).filter((key) => record[key] === null);
  if (missing.length) throw new Error(`EA's club record has no ${missing.join(', ')}`);
  return record;
}

const COLUMNS = {
  division: 'division', best_division: 'bestDivision', won: 'won', drawn: 'drawn', lost: 'lost', goals_for: 'goalsFor', goals_against: 'goalsAgainst',
};

export function saveClubRecord(db, record, { clubId = CLUB_ID, fetchedAt = Date.now() } = {}) {
  db.prepare(`INSERT OR REPLACE INTO club_record (club_id, ${Object.keys(COLUMNS).join(', ')}, fetched_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(clubId, ...Object.values(COLUMNS).map((key) => record[key]), fetchedAt);
}

// The last good copy, or null.
export function savedClubRecord(db, clubId = CLUB_ID) {
  const row = db.prepare('SELECT * FROM club_record WHERE club_id = ?').get(clubId);
  return row ? Object.fromEntries(Object.entries(COLUMNS).map(([column, key]) => [key, row[column]])) : null;
}

// EA's search goes by name, so use the one in our newest match.
const clubName = (db, clubId) => db.prepare(`
  SELECT c.name FROM match_clubs c JOIN matches m USING (match_id)
  WHERE c.club_id = ? AND c.name IS NOT NULL ORDER BY m.timestamp DESC, m.match_id DESC LIMIT 1`).get(clubId)?.name ?? 'Abdullah City';

// Keeps the saved record fresh: call refresh() at startup and onCheck() after
// every match check. It fetches after new matches, otherwise at most once a day,
// counting failed tries. Neither throws, and onCheck doesn't wait for EA.
export function createClubUpdater(db, {
  clubId = CLUB_ID, fetchOpts = {}, retryDelayMs = 3000, now = Date.now, log = console.log,
} = {}) {
  let lastTry = -Infinity;
  let running = null;
  let again = false;

  async function fetchRecord() {
    const [stats, search] = await Promise.all([fetchClubStats(fetchOpts), fetchClubSearch(clubName(db, clubId), fetchOpts)]);
    return parseClubRecord(stats, search, clubId);
  }

  async function run() {
    do {
      again = false;
      lastTry = now();
      try {
        const record = await fetchRecord().catch(() => sleep(retryDelayMs).then(fetchRecord));
        saveClubRecord(db, record, { clubId, fetchedAt: now() });
        log(`saved club record: ${record.won}W ${record.drawn}D ${record.lost}L, division ${record.division}`);
      } catch (err) {
        log(`could not update the club record, keeping the last one: ${err.message}`);
      }
    } while (again);
  }

  function refresh() {
    // A match found mid-fetch may not be in that answer, so fetch once more.
    if (running) again = true;
    else running = run().finally(() => { running = null; });
    return running;
  }

  return {
    refresh,
    onCheck({ saved = 0 } = {}) {
      if (saved > 0 || now() - lastTry >= CLUB_REFRESH_MS) refresh();
    },
  };
}
