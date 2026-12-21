/** Minimal Discord REST client with rate-limit handling (no dependencies). */
const BASE = 'https://discord.com/api/v10';

export async function api(token, method, path, body) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const res = await fetch(BASE + path, {
      method,
      headers: {
        Authorization: `Bot ${token}`,
        'User-Agent': 'JxvkStudioSetup (https://github.com/jxvk-comet, 1.0)',
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
        'X-Audit-Log-Reason': 'Jxvk Studio server setup',
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    if (res.status === 429) {
      const data = await res.json().catch(() => ({}));
      const wait = Math.ceil((data.retry_after ?? 1) * 1000) + 250;
      await new Promise((r) => setTimeout(r, wait));
      continue;
    }
    if (res.status === 204) return {};
    const text = await res.text();
    const data = text ? JSON.parse(text) : {};
    if (!res.ok) {
      const detail = data.errors ? ` ${JSON.stringify(data.errors).slice(0, 400)}` : '';
      throw new Error(`${method} ${path} → ${res.status} ${data.message ?? ''} (code ${data.code ?? '?'})${detail}`);
    }
    // Be gentle with Discord: small pause between writes.
    if (method !== 'GET') await new Promise((r) => setTimeout(r, 350));
    return data;
  }
  throw new Error(`${method} ${path} → rate limited too many times`);
}
