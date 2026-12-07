// campus state: drop windows, pools, room carts, placed orders.
// everything goes through kv.js so it works the same on one laptop or on
// many serverless instances.
import { hostels } from '../config.js';
import { restaurants } from '../mcp/mockData.js';
import { getJSON, setJSON, setIfAbsent, rpush, readAll } from '../kv.js';

// fixed drop slots through the day. late ones matter most - that's when the mess is shut
const SLOTS = [
  { id: 'w1330', label: '1:30 PM', h: 13, m: 30, tag: 'Lunch skip' },
  { id: 'w2030', label: '8:30 PM', h: 20, m: 30, tag: 'Dinner' },
  { id: 'w2230', label: '10:30 PM', h: 22, m: 30, tag: 'Post-study' },
  { id: 'w0030', label: '12:30 AM', h: 24, m: 30, tag: 'Midnight' },
];
const CUTOFF_MIN = 25;

// Windows are in India time no matter where the server runs (Vercel is UTC).
const IST_OFFSET = 330; // minutes
function istMidnightUtc(dayOffset, now) {
  const ist = new Date(now.getTime() + IST_OFFSET * 60000);
  const d = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() + dayOffset);
  return d - IST_OFFSET * 60000;
}

// next 3 upcoming windows from now
export function upcomingWindows(now = new Date()) {
  const out = [];
  for (let day = -1; day <= 1 && out.length < 3; day++) {
    const base = istMidnightUtc(day, now);
    for (const s of SLOTS) {
      const at = new Date(base + (s.h * 60 + s.m) * 60000);
      const cutoff = new Date(at.getTime() - CUTOFF_MIN * 60000);
      if (cutoff > now && out.length < 3) {
        out.push({ id: s.id, label: s.label, tag: s.tag, at: at.toISOString(), cutoff: cutoff.toISOString(), key: at.toISOString().slice(0, 13) });
      }
    }
  }
  return out;
}

export const findWindow = (windowId) => upcomingWindows().find((w) => w.id === windowId);
export const hostelById = (id) => hostels.find((h) => h.id === id) || hostels[0];

// ---- pools (orders sitting in one window for one hostel) ----
const poolKey = (hostelId, win) => `pool:${hostelId}:${win.id}:${win.key}`;

export async function poolFor(hostelId, win) {
  const k = poolKey(hostelId, win);
  // seed once per window so a fresh demo isn't empty. flagged `seeded`.
  if (await setIfAbsent(`${k}:seeded`, 1, 2 * 86400)) {
    for (const o of seedPool(hostelId)) await rpush(k, o, 2 * 86400);
  }
  return readAll(k);
}

export async function addToPool(hostelId, win, order) {
  await rpush(poolKey(hostelId, win), order, 2 * 86400);
  return readAll(poolKey(hostelId, win));
}

function seedPool(hostelId) {
  const n = { 'h-a': 6, 'h-c': 4, 'h-pg': 2 }[hostelId] ?? 3;
  const rooms = ['Room 214', 'Room 108', 'Room 317', 'Room 022', 'Room 405', 'Room 129', 'Room 233', 'Room 311'];
  return Array.from({ length: n }, (_, k) => {
    // demand on a campus clusters around a few favourite places
    const rs = restaurants[[0, 4, 1, 2, 3][(k + hostelId.length) % 5]];
    return { orderId: `seed-${hostelId}-${k}`, room: rooms[k % rooms.length], restaurantId: rs.id, restaurantName: rs.name, people: 1 + (k % 3), seeded: true };
  });
}

// ---- room carts ----
const GROUP_TTL = 12 * 3600;
export const getGroup = (code) => getJSON(`group:${String(code).toUpperCase()}`);
export const saveGroup = (g) => setJSON(`group:${g.code}`, g, GROUP_TTL);

export async function newCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (let tries = 0; tries < 10; tries++) {
    let c = '';
    for (let k = 0; k < 5; k++) c += chars[Math.floor(Math.random() * chars.length)];
    if (!(await getGroup(c))) return c;
  }
  throw new Error('could not create a cart code, try again');
}

// ---- placed orders ----
export const getOrder = (id) => getJSON(`order:${id}`);
export const saveOrder = (o) => setJSON(`order:${o.orderId}`, o, 2 * 86400);
