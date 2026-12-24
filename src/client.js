import { Client, GatewayIntentBits } from 'discord.js';

// Slash commands and posting to a channel need nothing beyond Guilds.
export const INTENTS = [GatewayIntentBits.Guilds];

export const createClient = () => new Client({ intents: INTENTS });

const REQUIRED = ['DISCORD_TOKEN', 'GUILD_ID', 'CHANNEL_ID'];

// Values come from .env via `node --env-file`. Errors name missing keys only,
// never values.
export function readDiscordConfig(env = process.env) {
  const missing = REQUIRED.filter((key) => !env[key]?.trim());
  if (missing.length) throw new Error(`Missing ${missing.join(', ')} in .env`);
  return { token: env.DISCORD_TOKEN.trim(), guildId: env.GUILD_ID.trim(), channelId: env.CHANNEL_ID.trim() };
}
