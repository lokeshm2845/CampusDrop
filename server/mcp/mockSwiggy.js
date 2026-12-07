// Offline stand-in for the Swiggy Food + Dineout MCP servers.
// Tool names and argument names follow the public Builders Club reference
// (mcp.swiggy.com/builders/docs/reference). Response shapes are our best guess
// at the structuredContent - client.js normalises both this and the live one.

import { restaurants, coupons, dineoutPlaces } from './mockData.js';

const carts = new Map(); // addressId -> cart
const orders = new Map();
const bookings = new Map();

const wait = (ms) => new Promise((res) => setTimeout(res, ms));
const findRest = (id) => restaurants.find((x) => x.id === id);

function searchRestaurants({ query = '', offset = 0 }) {
  const q = query.toLowerCase().trim();
  const words = q.split(/\s+/).filter(Boolean);
  let list = restaurants.filter((rs) => {
    if (!words.length || q === 'popular' || q === 'food') return true;
    const hay = [rs.name, ...rs.cuisines, ...rs.items.map((it) => it.name)].join(' ').toLowerCase();
    return words.some((w) => hay.includes(w));
  });
  list = list.slice(offset, offset + 10);
  return {
    restaurants: list.map((rs) => ({
      id: rs.id,
      name: rs.name,
      cuisines: rs.cuisines,
      avgRating: rs.avgRating,
      costForTwo: `₹${rs.costForTwo} for two`,
      sla: { deliveryTime: rs.eta, lastMileTravel: rs.distanceKm },
      availabilityStatus: 'OPEN',
    })),
    availableFilters: ['Pure Veg', 'Rating 4.0+', 'Fast Delivery'],
    sorts: ['relevance', 'deliveryTime', 'rating', 'costForTwo'],
  };
}

function getMenu({ restaurantId }) {
  const rs = findRest(restaurantId);
  if (!rs) throw new Error(`restaurant ${restaurantId} not found`);
  const groups = { main: 'Mains', side: 'Sides & Starters', drink: 'Drinks', dessert: 'Desserts' };
  const categories = Object.entries(groups)
    .map(([tag, title]) => ({
      title,
      items: rs.items
        .filter((it) => it.tags[0] === tag)
        .map((it) => ({ id: it.id, name: it.name, price: it.price, isVeg: it.isVeg, inStock: it.inStock, tags: it.tags, serves: it.serves })),
    }))
    .filter((c) => c.items.length);
  return { restaurantId, restaurantName: rs.name, categories };
}

function priceCart(cart) {
  const rs = findRest(cart.restaurantId);
  const lines = cart.cartItems.map((ci) => {
    const it = rs.items.find((x) => x.id === ci.menu_item_id);
    return { id: it.id, name: it.name, quantity: ci.quantity, price: it.price, total: it.price * ci.quantity };
  });
  const itemTotal = lines.reduce((s, l) => s + l.total, 0);
  const packing = Math.min(30, lines.length * 5);
  const taxes = Math.round(itemTotal * 0.05);
  const discount = cart.coupon ? cart.coupon.amount : 0;
  return {
    restaurantId: rs.id,
    restaurantName: rs.name,
    items: lines,
    appliedCoupon: cart.coupon?.code || null,
    pricing: {
      item_total: itemTotal,
      packing_charges: packing,
      taxes,
      // regular single-order fee. CampusDrop replaces this with the pooled fee on our side
      delivery_fee: 39,
      discount,
      to_pay: itemTotal + packing + taxes + 39 - discount,
    },
  };
}

function updateCart({ restaurantId, cartItems, addressId }) {
  if (!findRest(restaurantId)) throw new Error('unknown restaurant');
  const cart = { restaurantId, cartItems: cartItems.filter((c) => c.quantity > 0), coupon: null };
  carts.set(addressId, cart);
  return priceCart(cart);
}

function getCart({ addressId }) {
  const cart = carts.get(addressId);
  if (!cart) return { items: [], pricing: { to_pay: 0 } };
  return priceCart(cart);
}

function fetchCoupons() {
  return { coupons: coupons.map((c) => ({ code: c.code, description: c.description })) };
}

function applyCoupon({ couponCode, addressId, _context = {} }) {
  const cart = carts.get(addressId);
  const c = coupons.find((x) => x.code === couponCode);
  if (!cart || !c) throw new Error('coupon not applicable');
  const priced = priceCart({ ...cart, coupon: null });
  const total = priced.pricing.item_total;
  if (c.minOrder && total < c.minOrder) throw new Error(`add ₹${c.minOrder - total} more to use ${c.code}`);
  if (c.minPeople && (_context.people || 1) < c.minPeople) throw new Error(`${c.code} needs ${c.minPeople}+ people in the cart`);
  if (c.window && _context.windowId !== c.window) throw new Error(`${c.code} only works on the 12:30 AM drop`);
  const amount = c.flat || Math.min(c.cap, Math.round((total * c.pct) / 100));
  cart.coupon = { code: c.code, amount };
  return priceCart(cart);
}

function placeOrder({ addressId, paymentMethod, noteToRestaurant }) {
  const cart = carts.get(addressId);
  if (!cart || !cart.cartItems.length) throw new Error('cart is empty');
  const summary = priceCart(cart);
  // id carries the timestamp so tracking works on any server instance
  const orderId = 'CD' + Date.now().toString(36).toUpperCase();
  orders.set(orderId, { orderId, placedAt: Date.now(), summary, paymentMethod, note: noteToRestaurant });
  carts.delete(addressId);
  return { orderId, status: 'PLACED', to_pay: summary.pricing.to_pay };
}

const STAGES = ['PLACED', 'PREPARING', 'PICKED_UP', 'ARRIVED_AT_DROP'];
function trackOrder({ orderId }) {
  const id = String(orderId);
  const placedAt = orders.get(id)?.placedAt ?? (id.startsWith('CD') ? parseInt(id.slice(2), 36) : NaN);
  if (!Number.isFinite(placedAt)) throw new Error('order not found');
  // demo speed: each stage ~25s so the video doesn't take 40 minutes
  const idx = Math.min(STAGES.length - 1, Math.max(0, Math.floor((Date.now() - placedAt) / 25000)));
  return { orderId: id, status: STAGES[idx], restaurantName: orders.get(id)?.summary.restaurantName };
}

// ---- dineout ----
function searchDineout({ query = '', limit = 10 }) {
  const q = query.toLowerCase();
  const list = dineoutPlaces.filter((p) => !q || q === 'all' || [p.name, p.area, ...p.cuisines].join(' ').toLowerCase().includes(q));
  return { restaurants: list.slice(0, limit) };
}

function getSlots({ restaurantId }) {
  const p = dineoutPlaces.find((x) => x.id === restaurantId);
  if (!p) throw new Error('not found');
  const base = new Date();
  base.setMinutes(0, 0, 0);
  const slots = [];
  for (let h = 1; h <= 6; h++) {
    const t = new Date(base.getTime() + h * 3600 * 1000);
    if (t.getHours() < 12 || t.getHours() > 22) continue;
    slots.push({ slotId: 9000 + h, itemId: `${p.id}-free`, reservationTime: Math.floor(t.getTime() / 1000), label: t.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }), offer: p.offer });
  }
  if (!slots.length) {
    // late at night -> show tomorrow evening
    const t = new Date(base);
    t.setDate(t.getDate() + 1);
    [18, 19, 20, 21].forEach((hh, k) => {
      t.setHours(hh, 0, 0, 0);
      slots.push({ slotId: 9100 + k, itemId: `${p.id}-free`, reservationTime: Math.floor(t.getTime() / 1000), label: `Tomorrow ${hh - 12}:00 PM`, offer: p.offer });
    });
  }
  return { restaurantId, slots };
}

function bookTable(args) {
  const id = `BK${Math.floor(100000 + Math.random() * 899999)}`;
  bookings.set(id, { ...args, bookingId: id, status: 'CONFIRMED' });
  return { bookingId: id, status: 'CONFIRMED' };
}

const tools = {
  food: {
    search_restaurants: searchRestaurants,
    get_restaurant_menu: getMenu,
    update_food_cart: updateCart,
    get_food_cart: getCart,
    fetch_food_coupons: fetchCoupons,
    apply_food_coupon: applyCoupon,
    place_food_order: placeOrder,
    track_food_order: trackOrder,
    get_addresses: () => ({ addresses: [{ id: 'addr_dropA', addressCategory: 'Other', label: 'CampusDrop - Main Gate' }], resolution: { defaultAddressId: 'addr_dropA' } }),
  },
  dineout: {
    search_restaurants_dineout: searchDineout,
    get_available_slots: getSlots,
    book_table: bookTable,
  },
};

export async function mockCall(server, name, args) {
  const fn = tools[server]?.[name];
  if (!fn) throw new Error(`mock ${server} has no tool ${name}`);
  await wait(80 + Math.random() * 160); // feel a bit like a network call
  return fn(args || {});
}
