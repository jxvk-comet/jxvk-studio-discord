/**
 * Jxvk Studio — Discord server setup.
 *
 * Builds (or updates) the whole server from code: roles, categories, channels,
 * permissions, forums, rules, welcome screen, onboarding and pinned info posts.
 * Safe to run again at any time: everything is matched by name and updated in
 * place, nothing is duplicated. Add a project to config/projects.json and run
 * it again to get its channels, role and onboarding option.
 *
 * Env: DISCORD_BOT_TOKEN, DISCORD_GUILD_ID, DRY_RUN=1 (optional)
 */
import { readFile } from 'node:fs/promises';
import { api as realApi } from './discord.mjs';

const P = {
  CREATE_INSTANT_INVITE: 1n << 0n,
  KICK_MEMBERS: 1n << 1n,
  BAN_MEMBERS: 1n << 2n,
  ADMINISTRATOR: 1n << 3n,
  ADD_REACTIONS: 1n << 6n,
  VIEW_AUDIT_LOG: 1n << 7n,
  STREAM: 1n << 9n,
  VIEW_CHANNEL: 1n << 10n,
  SEND_MESSAGES: 1n << 11n,
  MANAGE_MESSAGES: 1n << 13n,
  EMBED_LINKS: 1n << 14n,
  ATTACH_FILES: 1n << 15n,
  READ_MESSAGE_HISTORY: 1n << 16n,
  MENTION_EVERYONE: 1n << 17n,
  USE_EXTERNAL_EMOJIS: 1n << 18n,
  CONNECT: 1n << 20n,
  SPEAK: 1n << 21n,
  MUTE_MEMBERS: 1n << 22n,
  MOVE_MEMBERS: 1n << 24n,
  USE_VAD: 1n << 25n,
  CHANGE_NICKNAME: 1n << 26n,
  MANAGE_NICKNAMES: 1n << 27n,
  USE_APPLICATION_COMMANDS: 1n << 31n,
  MANAGE_THREADS: 1n << 34n,
  CREATE_PUBLIC_THREADS: 1n << 35n,
  CREATE_PRIVATE_THREADS: 1n << 36n,
  SEND_MESSAGES_IN_THREADS: 1n << 38n,
  MODERATE_MEMBERS: 1n << 40n,
};
const bits = (...p) => p.reduce((a, b) => a | b, 0n).toString();

const T = { TEXT: 0, VOICE: 2, CATEGORY: 4, ANNOUNCEMENT: 5, FORUM: 15 };
const hex = (c) => parseInt(c.replace('#', ''), 16);
const ACCENT = '#6D8BFF';

/** New ids for onboarding prompts/options, in Discord snowflake format. */
let snowSeq = 0n;
const snowflake = () => (((BigInt(Date.now()) - 1420070400000n) << 22n) + snowSeq++).toString();

export async function setup({ token, guildId, dryRun = false, removeDefaults = false, api = realApi, log = console.log }) {
  const call = (method, path, body) => {
    if (dryRun && method !== 'GET') {
      log(`  [dry-run] ${method} ${path}`);
      return Promise.resolve(body && typeof body === 'object' ? { id: `dry-${snowflake()}`, ...body } : {});
    }
    return api(token, method, path, body);
  };

  const { projects } = JSON.parse(await readFile(new URL('../config/projects.json', import.meta.url), 'utf8'));
  const me = await call('GET', '/users/@me');
  const guild = await call('GET', `/guilds/${guildId}`);
  log(`Setting up “${guild.name}” as ${me.username}${dryRun ? ' (dry run)' : ''}`);
  const everyone = guildId;

  /* ------------------------------- Roles -------------------------------- */
  let roles = await call('GET', `/guilds/${guildId}/roles`);
  async function role(name, { color, hoist = false, mentionable = false, permissions = '0' }) {
    const body = { name, color: color ? hex(color) : 0, hoist, mentionable, permissions };
    const existing = roles.find((r) => r.name === name);
    if (existing) {
      await call('PATCH', `/guilds/${guildId}/roles/${existing.id}`, body);
      return existing;
    }
    log(`+ role ${name}`);
    const r = await call('POST', `/guilds/${guildId}/roles`, body);
    roles.push(r);
    return r;
  }

  const founder = await role('Founder', { color: ACCENT, hoist: true, permissions: bits(P.ADMINISTRATOR) });
  const mod = await role('Moderator', {
    color: '#4ADE80',
    hoist: true,
    permissions: bits(P.KICK_MEMBERS, P.BAN_MEMBERS, P.MODERATE_MEMBERS, P.MANAGE_MESSAGES, P.MANAGE_THREADS, P.MANAGE_NICKNAMES, P.VIEW_AUDIT_LOG, P.MUTE_MEMBERS, P.MOVE_MEMBERS),
  });
  const contributor = await role('Contributor', { color: '#F5B942', hoist: true });
  const news = await role('Studio News', {});
  const projectRoles = {};
  for (const p of projects) projectRoles[p.slug] = await role(p.name, { color: p.color });

  // The owner gets the Founder role.
  await call('PUT', `/guilds/${guildId}/members/${guild.owner_id}/roles/${founder.id}`).catch((e) => log(`  ! could not give Founder to the owner: ${e.message}`));

  /* --------------------------- Channel helpers --------------------------- */
  let channels = await call('GET', `/guilds/${guildId}/channels`);
  const order = [];

  const readOnly = [
    { id: everyone, type: 0, allow: bits(P.VIEW_CHANNEL, P.READ_MESSAGE_HISTORY, P.ADD_REACTIONS), deny: bits(P.SEND_MESSAGES, P.CREATE_PUBLIC_THREADS, P.CREATE_PRIVATE_THREADS, P.SEND_MESSAGES_IN_THREADS) },
    { id: mod.id, type: 0, allow: bits(P.SEND_MESSAGES, P.EMBED_LINKS, P.ATTACH_FILES), deny: '0' },
  ];
  const staffOnly = [
    { id: everyone, type: 0, allow: '0', deny: bits(P.VIEW_CHANNEL) },
    { id: mod.id, type: 0, allow: bits(P.VIEW_CHANNEL, P.SEND_MESSAGES, P.READ_MESSAGE_HISTORY), deny: '0' },
  ];

  async function channel(name, type, opts = {}) {
    const { parent, topic, overwrites, extra = {} } = opts;
    const existing = channels.find((c) => c.name === name && (type === T.CATEGORY ? c.type === T.CATEGORY : c.type !== T.CATEGORY));
    const body = { name, ...(topic !== undefined && { topic }), ...(parent && { parent_id: parent.id }), ...(overwrites && { permission_overwrites: overwrites }), ...extra };
    let c;
    if (existing) {
      // Announcement conversion is handled separately, never change type here.
      c = await call('PATCH', `/channels/${existing.id}`, body);
      c = { ...existing, ...c };
      channels = channels.map((x) => (x.id === c.id ? c : x));
    } else {
      log(`+ ${type === T.CATEGORY ? 'category' : 'channel'} ${name}`);
      c = await call('POST', `/guilds/${guildId}/channels`, { ...body, type });
      channels.push(c);
    }
    order.push(c);
    return c;
  }

  /* ------------------------------ Structure ------------------------------ */
  const start = await channel('📌 START HERE', T.CATEGORY);
  const welcome = await channel('👋・welcome', T.TEXT, { parent: start, overwrites: readOnly, topic: 'Welcome to Jxvk Studio — start here.' });
  const rules = await channel('📜・rules', T.TEXT, { parent: start, overwrites: readOnly, topic: 'Server rules. By chatting here you agree to them.' });
  const announcements = await channel('📣・announcements', T.TEXT, { parent: start, overwrites: readOnly, topic: 'Big news from the studio: launches, releases and events.' });
  const projectsCh = await channel('🗂️・projects', T.TEXT, { parent: start, overwrites: readOnly, topic: 'Everything I build, with links.' });

  const community = await channel('💬 COMMUNITY', T.CATEGORY);
  const general = await channel('💬・general', T.TEXT, { parent: community, topic: 'Talk about anything related to the projects. English please.' });
  const intros = await channel('🤝・introductions', T.TEXT, { parent: community, topic: 'New here? Tell us who you are and what you build.' });
  const showcase = await channel('🖼️・showcase', T.TEXT, { parent: community, topic: 'Show what you made or how you use the projects.' });
  const help = await channel('🙋・help', T.TEXT, { parent: community, topic: 'Questions about any project. For bugs, use the project feedback forum.' });
  const offtopic = await channel('🎲・off-topic', T.TEXT, { parent: community, topic: 'Anything else (keep it friendly and SFW).' });
  await channel('🔊 Lounge', T.VOICE, { parent: community });

  const projectChannels = {};
  for (const p of projects) {
    const cat = await channel(`${p.emoji} ${p.name.toUpperCase()}`, T.CATEGORY);
    const updates = await channel(`📣・${p.slug}-updates`, T.TEXT, { parent: cat, overwrites: readOnly, topic: `${p.name} releases and changelogs.` });
    const chat = await channel(`💬・${p.slug}-chat`, T.TEXT, { parent: cat, topic: `Chat about ${p.name}. ${p.tagline}` });
    projectChannels[p.slug] = { cat, updates, chat };
  }

  const staff = await channel('🛡️ STAFF', T.CATEGORY, { overwrites: staffOnly });
  await channel('🛡️・staff', T.TEXT, { parent: staff, overwrites: staffOnly, topic: 'Team only.' });
  const modlog = await channel('📋・mod-log', T.TEXT, { parent: staff, overwrites: staffOnly, topic: 'Discord safety notices and moderation log.' });

  /* --------------------------- Guild settings ---------------------------- */
  let icon;
  try {
    icon = `data:image/png;base64,${(await readFile(new URL('../assets/icon.png', import.meta.url))).toString('base64')}`;
  } catch {
    icon = undefined;
  }
  await call('PATCH', `/guilds/${guildId}`, {
    ...(icon && { icon }),
    verification_level: 2, // email + 5 minutes on Discord
    explicit_content_filter: 2, // scan media from everyone
    default_message_notifications: 1, // only @mentions
    system_channel_id: welcome.id,
    system_channel_flags: 1 << 1, // hide boost spam, keep join messages
  });

  if (!guild.features?.includes('COMMUNITY')) {
    log('+ enabling Community');
    await call('PATCH', `/guilds/${guildId}`, {
      features: [...(guild.features ?? []), 'COMMUNITY'],
      rules_channel_id: rules.id,
      public_updates_channel_id: modlog.id,
      safety_alerts_channel_id: modlog.id,
      preferred_locale: 'en-US',
    });
  } else {
    await call('PATCH', `/guilds/${guildId}`, { rules_channel_id: rules.id, public_updates_channel_id: modlog.id, safety_alerts_channel_id: modlog.id });
  }

  // Announcement channels (followable from other servers) need Community.
  for (const c of [announcements, ...Object.values(projectChannels).map((x) => x.updates)]) {
    if (c.type !== T.ANNOUNCEMENT) {
      await call('PATCH', `/channels/${c.id}`, { type: T.ANNOUNCEMENT }).catch((e) => log(`  ! ${c.name}: could not make it an announcement channel (${e.message})`));
    }
  }

  // Feedback forums, one per project.
  const TAGS = [
    { name: 'Bug', emoji_name: '🐞' },
    { name: 'Idea', emoji_name: '💡' },
    { name: 'Question', emoji_name: '❓' },
    { name: 'In progress', emoji_name: '🛠️', moderated: true },
    { name: 'Solved', emoji_name: '✅', moderated: true },
  ];
  for (const p of projects) {
    const { cat } = projectChannels[p.slug];
    const name = `🐞・${p.slug}-feedback`;
    const existing = channels.find((c) => c.name === name);
    const keepTags = existing?.available_tags ?? [];
    const available_tags = TAGS.map((t) => ({ ...(keepTags.find((k) => k.name === t.name) ?? {}), ...t }));
    const f = await channel(name, T.FORUM, {
      parent: cat,
      topic: `Report bugs and suggest ideas for ${p.name}.\n\n• One post per bug or idea — search first.\n• Bugs: steps to reproduce, device and browser, screenshots.\n• Pick a tag. Moderators mark posts as In progress / Solved.`,
      extra: { available_tags, default_reaction_emoji: { emoji_name: '👍' }, default_sort_order: 0, default_forum_layout: 1 },
    });
    projectChannels[p.slug].feedback = f;
  }

  // Keep categories and channels in this exact order.
  await call(
    'PATCH',
    `/guilds/${guildId}/channels`,
    order.map((c, i) => ({ id: c.id, position: i })),
  ).catch((e) => log(`  ! could not reorder channels (${e.message})`));

  /* ------------------------------ Messages ------------------------------- */
  const ch = (c) => `<#${c.id}>`;
  async function post(channelObj, key, payload) {
    const msgs = dryRun && String(channelObj.id).startsWith('dry-') ? [] : await call('GET', `/channels/${channelObj.id}/messages?limit=50`);
    const mine = msgs.find((m) => m.author?.id === me.id && m.embeds?.[0]?.title === key);
    if (mine) await call('PATCH', `/channels/${channelObj.id}/messages/${mine.id}`, payload);
    else {
      log(`+ message “${key}” in ${channelObj.name}`);
      await call('POST', `/channels/${channelObj.id}/messages`, payload);
    }
  }

  await post(welcome, 'Welcome to Jxvk Studio', {
    embeds: [
      {
        title: 'Welcome to Jxvk Studio',
        color: hex(ACCENT),
        description: [
          'This is the home of everything I build — open-source apps, web tools and experiments — and the community around them.',
          '',
          `**1.** Read the ${ch(rules)}`,
          '**2.** Pick the projects you want to follow in <id:customize>',
          `**3.** Say hi in ${ch(general)} and browse ${ch(projectsCh)}`,
          '',
          'Found a bug or have an idea? Every project has its own **feedback forum** — that’s the fastest way to get it fixed.',
        ].join('\n'),
        footer: { text: 'Jxvk Studio' },
      },
    ],
  });

  await post(rules, 'Server rules', {
    embeds: [
      {
        title: 'Server rules',
        color: hex(ACCENT),
        description: [
          '**1. Be respectful.** No harassment, hate speech, discrimination or personal attacks.',
          '**2. No spam.** No flooding, mass pings or self-promotion without permission.',
          '**3. Keep it SFW.** No NSFW, gore or shocking content anywhere.',
          '**4. Use the right channel.** Bugs and ideas go in each project’s feedback forum.',
          '**5. Respect privacy.** Never share other people’s personal data, photos or location.',
          '**6. No piracy or leaks.** No cracked software, leaked builds or stolen content.',
          '**7. Stay safe.** Never ask for or share passwords, tokens or account details.',
          '**8. English only** in public channels, so everyone can follow.',
          '**9. Follow Discord’s Terms of Service and Community Guidelines.**',
          '',
          'Moderators may remove content or members that break the spirit of these rules. If you see a problem, ping a Moderator.',
        ].join('\n'),
        footer: { text: 'Jxvk Studio' },
      },
    ],
  });

  for (const p of projects) {
    const pc = projectChannels[p.slug];
    await post(projectsCh, `${p.emoji} ${p.name}`, {
      embeds: [
        {
          title: `${p.emoji} ${p.name}`,
          color: hex(p.color),
          description: `**${p.tagline}**\n${p.description}`,
          fields: [
            { name: 'Status', value: p.status, inline: true },
            { name: 'Channels', value: `${ch(pc.chat)} · ${ch(pc.feedback)}`, inline: true },
            ...Object.entries(p.links).map(([k, v]) => ({ name: k, value: v, inline: false })),
          ],
          footer: { text: `Follow ${p.name} in Channels & Roles to get its updates` },
        },
      ],
    });
  }

  /* ------------------------ Welcome screen & rules ------------------------ */
  await call('PATCH', `/guilds/${guildId}/welcome-screen`, {
    enabled: true,
    description: 'Open-source apps, web tools and experiments by Jxvk — and the community around them.',
    welcome_channels: [
      { channel_id: rules.id, description: 'Read the rules', emoji_name: '📜' },
      { channel_id: projectsCh.id, description: 'See all projects', emoji_name: '🗂️' },
      { channel_id: general.id, description: 'Say hi to everyone', emoji_name: '👋' },
      ...projects.slice(0, 2).map((p) => ({ channel_id: projectChannels[p.slug].feedback.id, description: `${p.name} bugs & ideas`, emoji_name: '🐞' })),
    ],
  }).catch((e) => log(`  ! welcome screen: ${e.message}`));

  // Rules screening: members accept the rules before they can talk.
  // (Not an officially documented bot endpoint — if it fails, enable it in the app.)
  let screening = true;
  await call('PATCH', `/guilds/${guildId}/member-verification`, {
    enabled: true,
    description: 'Welcome to Jxvk Studio! Please read and accept the rules.',
    form_fields: [
      {
        field_type: 'TERMS',
        label: 'Read and agree to the server rules',
        required: true,
        values: [
          'Be respectful — no harassment, hate speech or discrimination.',
          'No spam or self-promotion without permission.',
          'Keep it SFW.',
          'Use the right channel; bugs and ideas go in the feedback forums.',
          'Never share other people’s personal data.',
          'No piracy, leaks, or asking for passwords/tokens.',
          'English only in public channels.',
          'Follow Discord’s Terms of Service.',
        ],
      },
    ],
  }).catch(() => (screening = false));

  /* ------------------------------ Onboarding ----------------------------- */
  const current = await call('GET', `/guilds/${guildId}/onboarding`).catch(() => ({ prompts: [] }));
  const findPrompt = (title) => current.prompts?.find((p) => p.title === title);
  const findOption = (prompt, title) => prompt?.options?.find((o) => o.title === title);

  const followTitle = 'Which projects do you want to follow?';
  const followPrompt = findPrompt(followTitle);
  const newsTitle = 'Get notified about studio news?';
  const newsPrompt = findPrompt(newsTitle);

  const prompts = [
    {
      id: followPrompt?.id ?? snowflake(),
      type: 0,
      title: followTitle,
      single_select: false,
      required: false,
      in_onboarding: true,
      options: projects.map((p) => {
        const pc = projectChannels[p.slug];
        return {
          id: findOption(followPrompt, p.name)?.id ?? snowflake(),
          title: p.name,
          description: p.tagline,
          emoji_name: p.emoji,
          role_ids: [projectRoles[p.slug].id],
          channel_ids: [pc.updates.id, pc.chat.id, pc.feedback.id],
        };
      }),
    },
    {
      id: newsPrompt?.id ?? snowflake(),
      type: 0,
      title: newsTitle,
      single_select: true,
      required: false,
      in_onboarding: true,
      options: [
        { id: findOption(newsPrompt, 'Yes, ping me for big news')?.id ?? snowflake(), title: 'Yes, ping me for big news', description: 'New projects, launches and events', emoji_name: '🔔', role_ids: [news.id], channel_ids: [] },
        { id: findOption(newsPrompt, 'No pings, thanks')?.id ?? snowflake(), title: 'No pings, thanks', description: 'You can change this later in Channels & Roles', emoji_name: '🔕', role_ids: [], channel_ids: [] },
      ],
    },
  ];

  const defaultChannels = [welcome, rules, announcements, projectsCh, general, intros, showcase, help, offtopic].map((c) => c.id);
  let onboarding = true;
  await call('PUT', `/guilds/${guildId}/onboarding`, { prompts, default_channel_ids: defaultChannels, enabled: true, mode: 0 }).catch((e) => {
    onboarding = false;
    log(`  ! onboarding: ${e.message}`);
  });

  // Remove the empty channels Discord creates for a brand-new server.
  if (removeDefaults) {
    const defaults = channels.filter(
      (c) => (c.type === T.TEXT && c.name === 'general') || (c.type === T.VOICE && c.name === 'General') || (c.type === T.CATEGORY && ['Text Channels', 'Voice Channels'].includes(c.name)),
    );
    for (const c of defaults.sort((a, b) => (a.type === T.CATEGORY ? 1 : 0) - (b.type === T.CATEGORY ? 1 : 0))) {
      const children = channels.filter((x) => x.parent_id === c.id && !defaults.includes(x));
      if (c.type === T.CATEGORY && children.length) continue;
      log(`- removing default ${c.name}`);
      await call('DELETE', `/channels/${c.id}`).catch((e) => log(`  ! ${e.message}`));
    }
  }

  log('\nDone.');
  const todo = [];
  if (!screening) todo.push('Server Settings → Safety Setup → turn on “Members must accept rules before they can talk or DM”.');
  if (!onboarding) todo.push('Server Settings → Onboarding: enable it (questions are prepared under Channels & Roles).');
  todo.push(`Give yourself (and trusted people) the Moderator / Contributor roles as needed. Contributor is cosmetic.`);
  log('Left to do in the app:\n' + todo.map((t) => ` • ${t}`).join('\n'));
  return { todo, screening, onboarding };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const token = process.env.DISCORD_BOT_TOKEN;
  const guildId = process.env.DISCORD_GUILD_ID?.trim();
  if (!token || !guildId) {
    console.error('Missing DISCORD_BOT_TOKEN or DISCORD_GUILD_ID.');
    process.exit(1);
  }
  setup({ token, guildId, dryRun: process.env.DRY_RUN === '1', removeDefaults: process.env.REMOVE_DEFAULTS === '1' }).catch((e) => {
    console.error(`\nSetup failed: ${e.message}`);
    if (/Missing Access|Missing Permissions|50013|50001/.test(e.message)) {
      console.error('The bot needs the Administrator permission and must be in the server. Re-invite it with the link in the README.');
    }
    process.exit(1);
  });
}
