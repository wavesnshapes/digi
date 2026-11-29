// Growth: cosmetic, per platform, tied to the account, never on chain. The server applies the cap and decides the stage.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rig, wallet } from './helpers.js';

const setup = async (config) => {
  const t = await rig(config); const a = wallet(1); t.node.spawn(1, a.address, 5);
  const s = await t.signIn(a);
  return { t, a, s, pass: await t.pair(s.cookie, 'opencode-desktop') };
};
const tune = (t, body) => t.call('POST', '/admin/growth-settings', { bearer: 'admin-secret', origin: null, body: { note: 'test', ...body } });

test('the daily cap is applied by the server, whatever the platform claims', async () => {
  const { t, pass } = await setup({ accessTtl: 3 * 86400 }); // long pass so the test can cross midnight without renewing
  const r = await t.report(pass, 1, 999_999_999);
  assert.deepEqual([r.json.total, r.json.today.counted, r.json.today.cap], [2_000_000, 2_000_000, 2_000_000]);
  assert.equal((await t.report(pass, 1, 500)).json.total, 2_000_000);
  t.tick(86400);
  assert.equal((await t.report(pass, 1, 500)).json.total, 2_000_500);
});

test('fake or malformed reports are refused', async () => {
  const { t, pass } = await setup();
  const post = (body) => t.call('POST', '/platform/activity', { bearer: pass.access_token, origin: null, body });
  for (const tokens of [-1, 1.5, '100', 1e10, null, NaN]) assert.equal((await post({ report_id: 'a', token_id: '1', tokens })).status, 400);
  assert.equal((await post({ report_id: 'a', token_id: 1, tokens: 5 })).status, 400);
  assert.equal((await post({ report_id: 'a b', token_id: '1', tokens: 5 })).status, 400);
  assert.equal((await post({ report_id: 'a', token_id: '999', tokens: 5 })).code, 'not_your_digi'); // a digi that does not exist
  assert.equal((await post({ token_id: '1', tokens: 5 })).status, 400);
  assert.equal((await t.call('POST', '/platform/activity', { origin: null, body: { report_id: 'a', token_id: '1', tokens: 5 } })).status, 401);
  assert.equal((await t.db.first('SELECT COUNT(*) AS n FROM growth_daily')).n, 0);
});

test('chat text cannot be sent: unknown fields are refused and nothing of them is stored', async () => {
  const { t, pass } = await setup();
  const secret = 'please fix my_secret_file.py';
  for (const extra of [{ text: secret }, { prompt: secret }, { file: secret }, { messages: [secret] }]) {
    const r = await t.call('POST', '/platform/activity', { bearer: pass.access_token, origin: null, body: { report_id: 'x1', token_id: '1', tokens: 5, ...extra } });
    assert.equal(r.code, 'unknown_field');
  }
  const tables = (await t.db.all("SELECT name FROM sqlite_master WHERE type = 'table'")).map((r) => r.name);
  for (const name of tables) assert.ok(!JSON.stringify(await t.db.all(`SELECT * FROM ${name}`)).includes('my_secret_file'), name);
});

test('the same report sent twice counts once', async () => {
  const { t, pass } = await setup();
  assert.equal((await t.report(pass, 1, 300, 'same')).json.total, 300);
  const again = await t.report(pass, 1, 300, 'same');
  assert.deepEqual([again.json.total, again.json.duplicate], [300, true]);
});

test('stages go AI, AGI, ASI at the thresholds', async () => {
  const { t, pass } = await setup({ accessTtl: 3 * 86400 });
  assert.equal((await tune(t, { agi_threshold: 1000, asi_threshold: 3000, daily_cap: 1500 })).status, 200);
  assert.equal((await t.report(pass, 1, 999)).json.stage, 'AI');
  assert.equal((await t.report(pass, 1, 1)).json.stage, 'AGI');
  assert.equal((await t.report(pass, 1, 5000)).json.stage, 'AGI'); // capped at 1500 today
  t.tick(86400);
  assert.equal((await t.report(pass, 1, 1500)).json.stage, 'ASI');
});

test('changing the numbers never takes a stage away, and never shrinks a day already counted', async () => {
  const { t, s, pass } = await setup();
  await tune(t, { agi_threshold: 100, asi_threshold: 200, daily_cap: 1000 });
  assert.equal((await t.report(pass, 1, 150)).json.stage, 'AGI');
  await tune(t, { agi_threshold: 1_000_000, asi_threshold: 2_000_000, daily_cap: 10 });
  const r = await t.report(pass, 1, 5);
  assert.deepEqual([r.json.stage, r.json.total, r.json.today.counted], ['AGI', 150, 150]);
  assert.equal((await t.call('GET', '/platform/digis', { bearer: pass.access_token, origin: null })).json.digis[0].stage, 'AGI');
  assert.equal((await t.call('GET', '/me/digis', { cookie: s.cookie })).json.digis[0].growth['opencode-desktop'].stage, 'AGI');
});

test('growth is per platform: two installs of one platform share it, another platform starts at zero', async () => {
  const { t, s, pass } = await setup();
  const second = await t.pair(s.cookie, 'opencode-desktop', 'other machine');
  const claude = await t.pair(s.cookie, 'claude-desktop');
  await t.report(pass, 1, 100);
  assert.equal((await t.report(second, 1, 50)).json.total, 150);
  assert.equal((await t.report(claude, 1, 7)).json.total, 7);
  const mine = (await t.call('GET', '/me/digis', { cookie: s.cookie })).json.digis[0].growth;
  assert.deepEqual([mine['opencode-desktop'].total, mine['claude-desktop'].total, mine['claude-code'].total], [150, 7, 0]);
});

test('growth settings: public, with a dated change log, changed only with the admin secret', async () => {
  const { t } = await setup();
  const body = { agi_threshold: 10, asi_threshold: 20, daily_cap: 5, note: 'tuning' };
  assert.equal((await t.call('POST', '/admin/growth-settings', { bearer: 'wrong', origin: null, body })).status, 404);
  assert.equal((await t.call('POST', '/admin/growth-settings', { origin: null, body })).status, 404);
  assert.equal((await tune(t, { agi_threshold: 20, asi_threshold: 10, daily_cap: 5 })).status, 400);
  assert.equal((await tune(t, body)).status, 200);
  const pub = await t.call('GET', '/growth/settings', { origin: null });
  assert.equal(pub.json.settings.agi_threshold, 10);
  assert.deepEqual(pub.json.log.map((l) => [l.version, l.note]), [[2, 'tuning'], [1, 'Placeholder numbers for the release candidate. Proposed, not decided.']]);
  assert.ok(pub.json.log[0].effective_at > 0);
  const off = await rig({ adminToken: '' });
  assert.equal((await off.call('POST', '/admin/growth-settings', { bearer: '', origin: null, body })).status, 404);
});

test('activity reports are rate limited per pass', async () => {
  const { t, pass } = await setup();
  let last;
  for (let i = 0; i < 61; i++) last = await t.report(pass, 1, 1);
  assert.equal(last.status, 429);
});

test('nothing about growth is written to the chain: the chain reader only reads', async () => {
  const { t, pass } = await setup();
  const seen = new Set(); const real = t.node.one.bind(t.node);
  t.node.one = (c) => { seen.add(c.method); return real(c); };
  t.tick(61); await t.report(pass, 1, 100);
  assert.ok(seen.size > 0);
  for (const m of seen) assert.ok(['eth_blockNumber', 'eth_getLogs', 'eth_call'].includes(m), m);
});
