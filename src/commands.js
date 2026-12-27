import { ApplicationCommandOptionType, ButtonStyle, ComponentType, MessageFlags } from 'discord.js';
import { CLUB_ID, UPDATE_COOLDOWN_MS } from './config.js';
import {
  getMatch, latestMatchId, playerForm, playerNames, leaderboard, savedMatchSummary, matchPage, searchMatches,
  LEADERBOARD_MIN_APPS,
} from './queries.js';
import { buildMatchReport } from './report.js';
import { resultOf, esc, fmtDay, fmtDate, fmtDayTime, fromEpoch, zoneName } from './format.js';
import { displayName as playerName, gamertagOf } from './players.js';
import { createSeasonCache, seasonEmbed } from './season.js';
import { createCooldown } from './runner.js';
import { STATUSES, parseTonightTime, createPoll, setResponse, pollState, tonightMessage, displayName } from './tonight.js';

const defaultSeason = createSeasonCache();
const defaultUpdateCooldown = createCooldown(UPDATE_COOLDOWN_MS);

export const COMMANDS = [
  { name: 'lastmatch', description: 'Show the report for the most recent match' },
  {
    name: 'match',
    description: 'Show the full report for any saved match',
    options: [{
      type: ApplicationCommandOptionType.String,
      name: 'match',
      description: 'Start typing an opponent',
      required: true,
      autocomplete: true,
    }],
  },
  { name: 'matches', description: 'List saved matches, newest first' },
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
  { name: 'leaderboard', description: 'Club leaderboard by average rating' },
  { name: 'season', description: "Every player's full season stats from EA" },
  { name: 'update', description: 'Check EA for new matches now' },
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
const MATCHES_PER_PAGE = 10;
const RESULT_ICON = { W: '✅', L: '❌', D: '➖' };
const avg = (rows, key) => rows.reduce((sum, r) => sum + (r[key] ?? 0), 0) / rows.length;
const typeTag = (m) => (m.match_type === 'playoffMatch' ? ' · Playoff' : m.match_type === 'friendlyMatch' ? ' · Friendly' : '');

// Autocomplete label, e.g. "8-3 W vs El Nadaplete CF, Dec 24". Plain text, max 100 chars.
export function matchChoiceName(m) {
  const forfeit = m.forfeit ? ' (forfeit)' : '';
  const date = `, ${fmtDay(fromEpoch(m.timestamp))}`;
  const label = `${m.goals_for}-${m.goals_against} ${resultOf(m)} vs ${m.opponent ?? 'Unknown'}${forfeit}`;
  return label.slice(0, 100 - date.length) + date;
}

export function matchesPageMessage({ rows, total, page, pages }) {
  const lines = rows.map((m) => {
    const r = resultOf(m);
    return `\`${fmtDayTime(fromEpoch(m.timestamp))}\` ${RESULT_ICON[r]} **${r} ${m.goals_for}–${m.goals_against}** vs ${esc(m.opponent)}${m.forfeit ? ' (forfeit)' : ''}${typeTag(m)}`;
  });
  const zone = rows.length ? zoneName(fromEpoch(rows[0].timestamp)) : 'CT';
  const embed = {
    title: '🗂️ Match history',
    description: lines.join('\n') || 'No matches saved yet.',
    color: 0x3498db,
    footer: { text: `Page ${page + 1} of ${pages} · ${total} match${total === 1 ? '' : 'es'} saved · times in US Central (${zone})` },
  };
  const message = { embeds: [embed], components: [] };
  if (pages > 1) {
    message.components.push({
      type: ComponentType.ActionRow,
      components: [
        { type: ComponentType.Button, style: ButtonStyle.Secondary, custom_id: `matches:page:${page - 1}`, label: '◀ Newer', disabled: page === 0 },
        { type: ComponentType.Button, style: ButtonStyle.Secondary, custom_id: `matches:page:${page + 1}`, label: 'Older ▶', disabled: page >= pages - 1 },
      ],
    });
  }
  return message;
}

export function formEmbed({ playerName: tag, matches }) {
  const lines = matches.map((m) => {
    const r = resultOf(m);
    const extras = [m.goals && `${m.goals}G`, m.assists && `${m.assists}A`, m.mom && '🏅', m.red_cards && '🟥']
      .filter(Boolean).join(' ');
    return `\`${fmtDay(fromEpoch(m.timestamp))}\` **${r}** ${m.goals_for}–${m.goals_against} vs ${esc(m.opponent)}${m.forfeit ? ' (forfeit)' : ''} · \`${m.rating?.toFixed(1) ?? '–'}\`${extras ? ` · ${extras}` : ''}`;
  });
  return {
    title: `Form: ${esc(playerName(tag))} (last ${matches.length})`,
    description: `${matches.map(resultOf).join(' ')}\n\n${lines.join('\n')}`,
    color: 0x3498db,
    fields: [
      { name: 'Avg rating', value: avg(matches, 'rating').toFixed(2), inline: true },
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
    color: 0xf1c40f,
    footer: { text: `Based on ${count} match${count === 1 ? '' : 'es'} saved since ${fmtDate(since)}` },
  };
}

const TYPE_NAME = { leagueMatch: 'league', playoffMatch: 'playoff', friendlyMatch: 'friendly' };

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

const matchReply = (db, id) => ({ ...buildMatchReport(getMatch(db, id, CLUB_ID), CLUB_ID), allowedMentions: NO_PINGS });

// Players matching what's typed, by display name or gamertag. The value is the gamertag.
function playerChoices(db, typed) {
  const start = typed.trim().toLowerCase();
  return playerNames(db, CLUB_ID, '', -1)
    .filter((tag) => [tag, playerName(tag)].some((name) => name.toLowerCase().startsWith(start)))
    .slice(0, 25)
    .map((tag) => ({ name: playerName(tag) === tag ? tag : `${playerName(tag)} (${tag})`, value: tag }));
}

async function handleAutocomplete(interaction, db) {
  const typed = interaction.options.getFocused();
  if (interaction.commandName === 'match') {
    const choices = searchMatches(db, CLUB_ID, typed).map((m) => ({ name: matchChoiceName(m), value: m.match_id }));
    return interaction.respond(choices);
  }
  return interaction.respond(playerChoices(db, typed));
}

async function handleButton(interaction, db) {
  const [kind, a, b] = interaction.customId.split(':');
  if (kind === 'matches' && a === 'page') {
    return interaction.update(matchesPageMessage(matchPage(db, CLUB_ID, Number(b), MATCHES_PER_PAGE)));
  }
  if (kind === 'tonight' && STATUSES[b]) {
    if (!pollState(db, a)) {
      return interaction.reply({ content: "This list isn't available any more. Start a new one with /tonight.", flags: MessageFlags.Ephemeral });
    }
    setResponse(db, { pollId: a, userId: interaction.user.id, name: displayName(interaction), status: b });
    return interaction.update(tonightMessage(pollState(db, a)));
  }
}

// services: season (cached EA season stats), update (runs a check and posts,
// resolves to { saved, posted, errors }) and updateCooldown. The bot passes
// these in; tests pass fakes.
export async function handleInteraction(interaction, db, {
  season = defaultSeason, update = null, updateCooldown = defaultUpdateCooldown,
} = {}) {
  if (interaction.isAutocomplete()) return handleAutocomplete(interaction, db);
  if (interaction.isButton?.()) return handleButton(interaction, db);
  if (!interaction.isChatInputCommand()) return;

  switch (interaction.commandName) {
    case 'lastmatch': {
      const id = latestMatchId(db);
      if (!id) return interaction.reply({ content: 'No matches logged yet.', flags: MessageFlags.Ephemeral });
      return interaction.reply(matchReply(db, id));
    }
    case 'match': {
      // Normally the autocomplete value (a match ID). If they typed text and
      // pressed enter instead, use the newest match against that opponent.
      const typed = interaction.options.getString('match', true);
      const id = getMatch(db, typed) ? typed : searchMatches(db, CLUB_ID, typed, 1)[0]?.match_id;
      if (!id) {
        return interaction.reply({ content: `No saved match found for "${esc(typed)}". Pick one from the list.`, flags: MessageFlags.Ephemeral, allowedMentions: NO_PINGS });
      }
      return interaction.reply(matchReply(db, id));
    }
    case 'matches': {
      return interaction.reply({ ...matchesPageMessage(matchPage(db, CLUB_ID, 0, MATCHES_PER_PAGE)), allowedMentions: NO_PINGS });
    }
    case 'form': {
      const name = gamertagOf(interaction.options.getString('player', true));
      const form = playerForm(db, CLUB_ID, name);
      if (!form?.matches.length) {
        return interaction.reply({ content: `No played matches found for ${esc(name)}.`, flags: MessageFlags.Ephemeral, allowedMentions: NO_PINGS });
      }
      return interaction.reply({ embeds: [formEmbed(form)], allowedMentions: NO_PINGS });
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
