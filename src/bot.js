import { Events } from 'discord.js';
import { CLUB_ID, DB_PATH, UPDATE_FETCH_OPTS } from './config.js';
import { createSeasonCache } from './season.js';
import { createRecapper } from './recap.js';
import { announceMilestones } from './milestones.js';
import { openDb } from './db.js';
import { startPolling } from './poller.js';
import { createCheckRunner } from './runner.js';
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
let stopRecaps = () => {};
// Season stats are shared by /season and milestone checks (one 15-minute
// cache). update is filled in once Discord is ready.
const services = { season: createSeasonCache() };

function shutdown(code = 0) {
  stopPolling();
  stopRecaps();
  client.destroy();
  store.close();
  process.exit(code);
}
process.on('SIGINT', () => shutdown());
process.on('SIGTERM', () => shutdown());

client.on(Events.InteractionCreate, (interaction) => {
  handleInteraction(interaction, store.db, services).catch((err) => console.error(`/${interaction.commandName} failed: ${err.message}`));
});

client.once(Events.ClientReady, async (ready) => {
  try {
    console.log(`logged in as ${ready.user.tag}`);
    await ready.application.commands.set(COMMANDS, config.guildId);
    const channel = await ready.channels.fetch(config.channelId);
    if (!channel?.isTextBased() || channel.guildId !== config.guildId) {
      throw new Error('CHANNEL_ID is not a text channel in the GUILD_ID server');
    }
    // The recapper runs a fresh check when a recap comes due, so it needs runCheck.
    let runCheck;
    const recapper = createRecapper({ store, clubId: CLUB_ID, channel, runCheck: () => runCheck() });
    stopRecaps = recapper.stop;
    runCheck = createCheckRunner(store, {
      afterCheck: async (result) => {
        const posted = await afterCheck(store, channel, result);
        // Recaps and milestones are extras: a failure there is logged and
        // never blocks match reports.
        await recapper.onCheck(result).catch((err) => console.error(`recap failed: ${err.message}`));
        await announceMilestones({ db: store.db, season: services.season, channel })
          .catch((err) => console.error(`milestones failed: ${err.message}`));
        return { posted };
      },
    });
    services.update = () => runCheck({ fetchOpts: UPDATE_FETCH_OPTS });
    stopPolling = startPolling(runCheck);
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
