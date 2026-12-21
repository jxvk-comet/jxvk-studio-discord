# Comet Music — Discord server

Builds and updates the official **Comet Music** Discord server from code: name and icon, roles, categories, channels, permissions, forums, rules, welcome screen, onboarding and the info posts.

Everything lives in [`config/server.json`](config/server.json). Change it and run the workflow again — it's always safe: things are matched by name and updated in place, nothing is duplicated. In texts, `{#key}` becomes a channel mention and `{@key}` a role mention.

## Layout

| Category | Channels |
|---|---|
| 📌 Start Here | welcome · rules · verify |
| 📣 Notifications | roles · announces (news) · updates (news) · polls · socials |
| ⬇️ Download | download |
| 👥 Community | general · now-playing · setups · cmds · 🔊 vc · 🎶 listening party |
| ⚖️ Support & Feedback | help · tickets · bug-reports (forum) · suggestions (forum) |
| 🎫 Tickets | created by the bot — staff only |
| 🔒 Staff | staff-chat · mod-logs · ticket-logs — staff only |

Everything except Start Here and Download is visible only after verifying (Member role).

Roles: Owner (given to the server owner), Moderator, Helper, Designer, Member, and the ping roles Update Ping, Poll Ping and Event Ping that members pick in #roles.

Settings: Community on, medium verification, media filter for everyone, @mentions-only notifications, rules screening, welcome screen and AutoMod (slurs, spam, mention spam, invites, scam links).

## The bot

`worker/` is the Comet Music bot. It runs on **Cloudflare Workers** using Discord HTTP interactions — no server to keep online:

- **Verify** (`#verify`): accounts younger than 7 days are blocked (anti-alt); everyone else gets the **Member** role, which unlocks the server.
- **Tickets** (`#tickets`): *Open ticket* creates a private channel for the member and the staff; *Close ticket* saves a transcript to `#ticket-logs`.
- **Roles** (`#roles`): buttons to toggle Update / Poll / Event Ping.

Settings (minimum account age, role and channel names) are in [`worker/wrangler.toml`](worker/wrangler.toml). The workflow deploys it when the `CLOUDFLARE_API_TOKEN` secret is set and connects the buttons automatically.

## Run it

1. Create a bot in the [Discord Developer Portal](https://discord.com/developers/applications) and invite it with the **Administrator** permission.
2. Add the token as the repository secret `DISCORD_BOT_TOKEN`, and a Cloudflare API token (template *Edit Cloudflare Workers*) as `CLOUDFLARE_API_TOKEN`.
3. Actions → **Set up Discord server** → Run workflow → paste the server ID.

The bot must stay in the server (it gives roles and creates ticket channels), but it never needs to be "online".

## Test

`npm test` runs the setup twice against an in-memory fake of the Discord API and checks it is idempotent.
