// Tests the Worker locally: signature check, verify, roles and tickets,
// against a fake Discord API.
import assert from 'node:assert/strict';
import worker from '../worker/src/index.js';

const G = '900000000000000000';
const kp = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
const pub = Buffer.from(await crypto.subtle.exportKey('raw', kp.publicKey)).toString('hex');
const env = { DISCORD_TOKEN: 't', DISCORD_PUBLIC_KEY: pub, MIN_ACCOUNT_AGE_DAYS: '7', MEMBER_ROLE: 'Member', STAFF_ROLES: 'Owner,Moderator,Helper', SELF_ROLES: 'Update Ping,Poll Ping,Event Ping', TICKET_CATEGORY: '🎫 | Tickets', TICKET_LOGS: '🎫ˈticket-logs', MOD_LOGS: '📋ˈmod-logs', BRAND_COLOR: '0A84FF' };

const S = {
  roles: [{ id: '1', name: 'Member' }, { id: '2', name: 'Moderator' }, { id: '3', name: 'Update Ping' }],
  channels: [{ id: '10', name: '🎫 | Tickets', type: 4 }, { id: '11', name: '🎫ˈticket-logs', type: 0 }, { id: '12', name: '📋ˈmod-logs', type: 0 }],
  memberRoles: new Set(),
  posts: [],
  replies: [],
};
let nid = 100;
globalThis.fetch = async (url, opts = {}) => {
  const path = url.replace('https://discord.com/api/v10', '');
  const body = typeof opts.body === 'string' ? JSON.parse(opts.body) : opts.body instanceof FormData ? JSON.parse(opts.body.get('payload_json')) : undefined;
  const ok = (d, s = 200) => new Response(d === null ? null : JSON.stringify(d), { status: s });
  if (path.startsWith('/webhooks/')) { S.replies.push(body.content); return ok({}); }
  if (path === `/guilds/${G}/roles`) return ok(S.roles);
  if (path === `/guilds/${G}/channels` && opts.method === 'GET') return ok(S.channels);
  if (path === `/guilds/${G}/channels` && opts.method === 'POST') { const c = { id: String(nid++), ...body }; S.channels.push(c); return ok(c); }
  let m;
  if ((m = path.match(/members\/(\d+)\/roles\/(\d+)$/))) { opts.method === 'PUT' ? S.memberRoles.add(m[2]) : S.memberRoles.delete(m[2]); return ok(null, 204); }
  if ((m = path.match(/^\/channels\/(\d+)\/messages(\?.*)?$/))) {
    if (opts.method === 'GET') return ok([{ id: '1', content: 'help pls', timestamp: new Date().toISOString(), author: { username: 'user' } }]);
    S.posts.push({ channel: m[1], ...body, hasFile: opts.body instanceof FormData }); return ok({ id: String(nid++) });
  }
  if ((m = path.match(/^\/channels\/(\d+)$/)) && opts.method === 'DELETE') { S.channels = S.channels.filter((c) => c.id !== m[1]); return ok(null, 204); }
  throw new Error('unmocked ' + opts.method + ' ' + path);
};

const snow = (daysAgo) => String((BigInt(Date.now() - daysAgo * 86400000) - 1420070400000n) << 22n);
async function send(payload, { badSig = false } = {}) {
  const body = JSON.stringify(payload);
  const ts = String(Math.floor(Date.now() / 1000));
  let sig = Buffer.from(await crypto.subtle.sign('Ed25519', kp.privateKey, new TextEncoder().encode(ts + body))).toString('hex');
  if (badSig) sig = sig.replace(/^./, (c) => (c === 'a' ? 'b' : 'a'));
  const waits = [];
  const res = await worker.fetch(new Request('https://x', { method: 'POST', body, headers: { 'X-Signature-Ed25519': sig, 'X-Signature-Timestamp': ts } }), env, { waitUntil: (p) => waits.push(p) });
  await Promise.all(waits);
  return res;
}
const click = (custom_id, userId, roles = [], extra = {}) =>
  send({ type: 3, application_id: 'app', token: 'tok', guild_id: G, channel_id: extra.channel_id ?? '50', data: { custom_id }, member: { user: { id: userId, username: 'tester', global_name: 'Tester' }, roles, permissions: '0' } });

assert.equal((await send({ type: 1 })).status, 200);
assert.deepEqual(await (await send({ type: 1 })).json(), { type: 1 });
assert.equal((await send({ type: 1 }, { badSig: true })).status, 401);

await click('verify', snow(2));
assert.match(S.replies.at(-1), /too new/);
assert.ok(!S.memberRoles.has('1'));
await click('verify', snow(400));
assert.match(S.replies.at(-1), /verified/);
assert.ok(S.memberRoles.has('1'));

await click('role:Update Ping', snow(400));
assert.ok(S.memberRoles.has('3'));
await click('role:Update Ping', snow(400), ['3']);
assert.ok(!S.memberRoles.has('3'));
await click('role:Owner', snow(400));
assert.match(S.replies.at(-1), /can’t be self-assigned/);

const uid = snow(400);
await click('ticket:open', uid);
const t = S.channels.find((c) => c.topic?.includes(uid));
assert.ok(t && t.parent_id === '10', 'ticket channel created in category');
assert.ok(t.permission_overwrites.some((o) => o.id === uid && o.type === 1));
await click('ticket:open', uid);
assert.match(S.replies.at(-1), /already have an open ticket/);
await click('ticket:close', snow(300), [], { channel_id: t.id });
assert.match(S.replies.at(-1), /Only the staff/);
await click('ticket:close', snow(300), ['2'], { channel_id: t.id });
assert.ok(!S.channels.some((c) => c.id === t.id), 'ticket deleted');
assert.ok(S.posts.some((p) => p.channel === '11' && p.hasFile), 'transcript logged');
console.log('Worker OK — signature, verify (anti-alt), roles, tickets');
