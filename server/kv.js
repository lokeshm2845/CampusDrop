// Tiny key-value layer.
// On Vercel every request can land on a different serverless instance, so
// shared state (room carts, drop pools, orders) has to live outside the process.
// We use Upstash Redis over its REST API (no extra npm package). Locally, or if
// no Redis is configured, it falls back to a plain in-memory Map.
//
// Env vars, either naming works:
//   UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN   (Upstash console)
//   KV_REST_API_URL / KV_REST_API_TOKEN                 (Vercel marketplace integration)

const URL_ = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || '';
const TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || '';
const PREFIX = 'cd:';
const DAY = 24 * 3600;

export const backend = URL_ && TOKEN ? 'redis' : 'memory';

async function redis(cmd) {
  const res = await fetch(URL_, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(cmd),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) throw new Error(`redis: ${data.error || res.status}`);
  return data.result;
}

// ---- memory fallback ----
const mem = new Map(); // key -> { v, exp }
const alive = (k) => {
  const e = mem.get(k);
  if (!e) return null;
  if (e.exp && e.exp < Date.now()) {
    mem.delete(k);
    return null;
  }
  return e;
};

export async function getJSON(key) {
  if (backend === 'redis') {
    const raw = await redis(['GET', PREFIX + key]);
    return raw ? JSON.parse(raw) : null;
  }
  const e = alive(PREFIX + key);
  return e ? structuredClone(e.v) : null;
}

export async function setJSON(key, value, ttl = DAY) {
  if (backend === 'redis') return redis(['SET', PREFIX + key, JSON.stringify(value), 'EX', String(ttl)]);
  mem.set(PREFIX + key, { v: structuredClone(value), exp: Date.now() + ttl * 1000 });
}

// SET NX - true if we created it (used to seed a pool exactly once)
export async function setIfAbsent(key, value, ttl = DAY) {
  if (backend === 'redis') return (await redis(['SET', PREFIX + key, JSON.stringify(value), 'NX', 'EX', String(ttl)])) === 'OK';
  if (alive(PREFIX + key)) return false;
  await setJSON(key, value, ttl);
  return true;
}

// lists: newest first, capped
export async function pushCapped(key, value, max = 60, ttl = DAY) {
  if (backend === 'redis') {
    await redis(['LPUSH', PREFIX + key, JSON.stringify(value)]);
    await redis(['LTRIM', PREFIX + key, '0', String(max - 1)]);
    await redis(['EXPIRE', PREFIX + key, String(ttl)]);
    return;
  }
  const e = alive(PREFIX + key);
  const list = e ? e.v : [];
  list.unshift(value);
  list.length = Math.min(list.length, max);
  mem.set(PREFIX + key, { v: list, exp: Date.now() + ttl * 1000 });
}

export async function readList(key, n = 60) {
  if (backend === 'redis') return (await redis(['LRANGE', PREFIX + key, '0', String(n - 1)])).map((s) => JSON.parse(s));
  const e = alive(PREFIX + key);
  return e ? structuredClone(e.v.slice(0, n)) : [];
}

export async function rpush(key, value, ttl = DAY) {
  if (backend === 'redis') {
    await redis(['RPUSH', PREFIX + key, JSON.stringify(value)]);
    await redis(['EXPIRE', PREFIX + key, String(ttl)]);
    return;
  }
  const e = alive(PREFIX + key);
  const list = e ? e.v : [];
  list.push(value);
  mem.set(PREFIX + key, { v: list, exp: Date.now() + ttl * 1000 });
}

export async function readAll(key) {
  if (backend === 'redis') return (await redis(['LRANGE', PREFIX + key, '0', '-1'])).map((s) => JSON.parse(s));
  const e = alive(PREFIX + key);
  return e ? structuredClone(e.v) : [];
}

export async function ping() {
  if (backend === 'redis') return redis(['PING']);
  return 'PONG (memory)';
}
