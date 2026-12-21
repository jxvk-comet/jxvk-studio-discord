/**
 * Comet Music bot — runs on Cloudflare Workers via Discord HTTP interactions.
 * No server, no gateway connection: Discord calls this Worker when someone
 * presses a button. Features:
 *   • Verify  — anti-alt check on account age, then gives the Member role
 *   • Tickets — private channel between a member and the staff, with Close
 *   • Roles   — toggle notification roles with buttons
 *
 * Secrets: DISCORD_TOKEN, DISCORD_PUBLIC_KEY. Settings: see wrangler.toml.
 */

const API = 'https://discord.com/api/v10';
const EPHEMERAL = 64;
const P = {
  VIEW_CHANNEL: 1n << 10n,
  SEND_MESSAGES: 1n << 11n,
  MANAGE_MESSAGES: 1n << 13n,
  EMBED_LINKS: 1n << 14n,
  ATTACH_FILES: 1n << 15n,
  READ_MESSAGE_HISTORY: 1n << 16n,
  ADMINISTRATOR: 1n << 3n,
};
const bits = (...p) => p.reduce((a, b) => a | b, 0n).toString();

/* ------------------------------ Discord REST ------------------------------ */

async function discord(env, method, path, body, { reason, files } = {}) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const headers = { Authorization: `Bot ${env.DISCORD_TOKEN}`, 'User-Agent': 'DiscordBot (https://cometmusic.xyz, 1.0)' };
    if (reason) headers['X-Audit-Log-Reason'] = encodeURIComponent(reason);
    let payload;
    if (files) {
      const form = new FormData();
      form.append('payload_json', JSON.stringify(body ?? {}));
      files.forEach((f, i) => form.append(`files[${i}]`, new Blob([f.data], { type: 'text/plain' }), f.name));
      payload = form;
    } else if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    const res = await fetch(API + path, { method, headers, body: payload });
    if (res.status === 429) {
      const data = await res.json().catch(() => ({}));
      await new Promise((r) => setTimeout(r, Math.ceil((data.retry_after ?? 1) * 1000)));
      continue;
    }
    if (res.status === 204) return null;
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(`${method} ${path} → ${res.status} ${data?.message ?? ''}`);
    return data;
  }
  throw new Error(`${method} ${path} → rate limited`);
}

/** Roles and channels by name, cached briefly per Worker instance. */
const cache = new Map();
async function guildData(env, guildId, fresh = false) {
  const hit = cache.get(guildId);
  if (hit && !fresh && Date.now() - hit.at < 60_000) return hit;
  const [roles, channels] = await Promise.all([discord(env, 'GET', `/guilds/${guildId}/roles`), discord(env, 'GET', `/guilds/${guildId}/channels`)]);
  const data = { roles, channels, at: Date.now() };
  cache.set(guildId, data);
  return data;
}
const byName = (list, name) => list.find((x) => x.name === name);
const list = (s) => (s ?? '').split(',').map((x) => x.trim()).filter(Boolean);

async function log(env, guildId, channelName, embed, files) {
  try {
    const { channels } = await guildData(env, guildId);
    const ch = byName(channels, channelName);
    if (ch) await discord(env, 'POST', `/channels/${ch.id}/messages`, { embeds: [{ color: parseInt(env.BRAND_COLOR, 16), timestamp: new Date().toISOString(), ...embed }], allowed_mentions: { parse: [] } }, { files });
  } catch {
    /* logging must never break the action */
  }
}

/** Edit the deferred (ephemeral) reply. */
function reply(env, i, content, extra = {}) {
  return fetch(`${API}/webhooks/${i.application_id}/${i.token}/messages/@original`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content, allowed_mentions: { parse: [] }, ...extra }),
  });
}

const accountAgeDays = (userId) => (Date.now() - Number((BigInt(userId) >> 22n) + 1420070400000n)) / 86_400_000;
const isStaff = (env, member, roles) => {
  const staff = new Set(list(env.STAFF_ROLES).map((n) => byName(roles, n)?.id).filter(Boolean));
  return member.roles.some((r) => staff.has(r)) || (BigInt(member.permissions ?? '0') & P.ADMINISTRATOR) !== 0n;
};

/* -------------------------------- Actions -------------------------------- */

async function verify(env, i) {
  const user = i.member.user;
  const { roles } = await guildData(env, i.guild_id);
  const member = byName(roles, env.MEMBER_ROLE);
  if (!member) return reply(env, i, '⚠️ Verification is not set up yet. Please tell a moderator.');
  if (i.member.roles.includes(member.id)) return reply(env, i, '✅ You are already verified. Enjoy the server!');

  const age = accountAgeDays(user.id);
  const min = Number(env.MIN_ACCOUNT_AGE_DAYS || 7);
  if (age < min) {
    const wait = Math.ceil(min - age);
    await log(env, i.guild_id, env.MOD_LOGS, {
      title: '⛔ Verification blocked (new account)',
      description: `<@${user.id}> · \`${user.username}\`\nAccount age: **${age.toFixed(1)} days** (minimum ${min}).`,
    });
    return reply(env, i, `⛔ Your Discord account is too new to join (minimum **${min} days**). This protects the server from alt and spam accounts.\nPlease come back in **${wait} day${wait > 1 ? 's' : ''}**.`);
  }

  await discord(env, 'PUT', `/guilds/${i.guild_id}/members/${user.id}/roles/${member.id}`, undefined, { reason: 'Verified' });
  await log(env, i.guild_id, env.MOD_LOGS, {
    title: '✅ Member verified',
    description: `<@${user.id}> · \`${user.username}\`\nAccount age: **${Math.floor(age)} days**${user.avatar ? '' : ' · no avatar'}`,
  });
  return reply(env, i, '✅ **You are verified!** The whole server is now unlocked. Pick your notifications in the roles channel.');
}

async function toggleRole(env, i, roleName) {
  if (!list(env.SELF_ROLES).includes(roleName)) return reply(env, i, 'This role can’t be self-assigned.');
  const { roles } = await guildData(env, i.guild_id);
  const role = byName(roles, roleName);
  if (!role) return reply(env, i, '⚠️ That role doesn’t exist anymore.');
  const has = i.member.roles.includes(role.id);
  await discord(env, has ? 'DELETE' : 'PUT', `/guilds/${i.guild_id}/members/${i.member.user.id}/roles/${role.id}`, undefined, { reason: 'Self role' });
  return reply(env, i, has ? `🔕 Removed **${roleName}**.` : `🔔 Added **${roleName}**.`);
}

const slug = (s) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 20) || 'user';

async function openTicket(env, i) {
  const user = i.member.user;
  const { roles, channels } = await guildData(env, i.guild_id, true);
  const category = byName(channels, env.TICKET_CATEGORY);
  if (!category) return reply(env, i, '⚠️ Tickets are not set up yet. Please tell a moderator.');
  const open = channels.find((c) => c.parent_id === category.id && c.topic?.includes(`uid:${user.id}`));
  if (open) return reply(env, i, `You already have an open ticket: <#${open.id}>`);

  const staff = list(env.STAFF_ROLES).map((n) => byName(roles, n)).filter(Boolean);
  const channel = await discord(
    env,
    'POST',
    `/guilds/${i.guild_id}/channels`,
    {
      name: `🎫ˈticket-${slug(user.global_name || user.username)}`,
      type: 0,
      parent_id: category.id,
      topic: `Ticket of ${user.username} · uid:${user.id}`,
      permission_overwrites: [
        { id: i.guild_id, type: 0, allow: '0', deny: bits(P.VIEW_CHANNEL) },
        { id: user.id, type: 1, allow: bits(P.VIEW_CHANNEL, P.SEND_MESSAGES, P.READ_MESSAGE_HISTORY, P.ATTACH_FILES, P.EMBED_LINKS), deny: '0' },
        ...staff.map((r) => ({ id: r.id, type: 0, allow: bits(P.VIEW_CHANNEL, P.SEND_MESSAGES, P.READ_MESSAGE_HISTORY, P.ATTACH_FILES, P.EMBED_LINKS, P.MANAGE_MESSAGES), deny: '0' })),
      ],
    },
    { reason: `Ticket opened by ${user.username}` },
  );
  cache.delete(i.guild_id);

  const mod = byName(roles, 'Moderator');
  await discord(env, 'POST', `/channels/${channel.id}/messages`, {
    content: `<@${user.id}>${mod ? ` <@&${mod.id}>` : ''}`,
    allowed_mentions: { users: [user.id], roles: mod ? [mod.id] : [] },
    embeds: [
      {
        color: parseInt(env.BRAND_COLOR, 16),
        title: '🎫 Ticket opened',
        description: 'Thanks for reaching out! Describe your problem here — include screenshots if you can. A member of the staff will reply as soon as possible.\n\nOnly you and the staff can see this channel.',
      },
    ],
    components: [{ type: 1, components: [{ type: 2, style: 4, label: 'Close ticket', emoji: { name: '🔒' }, custom_id: 'ticket:close' }] }],
  });
  await log(env, i.guild_id, env.TICKET_LOGS, { title: '🎫 Ticket opened', description: `<#${channel.id}> by <@${user.id}> · \`${user.username}\`` });
  return reply(env, i, `✅ Your ticket is ready: <#${channel.id}>`);
}

async function closeTicket(env, i) {
  const { roles, channels } = await guildData(env, i.guild_id, true);
  const channel = channels.find((c) => c.id === i.channel_id);
  const ownerId = channel?.topic?.match(/uid:(\d+)/)?.[1];
  if (!ownerId) return reply(env, i, 'This is not a ticket channel.');
  if (i.member.user.id !== ownerId && !isStaff(env, i.member, roles)) return reply(env, i, 'Only the staff or the person who opened the ticket can close it.');

  // Transcript (newest 100 messages, oldest first).
  let transcript = '';
  try {
    const msgs = (await discord(env, 'GET', `/channels/${channel.id}/messages?limit=100`)).reverse();
    transcript = msgs
      .map((m) => {
        const files = (m.attachments ?? []).map((a) => ` [file: ${a.url}]`).join('');
        const embeds = (m.embeds ?? []).map((e) => ` [embed: ${e.title ?? ''}]`).join('');
        return `[${new Date(m.timestamp).toISOString().replace('T', ' ').slice(0, 16)}] ${m.author.username}: ${m.content ?? ''}${files}${embeds}`;
      })
      .join('\n');
  } catch {
    transcript = '(transcript unavailable)';
  }
  await log(
    env,
    i.guild_id,
    env.TICKET_LOGS,
    { title: '🔒 Ticket closed', description: `\`${channel.name}\` opened by <@${ownerId}>, closed by <@${i.member.user.id}>` },
    [{ name: `${channel.name.replace(/[^\w-]/g, '')}.txt`, data: `${channel.topic}\n\n${transcript}\n` }],
  );
  await reply(env, i, '🔒 Closing this ticket…');
  await discord(env, 'DELETE', `/channels/${channel.id}`, undefined, { reason: `Ticket closed by ${i.member.user.username}` });
  cache.delete(i.guild_id);
}

/* ------------------------------ Entry point ------------------------------ */

const hex = (s) => new Uint8Array(s.match(/.{1,2}/g).map((b) => parseInt(b, 16)));
async function verifySignature(env, request, body) {
  const sig = request.headers.get('X-Signature-Ed25519');
  const ts = request.headers.get('X-Signature-Timestamp');
  if (!sig || !ts || !env.DISCORD_PUBLIC_KEY) return false;
  const data = new TextEncoder().encode(ts + body);
  for (const algo of [{ name: 'Ed25519' }, { name: 'NODE-ED25519', namedCurve: 'NODE-ED25519' }]) {
    try {
      const key = await crypto.subtle.importKey('raw', hex(env.DISCORD_PUBLIC_KEY), algo, false, ['verify']);
      return await crypto.subtle.verify(algo.name, key, hex(sig), data);
    } catch {
      /* try the next algorithm name */
    }
  }
  return false;
}

const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });

export default {
  async fetch(request, env, ctx) {
    if (request.method === 'GET') return new Response('Comet Music bot is running.');
    if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
    const body = await request.text();
    if (!(await verifySignature(env, request, body))) return new Response('Bad signature', { status: 401 });
    const i = JSON.parse(body);

    if (i.type === 1) return json({ type: 1 }); // PING
    if (i.type !== 3 || !i.guild_id || !i.member) return json({ type: 4, data: { content: 'This only works inside the server.', flags: EPHEMERAL } });

    const id = i.data.custom_id;
    const run = async () => {
      try {
        if (id === 'verify') await verify(env, i);
        else if (id === 'ticket:open') await openTicket(env, i);
        else if (id === 'ticket:close') await closeTicket(env, i);
        else if (id.startsWith('role:')) await toggleRole(env, i, id.slice(5));
        else await reply(env, i, 'Unknown button.');
      } catch (e) {
        await reply(env, i, '⚠️ Something went wrong. Please try again or ask a moderator.').catch(() => {});
        console.error(e);
      }
    };
    ctx.waitUntil(run());
    // Acknowledge within 3 seconds with an ephemeral "thinking…" message.
    return json({ type: 5, data: { flags: EPHEMERAL } });
  },
};
