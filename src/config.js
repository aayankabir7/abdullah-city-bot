export const API_BASE = 'https://proclubs.ea.com/api/fc';
export const CLUB_ID = '1997197';
export const PLATFORM = 'common-gen5';
export const MATCH_TYPES = ['leagueMatch', 'playoffMatch', 'friendlyMatch'];
export const MAX_RESULT_COUNT = 10;

export const DB_PATH = process.env.DB_PATH || 'matches.db';
export const BACKUP_DIR = process.env.BACKUP_DIR || 'backups';
// Name of the single-instance lock; tests override it.
export const LOCK_NAME = process.env.ACB_LOCK_NAME || 'abdullah-city-bot';

export const POLL_INTERVAL_MS = 30 * 60 * 1000;
// Upper bound on the poll interval while EA keeps failing.
export const MAX_POLL_INTERVAL_MS = 2 * 60 * 60 * 1000;

// A session ends this long after its last match, or with /endsession.
export const SESSION_END_S = 60 * 60;
// If another match starts within this long of the session's last one, the
// session reopens. After that it's a new session.
export const SESSION_REOPEN_S = 3 * 60 * 60;

export const REQUEST_TIMEOUT_MS = 15_000;
export const RETRY_ATTEMPTS = 4;
export const RETRY_BASE_DELAY_MS = 30_000;

// /update: someone is waiting on the reply, so retry once, quickly.
export const UPDATE_FETCH_OPTS = { attempts: 2, baseDelayMs: 3_000 };
export const UPDATE_COOLDOWN_MS = 60_000;

// The desk clock's feed. The clock's firmware expects this port.
export const CLOCK_PORT = 3000;
