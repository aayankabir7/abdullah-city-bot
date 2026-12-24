export const API_BASE = 'https://proclubs.ea.com/api/fc';
export const CLUB_ID = '1997197';
export const PLATFORM = 'common-gen5';
export const MATCH_TYPES = ['leagueMatch', 'playoffMatch', 'friendlyMatch'];
export const MAX_RESULT_COUNT = 10;

export const DB_PATH = process.env.DB_PATH || 'matches.db';

export const POLL_INTERVAL_MS = 15 * 60 * 1000;
// Upper bound on the poll interval while EA keeps failing.
export const MAX_POLL_INTERVAL_MS = 2 * 60 * 60 * 1000;

export const REQUEST_TIMEOUT_MS = 15_000;
export const RETRY_ATTEMPTS = 4;
export const RETRY_BASE_DELAY_MS = 30_000;
