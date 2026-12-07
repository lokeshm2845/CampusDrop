# CampusDrop

**Team Vertex Victors · Swiggy Food for Thought 2.0**

Ordering food to a hostel is hard mostly because of the last stretch: riders aren't allowed past the main gate, a ₹150 order still pays the full delivery fee, and room orders turn into chasing people for UPI. CampusDrop groups hostel orders into fixed **drop windows** that go to **one shelf per hostel**. Each extra order in a window lowers the fee for everyone in it, and one rider carries 6 to 8 orders instead of one.

This repo is the working prototype that goes with our business case.

## What you can do in the prototype

| Screen | What it shows | Swiggy MCP tools it calls |
|---|---|---|
| Home | next 3 drop windows for your hostel, how many orders are already in each, and the fee if you join now | `search_restaurants` |
| Budget Buddy | type "4 of us, ₹600, veg, something spicy" and get 2-3 ready carts within budget | `search_restaurants`, `get_restaurant_menu` |
| Menu | add items as yourself, as a roommate, or as "Shared" | `get_restaurant_menu` |
| Room cart | shared cart with a 5-letter code, offers, bill with pooled fee, per-person split | `update_food_cart`, `get_food_cart`, `fetch_food_coupons`, `apply_food_coupon` |
| Lock in | puts the order into the window, gives a pickup OTP and shelf number | `place_food_order` |
| Pickup | live status until it reaches the shelf | `track_food_order` |
| Squad | Dineout for group outings: places, slots, headcount, booking, split per head | `search_restaurants_dineout`, `get_available_slots`, `book_table` |
| Captain | ops view: orders per window, rider trips solo vs pooled, cost per order | (our own pricing model) |

The dark panel on the right logs every MCP call as it happens (tool, arguments, response). It's there so the demo shows exactly what talks to Swiggy.

## Run it

Needs Node 20.12 or newer.

```bash
npm install
npm start
```

Open http://localhost:5173. That's it. By default it runs in **mock mode**, with an offline copy of the Food and Dineout tools and sample restaurants (all made up), so nothing real gets ordered.

```bash
npm test     # parser, pricing tiers, planner budget checks
```

## Room carts are live across phones

Open a room cart, tap **Invite roommates (link)** and send it on WhatsApp. Anyone who opens the link enters their name and joins the same cart. Items they add show up on everyone's phone within about 2 seconds, and when one person locks the cart into a drop, everyone's app moves to the pickup screen. It uses short polling (`GET /api/groups/:code?since=<version>`) rather than websockets, so it works on serverless hosting like Vercel.

## Deploy on Vercel

The repo is set up for Vercel out of the box:

- `api/index.js` exports the Express app as a single serverless function
- `vercel.json` sends every `/api/*` request to it and serves `public/` as static files
- `server/kv.js` keeps shared state in **Upstash Redis**. Serverless instances don't share memory, so without Redis two roommates could land on different instances and not see each other's cart.

Steps:

1. Push this folder to a **private** GitHub repo.
2. On vercel.com: **Add New → Project → Import** the repo. Framework preset: **Other**. Leave the build command empty. Deploy.
3. In the project: **Storage → Create Database → Upstash for Redis** (free plan) → connect it to the project. This adds `KV_REST_API_URL` and `KV_REST_API_TOKEN` automatically.
4. **Deployments → ⋯ → Redeploy** so the new env vars are picked up.
5. Open `https://<your-project>.vercel.app/api/health`. It should say `"store":"redis"`. Then open the root URL.

Times are always shown in IST (the code converts, so it doesn't matter that Vercel runs in UTC).

## Live mode (real Swiggy MCP)

1. Copy `.env.example` to `.env` and set `MODE=live`.
2. Get an access token with the OAuth 2.1 + PKCE flow from the [Swiggy Builders Club docs](https://mcp.swiggy.com/builders/docs/start/authenticate/) (dynamic client registration at `/auth/register`, then `/auth/authorize`, then `/auth/token`, with a localhost redirect allowed for dev). Put it in `SWIGGY_ACCESS_TOKEN`.
3. Call `get_addresses` once and put the drop point's address id in `DROP_ADDRESS_ID`.
4. Leave `ALLOW_REAL_ORDERS=false`. Search, menus, carts and coupons then hit the real servers, while `place_food_order` and `book_table` stay simulated. Only flip it if you actually want food to arrive.

We built and tested against the mock. Response field names in live mode may differ a little, so `server/mcp/client.js` normalises them in one place (`normRestaurants`, `normMenu`, `normCart`). If something looks off in live mode, that's the file to check.

## How it's put together

```
api/index.js          Vercel entry (exports the express app)
vercel.json           routing for Vercel
server/
  app.js              express app (+ small rate limit)
  index.js            local server: npm start
  config.js           env, hostels and drop points
  kv.js               Upstash Redis over REST, in-memory fallback
  routes.js           all API routes (windows, plan, groups, orders, dineout, ops)
  mcp/client.js       the only place that calls Swiggy MCP (mock or live) + call log
  mcp/mockSwiggy.js   offline Food + Dineout tools with the same names and args
  mcp/mockData.js     sample restaurants, coupons, dineout places
  campus/pricing.js   pooled fee tiers and the rider cost model
  campus/planner.js   Budget Buddy: request parser + cart builder
  campus/store.js     drop windows, pools, group carts (in memory)
public/               plain HTML/CSS/JS, no build step
test/                 node:test
```

Things we kept simple on purpose:

- **Carts and orders expire.** Room carts live 12 hours and orders 2 days in Redis (or until restart when running locally without Redis).
- **Budget Buddy is rule-based.** It handles English and some Hinglish ("sasta", "teekha", "do log"). An LLM could replace `parseRequest()` later without touching the rest.
- **Some demand is seeded.** Every window starts with a few sample orders so the pooled fee is visible in a demo. They're marked `seeded: true`.
- **Split payments are shown, not processed.** The UPI requests are simulated.
- **Tracking is sped up** to about 25 seconds per stage so the video doesn't take 40 minutes.

## Pricing model (assumptions)

- Regular solo fee to a hostel: about ₹39 (includes the small-cart fee)
- Pooled fee: ₹25 for 1-4 orders, ₹15 for 5-9, ₹9 for 10 or more
- Rider trip cost: ₹55, up to 8 orders and 2 nearby restaurants per trip

All in `server/campus/pricing.js`. Swiggy's real numbers would go there.

---

Note from the competition rules: prototypes and material submitted to Food for Thought 2.0 shouldn't be published or shared publicly without Swiggy's approval, so keep the GitHub repo **private** until then.
