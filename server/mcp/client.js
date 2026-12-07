// One place where every Swiggy MCP call goes through.
// mock mode -> mockSwiggy.js, live mode -> real servers over streamable HTTP.
// Every call is logged so the UI can show judges exactly which tools were hit.

import { AsyncLocalStorage } from 'node:async_hooks';
import { config } from '../config.js';
import { mockCall } from './mockSwiggy.js';
import { pushCapped, readList } from '../kv.js';

const sessions = {};
const ctx = new AsyncLocalStorage();

// tag everything in this request with the visitor's id (for the log panel)
export const withClient = (clientId, fn) => ctx.run({ clientId }, fn);
const clientId = () => ctx.getStore()?.clientId || 'anon';

// tools that move money or book something real. blocked in live mode unless
// ALLOW_REAL_ORDERS=true, because we don't want a demo run to order 6 biryanis
const MUTATING = new Set(['place_food_order', 'book_table', 'confirm_order']);

async function liveClient(server) {
  if (sessions[server]) return sessions[server];
  if (!config.token) throw new Error('MODE=live but SWIGGY_ACCESS_TOKEN is empty. See README -> Live mode.');

  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { StreamableHTTPClientTransport } = await import('@modelcontextprotocol/sdk/client/streamableHttp.js');

  const transport = new StreamableHTTPClientTransport(new URL(`${config.mcpBase}/${server}`), {
    requestInit: { headers: { Authorization: `Bearer ${config.token}` } },
  });
  const client = new Client({ name: 'campusdrop-prototype', version: '0.4.0' });
  await client.connect(transport);
  sessions[server] = client;
  return client;
}

function textOf(res) {
  return (res.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
}

export async function callTool(server, name, args = {}) {
  const t0 = Date.now();
  const entry = { at: new Date().toISOString(), server, tool: name, args: { ...args }, mode: config.mode };
  delete entry.args._context;

  try {
    let out;
    if (config.mode === 'mock') {
      out = await mockCall(server, name, args);
    } else {
      if (MUTATING.has(name) && !config.allowRealOrders) {
        entry.note = 'blocked (ALLOW_REAL_ORDERS=false) - simulated instead';
        out = await mockCall(server, name, args).catch(() => ({ simulated: true, status: 'PLACED', orderId: `SIM${Date.now() % 100000}` }));
      } else {
        const { _context, ...clean } = args;
        const c = await liveClient(server);
        const res = await c.callTool({ name, arguments: clean });
        if (res.isError) throw new Error(textOf(res) || `${name} returned an error`);
        out = res.structuredContent ?? safeJson(textOf(res));
      }
    }
    entry.ok = true;
    entry.ms = Date.now() - t0;
    entry.preview = preview(out);
    return out;
  } catch (err) {
    entry.ok = false;
    entry.ms = Date.now() - t0;
    entry.error = err.message;
    throw err;
  } finally {
    // logging must never break the actual request
    await pushCapped(`log:${clientId()}`, entry, 60, 6 * 3600).catch(() => {});
  }
}

function safeJson(s) {
  try {
    return JSON.parse(s);
  } catch {
    return { text: s };
  }
}

function preview(out) {
  const s = JSON.stringify(out);
  return s.length > 220 ? s.slice(0, 220) + '…' : s;
}

export const getLog = () => readList(`log:${clientId()}`, 60);

// ---- normalisers ----
// live responses may name things a little differently from our mock, so the
// rest of the app only ever sees these shapes.

export function normRestaurants(res) {
  const list = res?.restaurants || res?.data?.restaurants || res?.results || [];
  return list.map((x) => ({
    id: String(x.id ?? x.restaurantId),
    name: x.name ?? x.restaurantName,
    cuisines: x.cuisines || [],
    rating: Number(x.avgRating ?? x.rating ?? 0),
    eta: x.sla?.deliveryTime ?? x.deliveryTime ?? null,
    costForTwo: x.costForTwo ?? '',
    open: (x.availabilityStatus ?? 'OPEN') === 'OPEN',
  }));
}

export function normMenu(res) {
  const cats = res?.categories || res?.menu?.categories || [];
  return {
    restaurantId: res?.restaurantId,
    restaurantName: res?.restaurantName,
    categories: cats.map((c) => ({
      title: c.title ?? c.name,
      items: (c.items || c.itemCards || []).map((it) => ({
        id: String(it.id ?? it.menu_item_id),
        name: it.name,
        price: Number(it.price ?? it.finalPrice ?? 0),
        isVeg: Boolean(it.isVeg ?? it.veg),
        inStock: it.inStock !== false,
        tags: it.tags || [],
        serves: it.serves || 1,
      })),
    })),
  };
}

export function normCart(res) {
  const p = res?.pricing || {};
  return {
    restaurantName: res?.restaurantName,
    items: res?.items || [],
    coupon: res?.appliedCoupon || null,
    itemTotal: Number(p.item_total ?? 0),
    packing: Number(p.packing_charges ?? 0),
    taxes: Number(p.taxes ?? 0),
    regularFee: Number(p.delivery_fee ?? 0),
    discount: Number(p.discount ?? 0),
    toPay: Number(p.to_pay ?? 0),
  };
}
