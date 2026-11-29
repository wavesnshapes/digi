// The spawn, end to end in a real browser: real pages, real app, real contract on a local chain, the keeper and
// the card spawner running, a stand-in wallet and a stand-in Stripe. Run with: npm run e2e
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createApp } from '../src/app.js';
import { sqliteDatabase } from '../src/db-sqlite.js';
import { RpcChain } from '../src/chain.js';
import { Stripe, hmacHex } from '../src/stripe.js';
import { selector, word } from '../src/eth.js';
import { serve } from '../src/server.mjs';
import { Sender } from '../signers/sender.js';
import { runKeeper } from '../signers/keeper.js';
import { createCardSpawner } from '../signers/card.js';
import { startChain, deployDigi, KEYS } from './chain-rig.mjs';
import { walletFromKey } from './helpers.js';

const { chromium } = createRequire(import.meta.url)('playwright');
const PORT = 8796, ORIGIN = 'http://localhost:' + PORT, WHSEC = 'whsec_e2e', UNIT = 2500;
const node = await startChain(8547);
const [owner] = node.accounts; const buyer = walletFromKey(KEYS[1]);
const digi = await deployDigi(node, { seeds: [101, 202, 303, 404, 505, 606], owner, maxPerTx: 3, cardHold: 30 * 86400 });
const C = digi.address;
const own = (sig, ...a) => node.send(owner, C, '0x' + selector(sig) + a.map(word).join(''));
const chain = new RpcChain({ rpcUrl: node.url, contract: C });
const cardSender = new Sender({ chain, key: KEYS[4], chainId: 31337 });
await own('setOpen(bool)', 1); await own('setCardSpawner(address)', cardSender.address); await own('setCardAllowance(uint256)', 3);

const sessions = [];
const stripe = new Stripe({ key: 'sk_test_e2e', fetchFn: async (url, init) => {
  const body = Object.fromEntries(new URLSearchParams(init.body)); const id = 'cs_test_' + (sessions.length + 1);
  sessions.push({ id, body }); return Response.json({ id, url: 'https://checkout.stripe.com/c/pay/' + id });
} });
const problems = [];
const app = createApp({ db: await sqliteDatabase(), chain, stripe, onError: (w, e) => problems.push(w + ': ' + e.message),
  config: { domain: 'localhost:' + PORT, origin: ORIGIN, chainId: 31337, deployBlock: digi.block, contract: C, cardUnitAmount: UNIT, ownershipMaxAge: 0, ipHeader: 'x-forwarded-for' } });
const card = createCardSpawner({ db: await sqliteDatabase(':memory:', new URL('../signers/schema.sql', import.meta.url)), sender: cardSender, stripe, contract: C,
  onError: (w, e) => problems.push(w + ': ' + e.message), config: { webhookSecret: WHSEC, unitAmount: UNIT } });
const keeper = new Sender({ chain, key: KEYS[3], chainId: 31337 });
// the signer worker's cron, sped up, plus a block every tick the way a live chain keeps moving
let ticking = false;
const tick = setInterval(async () => { if (ticking) return; ticking = true; try { await node.mine(1); await card.process(); await runKeeper({ sender: keeper, contract: C }); } catch (e) { problems.push('tick: ' + e.message); } ticking = false; }, 400);

const server = await serve(app, PORT);
const browser = await chromium.launch();
const steps = [];
try {
  const page = await browser.newPage();
  const walletCalls = [], outside = [], pageProblems = [];
  page.on('request', (r) => { if (!r.url().startsWith(ORIGIN + '/')) outside.push(r.url()); });
  page.on('console', (m) => { if (m.type() === 'error' && !/status of 401/.test(m.text())) pageProblems.push(m.text()); });
  page.on('pageerror', (e) => pageProblems.push(String(e)));
  await page.route('https://checkout.stripe.com/**', (r) => r.fulfill({ contentType: 'text/html', body: '<h1>stand-in for the Stripe checkout page</h1>' }));
  await page.exposeFunction('__wallet', (method, params) => {
    walletCalls.push(method);
    if (method === 'eth_requestAccounts') return [buyer.address];
    if (method === 'personal_sign') return buyer.sign(Buffer.from(params[0].slice(2), 'hex').toString('utf8'));
    if (method === 'eth_chainId') return '0x7a69';
    if (['eth_sendTransaction', 'eth_call', 'eth_getTransactionReceipt'].includes(method)) return node.rpc(method, params);
    throw new Error('the page asked the wallet for ' + method);
  });
  await page.addInitScript(() => { window.ethereum = { request: ({ method, params }) => window.__wallet(method, params) }; });

  // --- wallet spawn ---
  await page.goto(ORIGIN + '/spawn/');
  await page.getByText('6 left.').waitFor();
  await page.getByText('0.001 ETH').waitFor();
  assert.deepEqual(walletCalls, [], 'the wallet is not touched before the buyer presses the button');
  assert.equal(await page.getByRole('button', { name: 'Pay by card' }).isVisible(), false, 'card needs sign-in first');
  await page.getByText('Sign in first').waitFor();
  await page.getByLabel('How many').fill('2');
  await page.getByText('0.002 ETH').waitFor();
  await page.getByRole('button', { name: /Spawn with/ }).click();
  await page.getByText('Your digis are here.').waitFor({ timeout: 60000 });
  assert.equal(walletCalls.filter((m) => m === 'eth_sendTransaction').length, 1, 'the buyer signed exactly one transaction');
  assert.equal(Number(BigInt(await node.call(C, 'totalSupply()'))), 2);
  steps.push('wallet spawn: one transaction, keeper delivered, page saw both digis arrive');

  // --- my digis, named by the frozen generator ---
  await page.getByRole('link', { name: 'See my digis' }).click();
  await page.getByRole('button', { name: /Sign in with/ }).click();
  await page.getByRole('heading', { name: 'My digis' }).waitFor();
  await page.locator('#digis > li').nth(1).waitFor();
  const names = await page.locator('#digis .name').allTextContents();
  assert.equal(names.length, 2);
  for (const n of names) assert.match(n, /^\S.* #[12], (Common|Uncommon|Rare|Epic|Glitched) \w+/, n);
  steps.push('signed in, digis listed with generator names: ' + names.join(' / '));

  // --- card spawn ---
  await page.getByRole('link', { name: 'Spawn a digi' }).click();
  await page.getByText('Test mode. No real money moves.').waitFor();
  await page.getByText('30 days').waitFor();
  await page.getByRole('button', { name: 'Pay by card' }).click();
  await page.getByText('stand-in for the Stripe checkout page').waitFor();
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].body['metadata[digi_address]'].toLowerCase(), buyer.address);
  // Stripe reports the payment to the signer worker, then sends the buyer back
  const payload = JSON.stringify({ id: 'evt_1', type: 'checkout.session.completed', livemode: false, data: { object: { id: sessions[0].id, mode: 'payment', payment_status: 'paid', payment_intent: 'pi_1', currency: 'usd', amount_total: UNIT, metadata: { digi_address: sessions[0].body['metadata[digi_address]'], digi_quantity: '1' } } } });
  const t = Math.floor(Date.now() / 1000);
  assert.equal(await card.webhook(payload, `t=${t},v1=${await hmacHex(WHSEC, t + '.' + payload)}`), 200);
  await page.goto(sessions[0].body.success_url);
  await page.getByText('Paid. Your digi is on its way').waitFor();
  await page.locator('#digis > li').nth(2).waitFor({ timeout: 60000 });
  const held = Number(BigInt('0x' + (await node.call(C, 'digi(uint256)', 3)).slice(2 + 192, 2 + 256)));
  assert.ok(held > Date.now() / 1000 + 29 * 86400, 'the card digi is held');
  assert.equal(walletCalls.filter((m) => m === 'eth_sendTransaction').length, 1, 'the card path asked the wallet for nothing');
  steps.push('card spawn: checkout started for the signed-in wallet, webhook, held digi delivered and shown');

  // --- delete account ---
  await page.getByRole('button', { name: 'Delete my account' }).click();
  await page.getByRole('button', { name: 'Yes, delete everything' }).click();
  await page.getByRole('heading', { name: 'Sign in' }).waitFor();
  assert.equal((await app.handle(new Request(ORIGIN + '/api/v1/me', { headers: { cookie: (await page.context().cookies()).map((c) => c.name + '=' + c.value).join('; ') } }))).status, 401);
  steps.push('account deleted from the page');

  assert.deepEqual(outside.filter((u) => !u.startsWith('https://checkout.stripe.com/')), [], 'no third-party request except going to Stripe');
  assert.deepEqual(pageProblems, [], 'no console or policy errors');
  assert.deepEqual(problems, [], 'no service errors');
  console.log('e2e spawn ok:\n- ' + steps.join('\n- '));
} finally { clearInterval(tick); await browser.close(); server.close(); node.stop(); }
process.exit(0);
