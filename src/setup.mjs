/**
 * Discord server setup from code.
 *
 * Reads config/server.json and builds (or updates) the whole server: name,
 * icon, roles, categories, channels, permissions, forums, rules, welcome
 * screen, onboarding and the info posts. Safe to run again at any time:
 * everything is matched by name and updated in place, nothing is duplicated.
 *
 * In texts, {#key} becomes a channel mention and {@key} a role mention.
 *
 * Env: DISCORD_BOT_TOKEN, DISCORD_GUILD_ID, DRY_RUN=1, REMOVE_DEFAULTS=1
 */
import { readFile } from 'node:fs/promises';
import { api as realApi } from './discord.mjs';

const P = {
  KICK_MEMBERS: 1n << 1n,
  BAN_MEMBERS: 1n << 2n,
  ADMINISTRATOR: 1n << 3n,
  ADD_REACTIONS: 1n << 6n,
  VIEW_AUDIT_LOG: 1n << 7n,
  VIEW_CHANNEL: 1n << 10n,
  SEND_MESSAGES: 1n << 11n,
  MANAGE_MESSAGES: 1n << 13n,
  EMBED_LINKS: 1n << 14n,
  ATTACH_FILES: 1n << 15n,
  READ_MESSAGE_HISTORY: 1n << 16n,
  MENTION_EVERYONE: 1n << 17n,
  CONNECT: 1n << 20n,
  SPEAK: 1n << 21n,
  MUTE_MEMBERS: 1n << 22n,
  MOVE_MEMBERS: 1n << 24n,
  MANAGE_NICKNAMES: 1n << 27n,
  MANAGE_THREADS: 1n << 34n,
  CREATE_PUBLIC_THREADS: 1n << 35n,
  CREATE_PRIVATE_THREADS: 1n << 36n,
  SEND_MESSAGES_IN_THREADS: 1n << 38n,
  MODERATE_MEMBERS: 1n << 40n,
};
const bits = (...p) => p.reduce((a, b) => a | b, 0n).toString();
const perm = (names = []) =>
  bits(
    ...names.map((n) => {
      if (!(n in P)) throw new Error(`Unknown permission ${n} in config`);
      return P[n];
    }),
  );

const T = { TEXT: 0, VOICE: 2, CATEGORY: 4, ANNOUNCEMENT: 5, FORUM: 15 };
const TYPE = { text: T.TEXT, voice: T.VOICE, announcement: T.ANNOUNCEMENT, forum: T.FORUM };
const hex = (c) => (c ? parseInt(c.replace('#', ''), 16) : 0);

/** New ids for onboarding prompts/options, in Discord snowflake format. */
let snowSeq = 0n;
const snowflake = () => (((BigInt(Date.now()) - 1420070400000n) << 22n) + snowSeq++).toString();

/** "🐞 Bug*" → { emoji_name: '🐞', name: 'Bug', moderated: true } */
function parseTag(t) {
  const moderated = t.endsWith('*');
  const clean = moderated ? t.slice(0, -1) : t;
  const [first, ...rest] = clean.split(' ');
  const isEmoji = /\p{Extended_Pictographic}/u.test(first);
  return { name: isEmoji ? rest.join(' ') : clean, ...(isEmoji && { emoji_name: first }), moderated };
}

export async function setup({ token, guildId, dryRun = false, removeDefaults = false, api = realApi, log = console.log, config: cfgOverride }) {
  const call = (method, path, body) => {
    if (dryRun && method !== 'GET') {
      log(`  [dry-run] ${method} ${path}`);
      return Promise.resolve(body && typeof body === 'object' && !Array.isArray(body) ? { id: `dry-${snowflake()}`, ...body } : {});
    }
    return api(token, method, path, body);
  };

  const cfg = cfgOverride ?? JSON.parse(await readFile(new URL('../config/server.json', import.meta.url), 'utf8'));
  const me = await call('GET', '/users/@me');
  const guild = await call('GET', `/guilds/${guildId}`);
  log(`Setting up “${guild.name}” → “${cfg.name}” as ${me.username}${dryRun ? ' (dry run)' : ''}`);
  const everyone = guildId;

  /* ------------------------------- Roles -------------------------------- */
  const roles = await call('GET', `/guilds/${guildId}/roles`);
  const role = {};
  for (const r of cfg.roles) {
    const body = { name: r.name, color: hex(r.color), hoist: !!r.hoist, mentionable: !!r.mentionable, permissions: perm(r.permissions) };
    const existing = roles.find((x) => x.name === r.name);
    if (existing) {
      await call('PATCH', `/guilds/${guildId}/roles/${existing.id}`, body);
      role[r.key] = existing;
    } else {
      log(`+ role ${r.name}`);
      role[r.key] = await call('POST', `/guilds/${guildId}/roles`, body);
      roles.push(role[r.key]);
    }
    if (r.giveToOwner) {
      await call('PUT', `/guilds/${guildId}/members/${guild.owner_id}/roles/${role[r.key].id}`).catch((e) => log(`  ! could not give ${r.name} to the owner: ${e.message}`));
    }
  }
  const staffRoles = cfg.roles.filter((r) => r.staff).map((r) => role[r.key]);

  /* ------------------------------ Channels ------------------------------- */
  let channels = await call('GET', `/guilds/${guildId}/channels`);
  const order = [];
  const ch = {};
  const pending = []; // announcement + forum channels need Community first

  const staffAllow = (extra = 0n) => staffRoles.map((r) => ({ id: r.id, type: 0, allow: (P.VIEW_CHANNEL | P.SEND_MESSAGES | P.READ_MESSAGE_HISTORY | P.EMBED_LINKS | P.ATTACH_FILES | extra).toString(), deny: '0' }));

  function overwritesFor(category, c) {
    const list = [];
    const visible = category.visibleTo;
    if (visible) {
      list.push({ id: everyone, type: 0, allow: '0', deny: bits(P.VIEW_CHANNEL) });
      for (const v of visible) {
        if (v === 'staff') list.push(...staffAllow());
        else list.push({ id: role[v].id, type: 0, allow: bits(P.VIEW_CHANNEL, P.READ_MESSAGE_HISTORY), deny: '0' });
      }
      if (!visible.includes('staff')) list.push(...staffAllow());
    }
    const readOnly = c?.readOnly || c?.type === 'announcement';
    if (readOnly) {
      const deny = P.SEND_MESSAGES | P.CREATE_PUBLIC_THREADS | P.CREATE_PRIVATE_THREADS | P.SEND_MESSAGES_IN_THREADS;
      const ev = list.find((o) => o.id === everyone);
      if (ev) ev.deny = (BigInt(ev.deny) | deny).toString();
      else list.push({ id: everyone, type: 0, allow: bits(P.ADD_REACTIONS, P.READ_MESSAGE_HISTORY), deny: deny.toString() });
      // Members of restricted categories can read but not post either.
      for (const o of list) if (o.id !== everyone && !staffRoles.some((s) => s.id === o.id)) o.deny = (BigInt(o.deny) | deny).toString();
      if (!visible) list.push(...staffAllow(P.MENTION_EVERYONE));
    }
    return list;
  }

  async function upsert(name, type, body) {
    const existing = channels.find((c) => c.name === name && (type === T.CATEGORY ? c.type === T.CATEGORY : c.type !== T.CATEGORY));
    let c;
    if (existing) {
      c = { ...existing, ...(await call('PATCH', `/channels/${existing.id}`, body)) };
      channels = channels.map((x) => (x.id === c.id ? c : x));
    } else {
      log(`+ ${type === T.CATEGORY ? 'category' : 'channel'} ${name}`);
      c = await call('POST', `/guilds/${guildId}/channels`, { ...body, name, type });
      channels.push(c);
    }
    return c;
  }

  for (const cat of cfg.categories) {
    const category = await upsert(cat.name, T.CATEGORY, { name: cat.name, permission_overwrites: overwritesFor(cat) });
    order.push(category);
    for (const c of cat.channels) {
      const type = TYPE[c.type ?? 'text'];
      if (type === T.FORUM) {
        pending.push({ c, cat, category });
        order.push({ pendingKey: c.key }); // keeps its place in the order
        continue;
      }
      if (type === T.ANNOUNCEMENT) pending.push({ c, cat, category });
      const body = {
        name: c.name,
        parent_id: category.id,
        permission_overwrites: overwritesFor(cat, c),
        ...(type !== T.VOICE && c.topic !== undefined && { topic: c.topic }),
      };
      // Announcement channels start as text channels until Community is on.
      const created = await upsert(c.name, type === T.ANNOUNCEMENT ? T.TEXT : type, body);
      ch[c.key] = created;
      order.push(created);
    }
  }

  /* --------------------------- Guild settings ---------------------------- */
  let icon;
  if (cfg.icon) {
    try {
      icon = `data:image/png;base64,${(await readFile(new URL(`../${cfg.icon}`, import.meta.url))).toString('base64')}`;
    } catch {
      log(`  ! icon ${cfg.icon} not found`);
    }
  }
  await call('PATCH', `/guilds/${guildId}`, {
    name: cfg.name,
    ...(icon && { icon }),
    verification_level: 2, // verified email + 5 minutes on Discord
    explicit_content_filter: 2, // scan media from everyone
    default_message_notifications: cfg.notifications === 'all' ? 0 : 1,
    system_channel_id: ch[cfg.community.system].id,
    system_channel_flags: 1 << 1, // no boost spam
  });

  const communityFields = {
    rules_channel_id: ch[cfg.community.rules].id,
    public_updates_channel_id: ch[cfg.community.updates].id,
    safety_alerts_channel_id: ch[cfg.community.updates].id,
  };
  if (!guild.features?.includes('COMMUNITY')) {
    log('+ enabling Community');
    await call('PATCH', `/guilds/${guildId}`, { features: [...(guild.features ?? []), 'COMMUNITY'], preferred_locale: 'en-US', ...communityFields });
  } else {
    await call('PATCH', `/guilds/${guildId}`, communityFields);
  }

  for (const { c, cat, category } of pending) {
    if (TYPE[c.type] === T.ANNOUNCEMENT) {
      if (ch[c.key].type !== T.ANNOUNCEMENT) {
        await call('PATCH', `/channels/${ch[c.key].id}`, { type: T.ANNOUNCEMENT }).catch((e) => log(`  ! ${c.name}: could not make it an announcement channel (${e.message})`));
        ch[c.key] = { ...ch[c.key], type: T.ANNOUNCEMENT };
      }
      continue;
    }
    const existing = channels.find((x) => x.name === c.name);
    const keep = existing?.available_tags ?? [];
    const available_tags = (c.tags ?? []).map(parseTag).map((t) => ({ ...(keep.find((k) => k.name === t.name) ?? {}), ...t }));
    ch[c.key] = await upsert(c.name, T.FORUM, {
      name: c.name,
      parent_id: category.id,
      topic: c.topic,
      permission_overwrites: overwritesFor(cat, c),
      available_tags,
      default_reaction_emoji: { emoji_name: '👍' },
      default_sort_order: 0,
      default_forum_layout: 1,
    });
    order[order.findIndex((o) => o.pendingKey === c.key)] = ch[c.key];
  }

  await call(
    'PATCH',
    `/guilds/${guildId}/channels`,
    order.filter((c) => c.id).map((c, i) => ({ id: c.id, position: i })),
  ).catch((e) => log(`  ! could not reorder channels (${e.message})`));

  /* ------------------------------ Messages ------------------------------- */
  const fill = (s) =>
    s
      .replace(/\{#(\w+)\}/g, (_, k) => (ch[k] ? `<#${ch[k].id}>` : `#${k}`))
      .replace(/\{@(\w+)\}/g, (_, k) => (role[k] ? `<@&${role[k].id}>` : `@${k}`));

  async function post(channelObj, payload) {
    const title = payload.embeds[0].title;
    const msgs = String(channelObj.id).startsWith('dry-') ? [] : await call('GET', `/channels/${channelObj.id}/messages?limit=50`);
    const mine = msgs.find((m) => m.author?.id === me.id && m.embeds?.[0]?.title === title);
    if (mine) await call('PATCH', `/channels/${channelObj.id}/messages/${mine.id}`, payload);
    else {
      log(`+ message “${title}” in ${channelObj.name}`);
      await call('POST', `/channels/${channelObj.id}/messages`, payload);
    }
  }

  const accent = hex(cfg.accent);
  await post(ch[cfg.community.rules], {
    embeds: [
      {
        title: 'Server rules',
        color: accent,
        description:
          cfg.rules.map((r, i) => `**${i + 1}.** ${fill(r)}`).join('\n') +
          '\n\nModerators may remove content or members that break the spirit of these rules. If you see a problem, ping a Moderator.',
        footer: { text: cfg.name },
      },
    ],
  });
  for (const m of cfg.messages ?? []) {
    await post(ch[m.channel], {
      embeds: [
        {
          title: m.title,
          color: accent,
          description: fill(m.description ?? ''),
          ...(m.fields && { fields: m.fields.map((f) => ({ name: f.name, value: fill(f.value), inline: !!f.inline })) }),
          footer: { text: cfg.name },
        },
      ],
    });
  }

  /* ------------------------ Welcome screen & rules ------------------------ */
  if (cfg.welcomeScreen) {
    await call('PATCH', `/guilds/${guildId}/welcome-screen`, {
      enabled: true,
      description: cfg.welcomeScreen.description,
      welcome_channels: cfg.welcomeScreen.channels.slice(0, 5).map((w) => ({ channel_id: ch[w.channel].id, description: w.description, emoji_name: w.emoji })),
    }).catch((e) => log(`  ! welcome screen: ${e.message}`));
  }

  // Rules screening (members accept the rules before talking). Not an
  // officially documented bot endpoint — if it fails, enable it in the app.
  let screening = true;
  await call('PATCH', `/guilds/${guildId}/member-verification`, {
    enabled: true,
    description: cfg.screening,
    form_fields: [
      {
        field_type: 'TERMS',
        label: 'Read and agree to the server rules',
        required: true,
        values: cfg.rules.map((r) => r.replace(/\*\*/g, '').replace(/\{#(\w+)\}/g, (_, k) => `#${k}`)),
      },
    ],
  }).catch(() => (screening = false));

  /* ------------------------------ Onboarding ----------------------------- */
  let onboarding = true;
  if (cfg.onboarding) {
    const current = await call('GET', `/guilds/${guildId}/onboarding`).catch(() => ({ prompts: [] }));
    const prompts = cfg.onboarding.prompts.map((p) => {
      const old = current.prompts?.find((x) => x.title === p.title);
      return {
        id: old?.id ?? snowflake(),
        type: 0,
        title: p.title,
        single_select: !!p.single,
        required: !!p.required,
        in_onboarding: true,
        options: p.options.map((o) => ({
          id: old?.options?.find((x) => x.title === o.title)?.id ?? snowflake(),
          title: o.title,
          description: o.description ?? '',
          emoji_name: o.emoji,
          role_ids: (o.roles ?? []).map((k) => role[k].id),
          channel_ids: (o.channels ?? []).map((k) => ch[k].id),
        })),
      };
    });
    await call('PUT', `/guilds/${guildId}/onboarding`, {
      prompts,
      default_channel_ids: cfg.onboarding.defaultChannels.map((k) => ch[k].id),
      enabled: true,
      mode: 0,
    }).catch((e) => {
      onboarding = false;
      log(`  ! onboarding: ${e.message}`);
    });
  }

  /* ------------------- Remove leftovers listed in config ------------------ */
  if (cfg.remove) {
    const keep = new Set(Object.values(ch).map((c) => c.id).concat(order.filter((c) => c.id).map((c) => c.id)));
    const kill = [
      ...channels.filter((c) => c.type !== T.CATEGORY && cfg.remove.channels?.includes(c.name)),
      ...channels.filter((c) => c.type === T.CATEGORY && cfg.remove.categories?.includes(c.name)),
    ].filter((c) => !keep.has(c.id));
    for (const c of kill) {
      if (c.type === T.CATEGORY && channels.some((x) => x.parent_id === c.id && !kill.includes(x))) {
        log(`  ! kept category ${c.name}: it still has other channels`);
        continue;
      }
      log(`- removing ${c.name}`);
      await call('DELETE', `/channels/${c.id}`).catch((e) => log(`  ! ${e.message}`));
    }
    channels = channels.filter((c) => !kill.includes(c));
    const wanted = new Set(cfg.roles.map((r) => r.name));
    for (const r of roles.filter((x) => cfg.remove.roles?.includes(x.name) && !wanted.has(x.name) && !x.managed)) {
      log(`- removing role ${r.name}`);
      await call('DELETE', `/guilds/${guildId}/roles/${r.id}`).catch((e) => log(`  ! ${e.message}`));
    }
  }

  /* ---------------------- Remove Discord's defaults ---------------------- */
  if (removeDefaults) {
    const defaults = channels.filter(
      (c) => (c.type === T.TEXT && c.name === 'general') || (c.type === T.VOICE && c.name === 'General') || (c.type === T.CATEGORY && ['Text Channels', 'Voice Channels'].includes(c.name)),
    );
    for (const c of defaults.sort((a, b) => (a.type === T.CATEGORY) - (b.type === T.CATEGORY))) {
      if (c.type === T.CATEGORY && channels.some((x) => x.parent_id === c.id && !defaults.includes(x))) continue;
      log(`- removing default ${c.name}`);
      await call('DELETE', `/channels/${c.id}`).catch((e) => log(`  ! ${e.message}`));
    }
  }

  log('\nDone.');
  const todo = [];
  if (!screening) todo.push('Server Settings → Safety Setup → turn on “Members must accept rules before they can talk or DM”.');
  if (!onboarding) todo.push('Server Settings → Onboarding: enable it (questions are prepared under Channels & Roles).');
  if (todo.length) log('Left to do in the app:\n' + todo.map((t) => ` • ${t}`).join('\n'));
  return { todo, screening, onboarding };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const token = process.env.DISCORD_BOT_TOKEN;
  const guildId = process.env.DISCORD_GUILD_ID?.trim();
  if (!token || !guildId) {
    console.error('Missing DISCORD_BOT_TOKEN (repository secret) or the server ID.');
    process.exit(1);
  }
  setup({ token, guildId, dryRun: process.env.DRY_RUN === '1', removeDefaults: process.env.REMOVE_DEFAULTS === '1' }).catch((e) => {
    console.error(`\nSetup failed: ${e.message}`);
    if (/401|Unauthorized/.test(e.message)) console.error('The bot token is wrong: copy it again (Reset Token) and update the DISCORD_BOT_TOKEN secret.');
    if (/Missing Access|Missing Permissions|50013|50001|Unknown Guild|10004/.test(e.message)) {
      console.error('The bot must be in the server with the Administrator permission, and the server ID must be correct.');
    }
    process.exit(1);
  });
}
