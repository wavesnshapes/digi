// Pairing by short code, and passes: short-lived, renewable, revocable, and limited to three things.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rig, wallet } from './helpers.js';

const start = (t, body = { platform: 'opencode-terminal', install_name: 'work laptop' }) => t.call('POST', '/platform/pair/start', { body, origin: null });
const poll = (t, device_code) => t.call('POST', '/platform/pair/poll', { body: { device_code }, origin: null });

test('pairing: pending, approved, pass handed over exactly once', async () => {
  const t = await rig(); const s = await t.signIn(wallet(1));
  const p = (await start(t)).json;
  assert.match(p.user_code, /^[BCDFGHJKLMNPQRSTVWXZ]{4}-[BCDFGHJKLMNPQRSTVWXZ]{4}$/);
  assert.equal(p.verification_uri, 'https://digi.directory/account/#pair');
  assert.equal((await poll(t, p.device_code)).json.status, 'pending');
  const look = await t.call('GET', '/pair/lookup?code=' + p.user_code.toLowerCase().replace('-', ''), { cookie: s.cookie });
  assert.deepEqual([look.json.platform, look.json.install_name], ['opencode-terminal', 'work laptop']);
  assert.equal((await t.call('POST', '/pair/approve', { cookie: s.cookie, body: { user_code: p.user_code } })).status, 200);
  t.tick(5);
  const got = await poll(t, p.device_code);
  assert.equal(got.json.status, 'approved');
  assert.match(got.json.pass.access_token, /^dga_/); assert.equal(got.json.pass.expires_in, 3600);
  t.tick(5);
  assert.equal((await poll(t, p.device_code)).code, 'already_claimed');
  // the code cannot be approved a second time either
  assert.equal((await t.call('POST', '/pair/approve', { cookie: s.cookie, body: { user_code: p.user_code } })).status, 404);
});

test('an expired code cannot be approved or collected', async () => {
  const t = await rig(); const s = await t.signIn(wallet(1));
  const p = (await start(t)).json;
  t.tick(601);
  assert.equal((await t.call('POST', '/pair/approve', { cookie: s.cookie, body: { user_code: p.user_code } })).status, 404);
  assert.equal((await poll(t, p.device_code)).code, 'expired');
  // approved in time but collected too late is also dead
  const q = (await start(t)).json;
  await t.call('POST', '/pair/approve', { cookie: s.cookie, body: { user_code: q.user_code } });
  t.tick(601);
  assert.equal((await poll(t, q.device_code)).code, 'expired');
});

test('approving needs a signed-in owner on the digi.directory page', async () => {
  const t = await rig(); const s = await t.signIn(wallet(1));
  const p = (await start(t)).json;
  assert.equal((await t.call('POST', '/pair/approve', { body: { user_code: p.user_code } })).status, 401);
  assert.equal((await t.call('POST', '/pair/approve', { cookie: s.cookie, origin: 'https://evil.example', body: { user_code: p.user_code } })).status, 403);
  assert.equal((await poll(t, p.device_code)).json.status, 'pending');
});

test('a refused pairing gets no pass', async () => {
  const t = await rig(); const s = await t.signIn(wallet(1));
  const p = (await start(t)).json;
  assert.equal((await t.call('POST', '/pair/deny', { cookie: s.cookie, body: { user_code: p.user_code } })).status, 200);
  assert.equal((await poll(t, p.device_code)).code, 'denied');
});

test('pairing input is checked: platform list, name, polling speed, guessing', async () => {
  const t = await rig(); const s = await t.signIn(wallet(1));
  assert.equal((await start(t, { platform: 'metamask', install_name: 'x' })).status, 400);
  assert.equal((await start(t, { platform: 'claude-code', install_name: 'x'.repeat(41) })).status, 400);
  assert.equal((await start(t, { platform: 'claude-code', install_name: 'x', wallet: '0x00' })).code, 'unknown_field');
  const p = (await start(t)).json;
  await poll(t, p.device_code);
  assert.equal((await poll(t, p.device_code)).code, 'slow_down');
  assert.equal((await poll(t, 'dgd_' + 'A'.repeat(43))).status, 404);
  let last;
  for (let i = 0; i < 11; i++) last = await t.call('POST', '/pair/approve', { cookie: s.cookie, body: { user_code: 'BBBB-BBBB' } });
  assert.equal(last.status, 429);
});

test('a pass can list digis, read settings and report activity, and nothing else', async () => {
  const t = await rig(); const a = wallet(1);
  t.node.spawn(7, a.address, 99);
  const s = await t.signIn(a);
  const pass = await t.pair(s.cookie);
  const b = { bearer: pass.access_token, origin: null };
  const digis = await t.call('GET', '/platform/digis', b);
  assert.equal(digis.status, 200);
  assert.deepEqual(digis.json.digis, [{ token_id: '7', seed: '99', generator_version: 1, total: 0, stage: 'AI' }]);
  assert.equal((await t.call('GET', '/platform/settings', b)).status, 200);
  assert.equal((await t.report(pass, 7, 10)).status, 200);
  // everything behind the owner's session is closed to a pass
  for (const [m, p, body] of [['GET', '/me'], ['GET', '/me/digis'], ['GET', '/passes'], ['POST', '/pair/approve', { user_code: 'BBBB-BBBB' }], ['POST', '/passes/revoke', { pass_id: 'pass_00' }], ['POST', '/auth/logout']]) {
    assert.equal((await t.call(m, p, { bearer: pass.access_token, body })).status, 401, p);
    assert.equal((await t.call(m, p, { cookie: '__Host-digi_session=' + pass.access_token, body })).status, 401, p);
  }
  // and a pass never sees the wallet
  const seen = JSON.stringify([digis.json, pass, (await t.call('GET', '/platform/settings', b)).json]).toLowerCase();
  assert.ok(!seen.includes(a.address.slice(2)));
  // platform routes need the pass
  for (const p of ['/platform/digis', '/platform/settings']) assert.equal((await t.call('GET', p, { origin: null })).status, 401);
  assert.equal((await t.call('GET', '/platform/digis', { bearer: 'dga_guess', origin: null })).status, 401);
});

test('a pass is short-lived and renewable; a renewal code works once', async () => {
  const t = await rig(); const a = wallet(1); t.node.spawn(1, a.address, 5);
  const s = await t.signIn(a);
  const pass = await t.pair(s.cookie);
  t.tick(3601);
  assert.equal((await t.call('GET', '/platform/digis', { bearer: pass.access_token, origin: null })).code, 'pass_expired');
  const renewed = await t.call('POST', '/platform/pass/refresh', { body: { refresh_token: pass.refresh_token }, origin: null });
  assert.equal(renewed.status, 200);
  assert.equal((await t.call('GET', '/platform/digis', { bearer: renewed.json.pass.access_token, origin: null })).status, 200);
  // the old renewal code turning up again means a copy exists: the whole pass is cut off
  assert.equal((await t.call('POST', '/platform/pass/refresh', { body: { refresh_token: pass.refresh_token }, origin: null })).status, 401);
  assert.equal((await t.call('GET', '/platform/digis', { bearer: renewed.json.pass.access_token, origin: null })).code, 'pass_revoked');
  assert.equal((await t.call('POST', '/platform/pass/refresh', { body: { refresh_token: renewed.json.pass.refresh_token }, origin: null })).code, 'pass_revoked');
});

test('a pass that is not renewed for 30 days is gone', async () => {
  const t = await rig(); const s = await t.signIn(wallet(1));
  const pass = await t.pair(s.cookie);
  t.tick(30 * 86400 + 1);
  assert.equal((await t.call('POST', '/platform/pass/refresh', { body: { refresh_token: pass.refresh_token }, origin: null })).code, 'pass_expired');
});

test('approved platforms: listed, revocable by their owner only, dead at once', async () => {
  const t = await rig(); const a = wallet(1); t.node.spawn(1, a.address, 5);
  const s = await t.signIn(a); const other = await t.signIn(wallet(2));
  const pass = await t.pair(s.cookie, 'claude-desktop', 'home mac');
  const list = (await t.call('GET', '/passes', { cookie: s.cookie })).json.passes;
  assert.equal(list.length, 1); assert.deepEqual([list[0].platform, list[0].install_name], ['claude-desktop', 'home mac']);
  assert.equal((await t.call('GET', '/passes', { cookie: other.cookie })).json.passes.length, 0);
  assert.equal((await t.call('POST', '/passes/revoke', { cookie: other.cookie, body: { pass_id: list[0].id } })).status, 404);
  assert.equal((await t.call('POST', '/passes/revoke', { cookie: s.cookie, origin: 'https://evil.example', body: { pass_id: list[0].id } })).status, 403);
  assert.equal((await t.call('POST', '/passes/revoke', { cookie: s.cookie, body: { pass_id: list[0].id } })).status, 200);
  assert.equal((await t.call('GET', '/platform/digis', { bearer: pass.access_token, origin: null })).code, 'pass_revoked');
  assert.equal((await t.report(pass, 1, 10)).code, 'pass_revoked');
  assert.equal((await t.call('POST', '/platform/pass/refresh', { body: { refresh_token: pass.refresh_token }, origin: null })).code, 'pass_revoked');
  assert.equal((await t.call('GET', '/passes', { cookie: s.cookie })).json.passes.length, 0);
});

test('a platform can sign itself out', async () => {
  const t = await rig(); const s = await t.signIn(wallet(1));
  const pass = await t.pair(s.cookie);
  assert.equal((await t.call('POST', '/platform/pass/revoke', { bearer: pass.access_token, origin: null })).status, 200);
  assert.equal((await t.call('GET', '/platform/settings', { bearer: pass.access_token, origin: null })).status, 401);
});

test('pass and pairing secrets are stored hashed', async () => {
  const t = await rig(); const s = await t.signIn(wallet(1));
  const pass = await t.pair(s.cookie);
  const dump = JSON.stringify([await t.db.all('SELECT * FROM passes'), await t.db.all('SELECT * FROM pairings')]);
  for (const secret of [pass.access_token, pass.refresh_token, pass.start.device_code]) assert.ok(!dump.includes(secret));
});

test('other sites can call platform routes with a pass, but never the owner routes', async () => {
  const t = await rig();
  const pre = await t.app.handle(new Request('https://digi.directory/api/v1/platform/digis', { method: 'OPTIONS' }));
  assert.equal(pre.status, 204); assert.equal(pre.headers.get('access-control-allow-origin'), '*');
  assert.equal((await t.call('GET', '/platform/digis', { origin: null })).headers.get('access-control-allow-origin'), '*');
  for (const p of ['/me', '/passes', '/auth/nonce']) {
    const r = await t.call(p === '/auth/nonce' ? 'POST' : 'GET', p);
    assert.equal(r.headers.get('access-control-allow-origin'), null);
    assert.equal(r.headers.get('access-control-allow-credentials'), null);
  }
});

test('an account cannot pile up passes without limit', async () => {
  const t = await rig({ maxPassesPerAccount: 2 }); const s = await t.signIn(wallet(1));
  await t.pair(s.cookie); await t.pair(s.cookie);
  await assert.rejects(t.pair(s.cookie), /too_many_passes/);
});
