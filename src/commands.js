import { ApplicationCommandOptionType, ComponentType, MessageFlags } from 'discord.js';
import { EMBED } from './colors.js';
import { CLUB_ID, UPDATE_COOLDOWN_MS } from './config.js';
import {
  getMatch, latestMatchId, playerForm, playerNames, leaderboard, savedMatchSummary, matchPage, neighbours, opponentClubs,
  findOpponent, playerId, allMatches,
  LEADERBOARD_MIN_APPS,
} from './queries.js';
import { buildMatchReport } from './report.js';
import { opponentRecord, opponentEmbed } from './opponent.js';
import { ratingGraph, DEFAULT_RANGE, TEAM } from './graph.js';
import { buildCard, drawCard, cardText } from './card.js';
import { lineupStats, lineupsMessage } from './lineups.js';
import { gradeTable, gradesEmbed } from './grades.js';
import { averageLetter, MIN_GRADED } from './grade.js';
import { resultOf, esc, fmtDay, fmtDate, fmtDayTime, fromEpoch, zoneName } from './format.js';
import { displayName as playerName, gamertagOf } from './players.js';
import { createSeasonCache, seasonEmbed, savedSeason } from './season.js';
import { createCooldown } from './runner.js';
import { backButtons, button, matchesPlace, parsePlace, sessionPlace, sessionsPlace, stepId } from './nav.js';
import { sessionReply, sessionListReply, latestSessionId } from './session-pages.js';
import { endedReply, unreachableReply } from './endsession.js';
import { STATUSES, parseTonightTime, createPoll, setResponse, pollState, tonightMessage, displayName } from './tonight.js';

const defaultSeason = createSeasonCache();
const defaultUpdateCooldown = createCooldown(UPDATE_COOLDOWN_MS);

// Clubs we've faced. The value is the club ID, so a renamed club still matches.
const OPPONENT_OPTION = {
  type: ApplicationCommandOptionType.String, name: 'opponent', required: false, autocomplete: true,
};

export const COMMANDS = [
  {
    name: 'match',
    description: 'Show the latest match report, or our last match against a club',
    options: [{ ...OPPONENT_OPTION, description: 'Jump to our most recent match against this club' }],
  },
  {
    name: 'matches',
    description: 'List every saved match and open any report',
    options: [
      {
        type: ApplicationCommandOptionType.String,
        name: 'result',
        description: 'Only wins, draws or losses',
        required: false,
        choices: [{ name: 'Wins', value: 'W' }, { name: 'Draws', value: 'D' }, { name: 'Losses', value: 'L' }],
      },
      { ...OPPONENT_OPTION, description: 'Only matches against this club' },
      {
        type: ApplicationCommandOptionType.String,
        name: 'type',
        description: 'Only one kind of match',
        required: false,
        choices: [
          { name: 'League', value: 'leagueMatch' }, { name: 'Playoff', value: 'playoffMatch' }, { name: 'Friendly', value: 'friendlyMatch' },
        ],
      },
    ],
  },
  {
    name: 'opponent',
    description: 'Our record against a club',
    options: [{ ...OPPONENT_OPTION, name: 'club', description: 'A club we have faced', required: true }],
  },
  {
    name: 'form',
    description: "Show a player's last 5 matches",
    options: [{
      type: ApplicationCommandOptionType.String,
      name: 'player',
      description: 'Name or gamertag',
      required: true,
      autocomplete: true,
    }],
  },
  {
    name: 'graph',
    description: 'Line graph of match ratings for a player or the team',
    options: [
      { type: ApplicationCommandOptionType.String, name: 'who', description: 'A player, or team', required: true, autocomplete: true },
      {
        type: ApplicationCommandOptionType.String,
        name: 'range',
        description: `How far back (default: last ${DEFAULT_RANGE} matches)`,
        required: false,
        choices: [{ name: `Last ${DEFAULT_RANGE}`, value: 'recent' }, { name: 'All', value: 'all' }],
      },
    ],
  },
  {
    name: 'lineups',
    description: 'Our record with each group and pair of players',
    options: [{ type: ApplicationCommandOptionType.Boolean, name: 'forfeits', description: 'Include forfeits (left out by default)', required: false }],
  },
  {
    name: 'card',
    description: 'Player card from the whole season',
    options: [{ type: ApplicationCommandOptionType.String, name: 'player', description: 'Name or gamertag', required: true, autocomplete: true }],
  },
  { name: 'grades', description: "Everyone's average match grade, and how grades work" },
  { name: 'leaderboard', description: 'Club leaderboard by average rating' },
  { name: 'season', description: "Every player's full season stats from EA" },
  { name: 'update', description: 'Check EA for new matches now' },
  { name: 'session', description: 'Full review of the latest session' },
  { name: 'sessions', description: 'List every session and open any review' },
  { name: 'endsession', description: 'End the current session now and post its recap' },
  {
    name: 'tonight',
    description: "Ask who's playing tonight",
    options: [{
      type: ApplicationCommandOptionType.String,
      name: 'time',
      description: 'Kick-off time in US Central, e.g. 9pm or 21:00',
      required: false,
    }],
  },
];

const NO_PINGS = { parse: [] };
const TYPE_NAME = { leagueMatch: 'league', playoffMatch: 'playoff', friendlyMatch: 'friendly' };
const MATCHES_PER_PAGE = 10;
const RESULT_ICON = { W: '✅', L: '❌', D: '➖' };
const avg = (rows, key) => rows.reduce((sum, r) => sum + (r[key] ?? 0), 0) / rows.length;
const typeTag = (m) => (m.match_type === 'playoffMatch' ? ' · Playoff' : m.match_type === 'friendlyMatch' ? ' · Friendly' : '');

// Dropdown label, e.g. "8-3 W vs El Nadaplete CF, Dec 24". Plain text, max 100 chars.
export function matchChoiceName(m) {
  const forfeit = m.forfeit ? ' (forfeit)' : '';
  const date = `, ${fmtDay(fromEpoch(m.timestamp))}`;
  const label = `${m.goals_for}-${m.goals_against} ${resultOf(m)} vs ${m.opponent ?? 'Unknown'}${forfeit}`;
  return label.slice(0, 100 - date.length) + date;
}

const RESULT_NAME = { W: 'wins', D: 'draws', L: 'losses' };

// Filters travel inside the button IDs, so paging works after a restart.
const pageButtonId = (page, { result, opponent, type }) => `matches:page:${page}:${result ?? ''}:${opponent ?? ''}:${type ?? ''}`;

// One page of match history, with Previous/Next buttons and a dropdown that
// opens a match. saved comes from savedMatchSummary.
export function matchesPageMessage({ rows, total, page, pages }, { filters = {}, opponentName = null, saved }) {
  const lines = rows.map((m) => {
    const r = resultOf(m);
    return `\`${fmtDayTime(fromEpoch(m.timestamp))}\` ${RESULT_ICON[r]} **${r} ${m.goals_for}–${m.goals_against}** vs ${esc(m.opponent)}${m.forfeit ? ' (forfeit)' : ''}${typeTag(m)}`;
  });
  const active = [
    RESULT_NAME[filters.result], filters.type && TYPE_NAME[filters.type], opponentName && `vs ${esc(opponentName)}`,
  ].filter(Boolean);
  const zone = zoneName(rows.length ? fromEpoch(rows[0].timestamp) : new Date());
  const embed = {
    title: `🗂️ Match history${active.length ? ` · ${active.join(' · ')}` : ''}`,
    description: lines.join('\n') || 'No saved matches fit those filters.',
    color: EMBED.matches,
    footer: {
      text: [
        `Page ${page + 1} of ${pages}`,
        active.length ? `${total} of ${saved.count} matches` : `${total} match${total === 1 ? '' : 'es'}`,
        `saved since ${fmtDate(saved.since)}`,
        `US Central (${zone})`,
      ].join(' · '),
    },
  };
  // The empty content clears a red card alert when coming back from a match.
  const message = { content: '', embeds: [embed], components: [] };
  if (rows.length) {
    message.components.push({
      type: ComponentType.ActionRow,
      components: [{
        type: ComponentType.StringSelect,
        custom_id: `matches:open:${matchesPlace(page, filters)}`,
        placeholder: 'Open a match report',
        options: rows.map((m) => ({ label: matchChoiceName(m), value: m.match_id })),
      }],
    });
  }
  if (pages > 1) {
    message.components.push({
      type: ComponentType.ActionRow,
      components: [
        button(pageButtonId(page - 1, filters), '◀ Previous', page === 0),
        button(pageButtonId(page + 1, filters), 'Next ▶', page >= pages - 1),
      ],
    });
  }
  return message;
}

function historyMessage(db, page, filters) {
  const opponentName = filters.opponent ? findOpponent(db, CLUB_ID, filters.opponent)?.name : null;
  return {
    ...matchesPageMessage(matchPage(db, CLUB_ID, page, MATCHES_PER_PAGE, filters), { filters, opponentName, saved: savedMatchSummary(db) }),
    allowedMentions: NO_PINGS,
  };
}

export function formEmbed({ playerName: tag, matches }) {
  const lines = matches.map((m) => {
    const r = resultOf(m);
    const extras = [m.goals && `${m.goals}G`, m.assists && `${m.assists}A`, m.mom && '🏅', m.red_cards && '🟥']
      .filter(Boolean).join(' ');
    return `\`${fmtDay(fromEpoch(m.timestamp))}\` **${r}** ${m.goals_for}–${m.goals_against} vs ${esc(m.opponent)}${m.forfeit ? ' (forfeit)' : ''} · \`${m.grade.letter ?? '–'}\` (EA ${m.rating?.toFixed(1) ?? '–'}${m.grade.none && !m.forfeit ? `, ${m.grade.none}` : ''})${extras ? ` · ${extras}` : ''}`;
  });
  const graded = matches.filter((m) => m.grade.letter);
  const average = graded.length >= MIN_GRADED ? averageLetter(graded.reduce((sum, m) => sum + m.grade.points, 0) / graded.length) : `Needs ${MIN_GRADED} graded matches`;
  return {
    title: `Form: ${esc(playerName(tag))} (last ${matches.length})`,
    description: `${matches.map(resultOf).join(' ')}\n\n${lines.join('\n')}`,
    color: EMBED.matches,
    fields: [
      { name: 'Average grade', value: average, inline: true },
      { name: 'EA average', value: avg(matches, 'rating').toFixed(2), inline: true },
      { name: 'Goals', value: String(matches.reduce((s, m) => s + (m.goals ?? 0), 0)), inline: true },
      { name: 'Assists', value: String(matches.reduce((s, m) => s + (m.assists ?? 0), 0)), inline: true },
    ],
    footer: { text: 'Matches where they did not play are skipped · dates in US Central' },
  };
}

export function leaderboardEmbed(rows, { count, since }) {
  const medals = ['🥇', '🥈', '🥉'];
  const line = (r, prefix) =>
    `${prefix} **${esc(playerName(r.player_name))}** · \`${r.avg_rating.toFixed(2)}\` avg · ${r.apps} app${r.apps === 1 ? '' : 's'} · ${r.goals}G ${r.assists}A · ${r.motm} 🏅`;
  const ranked = rows.filter((r) => r.apps >= LEADERBOARD_MIN_APPS);
  const unranked = rows.filter((r) => r.apps < LEADERBOARD_MIN_APPS);

  const lines = ranked.map((r, i) => line(r, medals[i] ?? `${i + 1}.`));
  if (unranked.length) {
    lines.push('', `**Not enough games** (fewer than ${LEADERBOARD_MIN_APPS} matches)`);
    lines.push(...unranked.map((r) => line(r, '·')));
  }
  return {
    title: '🏆 Leaderboard (average rating)',
    description: lines.join('\n'),
    color: EMBED.leaderboard,
    footer: { text: `Based on ${count} match${count === 1 ? '' : 'es'} saved since ${fmtDate(since)}` },
  };
}

// Reply text for /update from a check result ({ saved, posted, errors }).
export function updateMessage({ saved, posted = 0, errors = [] }) {
  const failed = errors.map((e) => TYPE_NAME[e.matchType] ?? e.matchType ?? 'unknown');
  if (!saved && failed.length === 3) return "Couldn't reach EA right now. Try again in a minute.";
  let text = saved
    ? `Checked EA: found ${saved} new match${saved === 1 ? '' : 'es'}${posted ? ` and posted ${posted} report${posted === 1 ? '' : 's'}` : ''}.`
    : 'Checked EA: no new matches.';
  if (failed.length) text += ` EA didn't respond for ${failed.join(' and ')} matches, so those weren't checked.`;
  return text;
}

// A match report with buttons to step through the others. The buttons name the
// match they sit under, so they work after a restart and find newer matches.
// from is where it was opened (see nav.js), for the Back button.
function matchReply(db, id, from = '') {
  const { older, newer } = neighbours(db, id);
  return {
    content: '', // clears a red card alert when stepping to another match
    ...buildMatchReport(getMatch(db, id, CLUB_ID), CLUB_ID),
    components: [{
      type: ComponentType.ActionRow,
      components: [
        button(stepId('match', 'older', id, from), '◀ Older', !older), button(stepId('match', 'newer', id, from), 'Newer ▶', !newer),
        ...backButtons(from),
      ],
    }],
    allowedMentions: NO_PINGS,
  };
}

const privately = (interaction, content) => interaction.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: NO_PINGS });

// Players matching what's typed, by display name or gamertag. The value is the gamertag.
function playerChoices(db, typed, tags = playerNames(db, CLUB_ID, '', -1)) {
  const start = typed.trim().toLowerCase();
  return tags
    .filter((tag) => [tag, playerName(tag)].some((name) => name.toLowerCase().startsWith(start)))
    .slice(0, 25)
    .map((tag) => ({ name: playerName(tag) === tag ? tag : `${playerName(tag)} (${tag})`, value: tag }));
}

// Clubs we've faced, newest first. The name is cut so the label fits Discord's 100 characters.
function clubChoices(db, typed) {
  return opponentClubs(db, CLUB_ID, typed).slice(0, 25).map((c) => {
    const detail = ` (${c.meetings > 1 ? `${c.meetings} matches, last ` : ''}${fmtDay(fromEpoch(c.lastPlayed))})`;
    return { name: c.name.slice(0, 100 - detail.length) + detail, value: c.clubId };
  });
}

async function handleAutocomplete(interaction, db) {
  const typed = interaction.options.getFocused();
  if (['match', 'matches', 'opponent'].includes(interaction.commandName)) return interaction.respond(clubChoices(db, typed));
  if (interaction.commandName === 'card') {
    return interaction.respond(playerChoices(db, typed, savedSeason(db)?.members.map((m) => m.name)));
  }
  if (interaction.commandName === 'graph' && TEAM.startsWith(typed.trim().toLowerCase())) {
    return interaction.respond([{ name: 'Team', value: TEAM }, ...playerChoices(db, typed)].slice(0, 25));
  }
  return interaction.respond(playerChoices(db, typed));
}

const EXPIRED = { match: '/match', matches: '/matches', session: '/session', sessions: '/sessions', endsession: '/endsession' };

function placeMessage(db, place) {
  if (place?.kind === 'matches') return historyMessage(db, place.page, place.filters);
  if (place?.kind === 'sessions') return sessionListReply(db, CLUB_ID, place.page);
  return place && sessionReply(db, CLUB_ID, place.id, { from: place.from });
}

// What a list, session or match button or dropdown turns its message into.
// Null if it can't work any more.
function nextMessage(db, [kind, a, b, ...rest], picked) {
  const from = rest[0] ?? '';
  const isStep = a === 'older' || a === 'newer';
  const isPage = a === 'page' && /^-?\d+$/.test(b);
  if (kind === 'back') return placeMessage(db, parsePlace(a));

  if (kind === 'matches' && isPage) {
    const [result, opponent, type] = rest;
    return historyMessage(db, Number(b), { result: result || null, opponent: opponent || null, type: type || null });
  }
  // Without b it's a list from before Back existed, with no record of its page and filters.
  if (kind === 'matches' && a === 'open') return b && picked && getMatch(db, picked) ? matchReply(db, picked, b) : null;
  if (kind === 'match' && isStep) return getMatch(db, b) ? matchReply(db, neighbours(db, b)[a] ?? b, from) : null;

  if (kind === 'sessions' && isPage) return sessionListReply(db, CLUB_ID, Number(b));
  // Before Back existed there was only one page of sessions.
  if (kind === 'sessions' && a === 'open') return sessionReply(db, CLUB_ID, picked, { from: b ?? sessionsPlace(0) });
  // Any match ID finds its session, so older dropdowns get a Back button too.
  if (kind === 'session' && a === 'match') return picked && getMatch(db, picked) ? matchReply(db, picked, b ?? sessionPlace(picked)) : null;
  if (kind === 'session' && isStep) return sessionReply(db, CLUB_ID, b, { step: a, from });
  return null;
}

async function handleComponent(interaction, db, { sessionEnder }) {
  const parts = interaction.customId.split(':');
  const [kind, a, b, ...rest] = parts;
  let message;
  try {
    message = nextMessage(db, parts, interaction.values?.[0]);
  } catch (err) {
    console.error(`${interaction.customId} failed: ${err.message}`);
    return privately(interaction, 'Something went wrong opening that. Try again in a minute.');
  }
  if (message) {
    // Edits the message for everyone instead of posting another one.
    await interaction.deferUpdate();
    return interaction.editReply(message);
  }
  if (kind === 'endsession' && a === 'anyway') {
    if (!sessionEnder) return privately(interaction, 'Still starting up. Try again in a moment.');
    await interaction.deferUpdate();
    return interaction.editReply(endedReply(await sessionEnder.endAnyway(b, Number(rest[0]))));
  }
  if (kind === 'tonight' && STATUSES[b]) {
    if (!pollState(db, a)) {
      return interaction.reply({ content: "This list isn't available any more. Start a new one with /tonight.", flags: MessageFlags.Ephemeral });
    }
    setResponse(db, { pollId: a, userId: interaction.user.id, name: displayName(interaction), status: b });
    return interaction.update(tonightMessage(pollState(db, a)));
  }
  // Anything left is from an old version of the bot or a match that's gone.
  const command = kind === 'back' ? parsePlace(a)?.kind : kind;
  return privately(interaction, `This one doesn't work any more. Run ${EXPIRED[command] ?? 'the command'} again.`);
}

// services: season (cached EA season stats), update (runs a check and posts,
// resolves to { saved, posted, errors }) and updateCooldown. The bot passes
// sessionEnder (from endsession.js) in too; tests pass fakes.
export async function handleInteraction(interaction, db, {
  season = defaultSeason, update = null, updateCooldown = defaultUpdateCooldown, sessionEnder = null,
} = {}) {
  if (interaction.isAutocomplete()) return handleAutocomplete(interaction, db);
  if (interaction.isButton?.() || interaction.isStringSelectMenu?.()) return handleComponent(interaction, db, { sessionEnder });
  if (!interaction.isChatInputCommand()) return;

  switch (interaction.commandName) {
    case 'match': {
      const typed = interaction.options.getString('opponent');
      const club = typed ? findOpponent(db, CLUB_ID, typed) : null;
      if (typed && !club) return privately(interaction, `We have no saved match against "${esc(typed)}". Pick a club from the list.`);
      const id = club ? club.lastMatchId : latestMatchId(db);
      if (!id) return privately(interaction, 'No matches saved yet.');
      await interaction.deferReply();
      return interaction.editReply(matchReply(db, id));
    }
    case 'matches': {
      if (!latestMatchId(db)) return privately(interaction, 'No matches saved yet.');
      const typed = interaction.options.getString('opponent');
      const club = typed ? findOpponent(db, CLUB_ID, typed) : null;
      if (typed && !club) return privately(interaction, `We have no saved match against "${esc(typed)}". Pick a club from the list.`);
      const message = historyMessage(db, 0, {
        result: interaction.options.getString('result'), opponent: club?.clubId ?? null, type: interaction.options.getString('type'),
      });
      if (!message.components.length) return privately(interaction, 'No saved matches fit those filters.');
      await interaction.deferReply();
      return interaction.editReply(message);
    }
    case 'opponent': {
      const typed = interaction.options.getString('club', true);
      const club = findOpponent(db, CLUB_ID, typed);
      if (!club) return privately(interaction, `We have no saved match against "${esc(typed)}". Pick a club from the list.`);
      await interaction.deferReply();
      return interaction.editReply({ embeds: [opponentEmbed(club.name, opponentRecord(db, CLUB_ID, club.clubId))], allowedMentions: NO_PINGS });
    }
    case 'form': {
      const name = gamertagOf(interaction.options.getString('player', true));
      const form = playerForm(db, CLUB_ID, name);
      if (!form?.matches.length) {
        return interaction.reply({ content: `No played matches found for ${esc(name)}.`, flags: MessageFlags.Ephemeral, allowedMentions: NO_PINGS });
      }
      return interaction.reply({ embeds: [formEmbed(form)], allowedMentions: NO_PINGS });
    }
    case 'graph': {
      if (!latestMatchId(db)) return privately(interaction, 'No matches saved yet.');
      const typed = interaction.options.getString('who', true).trim();
      const who = typed.toLowerCase() === TEAM ? TEAM : playerId(db, CLUB_ID, gamertagOf(typed));
      if (!who) return privately(interaction, `No saved matches found for ${esc(typed)}. Pick a player from the list, or team.`);
      await interaction.deferReply();
      const { png, text, message } = ratingGraph(db, CLUB_ID, who, interaction.options.getString('range') === 'all' ? null : DEFAULT_RANGE);
      if (message) return interaction.editReply({ content: message });
      return interaction.editReply({ files: [{ attachment: png, name: 'ratings.png', description: text }], allowedMentions: NO_PINGS });
    }
    case 'lineups': {
      const forfeits = interaction.options.getBoolean('forfeits') ?? false;
      const stats = lineupStats(db, CLUB_ID, { forfeits });
      if (!stats.counted) {
        return privately(interaction, stats.forfeitsLeftOut ? 'Only forfeits are saved so far. Set forfeits to true to include them.' : 'No matches saved yet.');
      }
      await interaction.deferReply();
      return interaction.editReply({ ...lineupsMessage(stats, { forfeits }), allowedMentions: NO_PINGS });
    }
    case 'card': {
      const typed = gamertagOf(interaction.options.getString('player', true)).trim();
      const saved = savedSeason(db);
      if (!saved) {
        return privately(interaction, 'No season totals saved yet, so there are no cards. The bot saves them the next time it gets them from EA, usually within 30 minutes. Running /season does it right away.');
      }
      const member = saved.members.find((m) => m.name.toLowerCase() === typed.toLowerCase());
      if (!member) return privately(interaction, `${esc(playerName(typed))} isn't in the saved season totals. Pick a player from the list.`);
      const card = buildCard(member);
      if (!card) return privately(interaction, `${esc(playerName(member.name))} has no games in the season totals yet.`);
      await interaction.deferReply();
      return interaction.editReply({
        files: [{ attachment: drawCard(card, new Date(saved.fetchedAt)), name: 'card.png', description: cardText(card) }], allowedMentions: NO_PINGS,
      });
    }
    case 'grades': {
      if (!latestMatchId(db)) return privately(interaction, 'No matches saved yet.');
      await interaction.deferReply();
      return interaction.editReply({ embeds: [gradesEmbed(gradeTable(allMatches(db), CLUB_ID), savedMatchSummary(db))], allowedMentions: NO_PINGS });
    }
    case 'leaderboard': {
      const rows = leaderboard(db, CLUB_ID);
      if (!rows.length) return interaction.reply({ content: 'No matches logged yet.', flags: MessageFlags.Ephemeral });
      return interaction.reply({ embeds: [leaderboardEmbed(rows, savedMatchSummary(db))], allowedMentions: NO_PINGS });
    }
    case 'season': {
      // EA can take a few seconds; Discord needs an answer within 3.
      await interaction.deferReply();
      try {
        return await interaction.editReply({ embeds: [seasonEmbed(await season())], allowedMentions: NO_PINGS });
      } catch (err) {
        console.error(`/season: ${err.message}`);
        return interaction.editReply({ content: "Couldn't reach EA for season stats. Try again in a few minutes." });
      }
    }
    case 'session': {
      const id = latestSessionId(db, CLUB_ID);
      if (!id) return privately(interaction, 'No matches saved yet.');
      await interaction.deferReply();
      return interaction.editReply(sessionReply(db, CLUB_ID, id));
    }
    case 'sessions': {
      if (!latestMatchId(db)) return privately(interaction, 'No matches saved yet.');
      await interaction.deferReply();
      return interaction.editReply(sessionListReply(db, CLUB_ID, 0));
    }
    case 'endsession': {
      if (!sessionEnder) return privately(interaction, 'Still starting up. Try again in a moment.');
      // Only the recap goes in the channel.
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      try {
        const outcome = await sessionEnder.end();
        return await interaction.editReply(outcome.status === 'unreachable' ? unreachableReply(outcome) : endedReply(outcome));
      } catch (err) {
        console.error(`/endsession: ${err.message}`);
        return interaction.editReply({ content: 'Something went wrong while ending the session. Try again in a minute.' });
      }
    }
    case 'tonight': {
      const typed = interaction.options.getString('time');
      const timeLabel = typed ? parseTonightTime(typed) : null;
      if (typed && !timeLabel) {
        return interaction.reply({ content: `Couldn't read "${esc(typed)}" as a time. Try something like 9pm, 9:30pm or 21:00.`, flags: MessageFlags.Ephemeral, allowedMentions: NO_PINGS });
      }
      createPoll(db, { pollId: interaction.id, timeLabel, createdBy: displayName(interaction) });
      return interaction.reply(tonightMessage(pollState(db, interaction.id)));
    }
    case 'update': {
      if (!update) return interaction.reply({ content: 'Still starting up. Try again in a moment.', flags: MessageFlags.Ephemeral });
      const wait = updateCooldown.tryStart();
      if (wait) {
        const ago = Math.round(updateCooldown.sinceLast() / 1000);
        return interaction.reply({
          content: `EA was checked ${ago} second${ago === 1 ? '' : 's'} ago. Try /update again in ${Math.ceil(wait / 1000)} seconds.`,
          flags: MessageFlags.Ephemeral,
        });
      }
      await interaction.deferReply();
      try {
        return await interaction.editReply({ content: updateMessage(await update()) });
      } catch (err) {
        console.error(`/update: ${err.message}`);
        return interaction.editReply({ content: 'Something went wrong while checking EA. Try again in a minute.' });
      }
    }
  }
}
