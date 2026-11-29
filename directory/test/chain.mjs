// The whole spawn, on a real local chain (anvil) with the real digi contract: wallet spawn, the keeper, the card
// path with a stand-in Stripe, refunds, and the account service reading it all back. Run with: npm run test:chain
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { sqliteDatabase } from '../src/db-sqlite.js';
import { RpcChain } from '../src/chain.js';
import { Stripe, hmacHex } from '../src/stripe.js';
import { selector, word } from '../src/eth.js';
import { Sender } from '../signers/sender.js';
import { runKeeper } from '../signers/keeper.js';
import { createCardSpawner } from '../signers/card.js';
import { signTx, addressOf } from '../signers/tx.js';
import { startChain, deployDigi, KEYS } from './chain-rig.mjs';
import { walletFromKey } from './helpers.js';

const ORIGIN = 'https://digi.directory', WHSEC = 'whsec_test', PRICE = 10n ** 15n, UNIT = 2500;
let node;
before(async () => { node = await startChain(8546); });
after(() => node.stop());

// A stand-in for api.stripe.com that records what it was asked.
function fakeStripe() {
  const s = { sessions: [], refunds: new Map(), failRefunds: false };
  s.fetch = async (url, init) => {
    const body = Object.fromEntries(new URLSearchParams(init.body));
    assert.match(init.headers.authorization, /^Bearer sk_test_/);
    if (url.endsWith('/checkout/sessions')) { const id = 'cs_test_' + (s.sessions.length + 1); s.sessions.push({ id, body }); return Response.json({ id, url: 'https://checkout.stripe.com/c/pay/' + id }); }
    if (url.endsWith('/refunds')) {
      if (s.failRefunds) return Response.json({ error: { message: 'down' } }, { status: 500 });
      s.refunds.set(init.headers['idempotency-key'], body.payment_intent); return Response.json({ id: 're_1' });
    }
    return Response.json({ error: { message: 'unknown' } }, { status: 404 });
  };
  return s;
}

async function world({ seeds = [11, 22, 33, 44, 55, 66, 77, 88], allowance = 4, maxPerTx = 3 } = {}) {
  await node.rpc('anvil_reset', []); await node.rpc('evm_setAutomine', [true]); // every test starts from an empty chain
  const [owner, buyerAddr] = node.accounts;
  const digi = await deployDigi(node, { seeds, owner, price: PRICE, maxPerTx });
  const C = digi.address;
  const own = (sig, ...args) => node.send(owner, C, '0x' + selector(sig) + args.map(word).join(''));
  const chain = new RpcChain({ rpcUrl: node.url, contract: C });
  const keeper = new Sender({ chain, key: KEYS[3], chainId: 31337 });
  const cardSender = new Sender({ chain, key: KEYS[4], chainId: 31337 });
  await own('setOpen(bool)', 1); await own('setCardSpawner(address)', cardSender.address); await own('setCardAllowance(uint256)', allowance);
  const clock = { ms: Date.now() }; const now = () => clock.ms;
  const fs = fakeStripe(); const errors = [];
  const stripe = new Stripe({ key: 'sk_test_x', fetchFn: fs.fetch });
  const app = createApp({ db: await sqliteDatabase(), chain, stripe, now, onError: (w, e) => errors.push(w + ': ' + e.message),
    config: { chainId: 31337, deployBlock: digi.block, contract: C, cardUnitAmount: UNIT, ownershipMaxAge: 0 } });
  const cardDb = await sqliteDatabase(':memory:', new URL('../signers/schema.sql', import.meta.url));
  const card = createCardSpawner({ db: cardDb, sender: cardSender, stripe, contract: C, now,
    onError: (w, e) => errors.push(w + ': ' + e.message), config: { webhookSecret: WHSEC, unitAmount: UNIT } });
  const api = async (method, path, { body, cookie } = {}) => {
    const res = await app.handle(new Request(ORIGIN + '/api/v1' + path, { method, headers: { origin: ORIGIN, 'cf-connecting-ip': '10.0.0.' + Math.floor(Math.random() * 250), ...(cookie ? { cookie } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined }));
    return { status: res.status, json: await res.json(), cookie: (res.headers.get('set-cookie') || '').split(';')[0] };
  };
  const signIn = async (w) => {
    const n = await api('POST', '/auth/nonce', { body: { address: w.address } });
    return (await api('POST', '/auth/verify', { body: { message: n.json.message, signature: w.sign(n.json.message) } })).cookie;
  };
  const num = async (sig, ...a) => Number(BigInt(await node.call(C, sig, ...a)));
  // what Stripe would send after a successful card payment for a session this service created
  const paidEvent = async (session, over = {}, eventOver = {}) => {
    const q = Number(session.body['metadata[digi_quantity]']);
    const payload = JSON.stringify({ id: 'evt_' + session.id, type: 'checkout.session.completed', livemode: false, ...eventOver, data: { object: {
      id: session.id, mode: 'payment', payment_status: 'paid', payment_intent: 'pi_' + session.id, currency: 'usd', amount_total: UNIT * q,
      metadata: { digi_address: session.body['metadata[digi_address]'], digi_quantity: String(q) }, ...over } } });
    const t = Math.floor(clock.ms / 1000);
    return { payload, signature: `t=${t},v1=${await hmacHex(WHSEC, t + '.' + payload)}` };
  };
  const rows = () => cardDb.all('SELECT * FROM card_deliveries ORDER BY created_at');
  return { owner, buyerAddr, C, own, chain, keeper, cardSender, card, app, api, signIn, num, fs, errors, clock, paidEvent, rows };
}
const makeWorld = world;
// run the keeper and, if it sent something, wait until that is mined
async function keep(w, sender = w.keeper) {
  const run = await runKeeper({ sender, contract: w.C });
  if (run.status === 'sent') await node.wait(run.hash);
  return run;
}
// run the card spawner until its transactions have landed
async function settle(w) {
  const out = await w.card.process();
  for (const r of await w.rows()) for (const h of JSON.parse(r.tx_hashes)) if (r.status === 'signed') await node.wait(h).catch(() => {});
  return out;
}

test('transactions signed here are accepted by a real node', async () => {
  const w = await makeWorld();
  const fees = await w.keeper.fees();
  const tx = signTx({ chainId: 31337, nonce: await w.keeper.nonce(), ...fees, gas: 21000, to: w.owner, value: 12345n }, KEYS[3]);
  assert.equal(addressOf(KEYS[3]), '0x90f79bf6eb2c4f870365e785982e1f101e93b906'); // anvil's fourth account
  assert.deepEqual(await w.keeper.broadcast(tx.raw), { ok: true });
  const receipt = await node.wait(tx.hash);
  assert.equal(BigInt(receipt.status), 1n);
  assert.equal(receipt.from, w.keeper.address);
});

test('wallet spawn: the buyer pays once, the keeper delivers, the account service shows the digis', async () => {
  const w = await makeWorld();
  assert.deepEqual(await keep(w), { status: 'idle' });
  const info = (await w.api('GET', '/spawn/info')).json;
  assert.deepEqual([info.open, info.price_wei, info.remaining, info.max_per_tx, info.contract], [true, PRICE.toString(), 8, 3, w.C]);
  // exactly what the spawn page sends: the selector from /spawn/info, the quantity, and price * quantity
  await node.send(w.buyerAddr, w.C, info.call.spawn + word(2), PRICE * 2n);
  assert.deepEqual([await w.num('pending()'), await w.num('totalSupply()')], [2, 0]);
  assert.equal((await keep(w)).status, 'waiting'); // too early: nothing sent
  assert.equal(await w.keeper.nonce(), 0);
  await node.mine(2);
  const run = await keep(w);
  assert.deepEqual([run.status, run.orders], ['sent', 1]);
  assert.deepEqual([await w.num('pending()'), await w.num('totalSupply()')], [0, 2]);
  assert.deepEqual(await keep(w), { status: 'idle' });

  const buyer = walletFromKey(KEYS[1]);
  assert.equal(buyer.address, w.buyerAddr);
  const cookie = await w.signIn(buyer);
  const mine = (await w.api('GET', '/me/digis', { cookie })).json;
  assert.deepEqual(mine.digis.map((d) => d.token_id), ['1', '2']);
  for (const d of mine.digis) { assert.ok([11, 22, 33, 44, 55, 66, 77, 88].includes(Number(d.seed))); assert.equal(d.generator_version, 1); }
  assert.equal(mine.stale, false);
  // the buyer sells one: it leaves the account
  await node.send(w.buyerAddr, w.C, '0x' + selector('transferFrom(address,address,uint256)') + word(w.buyerAddr) + word(w.owner) + word(1));
  assert.deepEqual((await w.api('GET', '/me/digis', { cookie })).json.digis.map((d) => d.token_id), ['2']);
});

test('the keeper delivers several waiting orders in one go and only the ready ones', async () => {
  const w = await makeWorld();
  for (let i = 0; i < 3; i++) await node.send(w.buyerAddr, w.C, '0x' + selector('spawn(uint256)') + word(1), PRICE);
  await node.mine(1); // now the first two are ready, the third is not
  const run = await keep(w);
  assert.deepEqual([run.status, run.orders], ['sent', 2]);
  assert.equal(await w.num('lastDelivered()'), 2);
  await node.mine(1);
  assert.equal((await keep(w)).orders, 1);
  assert.equal(await w.num('totalSupply()'), 3);
});

test('the keeper refuses to send when fees are over its ceiling', async () => {
  const w = await makeWorld();
  await node.send(w.buyerAddr, w.C, '0x' + selector('spawn(uint256)') + word(1), PRICE); await node.mine(2);
  const cheap = new Sender({ chain: w.chain, key: KEYS[3], chainId: 31337, maxFeeGwei: 0 });
  await assert.rejects(keep(w, cheap), /fee too high/);
  assert.equal(await w.num('totalSupply()'), 0);
});

test('card spawn: checkout, signed webhook, one held order, delivery, hold enforced', async () => {
  const w = await makeWorld();
  const buyer = walletFromKey(KEYS[2]);
  const cookie = await w.signIn(buyer);
  const info = (await w.api('GET', '/spawn/info')).json;
  assert.deepEqual(info.card, { enabled: true, available: true, test_mode: true, unit_amount: UNIT, currency: 'usd', max_quantity: 3, hold_seconds: 3600 });
  assert.equal((await w.api('POST', '/checkout', { body: { quantity: 2 } })).status, 401); // must be signed in
  const co = await w.api('POST', '/checkout', { cookie, body: { quantity: 2 } });
  assert.equal(co.status, 200); assert.equal(co.json.url, 'https://checkout.stripe.com/c/pay/cs_test_1');
  const sent = w.fs.sessions[0].body;
  assert.equal(sent['metadata[digi_address]'], buyer.checksum); // the digi goes to the wallet that signed in, nowhere else
  assert.deepEqual([sent.mode, sent['line_items[0][quantity]'], sent['line_items[0][price_data][unit_amount]'], sent['payment_method_types[0]']], ['payment', '2', String(UNIT), 'card']);

  const ev = await w.paidEvent(w.fs.sessions[0]);
  assert.equal(await w.card.webhook(ev.payload, ev.signature), 200);
  assert.equal(await w.card.webhook(ev.payload, ev.signature), 200); // Stripe delivers twice
  assert.deepEqual(await settle(w), { placed: 1, followed: 0, refunded: 0, failed: 0 });
  assert.deepEqual(await w.card.process(), { placed: 0, followed: 1, refunded: 0, failed: 0 });
  await w.card.process();
  assert.deepEqual([await w.num('orderCount()'), await w.num('pending()'), await w.num('cardAllowance()')], [1, 2, 2]); // one order, not two
  await node.mine(2);
  assert.equal((await keep(w)).status, 'sent');
  const mine = (await w.api('GET', '/me/digis', { cookie })).json.digis;
  assert.equal(mine.length, 2);
  // held: a transfer is refused by the contract
  const transfer = '0x' + selector('transferFrom(address,address,uint256)') + word(buyer.address) + word(w.owner) + word(1);
  await assert.rejects(node.rpc('eth_call', [{ from: buyer.address, to: w.C, data: transfer }, 'latest']));
  assert.deepEqual(w.errors, []);
  assert.equal(w.fs.refunds.size, 0);
});

test('a webhook that is forged, stale, live, unpaid or for the wrong amount spawns nothing', async () => {
  const w = await makeWorld();
  const cookie = await w.signIn(walletFromKey(KEYS[2]));
  await w.api('POST', '/checkout', { cookie, body: { quantity: 1 } });
  const s = w.fs.sessions[0];
  const good = await w.paidEvent(s);
  assert.equal(await w.card.webhook(good.payload, 't=1,v1=' + '0'.repeat(64)), 400);
  assert.equal(await w.card.webhook(good.payload.replace('"1"', '"3"'), good.signature), 400); // body changed after signing
  assert.equal(await w.card.webhook(good.payload, null), 400);
  w.clock.ms += 600e3; assert.equal(await w.card.webhook(good.payload, good.signature), 400); w.clock.ms -= 600e3; // too old
  for (const [over, evOver] of [[{ payment_status: 'unpaid' }], [{ amount_total: 1 }], [{ currency: 'eur' }], [{ mode: 'subscription' }], [{ metadata: { digi_address: '0x' + '0'.repeat(40), digi_quantity: '1' } }], [{ metadata: { digi_address: s.body['metadata[digi_address]'], digi_quantity: '9' }, amount_total: UNIT * 9 }], [{}, { livemode: true }]]) {
    const ev = await w.paidEvent(s, over, evOver);
    assert.equal(await w.card.webhook(ev.payload, ev.signature), 200); // acknowledged so Stripe stops retrying, but ignored
  }
  assert.deepEqual(await w.card.process(), { placed: 0, followed: 0, refunded: 0, failed: 0 });
  assert.equal(await w.num('orderCount()'), 0);
  assert.equal(w.errors.length, 7); // each one was reported for a human to look at
});

test('sold out after payment: the buyer is refunded, once, and nothing is spawned', async () => {
  const w = await makeWorld({ seeds: [1, 2] });
  const cookie = await w.signIn(walletFromKey(KEYS[2]));
  assert.equal((await w.api('POST', '/checkout', { cookie, body: { quantity: 3 } })).json.error.code, 'sold_out'); // caught before paying
  await w.api('POST', '/checkout', { cookie, body: { quantity: 2 } });
  await node.send(w.buyerAddr, w.C, '0x' + selector('spawn(uint256)') + word(1), PRICE); // someone else takes one in the meantime
  const ev = await w.paidEvent(w.fs.sessions[0]);
  await w.card.webhook(ev.payload, ev.signature);
  w.fs.failRefunds = true;
  assert.deepEqual(await w.card.process(), { placed: 1, followed: 0, refunded: 0, failed: 1 }); // Stripe was down: it stays owed
  w.fs.failRefunds = false;
  assert.deepEqual(await w.card.process(), { placed: 0, followed: 0, refunded: 1, failed: 0 });
  assert.deepEqual(await w.card.process(), { placed: 0, followed: 0, refunded: 0, failed: 0 });
  assert.deepEqual([...w.fs.refunds], [['digi-refund-cs_test_1', 'pi_cs_test_1']]);
  assert.equal(await w.num('orderCount()'), 1); // only the wallet buyer's order
  assert.equal(await w.cardSender.nonce(), 0);  // the card key never sent anything
});

test('allowance used up: checkout is paused; a paid order waits for the owner, then is refunded if nobody acts', async () => {
  const w = await makeWorld({ allowance: 1 });
  const cookie = await w.signIn(walletFromKey(KEYS[2]));
  assert.equal((await w.api('POST', '/checkout', { cookie, body: { quantity: 2 } })).json.error.code, 'card_paused');
  await w.api('POST', '/checkout', { cookie, body: { quantity: 1 } });
  await w.api('POST', '/checkout', { cookie, body: { quantity: 1 } });
  for (const s of w.fs.sessions) { const ev = await w.paidEvent(s); await w.card.webhook(ev.payload, ev.signature); }
  await settle(w); await settle(w);
  assert.equal(await w.num('orderCount()'), 1); // the first went through, the second waits
  assert.equal(w.fs.refunds.size, 0);
  assert.ok(w.errors.some((e) => /waiting on the owner: CardAllowanceUsedUp/.test(e)));
  await w.own('setCardAllowance(uint256)', 1); // the owner tops it up
  await settle(w); await settle(w);
  assert.equal(await w.num('orderCount()'), 2);
  // and if the owner never does: refunded after a day
  const w2 = await makeWorld({ allowance: 0 });
  w2.fs.sessions.push({ id: 'cs_test_9', body: { 'metadata[digi_address]': '0x' + 'ab'.repeat(20), 'metadata[digi_quantity]': '1' } });
  const ev = await w2.paidEvent(w2.fs.sessions[0]); await w2.card.webhook(ev.payload, ev.signature);
  await w2.card.process(); assert.equal(w2.fs.refunds.size, 0);
  w2.clock.ms += 25 * 3600e3;
  await w2.card.process(); await w2.card.process();
  assert.equal(w2.fs.refunds.size, 1);
});

test('an order that reverts on chain after passing the dry run is refunded', async () => {
  const w = await makeWorld();
  const cookie = await w.signIn(walletFromKey(KEYS[2]));
  await w.api('POST', '/checkout', { cookie, body: { quantity: 1 } });
  const ev = await w.paidEvent(w.fs.sessions[0]); await w.card.webhook(ev.payload, ev.signature);
  await node.rpc('evm_setAutomine', [false]);
  try {
    assert.equal((await w.card.process()).placed, 1); // signed and in the pool, not mined
    // the owner closes the spawn in the same block, ahead of it
    await node.rpc('eth_sendTransaction', [{ from: w.owner, to: w.C, data: '0x' + selector('setOpen(bool)') + word(0), maxPriorityFeePerGas: '0x' + (50n * 10n ** 9n).toString(16), maxFeePerGas: '0x' + (100n * 10n ** 9n).toString(16) }]);
    await node.mine(1);
  } finally { await node.rpc('evm_setAutomine', [true]); }
  assert.equal(await w.num('orderCount()'), 0);
  await w.card.process(); await w.card.process();
  assert.deepEqual([...w.fs.refunds.keys()], ['digi-refund-cs_test_1']);
});

test('a transaction that vanishes is signed again, and still only one order is ever placed', async () => {
  const w = await makeWorld();
  const cookie = await w.signIn(walletFromKey(KEYS[2]));
  await w.api('POST', '/checkout', { cookie, body: { quantity: 1 } });
  const ev = await w.paidEvent(w.fs.sessions[0]); await w.card.webhook(ev.payload, ev.signature);
  await node.rpc('evm_setAutomine', [false]);
  try {
    await w.card.process();
    const pending = await node.rpc('eth_getBlockByNumber', ['pending', false]);
    assert.equal(pending.transactions.length, 1);
    await w.card.process(); // still pending: rebroadcast of the same transaction, no second one
    assert.equal((await node.rpc('eth_getBlockByNumber', ['pending', false])).transactions.length, 1);
    await node.rpc('anvil_dropTransaction', [pending.transactions[0]]);
    // something else uses the card key's nonce
    const fees = await w.cardSender.fees();
    await w.cardSender.broadcast(signTx({ chainId: 31337, nonce: 0, ...fees, gas: 21000, to: w.owner, value: 1n }, KEYS[4]).raw);
    await node.mine(1);
  } finally { await node.rpc('evm_setAutomine', [true]); }
  await w.card.process(); await w.card.process(); // two looks: not convinced yet
  assert.equal(await w.num('orderCount()'), 0);
  await w.card.process(); // third look: sign again with a fresh nonce
  await settle(w); await settle(w);
  assert.equal(await w.num('orderCount()'), 1);
  assert.equal(w.fs.refunds.size, 0);
  assert.equal(await w.cardSender.nonce(), 2);
});

test('a live Stripe key is refused while real payments are off', () => {
  assert.throws(() => new Stripe({ key: 'sk_live_abc' }), /legal review/);
  assert.throws(() => new Stripe({ key: 'rk_live_abc' }), /legal review/);
  assert.doesNotThrow(() => new Stripe({ key: 'rk_test_abc' }));
});

test('card spawn is off when no Stripe key or price is configured', async () => {
  const w = await makeWorld();
  const off = createApp({ db: await sqliteDatabase(), chain: w.chain, config: { chainId: 31337, contract: w.C } });
  const info = await (await off.handle(new Request(ORIGIN + '/api/v1/spawn/info'))).json();
  assert.deepEqual([info.card.enabled, info.card.available], [false, false]);
});

test('on Ethereum mainnet the site reports spawning closed until the audit switch is set', async () => {
  const w = await makeWorld(); // the contract itself is open
  const at = async (config) => (await createApp({ db: await sqliteDatabase(), chain: w.chain, config: { contract: w.C, ...config } }).handle(new Request(ORIGIN + '/api/v1/spawn/info'))).json();
  assert.equal((await at({ chainId: 31337 })).open, true);
  const main = await at({ chainId: 1 });
  assert.deepEqual([main.open, main.card.enabled, main.card.available], [false, false, false]);
  assert.equal((await at({ chainId: 1, mainnetSpawn: 'audit-done' })).open, true);
});
