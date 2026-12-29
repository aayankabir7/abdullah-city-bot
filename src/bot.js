import { Events } from 'discord.js';
import { CLUB_ID, DB_PATH, BACKUP_DIR, LOCK_NAME, UPDATE_FETCH_OPTS } from './config.js';
import { acquireLock, ALREADY_RUNNING_EXIT } from './lock.js';
import { startDailyBackups } from './backup.js';
import { createSeasonCache, saveSeason } from './season.js';
import { createRecapper } from './recap.js';
import { createSessionEnder } from './endsession.js';
import { announceMilestones } from './milestones.js';
import { openDb } from './db.js';
import { startPolling } from './poller.js';
import { createCheckRunner } from './runner.js';
import { createClient, readDiscordConfig } from './client.js';
import { DISCORD_COMMANDS, handleInteraction } from './commands.js';
import { footedChannel } from './footer.js';
import { afterCheck } from './notify.js';
import { startClockFeed } from './clock.js';
import { createClubUpdater } from './club.js';

let config;
try {
  config = readDiscordConfig();
} catch (err) {
  console.error(err.message);
  process.exit(1);
}

// Never two copies: one from Task Scheduler and one from `npm run bot` would
// post every match twice.
if (!(await acquireLock(LOCK_NAME))) {
  console.error('Another copy of the bot is already running. Stop it first (npm run service:status shows it).');
  process.exit(ALREADY_RUNNING_EXIT);
}

const store = openDb(DB_PATH, { backupDir: BACKUP_DIR });
const client = createClient();
let stopPolling = () => {};
let stopRecaps = () => {};
const stopBackups = startDailyBackups(store.db, { dir: BACKUP_DIR });
const clockServer = startClockFeed(store.db);

// When started by the supervisor, exit if it goes away (e.g. the task is
// stopped) so the bot is never left running unsupervised.
const supervisorPid = Number(process.env.ACB_SUPERVISOR_PID);
if (supervisorPid) {
  setInterval(() => {
    try {
      process.kill(supervisorPid, 0);
    } catch {
      console.log('supervisor is gone, shutting down');
      shutdown(0);
    }
  }, 15_000).unref();
}
// Season stats are shared by /season and milestone checks (one 15-minute
// cache). update is filled in once Discord is ready.
const services = { season: createSeasonCache({ onFetch: (data) => saveSeason(store.db, data) }) };

function shutdown(code = 0) {
  stopPolling();
  stopRecaps();
  stopBackups();
  clockServer.close();
  client.destroy();
  store.close();
  process.exit(code);
}
process.on('SIGINT', () => shutdown());
process.on('SIGTERM', () => shutdown());

client.on(Events.InteractionCreate, (interaction) => {
  handleInteraction(interaction, store.db, services).catch((err) => console.error(`${interaction.commandName ? `/${interaction.commandName}` : interaction.customId} failed: ${err.message}`));
});

client.once(Events.ClientReady, async (ready) => {
  try {
    console.log(`logged in as ${ready.user.tag}`);
    await ready.application.commands.set(DISCORD_COMMANDS, config.guildId);
    const found = await ready.channels.fetch(config.channelId);
    if (!found?.isTextBased() || found.guildId !== config.guildId) {
      throw new Error('CHANNEL_ID is not a text channel in the GUILD_ID server');
    }
    const channel = footedChannel(found);
    const club = createClubUpdater(store.db);
    club.refresh();
    // The recapper runs a fresh check when a recap comes due, so it needs runCheck.
    let runCheck;
    const recapper = createRecapper({ store, clubId: CLUB_ID, channel, runCheck: () => runCheck() });
    stopRecaps = recapper.stop;
    runCheck = createCheckRunner(store, {
      afterCheck: async (result) => {
        club.onCheck(result); // runs on its own, so EA being slow holds nothing up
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
    services.sessionEnder = createSessionEnder({
      store, clubId: CLUB_ID, recapper, runCheck: services.update, channelId: channel.id,
    });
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
