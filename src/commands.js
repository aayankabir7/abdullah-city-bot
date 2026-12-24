import { ApplicationCommandOptionType, MessageFlags } from 'discord.js';
import { CLUB_ID } from './config.js';
import {
  getMatch, latestMatchId, playerForm, playerNames, leaderboard, savedMatchSummary, LEADERBOARD_MIN_APPS,
} from './queries.js';
import { buildMatchReport } from './report.js';
import { resultOf, esc } from './format.js';
import { createSeasonCache, seasonEmbed } from './season.js';

const defaultSeason = createSeasonCache();

export const COMMANDS = [
  { name: 'lastmatch', description: 'Show the report for the most recent match' },
  {
    name: 'form',
    description: "Show a player's last 5 matches",
    options: [{
      type: ApplicationCommandOptionType.String,
      name: 'player',
      description: 'Gamertag',
      required: true,
      autocomplete: true,
    }],
  },
  { name: 'leaderboard', description: 'Club leaderboard by average rating' },
  { name: 'season', description: "Every player's full season stats from EA" },
];

const NO_PINGS = { parse: [] };
const avg = (rows, key) => rows.reduce((sum, r) => sum + (r[key] ?? 0), 0) / rows.length;

export function formEmbed({ playerName, matches }) {
  const lines = matches.map((m) => {
    const r = resultOf(m);
    const extras = [m.goals && `${m.goals}G`, m.assists && `${m.assists}A`, m.mom && '🏅', m.red_cards && '🟥']
      .filter(Boolean).join(' ');
    return `**${r}** ${m.goals_for}–${m.goals_against} vs ${esc(m.opponent)}${m.forfeit ? ' (forfeit)' : ''} · \`${m.rating?.toFixed(1) ?? '–'}\`${extras ? ` · ${extras}` : ''}`;
  });
  return {
    title: `Form: ${esc(playerName)} (last ${matches.length})`,
    description: `${matches.map(resultOf).join(' ')}\n\n${lines.join('\n')}`,
    color: 0x3498db,
    fields: [
      { name: 'Avg rating', value: avg(matches, 'rating').toFixed(2), inline: true },
      { name: 'Goals', value: String(matches.reduce((s, m) => s + (m.goals ?? 0), 0)), inline: true },
      { name: 'Assists', value: String(matches.reduce((s, m) => s + (m.assists ?? 0), 0)), inline: true },
    ],
    footer: { text: 'Matches where they did not play are skipped' },
  };
}

const DATE_FORMAT = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

export function leaderboardEmbed(rows, { count, since }) {
  const medals = ['🥇', '🥈', '🥉'];
  const line = (r, prefix) =>
    `${prefix} **${esc(r.player_name)}** · \`${r.avg_rating.toFixed(2)}\` avg · ${r.apps} app${r.apps === 1 ? '' : 's'} · ${r.goals}G ${r.assists}A · ${r.motm} 🏅`;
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
    footer: { text: `Based on ${count} match${count === 1 ? '' : 'es'} saved since ${DATE_FORMAT.format(since)}` },
  };
}

export async function handleInteraction(interaction, db, { season = defaultSeason } = {}) {
  if (interaction.isAutocomplete()) {
    const names = playerNames(db, CLUB_ID, interaction.options.getFocused());
    return interaction.respond(names.map((name) => ({ name, value: name })));
  }
  if (!interaction.isChatInputCommand()) return;

  switch (interaction.commandName) {
    case 'lastmatch': {
      const id = latestMatchId(db);
      if (!id) return interaction.reply({ content: 'No matches logged yet.', flags: MessageFlags.Ephemeral });
      return interaction.reply({ ...buildMatchReport(getMatch(db, id, CLUB_ID), CLUB_ID), allowedMentions: NO_PINGS });
    }
    case 'form': {
      const name = interaction.options.getString('player', true);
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
  }
}
