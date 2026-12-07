import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRequest, planOrder } from '../server/campus/planner.js';
import { feeFor, nextTier, economics } from '../server/campus/pricing.js';

test('parses the usual hostel messages', () => {
  const a = parseRequest('4 of us, ₹600, veg, something spicy');
  assert.equal(a.people, 4);
  assert.equal(a.budget, 600);
  assert.equal(a.veg, true);
  assert.equal(a.spicy, true);

  const b = parseRequest('me and 2, 150 per head, late night maggi');
  assert.equal(b.people, 3);
  assert.equal(b.budget, 450);
  assert.equal(b.cuisine, 'maggi');

  assert.equal(parseRequest('non-veg biryani for 3 friends').veg, false);
});

test('pooled fee drops with more orders', () => {
  assert.equal(feeFor(1), 25);
  assert.equal(feeFor(5), 15);
  assert.equal(feeFor(12), 9);
  assert.deepEqual(nextTier(3), { need: 2, fee: 15 });
  assert.equal(nextTier(10), null);
});

test('pooling cuts rider trips', () => {
  const orders = Array.from({ length: 10 }, (_, k) => ({ restaurantId: 'r10' + (k % 3) }));
  const e = economics(orders);
  assert.equal(e.soloTrips, 10);
  assert.ok(e.pooledTrips < 4);
});

test('planner stays inside budget and feeds everyone', async () => {
  const { options } = await planOrder('3 friends 450 budget biryani', { dropFee: 15 });
  assert.ok(options.length > 0);
  const best = options[0];
  assert.ok(best.estTotal <= 450, `over budget: ${best.estTotal}`);
  const fed = best.lines.filter((l) => l.tags.includes('main')).reduce((s, l) => s + l.qty * l.serves, 0);
  assert.ok(fed >= 3);
});
