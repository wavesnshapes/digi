// The whole spawn, end to end, with nothing stood in for but the wallet's window: the real contract on a local
// chain (anvil), the real service reading that chain, the real pages in Chromium. Order, deliver, see the digi,
// then sign in and find it under "my digis".
// Needs Foundry (anvil, forge, cast) on the PATH and `npm ci` done in ../contracts. Run with: npm run e2e:spawn
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createApp } from '../src/app.js';
import { sqliteDatabase } from '../src/db-sqlite.js';
import { RpcChain } from '../src/chain.js';
import { serve } from '../src/server.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const core = new Function(readFileSync(new URL('../web/digi.js', import.meta.url), 'utf8') + '\nreturn {makeDigi,RARITY}')();
const contracts = new URL('../../contracts/', import.meta.url).pathname;
const RPC_PORT = 8546, PORT = 8796, RPC = 'http://127.0.0.1:' + RPC_PORT, ORIGIN = 'http://localhost:' + PORT;
// anvil's own unlocked test accounts. No key is needed, and they hold nothing anywhere real.
const OWNER = '0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266';
const BUYER = '0x70997970c51812dc3a010c7d01b50e0d17dc79c8';
const PRICE = 10n ** 16n;

const anvil = spawn('anvil', ['--port', String(RPC_PORT), '--block-time', '1', '--silent'], { stdio: 'ignore' });
let id = 0;
const rpc = async (method, params = []) => {
  const r = await (await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) })).json();
  if (r.error) throw Object.assign(new Error(r.error.message), { code: r.error.code, data: r.error.data });
  return r.result;
};
const cast = (...a) => execFileSync('cast', [...a, '--rpc-url', RPC], { encoding: 'utf8' }).trim();
let server, browser; const steps = [];
try {
  for (let i = 0; ; i++) { try { await rpc('eth_chainId'); break; } catch { if (i > 50) throw new Error('anvil did not start'); await new Promise((r) => setTimeout(r, 200)); } }
  execFileSync('forge', ['script', 'script/Deploy.s.sol', '--rpc-url', RPC, '--broadcast', '--unlocked', '--sender', OWNER], { cwd: contracts, stdio: 'pipe',
    env: { ...process.env, DIGI_OWNER: OWNER, DIGI_BASE_URI: 'ipfs://test/', DIGI_SEEDS_FILE: 'sepolia.hex', DIGI_GENERATOR_VERSION: '1', DIGI_PRICE_WEI: String(PRICE), DIGI_CARD_HOLD_SECONDS: '86400', DIGI_MAX_PER_TX: '5' } });
  const run = JSON.parse(readFileSync(contracts + 'broadcast/Deploy.s.sol/31337/run-latest.json', 'utf8'));
  const DIGI = run.transactions.filter((t) => t.contractName === 'Digi').pop().contractAddress.toLowerCase();
  steps.push('the real contract is deployed on a local chain at ' + DIGI);

  const app = createApp({ db: await sqliteDatabase(), chain: new RpcChain({ rpcUrl: RPC, contract: DIGI }),
    config: { domain: 'localhost:' + PORT, origin: ORIGIN, chainId: 31337, deployBlock: 0, ownershipMaxAge: 0, ipHeader: 'x-forwarded-for', spawnPage: true } });
  server = await serve(app, PORT);
  browser = await chromium.launch();
  const page = await browser.newPage();
  const walletCalls = [], sent = [], requests = [], problems = [];
  page.on('request', (r) => requests.push(r.url()));
  page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
  page.on('pageerror', (e) => problems.push(String(e)));
  // the stand-in wallet: one account, and everything else goes to the chain as that account
  await page.exposeFunction('__wallet', async (method, params) => {
    walletCalls.push(method);
    if (method === 'eth_requestAccounts') return [BUYER];
    if (method === 'eth_sendTransaction') { assert.equal(params[0].from, BUYER); sent.push(params[0]); }
    try { return await rpc(method, params || []); } catch (e) { throw new Error(JSON.stringify({ code: e.code, message: e.message, data: e.data })); }
  });
  await page.addInitScript(() => { window.ethereum = { request: ({ method, params }) => window.__wallet(method, params) }; });

  // spawning closed: the page says so and offers no order
  await page.goto(ORIGIN + '/spawn/');
  await page.getByText('Testnet only.').waitFor();
  assert.deepEqual(walletCalls, [], 'the wallet is not touched before the owner presses the button');
  await page.getByRole('button', { name: /Connect/ }).click();
  await page.getByText('Spawning is closed right now.').waitFor();
  assert.equal(await page.getByRole('button', { name: 'Order' }).isVisible(), false);
  steps.push('spawn closed on chain: the page says so and offers nothing to send');

  cast('send', DIGI, 'setOpen(bool)', 'true', '--unlocked', '--from', OWNER);
  await page.reload(); await page.getByRole('button', { name: /Connect/ }).click();
  await page.getByText('0.01 ETH each').waitFor(); await page.getByText('1000 of 1000').waitFor();
  assert.equal((await page.locator('#contract').textContent()).toLowerCase(), DIGI);
  // asking for more than one order can hold is stopped in the page
  await page.getByLabel('How many').fill('6'); await page.getByText('Pick 1 to 5.').waitFor();
  await page.getByLabel('How many').fill('2'); await page.getByText('Total: 0.02 ETH, plus gas.').waitFor();
  const before = BigInt(await rpc('eth_getBalance', [BUYER, 'latest']));
  await page.getByRole('button', { name: 'Order' }).click();
  await page.getByRole('heading', { name: 'Order #1' }).waitFor({ timeout: 20000 });
  assert.equal(sent.length, 1);
  assert.deepEqual([sent[0].to, BigInt(sent[0].value), sent[0].data], [DIGI, PRICE * 2n, '0x7ec0c82d' + (2).toString(16).padStart(64, '0')]);
  assert.equal(cast('call', DIGI, 'pending()(uint256)'), '2'); assert.equal(cast('call', DIGI, 'totalSupply()(uint256)'), '0');
  assert.ok(before - BigInt(await rpc('eth_getBalance', [BUYER, 'latest'])) >= PRICE * 2n, 'the buyer paid');
  steps.push('step 1: ordered 2 digis for 0.02 test ETH. Paid, pending on chain, nothing minted yet');

  // a reload in the middle picks the order back up
  await page.reload(); await page.getByRole('button', { name: /Connect/ }).click();
  await page.getByRole('heading', { name: 'Order #1' }).waitFor();
  steps.push('a reload between the two steps finds the order again');

  // nobody else delivers here, so the owner of the order does it from the page
  await page.getByRole('button', { name: 'Deliver it now' }).click({ timeout: 20000 });
  await page.getByRole('heading', { name: 'Spawned' }).waitFor({ timeout: 20000 });
  assert.equal(sent.length, 2);
  assert.deepEqual([sent[1].to, sent[1].value, sent[1].data], [DIGI, undefined, '0x3bd5d173' + (1).toString(16).padStart(64, '0')]);
  assert.equal(cast('call', DIGI, 'totalSupply()(uint256)'), '2');
  const seeds = [1, 2].map((t) => Number(cast('call', DIGI, 'seedOf(uint256)(uint32)', String(t)).split(' ')[0]));
  for (const [i, s] of seeds.entries()) {
    assert.equal(cast('call', DIGI, 'ownerOf(uint256)(address)', String(i + 1)).toLowerCase(), BUYER);
    const d = core.makeDigi(s);
    await page.getByText('digi #' + (i + 1) + ' ' + d.name).waitFor();
    await page.getByText(core.RARITY[d.rar] + ' ' + d.type + ' type, seed ' + d.hex).waitFor();
  }
  assert.equal(await page.locator('canvas.portrait').count(), 2);
  assert.equal(await page.getByRole('link', { name: 'See it' }).first().getAttribute('href'), '../#digi-' + core.makeDigi(seeds[0]).hex);
  await page.screenshot({ path: process.env.SHOT || '/dev/null', fullPage: true }).catch(() => {});
  steps.push('step 2: delivered from the page. Tokens 1 and 2 are the buyer\'s, and the page draws them from their on-chain seeds: ' + seeds.map((s) => core.makeDigi(s).name).join(', '));
  assert.deepEqual([...new Set(walletCalls)].filter((m) => !/^eth_(call|chainId|getCode|getLogs|blockNumber|getTransactionReceipt)$/.test(m)).sort(), ['eth_requestAccounts', 'eth_sendTransaction']);
  steps.push('the wallet was asked for an account, reads and two transactions to the contract. No signature, no approval');

  // "See it" opens that digi on the public page
  await page.getByRole('link', { name: 'See it' }).first().click();
  await page.waitForFunction((n) => document.getElementById('name') && document.getElementById('name').textContent === n, core.makeDigi(seeds[0]).name);
  steps.push('"See it" opens the same digi on the public page');

  // and the service, reading the same chain, lists them after sign-in by signed message
  const calls = walletCalls.length;
  await page.goto(ORIGIN + '/account/');
  await page.getByRole('button', { name: /Sign in with/ }).click();
  await page.getByRole('heading', { name: 'My digis' }).waitFor();
  for (const [i, s] of seeds.entries()) await page.getByText('digi #' + (i + 1) + ' ' + core.makeDigi(s).name).waitFor();
  assert.deepEqual(walletCalls.slice(calls), ['eth_requestAccounts', 'personal_sign']);
  steps.push('signed in with a signed message: the service read both digis from the contract and "my digis" shows them');

  assert.deepEqual(requests.filter((u) => !u.startsWith(ORIGIN + '/') && !u.startsWith('data:')), [], 'the pages made no third-party request');
  assert.deepEqual(problems.filter((p) => !/status of 401/.test(p)), [], 'no console or policy errors');
  console.log('spawn e2e ok:\n- ' + steps.join('\n- '));
} finally { if (browser) await browser.close(); if (server) server.close(); anvil.kill(); }
