// Runs the Worker in Cloudflare's own runtime (workerd, through `wrangler dev --local`) with a local D1 database,
// then drives the full loop over HTTP. Nothing is deployed. Run with: npm run test:worker
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { FakeNode, wallet, CONTRACT_ADDRESS } from './helpers.js';

const PORT = 8798, RPC_PORT = 8797, ORIGIN = 'http://localhost:' + PORT;
const node = new FakeNode(); const w = wallet('workerd'); node.spawn(1, w.address, 4242);
const rpc = createServer(async (req, res) => {
  const chunks = []; for await (const c of req) chunks.push(c);
  const out = await node.fetch('', { body: Buffer.concat(chunks).toString() });
  res.writeHead(200, { 'content-type': 'application/json' }); res.end(await out.text());
}).listen(RPC_PORT, '127.0.0.1');

const state = mkdtempSync(tmpdir() + '/digi-d1-');
const env = { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1' };
execFileSync('npx', ['wrangler', 'd1', 'execute', 'DB', '--local', '--persist-to', state, '--file', 'schema.sql'], { env, stdio: 'pipe' });
const vars = { SITE_DOMAIN: 'localhost:' + PORT, SITE_ORIGIN: ORIGIN, CHAIN_ID: '11155111', DIGI_CONTRACT: CONTRACT_ADDRESS, DEPLOY_BLOCK: '100', RPC_URL: 'http://127.0.0.1:' + RPC_PORT };
const dev = spawn('npx', ['wrangler', 'dev', '--local', '--port', String(PORT), '--persist-to', state, '--test-scheduled', ...Object.entries(vars).flatMap(([k, v]) => ['--var', k + ':' + v])], { env, stdio: 'pipe' });
let log = ''; dev.stdout.on('data', (d) => (log += d)); dev.stderr.on('data', (d) => (log += d));

const call = async (method, path, { body, cookie, bearer } = {}) => {
  const res = await fetch(ORIGIN + path, { method, headers: { origin: ORIGIN, ...(body ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}), ...(bearer ? { authorization: 'Bearer ' + bearer } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, headers: res.headers, json: await res.json().catch(() => null), res };
};
try {
  for (let i = 0; ; i++) {
    try { if ((await fetch(ORIGIN + '/api/v1/growth/settings')).ok) break; } catch {}
    if (i > 120) throw new Error('wrangler dev did not start:\n' + log.slice(-2000));
    await new Promise((r) => setTimeout(r, 500));
  }
  const page = await fetch(ORIGIN + '/account/');
  assert.equal(page.status, 200); assert.match(await page.text(), /Sign in/);
  assert.match(page.headers.get('content-security-policy') || '', /default-src 'none'/, 'pages carry the content security policy');

  const n = await call('POST', '/api/v1/auth/nonce', { body: { address: w.address } });
  const v = await call('POST', '/api/v1/auth/verify', { body: { message: n.json.message, signature: w.sign(n.json.message) } });
  assert.equal(v.status, 200, JSON.stringify(v.json));
  const cookie = v.headers.get('set-cookie').split(';')[0];
  assert.equal((await call('POST', '/api/v1/auth/verify', { body: { message: n.json.message, signature: w.sign(n.json.message) } })).json.error.code, 'bad_nonce');
  const mine = await call('GET', '/api/v1/me/digis', { cookie });
  assert.deepEqual(mine.json.digis.map((d) => [d.token_id, d.seed]), [['1', '4242']], JSON.stringify(mine.json) + log.slice(-1500));

  const start = await call('POST', '/api/v1/platform/pair/start', { body: { platform: 'claude-desktop', install_name: 'workerd test' } });
  assert.equal((await call('POST', '/api/v1/pair/approve', { cookie, body: { user_code: start.json.user_code } })).status, 200);
  const poll = await call('POST', '/api/v1/platform/pair/poll', { body: { device_code: start.json.device_code } });
  const pass = poll.json.pass;
  assert.equal((await call('GET', '/api/v1/platform/digis', { bearer: pass.access_token })).json.digis[0].stage, 'AI');
  const r = await call('POST', '/api/v1/platform/activity', { bearer: pass.access_token, body: { report_id: 'w1', token_id: '1', tokens: 5_000_000 } });
  assert.deepEqual([r.json.total, r.json.today.cap], [2_000_000, 2_000_000]);
  assert.equal((await call('POST', '/api/v1/platform/activity', { bearer: pass.access_token, body: { report_id: 'w2', token_id: '1', tokens: 1, text: 'hi' } })).json.error.code, 'unknown_field');
  const renewed = await call('POST', '/api/v1/platform/pass/refresh', { body: { refresh_token: pass.refresh_token } });
  assert.equal(renewed.status, 200);
  const list = await call('GET', '/api/v1/passes', { cookie });
  assert.equal((await call('POST', '/api/v1/passes/revoke', { cookie, body: { pass_id: list.json.passes[0].id } })).status, 200);
  assert.equal((await call('GET', '/api/v1/platform/digis', { bearer: renewed.json.pass.access_token })).json.error.code, 'pass_revoked');
  // the cron handler
  assert.equal((await fetch(ORIGIN + '/__scheduled?cron=*+*+*+*+*')).status, 200);
  console.log('workerd ok: pages, sign-in, replay refused, ownership from chain, pairing, cap, unknown field refused, renew, revoke, cron');
} finally { dev.kill('SIGTERM'); rpc.close(); }
process.exit(0);
