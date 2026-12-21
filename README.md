# Jxvk Studio — Discord server

Builds and updates the **Jxvk Studio** Discord server from code: roles, categories, channels, permissions, feedback forums, rules, welcome screen, onboarding questions and the project posts.

Running it again is always safe — everything is matched by name and updated in place. To add a project, add it to [`config/projects.json`](config/projects.json) and run the workflow again: it gets its own category, updates channel, chat, feedback forum, role and onboarding option.

## What it creates

| Category | Channels |
|---|---|
| 📌 START HERE | welcome · rules · announcements (news) · projects |
| 💬 COMMUNITY | general · introductions · showcase · help · off-topic · 🔊 Lounge |
| one per project | *project*-updates (news) · *project*-chat · *project*-feedback (forum: Bug / Idea / Question / In progress / Solved) |
| 🛡️ STAFF | staff · mod-log (hidden) |

Roles: **Founder** (given to the owner), **Moderator**, **Contributor**, **Studio News** and one role per project, chosen by members during onboarding or later in *Channels & Roles*.

Server settings: Community enabled, medium verification, media filter for everyone, @mentions-only notifications, rules screening, welcome screen and onboarding.

## Run it

1. Create a bot in the [Discord Developer Portal](https://discord.com/developers/applications) and invite it to the server with the **Administrator** permission.
2. Add the bot token as a repository secret named `DISCORD_BOT_TOKEN` (Settings → Secrets and variables → Actions).
3. Actions → **Set up Discord server** → Run workflow, and paste the server ID.

The bot only needs to be online while the workflow runs. You can remove it from the server afterwards.

## Test

`npm test` runs the whole setup twice against an in-memory fake of the Discord API and checks it is idempotent.
