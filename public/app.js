// CampusDrop front end. Plain JS, no build step - open and go.

const $ = (s, el = document) => el.querySelector(s);
const view = $('#view');
const rupee = (n) => '₹' + Math.round(n).toLocaleString('en-IN');
const esc = (s = '') => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const saved = JSON.parse(localStorage.getItem('cd') || '{}');
// random id per browser so the MCP log panel only shows *your* calls on a shared deployment
const clientId = localStorage.getItem('cd-id') || String(crypto.randomUUID?.() || Math.random().toString(36).slice(2) + Date.now());
localStorage.setItem('cd-id', clientId);
const state = {
  meta: null,
  hostel: saved.hostel || 'h-a',
  windowId: null,
  windows: [],
  me: saved.me || 'You',
  room: saved.room || 'Room 214',
  groupCode: saved.groupCode || null,
  group: null,
  orders: saved.orders || [],
  coupon: null,
  tab: 'home',
};
const persist = () => localStorage.setItem('cd', JSON.stringify({ hostel: state.hostel, me: state.me, room: state.room, groupCode: state.groupCode, orders: state.orders }));

async function api(path, body) {
  const headers = { 'x-client-id': clientId };
  if (body) headers['Content-Type'] = 'application/json';
  const res = await fetch('/api' + path, body ? { method: 'POST', headers, body: JSON.stringify(body) } : { headers });
  const data = await res.json().catch(() => ({ error: 'Server hiccup, please try again' }));
  if (!res.ok) throw new Error(data.error || 'Something went wrong');
  return data;
}

function toast(msg, ms = 2600) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (t.hidden = true), ms);
}

function sheet(html) {
  $('#sheetBody').innerHTML = html;
  $('#sheet').hidden = false;
}
$('#sheet').addEventListener('click', (e) => { if (e.target.id === 'sheet' && !$('#sheet').dataset.lock) $('#sheet').hidden = true; });

const EMOJI = { Biryani: '🍛', Pizza: '🍕', Thali: '🍱', 'North Indian': '🍱', Chinese: '🥡', Momos: '🥟', Snacks: '🍜', 'South Indian': '🥞', Rolls: '🌯', Desserts: '🍰', Cafe: '☕', BBQ: '🍢', Seafood: '🦐' };
const emojiFor = (cuisines = []) => EMOJI[cuisines.find((c) => EMOJI[c])] || '🍽️';
// soft colour wash behind each restaurant's thumbnail, picked by cuisine
const TINT = { Biryani: '#ffe3c2,#ffc58f', Pizza: '#ffe0d6,#ffb59c', Thali: '#fff0c2,#ffd978', 'North Indian': '#fff0c2,#ffd978', Chinese: '#ffd9d9,#ffa9a9', Momos: '#e4f0ff,#b9d6ff', Snacks: '#fff3d6,#ffd98a', 'South Indian': '#e3f6e9,#b4e6c5', Rolls: '#f3e6ff,#d8b8ff', Desserts: '#ffe3f0,#ffb8d6', Cafe: '#efe5dc,#d9c0a8' };
const thumb = (cuisines = [], big = false) => {
  const t = (TINT[cuisines.find((c) => TINT[c])] || '#f1f1f4,#dcdce4').split(',');
  return `<div class="ph${big ? ' big' : ''}" style="background:linear-gradient(135deg,${t[0]},${t[1]})">${emojiFor(cuisines)}</div>`;
};
const greet = () => { const h = new Date().getHours(); return h < 5 ? 'Up late' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; };

function timeLeft(iso) {
  const ms = new Date(iso) - Date.now();
  if (ms <= 0) return 'closed';
  const m = Math.floor(ms / 60000);
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m} min`;
}

// ---------------- boot ----------------
async function boot() {
  state.meta = await api('/meta');
  const tag = $('#modeTag');
  tag.textContent = state.meta.mode === 'live' ? 'live MCP' : 'mock MCP';
  tag.classList.toggle('live', state.meta.mode === 'live');
  $('#logMode').textContent = state.meta.mode === 'live' ? 'mcp.swiggy.com' : 'offline mock';
  $('#hostelBtn').onclick = () => pickHostel();
  document.querySelectorAll('.tabs button').forEach((b) => (b.onclick = () => go(b.dataset.tab)));
  if (state.groupCode) state.group = await api('/groups/' + state.groupCode).catch(() => null);
  if (!state.group || state.group.status !== 'open') { state.group = null; state.groupCode = null; }
  await loadWindows();
  go('home');
  pollLog();
  pollGroup();
  setInterval(refreshWindows, 20000);

  // opened from a share link: ?join=ABCDE
  const join = new URLSearchParams(location.search).get('join');
  if (join) history.replaceState(null, '', location.pathname);
  if (!saved.me) await pickHostel(true);
  if (join) joinGroup(join);
}

async function joinGroup(code) {
  try {
    const g = await api(`/groups/${encodeURIComponent(code.trim().toUpperCase())}/join`, { name: state.me });
    if (g.status !== 'open') throw new Error('That room cart was already placed');
    state.group = g;
    state.groupCode = g.code;
    if (g.hostel !== state.hostel) { state.hostel = g.hostel; await loadWindows(); }
    persist();
    toast(`Joined ${g.host}'s room cart`);
    go('cart');
  } catch (e) { toast(e.message, 4000); }
}

// fee and order counts change as other people order, so refresh the cards now and then
async function refreshWindows() {
  if (document.hidden) return;
  await loadWindows().catch(() => {});
  const box = state.tab === 'home' && !state.menuCtx ? $('.windows') : null;
  if (!box) return;
  box.innerHTML = state.windows.map(windowCard).join('');
  box.querySelectorAll('.win').forEach((b) => (b.onclick = () => { state.windowId = b.dataset.w; home(); }));
}

// ---- live room cart: poll for changes roommates make on their phones ----
let busy = false; // true while one of our own requests is in flight
async function pollGroup() {
  try {
    if (state.groupCode && !busy && !document.hidden) {
      const code = state.groupCode;
      const v = state.group?.version || 0;
      const d = await api(`/groups/${code}?since=${v}`);
      if (!busy && !d.unchanged && d.code === state.groupCode && (d.version || 0) > v) onGroupChange(d);
    }
  } catch (e) {
    if (/No room cart/.test(e.message)) { state.group = null; state.groupCode = null; persist(); updateDot(); }
  }
  setTimeout(pollGroup, 2000);
}

function onGroupChange(g) {
  state.group = g;
  updateDot();
  const mine = g.lastNote && (g.lastNote.startsWith(state.me + ':') || g.lastNote.startsWith(state.me + ' '));
  if (g.lastNote && !mine) toast(g.lastNote);
  if (g.status === 'placed') {
    if (g.orderId && !state.orders.includes(g.orderId)) state.orders.unshift(g.orderId);
    state.group = null;
    state.groupCode = null;
    persist();
    updateDot();
    if (state.tab === 'cart') go('orders');
    return;
  }
  if (state.menuCtx) menuView(state.menuCtx.rid, state.menuCtx.as, true);
  else if (state.tab === 'cart') cartView(true);
}

async function loadWindows() {
  const d = await api('/windows?hostel=' + state.hostel);
  state.windows = d.windows;
  if (!state.windows.find((w) => w.id === state.windowId)) state.windowId = state.windows[0]?.id;
  $('#hostelBtn').textContent = d.hostel.name;
}

function pickHostel(first = false) {
  return new Promise((resolve) => {
    sheet(`<h3 style="margin-top:0">${first ? 'Hey! Quick setup' : 'Your details'}</h3>
      <label class="tiny muted">Your name and room. Roommates see this in shared carts.</label>
      <div class="ask" style="margin:6px 0 14px"><input id="meIn" value="${esc(saved.me ? state.me : '')}" placeholder="Your name" maxlength="20" style="border:1px solid var(--line)"><input id="roomIn" value="${esc(state.room)}" placeholder="Room" maxlength="20" style="border:1px solid var(--line);max-width:110px"></div>
      <label class="tiny muted">Where do you stay?</label>
      ${state.meta.hostels.map((h) => `<div class="card rest" data-h="${h.id}" style="margin-top:6px"><div class="ph">🏢</div><div><h4>${esc(h.name)}</h4><div class="meta">Drop point: ${esc(h.dropPoint)} · ${h.walkMin} min walk</div></div></div>`).join('')}`);
    if (first) $('#sheet').dataset.lock = '1';
    $('#meIn').focus();
    $('#sheetBody').querySelectorAll('[data-h]').forEach((el) => (el.onclick = async () => {
      const name = $('#meIn').value.replace(/[<>"'&]/g, '').trim();
      if (!name || name.toLowerCase() === 'shared') { toast('Add your name first'); $('#meIn').focus(); return; }
      state.hostel = el.dataset.h;
      state.me = name;
      saved.me = name;
      state.room = $('#roomIn').value.replace(/[<>"'&]/g, '').trim();
      persist();
      delete $('#sheet').dataset.lock;
      $('#sheet').hidden = true;
      await loadWindows();
      go(state.tab === 'menu' ? 'home' : state.tab);
      resolve();
    }));
  });
}

function go(tab) {
  state.tab = tab;
  state.menuCtx = null;
  document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
  view.scrollTop = 0;
  // clear the old tab at once so a slow request never leaves stale content on screen
  view.innerHTML = '<div style="padding:30px 0;text-align:center"><span class="spin"></span></div>';
  // entrance animation on tab switch only, not on live refreshes
  view.classList.add('enter');
  clearTimeout(go.t);
  go.t = setTimeout(() => view.classList.remove('enter'), 600);
  ({ home, cart: cartView, orders: ordersView, squad, ops })[tab]();
}

function updateDot() {
  $('#cartDot').classList.toggle('show', Boolean(state.group?.items?.length));
}

// ---------------- home ----------------
function windowCard(w) {
  const tiers = state.meta.tiers;
  const top = tiers[0].min;
  const pct = Math.min(100, ((w.orders + 1) / top) * 100);
  return `<button class="win ${w.id === state.windowId ? 'sel' : ''}" data-w="${w.id}">
    <div class="tag">${esc(w.tag)} drop</div>
    <div class="t">${w.label}</div>
    <div class="fee"><b>${rupee(w.fee)} delivery</b><s>${rupee(w.regularFee)}</s></div>
    <div class="bar"><div style="width:${pct}%"></div></div>
    <div class="cut">${w.orders} orders pooled · ${w.next ? `${w.next.need} more → ${rupee(w.next.fee)}` : 'lowest fee unlocked 🎉'}</div>
    <div class="cut">Order in next <b>${timeLeft(w.cutoff)}</b></div>
  </button>`;
}

async function home() {
  view.innerHTML = `
    <div class="hello">
      <small>${greet()}${saved.me ? ', ' + esc(state.me) : ''} 👋</small>
      <h1>What's the room craving?</h1>
    </div>
    <div class="card buddy">
      <h3><span class="spark">✦</span> Budget Buddy <em>AI</em></h3>
      <p>Tell it how many of you, the budget and the mood. It builds the cart.</p>
      <div class="ask"><input id="ask" placeholder="4 of us, ₹600, veg, something spicy"><button id="askGo">Plan</button></div>
      <div class="chips">
        ${['3 friends 550 budget biryani spicy', 'me and 1, 200 rs, late night maggi', '5 people veg pizza under 900', 'birthday cake for 6, budget 700'].map((c) => `<button class="chip" data-q="${esc(c)}">${esc(c)}</button>`).join('')}
      </div>
    </div>
    <div id="plans"></div>
    <h2>Next drops <small>to ${esc(state.meta.hostels.find((h) => h.id === state.hostel).dropPoint)}</small></h2>
    <div class="windows">${state.windows.map(windowCard).join('')}</div>
    <h2>Restaurants delivering to your drop</h2>
    <input class="search" id="q" placeholder="Search biryani, momos, dosa…">
    <div id="rlist" style="margin-top:10px"><span class="spin"></span></div>`;

  view.querySelectorAll('.win').forEach((b) => (b.onclick = () => { state.windowId = b.dataset.w; home(); }));
  view.querySelectorAll('.chip[data-q]').forEach((c) => (c.onclick = () => { $('#ask').value = c.dataset.q; runPlan(); }));
  $('#askGo').onclick = runPlan;
  $('#ask').onkeydown = (e) => e.key === 'Enter' && runPlan();
  let deb;
  $('#q').oninput = (e) => { clearTimeout(deb); deb = setTimeout(() => loadRestaurants(e.target.value), 300); };
  loadRestaurants('');
}

async function loadRestaurants(q) {
  const box = $('#rlist');
  if (!box) return;
  try {
    const { restaurants } = await api('/restaurants?q=' + encodeURIComponent(q || 'popular'));
    box.innerHTML = restaurants.length ? restaurants.map((r) => `
      <div class="card rest" data-r="${r.id}">
        ${thumb(r.cuisines, true)}
        <div style="flex:1;min-width:0">
          <h4>${esc(r.name)}</h4>
          <div class="meta"><span class="rating">★ ${r.rating}</span> · ${esc(r.costForTwo)}</div>
          <div class="meta ell">${esc(r.cuisines.join(', '))}</div>
          <div class="offer">Pooled delivery from ${rupee(state.windows.find((w) => w.id === state.windowId)?.fee ?? 25)}</div>
        </div>
      </div>`).join('') : '<p class="muted">Nothing matched. Try "biryani" or "maggi".</p>';
    box.querySelectorAll('[data-r]').forEach((el) => (el.onclick = () => menuView(el.dataset.r)));
  } catch (e) {
    box.innerHTML = `<p class="muted">${esc(e.message)}</p>`;
  }
}

async function runPlan() {
  const text = $('#ask').value.trim();
  if (!text) return;
  const box = $('#plans');
  box.innerHTML = '<div class="card"><span class="spin"></span> searching restaurants near your drop point…</div>';
  try {
    const { understood: u, options } = await api('/plan', { text, hostel: state.hostel, windowId: state.windowId });
    const bits = [`<b>${u.people}</b> ${u.people > 1 ? 'people' : 'person'}`, u.budget ? `budget <b>${rupee(u.budget)}</b>` : 'no budget given', u.veg ? '<b>veg</b>' : '', u.spicy ? '<b>spicy</b>' : '', u.cuisine ? `<b>${esc(u.cuisine)}</b>` : ''].filter(Boolean);
    box.innerHTML = `<div class="understood">Got it: ${bits.join(' · ')}</div>` + (options.length ? options.map((o, k) => `
      <div class="card plan">
        <h4>${k === 0 ? '⭐ ' : ''}${esc(o.restaurant.name)} — ${rupee(o.estTotal)}</h4>
        <ul>${o.lines.map((l) => `<li>${l.qty > 1 ? l.qty + ' × ' : ''}${esc(l.name)} <span class="muted">${rupee(l.price * l.qty)}</span></li>`).join('')}</ul>
        <div class="why">${esc(o.why)}</div>
        <button class="btn block" style="margin-top:8px" data-use="${k}">Use this in my room cart</button>
      </div>`).join('') : '<div class="card">Couldn\'t fit everyone in that budget. Try a little more, or fewer people.</div>');
    box.querySelectorAll('[data-use]').forEach((b) => (b.onclick = () => usePlan(options[b.dataset.use], u.people)));
  } catch (e) {
    box.innerHTML = `<div class="card">${esc(e.message)}</div>`;
  }
}

async function usePlan(o, people) {
  // spread the plan across you + placeholder seats. When roommates join with the
  // share link they can take over a seat's items or add their own.
  const names = [state.me, ...Array.from({ length: 9 }, (_, k) => `Friend ${k + 2}`)].slice(0, Math.max(1, people));
  const items = [];
  let k = 0;
  for (const l of o.lines) {
    for (let q = 0; q < l.qty; q++) {
      // a family pack / medium pizza / cake belongs to the room, not one person
      const member = l.serves > 1 && people > 1 ? 'Shared' : names[k++ % names.length];
      const ex = items.find((x) => x.id === l.id && x.member === member);
      if (ex) ex.qty++;
      else items.push({ id: l.id, name: l.name, price: l.price, isVeg: l.isVeg, qty: 1, member });
    }
  }
  const g = await api('/groups', { hostel: state.hostel, windowId: state.windowId, host: state.me, room: state.room, restaurantId: o.restaurant.id, items, members: names });
  state.group = g;
  state.groupCode = g.code;
  persist();
  toast('Room cart ready — share code ' + g.code);
  go('cart');
}

// ---------------- menu ----------------
async function ensureGroup() {
  if (state.group && state.group.status === 'open') return state.group;
  state.group = await api('/groups', { hostel: state.hostel, windowId: state.windowId, host: state.me, room: state.room });
  state.groupCode = state.group.code;
  persist();
  return state.group;
}

const menuMemo = {};
async function menuView(rid, addingAs, quiet = false) {
  addingAs = addingAs || state.me;
  const keep = view.scrollTop;
  if (!quiet && !menuMemo[rid]) view.innerHTML = '<span class="spin"></span>';
  const menu = menuMemo[rid] || (menuMemo[rid] = await api(`/restaurants/${rid}/menu`));
  state.menuCtx = { rid, as: addingAs };
  const g = state.group;
  const qtyOf = (id) => g?.items?.find((l) => l.id === id && l.member === addingAs)?.qty || 0;
  const members = [...(g?.members?.length ? g.members : [state.me]), 'Shared'];

  view.innerHTML = `
    <button class="back" id="back">← Back</button>
    <h2 style="margin-top:0">${esc(menu.restaurantName)}</h2>
    <div class="card"><div class="who"><span class="tiny muted">Adding as:</span>
      ${members.map((m) => `<button class="chip light ${m === addingAs ? 'on' : ''}" data-as="${esc(m)}">${esc(m)}</button>`).join('')}
      <button class="chip light" id="addFriend">+ roommate</button></div></div>
    ${menu.categories.map((c) => `
      <h2>${esc(c.title)}</h2>
      <div class="card">${c.items.map((it) => `
        <div class="item">
          <div><div class="nm"><span class="${it.isVeg ? 'veg' : 'nonveg'}"></span>${esc(it.name)}</div><div class="muted">${rupee(it.price)}${it.serves > 1 ? ` · serves ${it.serves}` : ''}</div></div>
          ${qtyOf(it.id) ? `<div class="qty"><button data-d="-1" data-i="${it.id}">−</button><span>${qtyOf(it.id)}</span><button data-d="1" data-i="${it.id}">+</button></div>` : `<button class="add" data-d="1" data-i="${it.id}">ADD</button>`}
        </div>`).join('')}</div>`).join('')}`;
  view.scrollTop = quiet ? keep : 0;

  $('#back').onclick = () => go('home');
  view.querySelectorAll('[data-as]').forEach((b) => (b.onclick = () => menuView(rid, b.dataset.as)));
  $('#addFriend').onclick = async () => {
    const name = prompt('Roommate name');
    if (!name) return;
    await ensureGroup();
    state.group = await api(`/groups/${state.groupCode}/join`, { name });
    menuView(rid, name.trim());
  };
  const all = menu.categories.flatMap((c) => c.items);
  view.querySelectorAll('[data-i]').forEach((b) => (b.onclick = async () => {
    const item = all.find((x) => x.id === b.dataset.i);
    busy = true;
    try {
      await ensureGroup();
      state.group = await api(`/groups/${state.groupCode}/items`, { member: addingAs, restaurantId: rid, item: { id: item.id }, delta: Number(b.dataset.d) });
      updateDot();
      await menuView(rid, addingAs, true);
    } catch (e) {
      toast(e.message, 4000);
    } finally {
      busy = false;
    }
  }));
}

// ---------------- room cart ----------------
async function cartView(quiet = false) {
  updateDot();
  const keep = view.scrollTop;
  const g = state.group;
  if (!g || !g.items.length) {
    view.innerHTML = `<div class="card" style="text-align:center;padding:30px">
      <div style="font-size:40px">🛒</div><h3>Room cart is empty</h3>
      <p class="muted">Start one and share the code with your roommates, or join theirs.</p>
      <div class="ask"><input id="joinCode" placeholder="Enter code e.g. K7QPM" maxlength="5" style="border:1px solid var(--line)"><button id="joinGo">Join</button></div>
      <button class="btn ghost block" style="margin-top:10px" id="browse">Browse restaurants</button></div>`;
    $('#browse').onclick = () => go('home');
    $('#joinGo').onclick = () => joinGroup($('#joinCode').value);
    $('#joinCode').onkeydown = (e) => e.key === 'Enter' && joinGroup($('#joinCode').value);
    return;
  }

  if (!quiet) view.innerHTML = '<span class="spin"></span> syncing cart with Swiggy…';
  let q;
  busy = true;
  try {
    try {
      q = await api(`/groups/${g.code}/quote`, { coupon: state.coupon });
    } catch (e) {
      if (!state.coupon) throw e;
      toast(e.message, 4000);
      state.coupon = null;
      q = await api(`/groups/${g.code}/quote`, {});
    }
  } catch (e) {
    view.innerHTML = `<div class="card">${esc(e.message)}</div>`;
    return;
  } finally {
    busy = false;
  }
  if (state.tab !== 'cart' || state.group?.code !== g.code) return; // user moved on meanwhile
  const shareUrl = `${location.origin}${location.pathname}?join=${g.code}`;
  const w = q.window;
  const byMember = [...g.members, 'Shared'].map((m) => ({ m, lines: g.items.filter((l) => l.member === m) })).filter((x) => x.lines.length);

  view.innerHTML = `
    <div class="card">
      <div class="row"><div><b>${esc(g.restaurantName)}</b><div class="tiny muted">Room cart · ${g.members.length} people</div></div>
      <div style="text-align:right"><div class="tiny muted">share code</div><div class="code">${g.code}</div></div></div>
      <div class="who" style="margin-top:8px">${g.members.map((m) => `<span class="chip light">${esc(m)}</span>`).join('')}</div>
      <button class="btn ghost block" id="share" style="margin-top:10px">Invite roommates (link)</button>
      <div class="tiny muted" style="margin-top:6px;text-align:center">Anyone who opens the link joins this cart. Changes show up live on every phone.</div>
    </div>
    <div class="card">
      <div class="row"><b>Drop: ${w.label}</b><span class="tiny muted">cut-off in ${timeLeft(w.cutoff)}</span></div>
      <div class="bar"><div style="width:${Math.min(100, ((w.orders + 1) / state.meta.tiers[0].min) * 100)}%"></div></div>
      <div class="tiny muted">${w.orders} other orders already in this drop${w.next ? ` · ${w.next.need} more and everyone pays ${rupee(w.next.fee)}` : ''}</div>
      <div class="chips">${state.windows.map((x) => `<button class="chip light ${x.id === g.windowId ? 'on' : ''}" data-mw="${x.id}">${x.label}</button>`).join('')}</div>
    </div>
    ${byMember.map(({ m, lines }) => `
      <div class="card"><b>${esc(m)}</b>
        ${lines.map((l) => `<div class="row"><span><span class="${l.isVeg ? 'veg' : 'nonveg'}"></span>${l.qty} × ${esc(l.name)}</span><span>${rupee(l.price * l.qty)}</span></div>`).join('')}
      </div>`).join('')}
    <button class="btn ghost block" id="addMore">+ Add more items</button>

    <h2>Offers</h2>
    <div class="card">${q.coupons.map((c) => `<div class="item"><div><b>${esc(c.code)}</b><div class="tiny muted">${esc(c.description)}</div></div><button class="add" data-c="${esc(c.code)}">${state.coupon === c.code ? 'REMOVE' : 'APPLY'}</button></div>`).join('')}</div>

    <h2>Bill</h2>
    <div class="card">
      <div class="row"><span>Item total</span><span>${rupee(q.bill.itemTotal)}</span></div>
      <div class="row"><span>Packing + taxes</span><span>${rupee(q.bill.packing + q.bill.taxes)}</span></div>
      <div class="row"><span>CampusDrop fee <span class="tiny muted">(pooled)</span></span><span><s class="muted">${rupee(q.bill.regularFee || state.meta.regularFee)}</s> ${rupee(q.dropFee)}</span></div>
      ${q.bill.discount ? `<div class="row" style="color:var(--green)"><span>Coupon ${esc(q.bill.coupon || '')}</span><span>−${rupee(q.bill.discount)}</span></div>` : ''}
      <div class="row total"><span>To pay</span><span>${rupee(q.total)}</span></div>
      <div class="save">You save ${rupee(q.regularTotal - q.total)} vs ordering alone to the hostel gate</div>
    </div>

    <h2>Split <small>own food + equal share of fees</small></h2>
    <div class="card">${q.split.map((s) => `<div class="row"><span>${esc(s.member)}</span><span>${rupee(s.total)} <span class="tiny muted">(${rupee(s.food)} + ${rupee(s.shared)})</span></span></div>`).join('')}
      <div class="tiny muted" style="margin-top:6px">Each person gets a UPI collect request for their share. Host pays only their part.</div>
    </div>

    <button class="btn block green" id="place" style="margin-top:6px">Lock into ${w.label} drop · ${rupee(q.total)}</button>
    <p class="tiny muted" style="text-align:center">${state.meta.mode === 'live' && !state.meta.realOrders ? 'Live search & cart · order placement simulated' : 'Prototype · no real money moves'}</p>`;

  if (quiet) view.scrollTop = keep;
  $('#addMore').onclick = () => menuView(g.restaurantId);
  $('#share').onclick = async () => {
    const text = `Join our room cart on CampusDrop (${g.restaurantName}, ${w.label} drop): ${shareUrl}`;
    try {
      if (navigator.share) await navigator.share({ title: 'CampusDrop room cart', text, url: shareUrl });
      else { await navigator.clipboard.writeText(shareUrl); toast('Link copied. Paste it in your room group'); }
    } catch {
      prompt('Copy this link', shareUrl);
    }
  };
  view.querySelectorAll('[data-mw]').forEach((b) => (b.onclick = () => { state.windowId = b.dataset.mw; moveWindow(b.dataset.mw); }));
  view.querySelectorAll('[data-c]').forEach((b) => (b.onclick = () => { state.coupon = state.coupon === b.dataset.c ? null : b.dataset.c; cartView(); }));
  $('#place').onclick = () => placeOrder(q);
}

async function moveWindow(wid) {
  try {
    state.group = await api(`/groups/${state.groupCode}/window`, { windowId: wid, by: state.me });
    cartView();
  } catch (e) { toast(e.message); }
}

async function placeOrder(q) {
  const btn = $('#place');
  btn.disabled = true;
  btn.innerHTML = '<span class="spin"></span> placing…';
  busy = true;
  try {
    const o = await api(`/groups/${state.groupCode}/place`, { coupon: state.coupon, paymentMethod: 'UPI', by: state.me });
    busy = false;
    state.orders.unshift(o.orderId);
    state.group = null;
    state.groupCode = null;
    state.coupon = null;
    persist();
    await loadWindows();
    updateDot();
    sheet(`<div style="text-align:center">
      <div style="font-size:44px">✅</div>
      <h3 style="margin:4px 0">You're in the ${o.window.label} drop</h3>
      <p class="muted">Order #${o.orderId}${o.simulated ? ' (simulated)' : ''} · ${esc(o.restaurantName)}</p>
      <div class="card"><div class="tiny muted">Pickup code</div><div class="code">${o.pickupCode}</div><div class="tiny muted">Shelf ${o.shelf} · ${esc(o.hostel.dropPoint)}</div></div>
      <p class="tiny">${o.poolNow} orders in this drop now. Fee for everyone: ${rupee(o.feeNow)}.</p>
      <p class="tiny muted">UPI requests sent: ${o.split.map((s) => `${esc(s.member)} ${rupee(s.total)}`).join(' · ')}</p>
      <button class="btn block" id="track">Track pickup</button></div>`);
    $('#track').onclick = () => { $('#sheet').hidden = true; go('orders'); };
  } catch (e) {
    busy = false;
    toast(e.message, 4000);
    btn.disabled = false;
    btn.textContent = 'Try again';
  }
}

// ---------------- pickup ----------------
const STAGES = [
  ['PLACED', 'Order placed, waiting for cut-off'],
  ['PREPARING', 'Restaurant is preparing'],
  ['PICKED_UP', 'Rider picked up the batch'],
  ['ARRIVED_AT_DROP', 'At the drop point — go collect!'],
];

async function ordersView() {
  if (!state.orders.length) {
    view.innerHTML = '<div class="card" style="text-align:center;padding:30px"><div style="font-size:40px">📦</div><h3>No pickups yet</h3><p class="muted">Orders you lock into a drop show up here with a pickup code.</p></div>';
    return;
  }
  const list = (await Promise.all(state.orders.slice(0, 6).map((id) => api('/orders/' + id).catch(() => null)))).filter(Boolean);
  if (state.tab !== 'orders') return;
  view.innerHTML = list.map((o) => {
    const at = STAGES.findIndex((s) => s[0] === o.status);
    return `<div class="card">
      <div class="row"><b>${esc(o.restaurantName)}</b><span class="tiny muted">#${o.orderId}</span></div>
      <div class="tiny muted">${o.window.label} drop · ${esc(o.hostel.dropPoint)} · ${o.people} people</div>
      <div class="row" style="margin-top:8px;align-items:center"><div><div class="tiny muted">Pickup code</div><div class="code">${o.pickupCode}</div></div><div style="text-align:right"><div class="tiny muted">Shelf</div><b style="font-size:18px">${o.shelf}</b></div></div>
      <ul class="timeline">${STAGES.map((s, k) => `<li class="${k < at ? 'done' : k === at ? 'now' : ''}">${s[1]}</li>`).join('')}</ul>
    </div>`;
  }).join('') + '<p class="tiny muted" style="text-align:center">Demo runs the timeline fast (≈25s a step)</p>';
  clearTimeout(ordersView.t);
  ordersView.t = setTimeout(() => state.tab === 'orders' && ordersView(), 5000);
}

// ---------------- squad (dineout) ----------------
async function squad() {
  view.innerHTML = `
    <div class="card buddy"><h3>🎉 Squad Plans</h3><p>Birthdays, club treats, post-exam dinners. Find a table near campus, book for the gang, split per head.</p>
      <div class="chips">${['all', 'cafe', 'north indian', 'bbq'].map((c) => `<button class="chip" data-dq="${c}">${c}</button>`).join('')}</div></div>
    <div id="dlist"><span class="spin"></span></div>`;
  view.querySelectorAll('[data-dq]').forEach((b) => (b.onclick = () => loadDine(b.dataset.dq)));
  loadDine('all');
}

async function loadDine(q) {
  const { restaurants } = await api('/dineout?q=' + encodeURIComponent(q));
  const box = $('#dlist');
  if (!box) return;
  box.innerHTML = restaurants.map((p) => `
    <div class="card rest" data-d="${p.id}">
      ${thumb(p.cuisines)}
      <div style="flex:1"><h4>${esc(p.name)}</h4>
        <div class="meta">${esc(p.cuisines.join(', '))} · ${esc(p.area)} · ${rupee(p.costForTwo)} for two</div>
        <div class="meta"><span class="rating">★ ${p.avgRating}</span> <span style="color:var(--green)">${esc(p.offer)}</span></div></div>
    </div>`).join('');
  box.querySelectorAll('[data-d]').forEach((el) => (el.onclick = () => bookSheet(restaurants.find((x) => x.id === el.dataset.d))));
}

async function bookSheet(p) {
  sheet('<span class="spin"></span>');
  const { slots } = await api(`/dineout/${p.id}/slots`);
  let guests = 6;
  let slot = slots[0];
  const draw = () => {
    const perHead = Math.round((p.costForTwo / 2) * 0.85);
    $('#sheetBody').innerHTML = `
      <h3 style="margin:0">${esc(p.name)}</h3><p class="muted tiny">${esc(p.offer)}</p>
      <b>Guests</b>
      <div class="row" style="align-items:center;margin:6px 0 12px"><div class="qty"><button id="gm">−</button><span>${guests}</span><button id="gp">+</button></div><span class="tiny muted">~${rupee(perHead)}/head after offer</span></div>
      <b>Slot</b>
      <div class="chips" style="margin-bottom:12px">${slots.map((s) => `<button class="chip light ${s.slotId === slot.slotId ? 'on' : ''}" data-s="${s.slotId}">${esc(s.label)}</button>`).join('')}</div>
      <div class="card"><div class="row"><span>Estimated bill</span><b>${rupee(perHead * guests)}</b></div><div class="row tiny muted"><span>Split ${guests} ways</span><span>${rupee(perHead)} each</span></div></div>
      <button class="btn block" id="bk">Book table for ${guests}</button>`;
    $('#gm').onclick = () => { guests = Math.max(2, guests - 1); draw(); };
    $('#gp').onclick = () => { guests = Math.min(20, guests + 1); draw(); };
    $('#sheetBody').querySelectorAll('[data-s]').forEach((b) => (b.onclick = () => { slot = slots.find((s) => String(s.slotId) === b.dataset.s); draw(); }));
    $('#bk').onclick = async () => {
      const r = await api('/dineout/book', { restaurantId: p.id, slotId: slot.slotId, itemId: slot.itemId, reservationTime: slot.reservationTime, guestCount: guests });
      $('#sheetBody').innerHTML = `<div style="text-align:center"><div style="font-size:44px">🎊</div><h3>Table booked</h3><p>${esc(p.name)} · ${esc(slot.label)} · ${guests} guests</p><p class="muted">Booking ${esc(r.bookingId || '')} · ${esc(r.status || '')}</p><p class="tiny">Split link sent to the group: ${rupee(perHead)} each</p><button class="btn block" onclick="document.getElementById('sheet').hidden=true">Done</button></div>`;
    };
  };
  draw();
}

// ---------------- captain / ops ----------------
async function ops() {
  const { rows } = await api('/ops');
  const tot = rows.reduce((a, r) => ({ orders: a.orders + r.orders, solo: a.solo + r.soloTrips, pooled: a.pooled + r.pooledTrips, saved: a.saved + r.saved }), { orders: 0, solo: 0, pooled: 0, saved: 0 });
  view.innerHTML = `
    <div class="card"><b>Campus Captain view</b><div class="tiny muted">What ops / the student captain sees for upcoming drops. Includes seeded demo demand.</div></div>
    <div class="kpis">
      <div class="kpi"><b>${tot.orders}</b><span>orders in upcoming drops</span></div>
      <div class="kpi"><b>${tot.solo} → ${tot.pooled}</b><span>rider trips (solo → pooled)</span></div>
      <div class="kpi"><b>${rupee(tot.saved)}</b><span>last-mile cost saved (est.)</span></div>
      <div class="kpi"><b>${Math.round((1 - tot.pooled / Math.max(1, tot.solo)) * 100)}%</b><span>fewer trips to campus gate</span></div>
    </div>
    <h2>By drop</h2>
    <div class="card" style="overflow-x:auto"><table class="ops">
      <tr><th>Hostel</th><th>Drop</th><th>Orders</th><th>Trips</th><th>₹/order</th><th>Fee</th></tr>
      ${rows.map((r) => `<tr><td>${esc(r.hostel.replace(/\s*\(.*\)/, ''))}</td><td>${r.window}</td><td>${r.orders}${r.live ? ` <span style="color:var(--green)">(+${r.live})</span>` : ''}</td><td>${r.pooledTrips}/${r.soloTrips}</td><td>${rupee(r.costPerOrderPooled)}</td><td>${rupee(r.feeNow)}</td></tr>`).join('')}
    </table></div>
    <p class="tiny muted">Cost model: ₹55 per rider trip, up to 8 orders and 2 nearby restaurants per trip. Assumptions, to be replaced with Swiggy's actual numbers in the pilot.</p>`;
}

// ---------------- MCP console ----------------
async function pollLog() {
  try {
    const { calls } = await api('/mcp-log');
    // only redraw when something new arrived, and animate just the new rows
    const sig = calls.length + ':' + (calls[0] ? calls[0].tool + calls[0].ms + (calls[0].at || '') : '');
    if (sig !== pollLog.sig) {
      const fresh = pollLog.sig === undefined ? 0 : Math.max(0, calls.length - (pollLog.n || 0)) || 1;
      pollLog.sig = sig;
      pollLog.n = calls.length;
      $('#log').innerHTML = calls.map((c, k) => `
      <li class="${k < fresh ? 'new' : ''} ${c.ok ? '' : 'err'} ${c.server === 'dineout' ? 'dine' : ''}">
        <div><span class="tool">${esc(c.server)}.${esc(c.tool)}</span> <span style="color:#6b7280">${c.ms}ms</span></div>
        <div class="args">${esc(JSON.stringify(c.args))}</div>
        ${c.note ? `<div style="color:#fbbf24">${esc(c.note)}</div>` : ''}
        <div class="res">${c.ok ? '→ ' + esc(c.preview || '') : '✗ ' + esc(c.error)}</div>
      </li>`).join('');
    }
  } catch {
    /* server restarting, try again */
  }
  setTimeout(pollLog, 1500);
}

boot();
