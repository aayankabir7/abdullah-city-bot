# abdullah-city-bot

Discord bot for the Abdullah City EA FC Pro Clubs team. It checks EA every 30 minutes, saves each match to SQLite and posts a report that explains what happened.

## Commands

| Command | What it does |
|---|---|
| `/match [opponent]` | Latest match report, with Older and Newer buttons. With a club, jumps to our last match against them. |
| `/matches [result] [opponent] [type]` | Every saved match, 10 per page. The dropdown opens any report, visible only to you. |
| `/opponent <club>` | Our record, goals, past meetings and top scorer against a club. |
| `/form <player>` | A player's last 5 matches. |
| `/graph <who> [range]` | Line graph of match ratings for a player or `team`. Last 20 matches, or all. |
| `/lineups [forfeits]` | Record for each exact group and each pair of players. Forfeits are left out by default. |
| `/card <player>` | Player card from the whole season. |
| `/leaderboard` | Players ranked by average rating in saved matches. |
| `/season` | Everyone's season totals from EA. |
| `/update` | Checks EA for new matches now (once a minute at most). |
| `/session` | Full review of the latest session, with Older and Newer buttons and a dropdown for its matches. |
| `/sessions` | Every session, newest first, 10 per page. The dropdown opens any review, visible only to you. |
| `/endsession` | Checks EA, ends the current session and posts its recap. Only you see the reply. |
| `/tonight [time]` | Asks who's playing, with In, Late and Out buttons. |

Only `/season`, `/update` and `/endsession` contact EA. Everything else reads the saved database. Buttons and dropdowns keep working after a restart; any that can't will say to run the command again.

The bot also posts session recaps and milestones by itself.

## Setup

Needs Windows and Node 22.13 or newer.

```
npm install
```

Copy `.env.example` to `.env` and fill in the Discord token, server ID and channel ID. Then either run it in a window with `npm run bot`, or install it as a background task that starts when you log in:

```
npm run service:install
npm run service:status
npm run service:remove
```

After updating the code, run `npm run service:remove`, `npm install`, then `npm run service:install`. Logs are in `logs/bot.log`.

## Desk clock feed

While the bot runs, `GET http://<this PC>:3000/clock` returns the latest matches, squad and session as JSON for the desk clock. It's read-only, comes from the saved database and never contacts EA. If port 3000 is taken, the bot logs it and runs without the feed.

- `club` is EA's all-time record and division, saved at startup, after new matches and otherwise once a day. If EA fails, the last saved copy stays. Until there is one, it counts saved matches and `division` is 0.
- A session is over an hour after its last match, or as soon as someone runs `/endsession`. If it reopens, `over` is false again and its ID gets `-2` added, then `-3` and so on, because the clock shows each ID's recap only once.

## Names, numbers and positions

`config/players.json` maps gamertags to display names and shirt numbers. Restart the bot after changing it.

```json
"itzUzy": { "name": "U. Tickletop", "number": 16, "position": "MID" }
```

`position` is optional. It overrides EA's season position on `/card` and can be `GK`, `DEF`, `MID` or `FWD`. Anyone not listed is shown by gamertag.

## Colors

Every color is in `src/colors.js`: the club colors for the card and graphs, and the edge colors of Discord messages.

## Match summaries

Summaries come from fixed rules in `src/summary.js`, with the wordings in `src/phrases.js`. They're rebuilt from saved matches each time, so a rule change applies to old matches too.

- EA's stats cover human players only. Teams are compared only when their human counts are equal or one apart.
- EA doesn't report chances created, passes received, or when goals and cards happened. Guesses say "likely" or "looks like". If anyone's stats are missing or a goal has no scorer, nothing is said about service or chances.
- A player is compared with their own average once they have 5 earlier matches in that position. Forfeits and early exits don't count towards it.
- Forfeits get one line plus who played. Nobody is judged on a match they left early.
- No wording is reused from the previous 3 reports.

`node scripts/preview.js 5` prints the last 5 summaries without touching Discord or EA.

EA's `match_event_aggregate` fields aren't used. They hold unlabelled event codes, and none of them matched a known stat every time.

## Sessions

A session ends after an hour without a match, or with `/endsession`. If another match starts within 3 hours of its last one, it reopens: the old recap is cut down to one line, and a full one is posted when it ends again. After 3 hours it's a new session. Both times are settings in `src/config.js`.

- EA's match time is when a match ended, so its start is estimated: 15 minutes earlier, or less if it was cut short. A match that started before `/endsession` joins without reopening the session.
- If EA adds a match to a session ended with `/endsession`, its recap is edited. An automatic recap changes only if the session reopens.
- Automatic recaps need 2 matches. `/endsession` posts one for a single match too.

Reviews come from fixed rules in `src/review.js`, with the wordings in `src/review-phrases.js`.

- Forfeits count in the record, streaks, goals and assists. They never count in ratings, trends, patterns or the best and worst result. Early exits and wiped stats aren't rated either.
- A player's usual is the average from earlier sessions at the same position, after 5 matches there. Otherwise it's the average across all positions, shown as "his usual", after 5 matches in total.
- Someone who played several positions is compared with the usual in each, weighted by matches, if there are 5 earlier matches in every one.
- Getting better or worse compares the first and second half of a player's full matches. It needs 4 of them and a change of 0.8; otherwise nothing is said.
- A standout is named if they had at least 8 goals and assists, 1.5 a match, and 1.5 times anyone else's, or an average rating a full point clear.

`node scripts/preview-sessions.js 3` prints the last 3 reviews without touching Discord or EA.

## Card formula

Cards use the last season totals saved from EA. Each stat runs from 60 to 99:

| Stat | 60 | 99 |
|---|---|---|
| Rating: average rating | 5.0 | 10.0 |
| Goals per match | 0 | 2 |
| Finishing: shot success | 0% | 60% |
| Assists per match | 0 | 1.2 |
| Passing: pass success | 50% | 95% |
| Tackles won per match | 0 | 4 |
| Clean sheets per match (keepers, instead of goals) | 0 | 0.5 |

Overall is 60% rating and 40% position mix:

| Position | Goals | Finishing | Assists | Passing | Tackles | Clean sheets |
|---|---|---|---|---|---|---|
| FWD | 35 | 25 | 20 | 10 | 10 | |
| MID | 10 | 10 | 25 | 30 | 25 | |
| DEF | 5 | | 10 | 35 | 50 | |
| GK | | | | 30 | | 70 |

- EA gives no shot totals, so shots are estimated as goals ÷ shot success. Under 20 estimated shots, finishing shows a dash and its weight goes to the other stats.
- Cards under 10 matches are marked provisional.
- Season totals include forfeits and matches a player left early.

## Data and backups

Matches are in `matches.db`. A daily copy goes to `backups/`, keeping the newest 7. Before a database update the bot saves an extra `before-migration-…` copy there, which is never deleted automatically.

## Tests

```
npm test
```

Tests use in-memory or temporary databases and never touch `matches.db`.
