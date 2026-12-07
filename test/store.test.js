import { test } from 'node:test';
import assert from 'node:assert/strict';
import { upcomingWindows, poolFor, addToPool, saveGroup, getGroup } from '../server/campus/store.js';

test('drop windows are in IST regardless of server timezone', () => {
  // 7 Dec 2026, 21:00 IST = 15:30 UTC -> next windows: 10:30 PM, 12:30 AM, 1:30 PM next day
  const now = new Date(Date.UTC(2026, 11, 7, 15, 30));
  const w = upcomingWindows(now);
  assert.deepEqual(w.map((x) => x.id), ['w2230', 'w0030', 'w1330']);
  assert.equal(w[0].at, '2026-12-07T17:00:00.000Z'); // 22:30 IST
  assert.equal(w[1].at, '2026-12-07T19:00:00.000Z'); // 00:30 IST on the 8th
});

test('pool is seeded once and grows with real orders', async () => {
  const [w] = upcomingWindows();
  const a = await poolFor('h-a', w);
  const b = await poolFor('h-a', w);
  assert.equal(a.length, b.length);
  const after = await addToPool('h-a', w, { orderId: 'x1', restaurantId: 'r101' });
  assert.equal(after.length, a.length + 1);
});

test('room carts round-trip through the store', async () => {
  await saveGroup({ code: 'TEST1', items: [], members: ['A'] });
  assert.deepEqual((await getGroup('test1')).members, ['A']);
});
