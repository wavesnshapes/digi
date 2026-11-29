// Runs the signer worker in Cloudflare's own runtime (workerd, local D1) against a real local chain with the real
// contract: a wallet order delivered by the cron keeper, and a card order placed from a signed Stripe webhook.
// Stripe itself is never called here (no refund happens). Nothing is deployed. Run with: npm run test:worker
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { hmacHex } from '../src/stripe.js';
import { selector, word } from '../src/eth.js';
import { addressOf } from '../signers/tx.js';
import { startChain, deployDigi, KEYS } from './chain-rig.mjs';

const PORT = 8795, URL_ = 'http://localhost:' + PORT, WHSEC = 'whsec_workerd';
const node = await startChain(8548);
const [owner, buyer] = node.accounts;
const digi = await deployDigi(node, { seeds: [7, 8, 9, 10], owner });
const C = digi.address;
const own = (sig, ...a) => node.send(owner, C, '0x' + selector(sig) + a.map(word).join(''));
await own('setOpen(bool)', 1); await own('setCardSpawner(address)', addressOf(KEYS[4])); await own('setCardAllowance(uint256)', 2);
const num = async (sig) => Number(BigInt(await node.call(C, sig)));

const state = mkdtempSync(tmpdir() + '/digi-signers-');
const env = { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1' };
const cfg = ['--config', 'signers/wrangler.toml'];
execFileSync('npx', ['wrangler', 'd1', 'execute', 'DB', ...cfg, '--local', '--persist-to', state, '--file', 'signers/schema.sql'], { env, stdio: 'pipe' });
// test keys from anvil's public list, passed as plain vars here only because this is a local run
const vars = { CHAIN_ID: '31337', DIGI_CONTRACT: C, RPC_URL: node.url, KEEPER_KEY: KEYS[3], CARD_KEY: KEYS[4], STRIPE_KEY: 'sk_test_workerd', STRIPE_WEBHOOK_SECRET: WHSEC, CARD_UNIT_AMOUNT: '2500' };
const dev = spawn('npx', ['wrangler', 'dev', ...cfg, '--local', '--port', String(PORT), '--persist-to', state, '--test-scheduled', ...Object.entries(vars).flatMap(([k, v]) => ['--var', k + ':' + v])], { env, stdio: 'pipe' });
let log = ''; dev.stdout.on('data', (d) => (log += d)); dev.stderr.on('data', (d) => (log += d));
const cron = () => fetch(URL_ + '/__scheduled?cron=*+*+*+*+*');
const until = async (what, fn) => { for (let i = 0; i < 100; i++) { if (await fn()) return; await new Promise((r) => setTimeout(r, 200)); } throw new Error('timed out waiting for ' + what + '\n' + log.slice(-1500)); };
try {
  await until('wrangler dev', async () => { try { return (await fetch(URL_ + '/')).status === 404; } catch { return false; } });

  // keeper: a wallet order, two blocks, one cron run
  await node.send(buyer, C, '0x' + selector('spawn(uint256)') + word(1), 10n ** 15n);
  await cron(); assert.equal(await num('totalSupply()'), 0, 'too early to deliver');
  await node.mine(2); await cron();
  await until('keeper delivery', async () => (await num('totalSupply()')) === 1);

  // card: a forged webhook is refused, a genuine one places exactly one held order even when sent twice
  const payload = JSON.stringify({ id: 'evt_1', type: 'checkout.session.completed', livemode: false, data: { object: { id: 'cs_test_w1', mode: 'payment', payment_status: 'paid', payment_intent: 'pi_w1', currency: 'usd', amount_total: 2500, metadata: { digi_address: buyer, digi_quantity: '1' } } } });
  const t = Math.floor(Date.now() / 1000);
  const hook = (sig) => fetch(URL_ + '/stripe/webhook', { method: 'POST', headers: { 'stripe-signature': sig }, body: payload });
  assert.equal((await hook(`t=${t},v1=${'0'.repeat(64)}`)).status, 400);
  const good = `t=${t},v1=${await hmacHex(WHSEC, t + '.' + payload)}`;
  assert.equal((await hook(good)).status, 200);
  assert.equal((await hook(good)).status, 200);
  await until('card order', async () => (await num('orderCount()')) === 2);
  await cron(); await cron();
  assert.equal(await num('orderCount()'), 2, 'one card order, not two');
  assert.equal(await num('cardAllowance()'), 1);
  await node.mine(2); await cron();
  await until('card delivery', async () => (await num('totalSupply()')) === 2);
  assert.equal((await fetch(URL_ + '/anything')).status, 404, 'the signer worker has no other route');
  console.log('workerd signers ok: keeper cron delivered, forged webhook refused, card order placed once and delivered');
} finally { dev.kill('SIGTERM'); node.stop(); }
process.exit(0);
