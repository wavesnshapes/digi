// Ownership is read from the chain, at sign-in, on a schedule and on every platform sync.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rig, wallet } from './helpers.js';

const ids = (r) => r.json.digis.map((d) => d.token_id);

test('a sold digi leaves the seller everywhere and appears for the buyer; growth stays with who earned it', async () => {
  const t = await rig(); const a = wallet(1), b = wallet(2);
  t.node.spawn(1, a.address, 111); t.node.spawn(2, a.address, 222);
  const sa = await t.signIn(a), sb = await t.signIn(b);
  const pa = await t.pair(sa.cookie), pb = await t.pair(sb.cookie);
  assert.deepEqual(ids(await t.call('GET', '/me/digis', { cookie: sa.cookie })), ['1', '2']);
  assert.deepEqual(ids(await t.call('GET', '/me/digis', { cookie: sb.cookie })), []);
  assert.equal((await t.report(pa, 1, 700)).json.total, 700);

  t.node.move(1, b.address); // the sale
  t.tick(61);                // past the recheck window
  assert.deepEqual(ids(await t.call('GET', '/platform/digis', { bearer: pa.access_token, origin: null })), ['2']);
  assert.deepEqual(ids(await t.call('GET', '/me/digis', { cookie: sa.cookie })), ['2']);
  assert.equal((await t.report(pa, 1, 500)).code, 'not_your_digi');
  const buyer = await t.call('GET', '/platform/digis', { bearer: pb.access_token, origin: null });
  assert.deepEqual(buyer.json.digis.map((d) => [d.token_id, d.total, d.stage]), [['1', 0, 'AI']]); // the buyer starts fresh
  assert.equal((await t.report(pb, 1, 40)).json.total, 40);

  t.node.move(1, a.address); // it comes back
  t.tick(61);
  const back = await t.call('GET', '/platform/digis', { bearer: pa.access_token, origin: null });
  assert.equal(back.json.digis.find((d) => d.token_id === '1').total, 700); // the seller's own growth was kept for them
});

test('within the recheck window the cached answer is used, and no chain call is made', async () => {
  const t = await rig(); const a = wallet(1); t.node.spawn(1, a.address, 5);
  const s = await t.signIn(a);
  await t.call('GET', '/me/digis', { cookie: s.cookie });
  const calls = t.node.calls;
  await t.call('GET', '/me/digis', { cookie: s.cookie });
  assert.equal(t.node.calls, calls);
  t.tick(61);
  await t.call('GET', '/me/digis', { cookie: s.cookie });
  assert.ok(t.node.calls > calls);
});

test('if the chain cannot be reached the last known digis are served and marked stale', async () => {
  const t = await rig(); const a = wallet(1); t.node.spawn(1, a.address, 5);
  const s = await t.signIn(a); const pass = await t.pair(s.cookie);
  await t.call('GET', '/me/digis', { cookie: s.cookie });
  t.node.down = true; t.tick(61);
  const r = await t.call('GET', '/platform/digis', { bearer: pass.access_token, origin: null });
  assert.equal(r.status, 200); assert.equal(r.json.stale, true); assert.deepEqual(ids(r), ['1']);
  t.node.down = false; t.tick(61);
  assert.equal((await t.call('GET', '/platform/digis', { bearer: pass.access_token, origin: null })).json.stale, false);
});

test('the log scan catches up over several runs and the schedule keeps it moving', async () => {
  const t = await rig({ logChunk: 100, maxChunksPerSync: 3 }); const a = wallet(1);
  t.node.spawn(1, a.address, 5);
  t.node.block += 1000;
  t.node.spawn(2, a.address, 6);
  let r = await t.app.syncChain(); assert.equal(r.caughtUp, false);
  for (let i = 0; i < 5 && !r.caughtUp; i++) r = await t.app.scheduled();
  assert.equal(r.caughtUp, true);
  const s = await t.signIn(a);
  assert.deepEqual(ids(await t.call('GET', '/me/digis', { cookie: s.cookie })), ['1', '2']);
});

test('the contract, not the log cache, has the last word', async () => {
  const t = await rig(); const a = wallet(1), b = wallet(2);
  t.node.spawn(1, a.address, 5);
  const s = await t.signIn(a);
  await t.call('GET', '/me/digis', { cookie: s.cookie });
  // a reorg removes the transfer the cache saw: the chain now says b holds it, and there is no new log
  t.node.owners.set('1', b.address); t.tick(61);
  assert.deepEqual(ids(await t.call('GET', '/me/digis', { cookie: s.cookie })), []);
  const sb = await t.signIn(b);
  assert.deepEqual(ids(await t.call('GET', '/me/digis', { cookie: sb.cookie })), ['1']);
});

test('cleanup drops what has run out', async () => {
  const t = await rig(); const s = await t.signIn(wallet(1)); await t.pair(s.cookie);
  t.tick(8 * 86400);
  await t.app.scheduled();
  for (const table of ['nonces', 'sessions', 'pairings', 'rate_limits']) assert.equal((await t.db.first(`SELECT COUNT(*) AS n FROM ${table}`)).n, 0, table);
});
