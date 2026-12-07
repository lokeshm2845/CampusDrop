// Pooled drop fee. The more orders in a window for the same drop point,
// the fewer rider trips per order, so the fee comes down for everyone.
// Numbers are pilot assumptions - see deck slide "Unit economics".

export const REGULAR_FEE = 39; // what a solo small order to a hostel pays today (approx, incl. small-cart fee)

export const TIERS = [
  { min: 10, fee: 9 },
  { min: 5, fee: 15 },
  { min: 1, fee: 25 },
];

export function feeFor(orderCount) {
  const n = Math.max(1, orderCount);
  return TIERS.find((t) => n >= t.min).fee;
}

// what happens if one more order joins
export function nextTier(orderCount) {
  const better = [...TIERS].reverse().find((t) => t.min > orderCount);
  if (!better) return null;
  return { need: better.min - orderCount, fee: better.fee };
}

// rough rider cost model for the ops view
const TRIP_COST = 55; // ₹ per rider trip (pickup + last mile ~3 km)
const ORDERS_PER_RIDER = 8;

export function economics(orders) {
  const n = orders.length;
  if (!n) return { orders: 0, soloTrips: 0, pooledTrips: 0, costPerOrderSolo: TRIP_COST, costPerOrderPooled: 0, saved: 0 };
  const restaurants = new Set(orders.map((o) => o.restaurantId)).size;
  // one rider can club 2 nearby restaurants for the same drop point
  const pooledTrips = Math.max(Math.ceil(n / ORDERS_PER_RIDER), Math.ceil(restaurants / 2));
  const soloCost = n * TRIP_COST;
  const pooledCost = pooledTrips * TRIP_COST;
  return {
    orders: n,
    restaurants,
    soloTrips: n,
    pooledTrips,
    costPerOrderSolo: TRIP_COST,
    costPerOrderPooled: Math.round(pooledCost / n),
    saved: soloCost - pooledCost,
    feeCollected: n * feeFor(n),
  };
}
