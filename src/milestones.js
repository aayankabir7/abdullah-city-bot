import { getMeta, setMeta } from './db.js';
import { EMBED } from './colors.js';
import { esc } from './format.js';
import { displayName } from './players.js';

export const MILESTONE_STEP = 50;
// Season stat keys (from parseMemberStats) that get milestones.
export const MILESTONE_STATS = ['goals', 'assists', 'games'];

const levelOf = (value) => Math.floor((value ?? 0) / MILESTONE_STEP) * MILESTONE_STEP;

// Compares season stats with the milestones already recorded and records the
// new ones. Returns what to announce: [{ name, stat, level, previous }].
// The first run (and any player seen for the first time) is recorded
// silently. Levels never go down, so nothing is ever announced twice.
export function recordMilestones(db, members) {
  const firstRun = getMeta(db, 'milestones_baseline') === null;
  const get = db.prepare('SELECT level FROM milestones WHERE player_name = ? AND stat = ?');
  const put = db.prepare('INSERT OR REPLACE INTO milestones (player_name, stat, level) VALUES (?, ?, ?)');
  const announce = [];

  db.exec('BEGIN');
  try {
    for (const m of members) {
      for (const stat of MILESTONE_STATS) {
        const level = levelOf(m[stat]);
        const previous = get.get(m.name, stat)?.level;
        if (previous === undefined) {
          put.run(m.name, stat, level);
        } else if (level > previous) {
          put.run(m.name, stat, level);
          if (!firstRun) announce.push({ name: m.name, stat, level, previous });
        }
      }
    }
    if (firstRun) setMeta(db, 'milestones_baseline', new Date().toISOString());
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return announce;
}

// Puts levels back if the announcement couldn't be sent, so it's retried.
export function revertMilestones(db, announced) {
  const put = db.prepare('UPDATE milestones SET level = ? WHERE player_name = ? AND stat = ?');
  for (const a of announced) put.run(a.previous, a.name, a.stat);
}

const PHRASE = {
  goals: (level) => `scored **${level} goals**`,
  assists: (level) => `reached **${level} assists**`,
  games: (level) => `played **${level} games**`,
};

export function milestoneEmbed(announced) {
  return {
    title: announced.length === 1 ? '🎉 Milestone' : '🎉 Milestones',
    description: announced.map((a) => `**${esc(displayName(a.name))}** ${PHRASE[a.stat](a.level)} for the club!`).join('\n'),
    color: EMBED.milestone,
  };
}

// Fetches season stats (via the shared 15-minute cache), records milestones
// and posts any new ones. Stale cached stats are skipped.
export async function announceMilestones({ db, season, channel, log = console.log }) {
  const data = await season();
  if (data.stale) return 0;
  const announced = recordMilestones(db, data.members);
  if (!announced.length) return 0;
  try {
    await channel.send({ embeds: [milestoneEmbed(announced)], allowedMentions: { parse: [] } });
  } catch (err) {
    revertMilestones(db, announced);
    throw err;
  }
  log(`announced ${announced.length} milestone${announced.length === 1 ? '' : 's'}`);
  return announced.length;
}
