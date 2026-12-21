// Supabase Edge Function host for the Comet Music bot (same code as worker/src/index.js).
// Secret: DISCORD_TOKEN. The public key is read from Discord with the token.
import bot from './bot.js';

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void };

const env: Record<string, string | undefined> = {
  DISCORD_TOKEN: Deno.env.get('DISCORD_TOKEN'),
  DISCORD_PUBLIC_KEY: Deno.env.get('DISCORD_PUBLIC_KEY'),
  MIN_ACCOUNT_AGE_DAYS: Deno.env.get('MIN_ACCOUNT_AGE_DAYS') ?? '7',
  MEMBER_ROLE: 'Member',
  STAFF_ROLES: 'Owner,Moderator,Helper',
  SELF_ROLES: 'Update Ping,Poll Ping,Event Ping',
  TICKET_CATEGORY: '🎫 | Tickets',
  TICKET_LOGS: '🎫ˈticket-logs',
  MOD_LOGS: '📋ˈmod-logs',
  BRAND_COLOR: '0A84FF',
};

async function publicKey(): Promise<string | undefined> {
  if (env.DISCORD_PUBLIC_KEY || !env.DISCORD_TOKEN) return env.DISCORD_PUBLIC_KEY;
  const res = await fetch('https://discord.com/api/v10/applications/@me', { headers: { Authorization: `Bot ${env.DISCORD_TOKEN}` } });
  if (res.ok) env.DISCORD_PUBLIC_KEY = (await res.json()).verify_key;
  return env.DISCORD_PUBLIC_KEY;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'POST' && !(await publicKey())) return new Response('Bot token missing', { status: 503 });
  return bot.fetch(req, env, { waitUntil: (p: Promise<unknown>) => EdgeRuntime.waitUntil(p) });
});
