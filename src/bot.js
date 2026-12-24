import { Events } from 'discord.js';
import { DB_PATH } from './config.js';
import { openDb } from './db.js';
import { startPolling } from './poller.js';
import { createClient, readDiscordConfig } from './client.js';
import { COMMANDS, handleInteraction } from './commands.js';
import { afterCheck } from './notify.js';

let config;
try {
  config = readDiscordConfig();
} catch (err) {
  console.error(err.message);
  process.exit(1);
}

const store = openDb(DB_PATH);
const client = createClient();
let stopPolling = () => {};

function shutdown(code = 0) {
  stopPolling();
  client.destroy();
  store.close();
  process.exit(code);
}
process.on('SIGINT', () => shutdown());
process.on('SIGTERM', () => shutdown());

client.on(Events.InteractionCreate, (interaction) => {
  handleInteraction(interaction, store.db).catch((err) => console.error(`/${interaction.commandName} failed: ${err.message}`));
});

client.once(Events.ClientReady, async (ready) => {
  try {
    console.log(`logged in as ${ready.user.tag}`);
    await ready.application.commands.set(COMMANDS, config.guildId);
    const channel = await ready.channels.fetch(config.channelId);
    if (!channel?.isTextBased() || channel.guildId !== config.guildId) {
      throw new Error('CHANNEL_ID is not a text channel in the GUILD_ID server');
    }
    stopPolling = startPolling(store, { afterCheck: (result) => afterCheck(store, channel, result) });
  } catch (err) {
    console.error(`startup failed: ${err.message}`);
    shutdown(1);
  }
});

try {
  await client.login(config.token);
} catch (err) {
  console.error(`Discord login failed: ${err.message}`);
  shutdown(1);
}
