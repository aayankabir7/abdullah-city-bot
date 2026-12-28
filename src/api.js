import {
  API_BASE,
  CLUB_ID,
  PLATFORM,
  MAX_RESULT_COUNT,
  REQUEST_TIMEOUT_MS,
  RETRY_ATTEMPTS,
  RETRY_BASE_DELAY_MS,
} from './config.js';

export function matchesUrl(matchType) {
  const params = new URLSearchParams({
    platform: PLATFORM,
    clubIds: CLUB_ID,
    matchType,
    maxResultCount: String(MAX_RESULT_COUNT),
  });
  return `${API_BASE}/clubs/matches?${params}`;
}

export function memberStatsUrl() {
  const params = new URLSearchParams({ platform: PLATFORM, clubId: CLUB_ID });
  return `${API_BASE}/members/stats?${params}`;
}

// Season totals for every club member. Single attempt: this backs a slash
// command, where the user is waiting, so it can't sit through retries.
export async function fetchMemberStats({ fetchImpl = fetch, timeoutMs = REQUEST_TIMEOUT_MS } = {}) {
  const res = await fetchImpl(memberStatsUrl(), { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`EA returned HTTP ${res.status} for member stats`);
  const body = await res.json();
  if (!Array.isArray(body?.members)) throw new Error('Unexpected member stats response: no members list');
  return body;
}

export function clubStatsUrl() {
  return `${API_BASE}/clubs/overallStats?${new URLSearchParams({ platform: PLATFORM, clubIds: CLUB_ID })}`;
}

// The only place EA gives the current division.
export function clubSearchUrl(clubName) {
  return `${API_BASE}/currentSeasonLeaderboard/search?${new URLSearchParams({ platform: PLATFORM, clubName })}`;
}

async function fetchList(url, what, { fetchImpl = fetch, timeoutMs = REQUEST_TIMEOUT_MS } = {}) {
  const res = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`EA returned HTTP ${res.status} for ${what}`);
  const body = await res.json();
  if (!Array.isArray(body)) throw new Error(`Unexpected response for ${what}: not an array`);
  return body;
}

export const fetchClubStats = (opts) => fetchList(clubStatsUrl(), 'club stats', opts);
export const fetchClubSearch = (clubName, opts) => fetchList(clubSearchUrl(clubName), 'club search', opts);

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// One request with Node's default fetch headers. Throws on timeout, network
// error, non-2xx status or a body that isn't a JSON array.
export async function fetchMatches(matchType, { fetchImpl = fetch, timeoutMs = REQUEST_TIMEOUT_MS } = {}) {
  const res = await fetchImpl(matchesUrl(matchType), { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`EA returned HTTP ${res.status} for ${matchType}`);
  const body = await res.json();
  if (!Array.isArray(body)) throw new Error(`Unexpected response for ${matchType}: not an array`);
  return body;
}

// Retries with exponential backoff and jitter: 30s, 60s, 120s... by default.
export async function fetchMatchesWithRetry(matchType, {
  attempts = RETRY_ATTEMPTS,
  baseDelayMs = RETRY_BASE_DELAY_MS,
  log = console.warn,
  ...opts
} = {}) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fetchMatches(matchType, opts);
    } catch (err) {
      if (attempt >= attempts) throw err;
      const delay = baseDelayMs * 2 ** (attempt - 1) * (1 + Math.random() * 0.25);
      log(`${matchType}: ${err.message} (attempt ${attempt}/${attempts}), retrying in ${Math.round(delay / 1000)}s`);
      await sleep(delay);
    }
  }
}
