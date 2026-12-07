import { Router } from 'express';
import { config, hostels } from './config.js';
import { callTool, getLog, normRestaurants, normMenu, normCart, withClient } from './mcp/client.js';
import { feeFor, nextTier, economics, REGULAR_FEE, TIERS } from './campus/pricing.js';
import { upcomingWindows, findWindow, poolFor, addToPool, hostelById, newCode, getGroup, saveGroup, getOrder, saveOrder } from './campus/store.js';
import { planOrder, parseRequest } from './campus/planner.js';
import { backend, ping } from './kv.js';

const api = Router();
const SHARED = 'Shared';
const MAX_MEMBERS = 10;
const MAX_LINES = 40;

// every request runs with the visitor's id so the MCP log panel only shows their calls
api.use((req, res, next) => {
  const id = String(req.get('x-client-id') || 'anon').replace(/[^a-zA-Z0-9-]/g, '').slice(0, 40) || 'anon';
  withClient(id, next);
});

const wrap = (fn) => (req, res) => fn(req, res).catch((e) => {
  console.error(req.method, req.path, e.message);
  if (!res.headersSent) res.status(e.status || 400).json({ error: e.message });
});
const fail = (status, msg) => Object.assign(new Error(msg), { status });
const cleanName = (s, fallback = '') => String(s ?? '').replace(/[<>"'&]/g, '').trim().slice(0, 20) || fallback;

// each room cart gets its own pseudo address so mock carts don't collide.
// live: Swiggy keeps one cart per user account, so the host's account checks out
const addrFor = (g) => (config.mode === 'mock' ? `grp_${g.code}` : config.dropAddressId);

async function windowView(hostelId, w) {
  const pool = await poolFor(hostelId, w);
  return {
    ...w,
    orders: pool.length,
    people: pool.reduce((s, o) => s + (o.people || 1), 0),
    fee: feeFor(pool.length + 1), // fee you'd pay if you join now
    next: nextTier(pool.length + 1),
    regularFee: REGULAR_FEE,
  };
}

async function loadGroup(code) {
  const g = await getGroup(code);
  if (!g) throw fail(404, 'No room cart with that code. It may have expired.');
  return g;
}

// menus cached for a few minutes per instance. Item prices always come from
// here (i.e. from Swiggy), never from the browser.
const menuCache = new Map();
async function menuItems(restaurantId) {
  const hit = menuCache.get(restaurantId);
  if (hit && Date.now() - hit.at < 5 * 60 * 1000) return hit;
  const m = normMenu(await callTool('food', 'get_restaurant_menu', { restaurantId, addressId: config.dropAddressId }));
  const entry = { at: Date.now(), name: m.restaurantName, items: new Map(m.categories.flatMap((c) => c.items).map((it) => [it.id, it])) };
  menuCache.set(restaurantId, entry);
  return entry;
}

function note(g, text) {
  g.updatedAt = Date.now();
  g.lastNote = text;
  g.version = (g.version || 0) + 1;
}

// ---------- basics ----------
api.get('/health', wrap(async (req, res) => {
  res.json({ ok: true, mode: config.mode, store: backend, kv: await ping(), time: new Date().toISOString() });
}));

api.get('/meta', (req, res) => {
  res.json({ mode: config.mode, store: backend, campus: config.campus, hostels, tiers: TIERS, regularFee: REGULAR_FEE, realOrders: config.allowRealOrders });
});

api.get('/windows', wrap(async (req, res) => {
  const h = hostelById(req.query.hostel);
  const windows = await Promise.all(upcomingWindows().map((w) => windowView(h.id, w)));
  res.json({ hostel: h, windows });
}));

api.get('/restaurants', wrap(async (req, res) => {
  const q = String(req.query.q || 'popular').slice(0, 60);
  const out = await callTool('food', 'search_restaurants', { query: q, addressId: config.dropAddressId });
  res.json({ restaurants: normRestaurants(out) });
}));

api.get('/restaurants/:id/menu', wrap(async (req, res) => {
  const out = await callTool('food', 'get_restaurant_menu', { restaurantId: req.params.id, addressId: config.dropAddressId });
  res.json(normMenu(out));
}));

api.post('/plan', wrap(async (req, res) => {
  const { hostel, windowId } = req.body;
  const text = String(req.body.text || '').slice(0, 200);
  const w = findWindow(windowId) || upcomingWindows()[0];
  const fee = feeFor((await poolFor(hostelById(hostel).id, w)).length + 1);
  res.json(await planOrder(text, { dropFee: fee }));
}));

api.get('/parse', (req, res) => res.json(parseRequest(String(req.query.text || ''))));

// ---------- room cart ----------
api.post('/groups', wrap(async (req, res) => {
  const { hostel, windowId, restaurantId, items = [] } = req.body;
  const host = cleanName(req.body.host, 'You');
  const w = findWindow(windowId) || upcomingWindows()[0];
  const code = await newCode();
  let restaurantName = null;
  const lines = [];
  if (restaurantId && Array.isArray(items) && items.length) {
    const menu = await menuItems(restaurantId);
    restaurantName = menu.name;
    for (const it of items.slice(0, MAX_LINES)) {
      const real = menu.items.get(String(it.id));
      if (!real) continue;
      lines.push({ id: real.id, name: real.name, price: real.price, isVeg: real.isVeg, qty: Math.min(20, Math.max(1, Number(it.qty) || 1)), member: it.member === SHARED ? SHARED : cleanName(it.member, host) });
    }
  }
  const members = [host];
  for (const n of [...(req.body.members || []), ...lines.map((l) => l.member)]) {
    const name = cleanName(n);
    if (name && name !== SHARED && !members.includes(name) && members.length < MAX_MEMBERS) members.push(name);
  }
  const g = {
    code, hostel: hostelById(hostel).id, windowId: w.id, room: cleanName(req.body.room),
    host, members, restaurantId: lines.length ? restaurantId : null, restaurantName,
    items: lines, status: 'open', createdAt: Date.now(), version: 1, updatedAt: Date.now(), lastNote: `${host} started the room cart`,
  };
  await saveGroup(g);
  res.json(g);
}));

// clients poll this every ~2s while a room cart is open. `since` = last version
// they saw, so most polls are tiny "no change" replies.
api.get('/groups/:code', wrap(async (req, res) => {
  const g = await loadGroup(req.params.code);
  const since = Number(req.query.since || 0);
  if (since && since >= (g.version || 0)) return res.json({ unchanged: true, version: g.version });
  res.json(g);
}));

api.post('/groups/:code/join', wrap(async (req, res) => {
  const g = await loadGroup(req.params.code);
  const name = cleanName(req.body.name);
  if (name && name !== SHARED && !g.members.includes(name)) {
    if (g.members.length >= MAX_MEMBERS) throw fail(400, 'This room cart is full (10 people).');
    g.members.push(name);
    note(g, `${name} joined the room cart`);
    await saveGroup(g);
  }
  res.json(g);
}));

api.post('/groups/:code/window', wrap(async (req, res) => {
  const g = await loadGroup(req.params.code);
  if (g.status !== 'open') throw fail(400, 'This cart is already locked');
  const w = findWindow(req.body.windowId);
  if (!w) throw fail(400, 'That drop window is closed');
  g.windowId = w.id;
  note(g, `${cleanName(req.body.by, 'Someone')} moved the cart to the ${w.label} drop`);
  await saveGroup(g);
  res.json(g);
}));

api.post('/groups/:code/items', wrap(async (req, res) => {
  const g = await loadGroup(req.params.code);
  if (g.status !== 'open') throw fail(400, 'This cart is already locked');
  const restaurantId = String(req.body.restaurantId || '');
  const member = req.body.member === SHARED ? SHARED : cleanName(req.body.member, 'You');
  const delta = Number(req.body.delta) < 0 ? -1 : 1;

  if (g.restaurantId && restaurantId !== g.restaurantId && g.items.length) {
    throw fail(400, `This room cart is from ${g.restaurantName}. One restaurant per cart (same as Swiggy).`);
  }
  const menu = await menuItems(restaurantId);
  const item = menu.items.get(String(req.body.item?.id));
  if (!item || !item.inStock) throw fail(400, 'That item is not available right now');

  if (member !== SHARED && !g.members.includes(member)) {
    if (g.members.length >= MAX_MEMBERS) throw fail(400, 'This room cart is full (10 people).');
    g.members.push(member);
  }
  const line = g.items.find((l) => l.id === item.id && l.member === member);
  if (line) line.qty = Math.min(20, line.qty + delta);
  else if (delta > 0) {
    if (g.items.length >= MAX_LINES) throw fail(400, 'Cart is full');
    g.items.push({ id: item.id, name: item.name, price: item.price, isVeg: item.isVeg, qty: 1, member });
  }
  g.items = g.items.filter((l) => l.qty > 0);
  g.restaurantId = g.items.length ? restaurantId : null;
  g.restaurantName = g.items.length ? menu.name : null;
  note(g, `${member}: ${delta > 0 ? 'added' : 'removed'} ${item.name}`);
  await saveGroup(g);
  res.json(g);
}));

// pushes the room cart to Swiggy and gets the bill back
async function syncCart(g, coupon) {
  const merged = {};
  for (const l of g.items) merged[l.id] = (merged[l.id] || 0) + l.qty;
  const cartItems = Object.entries(merged).map(([menu_item_id, quantity]) => ({ menu_item_id, quantity }));
  const addressId = addrFor(g);
  await callTool('food', 'update_food_cart', { restaurantId: g.restaurantId, restaurantName: g.restaurantName, cartItems, addressId });
  if (coupon) {
    await callTool('food', 'apply_food_coupon', { couponCode: String(coupon).slice(0, 20), addressId, _context: { people: g.members.length, windowId: g.windowId } });
  }
  return normCart(await callTool('food', 'get_food_cart', { addressId, restaurantName: g.restaurantName }));
}

function splitBill(g, bill, dropFee) {
  // everyone pays their own food. fees, packing, taxes, discount and anything
  // marked "Shared" (family pack, cake, pizza for the room) split equally
  const sharedFood = g.items.filter((l) => l.member === SHARED).reduce((s, l) => s + l.price * l.qty, 0);
  const shared = sharedFood + bill.packing + bill.taxes + dropFee - bill.discount;
  let people = g.members.filter((m) => m !== SHARED && g.items.some((l) => l.member === m));
  if (sharedFood) people = g.members.filter((m) => m !== SHARED);
  const n = Math.max(1, people.length);
  return people.map((m) => {
    const own = g.items.filter((l) => l.member === m).reduce((s, l) => s + l.price * l.qty, 0);
    return { member: m, food: own, shared: Math.round(shared / n), total: Math.round(own + shared / n) };
  });
}

api.post('/groups/:code/quote', wrap(async (req, res) => {
  const g = await loadGroup(req.params.code);
  if (!g.items.length) throw fail(400, 'Cart is empty');
  const bill = await syncCart(g, req.body.coupon);
  const w = findWindow(g.windowId) || upcomingWindows()[0];
  const win = await windowView(g.hostel, w);
  const dropFee = win.fee;
  const coupons = await callTool('food', 'fetch_food_coupons', { restaurantId: g.restaurantId, addressId: addrFor(g) });
  const total = bill.itemTotal + bill.packing + bill.taxes + dropFee - bill.discount;
  res.json({
    bill, dropFee, total, regularTotal: bill.itemTotal + bill.packing + bill.taxes + REGULAR_FEE - bill.discount,
    saving: REGULAR_FEE - dropFee, split: splitBill(g, bill, dropFee),
    coupons: coupons.coupons || [], window: win,
  });
}));

api.post('/groups/:code/place', wrap(async (req, res) => {
  const g = await loadGroup(req.params.code);
  if (g.status !== 'open') throw fail(400, 'This room cart was already placed');
  if (!g.items.length) throw fail(400, 'Cart is empty');
  const w = findWindow(g.windowId);
  if (!w) throw fail(400, 'That drop window has closed. Pick the next one.');
  const h = hostelById(g.hostel);

  // lock first so two roommates can't both hit "place"
  g.status = 'placing';
  await saveGroup(g);

  try {
    const bill = await syncCart(g, req.body.coupon);
    const before = await poolFor(g.hostel, w);
    const dropFee = feeFor(before.length + 1);
    const by = cleanName(req.body.by, g.host);

    const result = await callTool('food', 'place_food_order', {
      addressId: addrFor(g),
      paymentMethod: req.body.paymentMethod === 'Cash' ? 'Cash' : 'UPI',
      noteToRestaurant: `CampusDrop ${w.label} | ${h.dropPoint} | ${g.room || g.host} | pack together`,
    });

    const order = {
      orderId: String(result.orderId), code: g.code, hostel: h, window: w, restaurantName: g.restaurantName,
      restaurantId: g.restaurantId, room: g.room, people: g.members.length,
      pickupCode: String(Math.floor(1000 + Math.random() * 9000)),
      shelf: `${h.id === 'h-c' ? 'C' : h.id === 'h-pg' ? 'P' : 'A'}-${String(before.length + 1).padStart(2, '0')}`,
      total: bill.itemTotal + bill.packing + bill.taxes + dropFee - bill.discount, dropFee,
      split: splitBill(g, bill, dropFee), placedAt: Date.now(), placedBy: by, simulated: Boolean(result.simulated),
    };
    const pool = await addToPool(g.hostel, w, { orderId: order.orderId, room: g.room || g.host, restaurantId: g.restaurantId, restaurantName: g.restaurantName, people: g.members.length, seeded: false });
    await saveOrder(order);

    g.status = 'placed';
    g.orderId = order.orderId;
    note(g, `${by} locked the cart into the ${w.label} drop`);
    await saveGroup(g);
    res.json({ ...order, poolNow: pool.length, feeNow: feeFor(pool.length) });
  } catch (e) {
    g.status = 'open';
    await saveGroup(g);
    throw e;
  }
}));

api.get('/orders/:id', wrap(async (req, res) => {
  const o = await getOrder(String(req.params.id).slice(0, 40));
  if (!o) throw fail(404, 'order not found');
  const t = await callTool('food', 'track_food_order', { orderId: o.orderId }).catch(() => ({ status: 'PLACED' }));
  res.json({ ...o, status: t.status });
}));

// ---------- dineout squad plans ----------
api.get('/dineout', wrap(async (req, res) => {
  const out = await callTool('dineout', 'search_restaurants_dineout', {
    query: String(req.query.q || 'all').slice(0, 40), latitude: config.campus.lat, longitude: config.campus.lng, limit: 10,
  });
  res.json(out);
}));

api.get('/dineout/:id/slots', wrap(async (req, res) => {
  res.json(await callTool('dineout', 'get_available_slots', { restaurantId: req.params.id, latitude: config.campus.lat, longitude: config.campus.lng }));
}));

api.post('/dineout/book', wrap(async (req, res) => {
  const { restaurantId, slotId, itemId, reservationTime, guestCount } = req.body;
  const out = await callTool('dineout', 'book_table', {
    restaurantId: String(restaurantId), slotId: Number(slotId), itemId: String(itemId), reservationTime: Number(reservationTime),
    guestCount: Math.min(20, Math.max(1, Number(guestCount) || 2)),
    latitude: config.campus.lat, longitude: config.campus.lng,
  });
  res.json(out);
}));

// ---------- captain / ops ----------
api.get('/ops', wrap(async (req, res) => {
  const rows = [];
  for (const h of hostels) {
    for (const w of upcomingWindows()) {
      const pool = await poolFor(h.id, w);
      rows.push({ hostel: h.name, dropPoint: h.dropPoint, window: w.label, ...economics(pool), feeNow: feeFor(pool.length), live: pool.filter((o) => !o.seeded).length });
    }
  }
  res.json({ rows });
}));

api.get('/mcp-log', wrap(async (req, res) => res.json({ mode: config.mode, calls: await getLog() })));

api.use((req, res) => res.status(404).json({ error: 'not found' }));

export default api;
