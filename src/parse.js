// EA sends nearly every number as a string ("2775", "8.60"). Returns null for
// missing or non-numeric values so they land in SQLite as NULL, not NaN.
export function toNum(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

const toFlag = (value) => (toNum(value) === 1 ? 1 : 0);

export function parseMatch(raw, matchType) {
  const matchId = String(raw.matchId);

  const clubs = Object.entries(raw.clubs ?? {}).map(([clubId, c]) => ({
    matchId,
    clubId,
    name: c.details?.name ?? null,
    goals: toNum(c.goals),
    goalsAgainst: toNum(c.goalsAgainst),
    wins: toNum(c.wins),
    losses: toNum(c.losses),
    ties: toNum(c.ties),
    result: toNum(c.result),
    winnerByDnf: toFlag(c.winnerByDnf),
  }));

  const players = [];
  for (const [clubId, roster] of Object.entries(raw.players ?? {})) {
    for (const [playerId, p] of Object.entries(roster)) {
      const secondsPlayed = toNum(p.secondsPlayed);
      // EA gives players who never got on the pitch a placeholder 3.0 rating.
      const didNotPlay = !secondsPlayed;
      players.push({
        matchId,
        clubId,
        playerId,
        playerName: p.playername ?? null,
        pos: p.pos ?? null,
        didNotPlay: didNotPlay ? 1 : 0,
        rating: didNotPlay ? null : toNum(p.rating),
        secondsPlayed,
        goals: toNum(p.goals),
        assists: toNum(p.assists),
        shots: toNum(p.shots),
        passesMade: toNum(p.passesmade),
        passAttempts: toNum(p.passattempts),
        tacklesMade: toNum(p.tacklesmade),
        tackleAttempts: toNum(p.tackleattempts),
        saves: toNum(p.saves),
        redCards: toNum(p.redcards),
        cleanSheetsAny: toNum(p.cleansheetsany),
        mom: toFlag(p.mom),
      });
    }
  }

  return {
    match: {
      matchId,
      matchType,
      timestamp: toNum(raw.timestamp),
      forfeit: clubs.some((c) => c.winnerByDnf) ? 1 : 0,
      rawJson: JSON.stringify(raw),
    },
    clubs,
    players,
  };
}
