// "Budget Buddy" - turns a message like
//   "4 of us, 600 budget, veg, something spicy for 10:30"
// into 2-3 ready carts using search_restaurants + get_restaurant_menu.
//
// Prototype uses a rule based parser + a greedy cart builder. It's quick and
// predictable which is what you want when someone types half in Hinglish at 1am.
// An LLM can sit in front of parseRequest() later without touching the rest.

import { callTool, normRestaurants, normMenu } from '../mcp/client.js';
import { config } from '../config.js';

const CUISINE_WORDS = {
  biryani: 'biryani', pizza: 'pizza', chinese: 'chinese', noodles: 'chinese', momos: 'momos', momo: 'momos',
  roll: 'rolls', rolls: 'rolls', thali: 'thali', dosa: 'south indian', idli: 'south indian', 'south indian': 'south indian',
  maggi: 'maggi', chai: 'chai', dessert: 'desserts', cake: 'cake', birthday: 'cake', sweet: 'desserts', burger: 'fast food',
};

const NUM_WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, do: 2, teen: 3, char: 4, paanch: 5 };

export function parseRequest(text = '') {
  const t = text.toLowerCase();
  const out = { people: 1, budget: null, veg: false, spicy: false, cuisine: null, lateNight: false, raw: text };

  const ppl = t.match(/(\d+|one|two|three|four|five|six|seven|eight|do|teen|char|paanch)\s*(of us|people|ppl|friends|log|jan|members|guys|girls|roommates)/);
  const meAnd = t.match(/me\s*(?:and|\+|&)\s*(\d+)/);
  if (ppl) out.people = Number(ppl[1]) || NUM_WORDS[ppl[1]] || 1;
  else if (meAnd) out.people = Number(meAnd[1]) + 1;
  else if (/\b(we|us|room|squad)\b/.test(t)) out.people = 2;

  const money = t.match(/(?:₹|rs\.?|inr|budget|under|within|max)\s*(\d{2,5})/) || t.match(/(\d{2,5})\s*(?:rs|rupees|₹|budget|ka budget|bucks|per head|each)/);
  if (money) out.budget = Number(money[1]);
  if (/per head|each|per person|har ek/.test(t) && out.budget) out.budget *= out.people;
  if (!out.budget && /(cheap|sasta|broke|month end|kam paise)/.test(t)) out.budget = 120 * out.people;

  out.veg = /\b(veg|vegetarian|jain|no egg)\b/.test(t) && !/non[\s-]?veg/.test(t);
  out.spicy = /(spicy|teekha|tikha|hot|masaledar)/.test(t);
  out.lateNight = /(late|midnight|night|12|1 ?am|raat)/.test(t);

  for (const [w, c] of Object.entries(CUISINE_WORDS)) {
    if (t.includes(w)) {
      out.cuisine = c;
      break;
    }
  }
  return out;
}

function flatItems(menu) {
  return menu.categories.flatMap((c) => c.items.map((it) => ({ ...it, cat: c.title })));
}

// greedy: cover everyone with mains first, then add sides/drinks while there's money
function buildCart(menu, req, dropFee) {
  let items = flatItems(menu).filter((it) => it.inStock);
  if (req.veg) items = items.filter((it) => it.isVeg);
  if (!items.length) return null;

  const budget = req.budget ?? 200 * req.people;
  const overhead = dropFee + 20; // drop fee + rough packing/taxes buffer
  let left = budget - overhead;

  const score = (it) => (req.spicy && it.tags.includes('spicy') ? -15 : 0) + it.price / Math.max(1, it.serves);
  const mains = items.filter((it) => it.tags.includes('main')).sort((a, b) => score(a) - score(b));
  const extras = items.filter((it) => !it.tags.includes('main') || it.tags[0] !== 'main').sort((a, b) => score(a) - score(b));
  if (!mains.length) return null;

  const cart = new Map();
  const add = (it) => {
    cart.set(it.id, { ...it, qty: (cart.get(it.id)?.qty || 0) + 1 });
    left -= it.price;
  };

  // feed everyone
  let covered = 0;
  let guard = 0;
  while (covered < req.people && guard++ < 20) {
    const pick = mains.find((m) => m.price <= left) || null;
    if (!pick) break;
    add(pick);
    covered += pick.serves;
    // rotate so 4 people don't all get the same dish if there's a similar one
    mains.push(mains.splice(mains.indexOf(pick), 1)[0]);
  }
  if (covered < req.people) return null; // can't feed everyone within budget here

  // little extras, max one per item, keep ~5% slack
  for (const ex of extras) {
    if (cart.has(ex.id)) continue;
    if (ex.price <= left - budget * 0.05) add(ex);
  }

  const lines = [...cart.values()];
  const itemTotal = lines.reduce((s, l) => s + l.price * l.qty, 0);
  return { lines, itemTotal, estTotal: itemTotal + overhead, perHead: Math.round((itemTotal + overhead) / req.people), budget };
}

export async function planOrder(text, { dropFee = 15 } = {}) {
  const req = parseRequest(text);
  const query = req.cuisine || (req.lateNight ? 'maggi' : 'popular');

  const searchRes = await callTool('food', 'search_restaurants', {
    query,
    addressId: config.dropAddressId,
  });
  let list = normRestaurants(searchRes).filter((r) => r.open).map((r) => ({ ...r, matched: true }));
  // if the cuisine search is thin, widen it
  if (list.length < 3 && query !== 'popular') {
    const more = normRestaurants(await callTool('food', 'search_restaurants', { query: 'popular', addressId: config.dropAddressId }));
    for (const m of more) if (!list.find((x) => x.id === m.id)) list.push(m);
  }
  list = list.slice(0, 5);

  const options = [];
  for (const rs of list) {
    const menu = normMenu(await callTool('food', 'get_restaurant_menu', { restaurantId: rs.id, addressId: config.dropAddressId }));
    const cart = buildCart(menu, req, dropFee);
    if (!cart) continue;
    const fit = cart.estTotal <= cart.budget ? 1 : 0;
    options.push({ restaurant: rs, ...cart, fit, why: reason(rs, cart, req) });
  }

  // what they asked for beats a higher rated place they didn't ask for
  const m = (o) => (o.restaurant.matched ? 1 : 0);
  options.sort((a, b) => b.fit - a.fit || m(b) - m(a) || b.restaurant.rating - a.restaurant.rating || a.estTotal - b.estTotal);
  return { understood: req, options: options.slice(0, 3) };
}

function reason(rs, cart, req) {
  const bits = [];
  if (cart.estTotal <= cart.budget) bits.push(`fits ₹${cart.budget} with ₹${cart.budget - cart.estTotal} spare`);
  else bits.push(`₹${cart.estTotal - cart.budget} over budget`);
  bits.push(`₹${cart.perHead}/head`);
  if (rs.rating >= 4.3) bits.push(`rated ${rs.rating}`);
  if (req.spicy && cart.lines.some((l) => l.tags.includes('spicy'))) bits.push('has the spicy stuff');
  return bits.join(' · ');
}
