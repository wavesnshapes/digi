// End to end in a real browser (Chromium through Playwright): the real pages, the real app, a stand-in chain and a
// stand-in wallet that only knows eth_requestAccounts and personal_sign. Run with: npm run e2e
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createApp } from '../src/app.js';
import { sqliteDatabase } from '../src/db-sqlite.js';
import { RpcChain } from '../src/chain.js';
import { serve } from '../src/server.mjs';
import { FakeNode, wallet, CONTRACT_ADDRESS } from './helpers.js';

const { chromium } = createRequire(import.meta.url)('playwright');
const PORT = 8799, ORIGIN = 'http://localhost:' + PORT;
const node = new FakeNode(); const w = wallet('e2e');
node.spawn(1, w.address, 0xbeef01); node.spawn(2, w.address, 77);
const app = createApp({
  db: await sqliteDatabase(), chain: new RpcChain({ rpcUrl: 'http://node.test', contract: CONTRACT_ADDRESS, fetchFn: node.fetch }),
  config: { domain: 'localhost:' + PORT, origin: ORIGIN, deployBlock: 100, pollInterval: 1, ownershipMaxAge: 0, ipHeader: 'x-forwarded-for' },
});
const server = await serve(app, PORT);
const browser = await chromium.launch();
const steps = [];
try {
  const page = await browser.newPage();
  const walletCalls = [], requests = [], problems = [];
  page.on('request', (r) => requests.push(r.url()));
  page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
  page.on('pageerror', (e) => problems.push(String(e)));
  await page.exposeFunction('__wallet', (method, params) => {
    walletCalls.push(method);
    if (method === 'eth_requestAccounts') return [w.address];
    if (method === 'personal_sign') return w.sign(Buffer.from(params[0].slice(2), 'hex').toString('utf8'));
    throw new Error('the page asked the wallet for ' + method);
  });
  await page.addInitScript(() => { window.ethereum = { request: ({ method, params }) => window.__wallet(method, params) }; });

  await page.goto(ORIGIN + '/account/');
  await page.getByRole('heading', { name: 'Sign in' }).waitFor();
  assert.deepEqual(walletCalls, [], 'the wallet is not touched before the owner presses the button');
  steps.push('signed-out page shows, wallet untouched');

  await page.getByRole('button', { name: /Sign in with/ }).click();
  await page.getByRole('heading', { name: 'My digis' }).waitFor();
  assert.deepEqual(walletCalls, ['eth_requestAccounts', 'personal_sign']);
  await page.getByText('digi #1').waitFor(); await page.getByText('digi #2').waitFor();
  // each digi is drawn from its seed by the shared generator, and named as the companions name it
  const names = await page.evaluate(() => [makeDigi(0xbeef01).name, makeDigi(77).name]);
  await page.getByText('digi #1 ' + names[0]).waitFor(); await page.getByText('digi #2 ' + names[1]).waitFor();
  assert.equal(await page.locator('canvas.portrait').count(), 2);
  assert.ok(await page.evaluate(() => { const c = document.querySelector('canvas.portrait'), d = c.getContext('2d').getImageData(0, 0, 144, 144).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i]) n++; return n; }) > 1500, 'the portrait is drawn');
  assert.equal(await page.getByRole('link', { name: 'See it' }).first().getAttribute('href'), '/#digi-00beef01');
  const cookies = await page.context().cookies();
  const c = cookies.find((x) => x.name === '__Host-digi_session');
  assert.ok(c && c.httpOnly && c.secure && c.sameSite === 'Lax', 'session cookie is HttpOnly, Secure, SameSite=Lax');
  assert.equal(await page.evaluate(() => document.cookie), '', 'page script cannot read the session');
  steps.push('sign-in by signed message, both digis listed');

  // a companion starts pairing (this is what a platform does, over plain HTTP)
  const post = async (path, body, token) => (await fetch(ORIGIN + '/api/v1' + path, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.1.1.1', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined })).json();
  const start = await post('/platform/pair/start', { platform: 'opencode-desktop', install_name: 'test laptop' });
  await page.getByLabel('Code').fill(start.user_code.toLowerCase());
  await page.getByRole('button', { name: 'Look up' }).click();
  await page.getByText('OpenCode Desktop').first().waitFor();
  await page.getByText('test laptop').first().waitFor();
  await page.screenshot({ path: process.env.SHOT || '/dev/null', fullPage: true }).catch(() => {});
  await page.getByRole('button', { name: 'Approve' }).click();
  await page.getByText('OpenCode Desktop on test laptop').waitFor();
  const poll = await post('/platform/pair/poll', { device_code: start.device_code });
  assert.equal(poll.status, 'approved');
  steps.push('pairing code approved in the page, companion got its pass');

  const list = await post('/platform/digis', null, poll.pass.access_token);
  assert.deepEqual(list.digis.map((d) => d.token_id), ['1', '2']);
  const grown = await post('/platform/activity', { report_id: 'e2e-1', token_id: '1', tokens: 1234 }, poll.pass.access_token);
  assert.equal(grown.total, 1234);
  await page.reload(); await page.getByText('1,234 tokens').waitFor();
  steps.push('companion listed digis and reported growth, page shows it');

  node.move(2, '0x' + '99'.repeat(20)); // sold
  await page.reload(); await page.getByText('digi #1').waitFor();
  assert.equal(await page.getByText('digi #2').count(), 0);
  steps.push('a transferred digi left the account');

  await page.getByRole('button', { name: 'Remove' }).click();
  await page.getByText('Nothing approved yet.').waitFor();
  assert.equal((await post('/platform/digis', null, poll.pass.access_token)).error.code, 'pass_revoked');
  steps.push('removed platform lost access at once');

  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.getByRole('heading', { name: 'Sign in' }).waitFor();
  steps.push('signed out');

  assert.deepEqual(walletCalls, ['eth_requestAccounts', 'personal_sign'], 'the wallet was only ever asked for an account and one text signature');
  const outside = requests.filter((u) => !u.startsWith(ORIGIN + '/'));
  assert.deepEqual(outside, [], 'the pages made no third-party request');
  // the signed-out check of /me answers 401 by design; anything else (a policy violation, a script error) fails
  assert.deepEqual(problems.filter((p) => !/status of 401/.test(p)), [], 'no console or policy errors');
  console.log('e2e ok:\n- ' + steps.join('\n- '));
} finally { await browser.close(); server.close(); }
