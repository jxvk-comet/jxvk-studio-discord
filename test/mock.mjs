// In-memory fake of the Discord endpoints used by setup.mjs. Runs setup twice
// and checks that the second run creates nothing (idempotent) and that
// Discord's main constraints are respected.
import assert from 'node:assert/strict';
import { setup } from '../src/setup.mjs';

const G = '100000000000000000';
let id = 200;
const nid = () => String(id++);
const state = {
  guild: { id: G, name: 'My server', owner_id: '42', features: [] },
  roles: [{ id: G, name: '@everyone', permissions: '0' }, { id: '99', name: 'Setup bot', managed: true }],
  channels: [{ id: '8', name: 'Text Channels', type: 4 }, { id: '7', name: 'general', type: 0, parent_id: '8' }, { id: '9', name: 'Voice Channels', type: 4 }, { id: '10', name: 'General', type: 2, parent_id: '9' }],
  messages: {},
  _seed: true,
  onboarding: { prompts: [] },
  memberRoles: {},
  writes: 0,
};

const SEND = 1n << 11n;
function canEveryoneSend(c) {
  const all = [c, state.channels.find((p) => p.id === c.parent_id)].filter(Boolean);
  return !all.some((x) => (x.permission_overwrites ?? []).some((o) => o.id === G && (BigInt(o.deny) & SEND)));
}

async function api(_t, method, path, body) {
  if (method !== 'GET') state.writes++;
  const community = state.guild.features.includes('COMMUNITY');
  let m;
  if (path === '/users/@me') return method === 'GET' ? { id: 'bot', username: 'Setup' } : {};
  if (path === `/guilds/${G}` && method === 'GET') return structuredClone(state.guild);
  if (path === `/guilds/${G}` && method === 'PATCH') {
    if (body.features?.includes('COMMUNITY') && !community) {
      assert.ok(body.rules_channel_id && body.public_updates_channel_id, 'community needs rules + updates channels');
      assert.ok(state.guild.verification_level >= 1 && state.guild.explicit_content_filter === 2, 'community needs verification + content filter');
    }
    Object.assign(state.guild, body);
    return state.guild;
  }
  if (path === `/guilds/${G}/roles` && method === 'GET') return structuredClone(state.roles);
  if (path === `/guilds/${G}/roles` && method === 'POST') { const r = { id: nid(), ...body }; state.roles.push(r); return r; }
  if ((m = path.match(/^\/guilds\/\d+\/roles\/(\d+)$/)) && method === 'DELETE') { state.roles = state.roles.filter((r) => r.id !== m[1]); return {}; }
  if ((m = path.match(/^\/guilds\/\d+\/roles\/(\d+)$/))) { const r = state.roles.find((x) => x.id === m[1]); Object.assign(r, body); return r; }
  if ((m = path.match(/^\/guilds\/\d+\/members\/(\d+)\/roles\/(\d+)$/))) { state.memberRoles[m[1]] = m[2]; return {}; }
  if (path === `/guilds/${G}/channels` && method === 'GET') return structuredClone(state.channels);
  if (path === `/guilds/${G}/channels` && method === 'POST') {
    if ([5, 15].includes(body.type) && !community) throw new Error(`type ${body.type} requires COMMUNITY`);
    if (body.parent_id) assert.ok(state.channels.some((c) => c.id === body.parent_id && c.type === 4), 'parent must be a category');
    const c = { id: nid(), ...body };
    state.channels.push(c);
    return c;
  }
  if (path === `/guilds/${G}/channels` && method === 'PATCH') { for (const p of body) state.channels.find((c) => c.id === p.id).position = p.position; return {}; }
  if ((m = path.match(/^\/channels\/(\d+)$/)) && method === 'DELETE') { state.channels = state.channels.filter((c) => c.id !== m[1]); return {}; }
  if ((m = path.match(/^\/channels\/(\d+)$/)) && method === 'PATCH') {
    const c = state.channels.find((x) => x.id === m[1]);
    if (body.type === 5 && !community) throw new Error('announcement requires COMMUNITY');
    Object.assign(c, body);
    return structuredClone(c);
  }
  if ((m = path.match(/^\/channels\/(\d+)\/messages/))) {
    const list = (state.messages[m[1]] ??= []);
    if (method === 'GET') return structuredClone(list).map((x) => (x.webhook_id ? { ...x, embeds: [] } : x));
    if (method === 'POST') { const msg = { id: nid(), author: { id: 'bot' }, ...body }; list.push(msg); return msg; }
    const mm = path.match(/messages\/(\d+)$/); Object.assign(list.find((x) => x.id === mm[1]), body); return {};
  }
  if ((m = path.match(/^\/channels\/(\d+)\/webhooks$/))) {
    state.webhooks ??= [];
    if (method === 'GET') return state.webhooks.filter((w) => w.channel_id === m[1]);
    assert.ok(!/discord|clyde/i.test(body.name), 'invalid webhook name');
    const w = { id: nid(), token: 'tok', channel_id: m[1], application_id: 'bot', ...body };
    state.webhooks.push(w);
    return w;
  }
  if ((m = path.match(/^\/webhooks\/(\d+)$/))) return {};
  if ((m = path.match(/^\/webhooks\/(\d+)$/)) && method === 'DELETE') { state.webhooks = state.webhooks.filter((w) => w.id !== m[1]); return {}; }
  if ((m = path.match(/^\/webhooks\/(\d+)\/tok(?:\?[^/]*)?$/)) && method === 'POST') {
    const w = state.webhooks.find((x) => x.id === m[1]);
    const msg = { id: nid(), webhook_id: w.id, author: { id: w.id, username: w.name }, ...body };
    (state.messages[w.channel_id] ??= []).push(msg);
    return msg;
  }
  if ((m = path.match(/^\/webhooks\/(\d+)\/tok\/messages\/(\d+)(?:\?.*)?$/))) {
    const w = state.webhooks.find((x) => x.id === m[1]);
    if (method === 'GET') return structuredClone(state.messages[w.channel_id].find((x) => x.id === m[2]));
    Object.assign(state.messages[w.channel_id].find((x) => x.id === m[2]), body);
    return {};
  }
  if ((m = path.match(/^\/channels\/(\d+)\/messages\/(\d+)$/)) && method === 'DELETE') {
    state.messages[m[1]] = state.messages[m[1]].filter((x) => x.id !== m[2]);
    return {};
  }
  if (path.startsWith(`/guilds/${G}/auto-moderation/rules`)) {
    state.automod ??= [];
    if (method === 'GET') return structuredClone(state.automod);
    if (method === 'POST') {
      assert.ok(body.actions.some((a) => a.type === 2 && a.metadata.channel_id));
      assert.ok(!state.automod.some((r) => r.trigger_type === body.trigger_type && body.trigger_type !== 1), 'one rule per type');
      const r = { id: nid(), ...body };
      state.automod.push(r);
      return r;
    }
    const rid = path.split('/').pop();
    Object.assign(state.automod.find((r) => r.id === rid), body);
    return {};
  }
  if (path === `/guilds/${G}/welcome-screen`) { assert.ok(community, 'welcome screen needs community'); assert.ok(body.welcome_channels.length <= 5); return body; }
  if (path === `/guilds/${G}/member-verification`) throw new Error('404 Unknown');
  if (path === `/guilds/${G}/onboarding` && method === 'GET') return structuredClone(state.onboarding);
  if (path === `/guilds/${G}/onboarding` && method === 'PUT') {
    assert.ok(community);
    if (body.enabled === false) { state.onboarding = { prompts: [], enabled: false }; return {}; }
    const defs = body.default_channel_ids.map((i) => state.channels.find((c) => c.id === i));
    assert.ok(defs.length >= 7, 'onboarding needs 7 default channels');
    assert.ok(defs.filter(canEveryoneSend).length >= 5, `onboarding needs 5 channels @everyone can send in (got ${defs.filter(canEveryoneSend).length})`);
    for (const p of body.prompts) for (const o of p.options) assert.ok(/^\d+$/.test(o.id) && o.title);
    state.onboarding = body;
    return body;
  }
  throw new Error(`unmocked ${method} ${path}`);
}

state.channels.push({ id: '500', name: '📸 CLEARSHOT', type: 4 }, { id: '501', name: '💬・clearshot-chat', type: 0, parent_id: '500' }, { id: '502', name: '🐞・clearshot-feedback', type: 15, parent_id: '500' }, { id: '503', name: '💬・general', type: 0 });
state.roles.push({ id: '600', name: 'Founder' }, { id: '601', name: 'ClearShot' });
const quiet = () => {};
const r1 = await setup({ token: 't', guildId: G, api, log: quiet, removeDefaults: true });
const counts = () => ({ roles: state.roles.length, channels: state.channels.length, msgs: Object.values(state.messages).flat().length, hooks: (state.webhooks ?? []).length, am: (state.automod ?? []).length, prompts: state.onboarding.prompts.map((p) => p.id + ':' + p.options.map((o) => o.id).join(',')).join('|') });
const after1 = counts();
await setup({ token: 't', guildId: G, api, log: quiet, removeDefaults: true });
const after2 = counts();
assert.deepEqual(after2, after1, 'second run must not create anything new');
assert.ok(state.guild.features.includes('COMMUNITY'));
assert.equal(state.memberRoles['42'], state.roles.find((r) => r.name === 'Owner').id);
assert.equal(state.guild.name, 'Comet Music');
assert.ok(state.guild.icon?.startsWith('data:image/png;base64,'));
const names = state.channels.map((c) => `${c.type}:${c.name}`);
for (const n of ['5:📣ˈannounces', '5:📥ˈupdates', '15:🐞ˈbug-reports', '15:💡ˈsuggestions', '0:💭ˈgeneral', '2:🔊 vc', '0:✅ˈverify', '0:🎭ˈroles', '4:🎫 | Tickets', '0:🎫ˈticket-logs']) assert.ok(names.includes(n), `missing ${n}`);
const staffCat = state.channels.find((c) => c.name === '🔒 | Staff');
assert.ok(staffCat.permission_overwrites.some((o) => o.id === G && (BigInt(o.deny) & (1n << 10n))), 'staff hidden');
assert.ok(!state.channels.some((c) => c.name.includes('beta')), 'no beta');
const ro = state.channels.find((c) => c.name === '📜ˈrules');
assert.ok(ro.permission_overwrites.some((o) => o.id === G && (BigInt(o.deny) & (1n << 11n))), 'rules read-only');
assert.ok(state.messages[ro.id]?.[0]?.embeds[0].description.includes('<#'), 'channel mentions filled');
assert.equal(state.messages[ro.id][0].author.username, 'Rules');
assert.equal(state.messages[ro.id].length, 1);
assert.equal(state.automod.length, 5);
const gen = state.channels.find((c) => c.name === '💭ˈgeneral');
const ev = gen.permission_overwrites.find((o) => o.id === G);
assert.ok(BigInt(ev.deny) & (1n << 10n), 'general hidden until verified');
const memberRole = state.roles.find((r) => r.name === 'Member');
assert.ok(gen.permission_overwrites.some((o) => o.id === memberRole.id && (BigInt(o.allow) & (1n << 10n))), 'member sees general');
const vch = state.channels.find((c) => c.name === '✅ˈverify');
const vmsg = state.messages[vch.id][0];
assert.equal(vmsg.components[0].components[0].custom_id, 'verify');
assert.equal(vmsg.author.username, 'Verify');
const tk = state.channels.find((c) => c.name === '🎫ˈtickets');
assert.ok(tk.permission_overwrites.some((o) => o.id === G && (BigInt(o.deny) & (1n << 10n))), 'tickets panel hidden until verified');
assert.ok(!state.channels.some((c) => ['📸 CLEARSHOT', '💬・clearshot-chat', '🐞・clearshot-feedback', '💬・general'].includes(c.name)), 'old channels removed');
assert.ok(!state.roles.some((r) => ['Founder', 'ClearShot'].includes(r.name)), 'old roles removed');
assert.ok(!state.channels.some((c) => ['general', 'Text Channels', 'Voice Channels', 'General'].includes(c.name)), 'defaults removed');
console.log(`OK — ${after1.roles - 2} roles, ${after1.channels} channels, ${after1.msgs} posts; idempotent on re-run. Screening via API: ${r1.screening}. Onboarding: ${r1.onboarding}.`);
console.log(state.channels.filter((c) => c.type === 4).sort((a, b) => a.position - b.position).map((cat) => `${cat.name}\n` + state.channels.filter((c) => c.parent_id === cat.id).sort((a, b) => a.position - b.position).map((c) => `   ${c.type === 15 ? '[forum] ' : c.type === 5 ? '[news]  ' : c.type === 2 ? '[voice] ' : ''}${c.name}`).join('\n')).join('\n'));
