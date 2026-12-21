# Comet Music — Discord server

Builds and updates the official **Comet Music** Discord server from code: name and icon, roles, categories, channels, permissions, forums, rules, welcome screen, onboarding and the info posts.

Everything lives in [`config/server.json`](config/server.json). Change it and run the workflow again — it's always safe: things are matched by name and updated in place, nothing is duplicated. In texts, `{#key}` becomes a channel mention and `{@key}` a role mention.

## Layout

| Category | Channels |
|---|---|
| 📌 Start Here | welcome · rules |
| 📣 Notifications | announces (news) · updates (news) · polls · socials |
| ⬇️ Download | download |
| 👥 Community | general · now-playing · setups · cmds · 🔊 vc · 🎶 listening party |
| ⚖️ Support & Feedback | help · bug-reports (forum) · suggestions (forum) |
| 🪐 Beta Tester | beta-announces · beta-chat · report-bugs — Beta Testers only |
| 🔒 Staff | staff-chat · mod-logs — staff only |

Roles: Owner (given to the server owner), Moderator, Helper, Designer, Beta Tester, and the ping roles Update Ping, Poll Ping and Event Ping that members choose during onboarding or later in *Channels & Roles*.

Settings: Community on, medium verification, media filter for everyone, @mentions-only notifications, rules screening, welcome screen and onboarding.

## Run it

1. Create a bot in the [Discord Developer Portal](https://discord.com/developers/applications) and invite it with the **Administrator** permission.
2. Add the token as the repository secret `DISCORD_BOT_TOKEN`.
3. Actions → **Set up Discord server** → Run workflow → paste the server ID.

The bot only needs to be in the server while the workflow runs.

## Test

`npm test` runs the setup twice against an in-memory fake of the Discord API and checks it is idempotent.
