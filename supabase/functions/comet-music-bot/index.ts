// Supabase Edge Function host for the Comet Music bot (same code as worker/src/index.js).
//
// The bot token is stored once in the private `bot_secrets` table by the setup
// workflow (POST /setup with a one-time key), or can be set as the
// DISCORD_TOKEN secret. The public key is read from Discord with the token.
import bot from './bot.js';
import { SETUP_KEY } from './setup-key.ts';

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void };

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

const env: Record<string, string | undefined> = {
  DISCORD_TOKEN: Deno.env.get('DISCORD_TOKEN'),
  DISCORD_PUBLIC_KEY: undefined,
  MIN_ACCOUNT_AGE_DAYS: Deno.env.get('MIN_ACCOUNT_AGE_DAYS') ?? '7',
  MEMBER_ROLE: 'Member',
  STAFF_ROLES: 'Owner,Moderator,Helper',
  SELF_ROLES: 'Update Ping,Poll Ping,Event Ping',
  TICKET_CATEGORY: '🎫 | Tickets',
  TICKET_LOGS: '🎫ˈticket-logs',
  MOD_LOGS: '📋ˈmod-logs',
  BRAND_COLOR: '0A84FF',
};

const db = (path: string, init: RequestInit = {}) =>
  fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json', ...(init.headers ?? {}) },
  });

async function discordApp(token: string) {
  const res = await fetch('https://discord.com/api/v10/applications/@me', { headers: { Authorization: `Bot ${token}` } });
  return res.ok ? await res.json() : null;
}

async function loadCredentials(): Promise<boolean> {
  if (!env.DISCORD_TOKEN) {
    const res = await db('bot_secrets?key=eq.discord_token&select=value');
    const rows = res.ok ? await res.json() : [];
    env.DISCORD_TOKEN = rows[0]?.value;
  }
  if (env.DISCORD_TOKEN && !env.DISCORD_PUBLIC_KEY) env.DISCORD_PUBLIC_KEY = (await discordApp(env.DISCORD_TOKEN))?.verify_key;
  return !!env.DISCORD_PUBLIC_KEY;
}

/** Stores the bot token. Only with the setup key, and only for the same application once set. */
async function setup(req: Request): Promise<Response> {
  const { token, key } = await req.json().catch(() => ({}));
  if (!SETUP_KEY || key !== SETUP_KEY || typeof token !== 'string') return new Response('Forbidden', { status: 403 });
  const app = await discordApp(token);
  if (!app) return new Response('Invalid bot token', { status: 400 });
  const stored = await db('bot_secrets?key=eq.app_id&select=value').then((r) => (r.ok ? r.json() : []));
  if (stored[0]?.value && stored[0].value !== app.id) return new Response('Token belongs to a different application', { status: 409 });
  const res = await db('bot_secrets', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates' },
    body: JSON.stringify([
      { key: 'discord_token', value: token, updated_at: new Date().toISOString() },
      { key: 'app_id', value: app.id, updated_at: new Date().toISOString() },
    ]),
  });
  if (!res.ok) return new Response(`Could not save: ${await res.text()}`, { status: 500 });
  env.DISCORD_TOKEN = token;
  env.DISCORD_PUBLIC_KEY = app.verify_key;
  return new Response(JSON.stringify({ ok: true, app: app.name }), { headers: { 'Content-Type': 'application/json' } });
}

Deno.serve(async (req: Request) => {
  const url = new URL(req.url);
  if (req.method === 'POST' && url.pathname.endsWith('/setup')) return setup(req);
  if (req.method === 'GET') return new Response((await loadCredentials()) ? 'Comet Music bot is running.' : 'Comet Music bot: waiting for the bot token.');
  if (!(await loadCredentials())) return new Response('Bot token missing', { status: 503 });
  return bot.fetch(req, env, { waitUntil: (p: Promise<unknown>) => EdgeRuntime.waitUntil(p) });
});
