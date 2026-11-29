// Sign-in: a signed message, never a transaction. One-time code, short expiry, names digi.directory.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { secp256k1 } from '@noble/curves/secp256k1';
import { rig, wallet, ORIGIN, hex, unhex } from './helpers.js';
import { checksumAddress, personalHash, recoverAddress, keccak } from '../src/eth.js';
import { STATEMENT } from '../src/siwe.js';

test('known Ethereum vectors', () => {
  assert.equal(hex(keccak('')), 'c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470');
  assert.equal(checksumAddress('0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed'), '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed');
  assert.equal(hex(personalHash('hello world')), 'd9eba16ed0ecae432b71fe008c98cc872bb4cc214d3220a36f365326cf807d68');
  // the well-known first local test key and its address
  const key = unhex('ac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80');
  const s = secp256k1.sign(personalHash('hi'), key);
  const sig = '0x' + hex(s.toCompactRawBytes()) + (27 + s.recovery).toString(16);
  assert.equal(recoverAddress(personalHash('hi'), sig), '0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266');
});

test('sign in with a signed message, then /me', async () => {
  const t = await rig(); const a = wallet(1);
  const s = await t.signIn(a);
  assert.match(s.setCookie, /^__Host-digi_session=dgs_[\w-]+; Path=\/; Max-Age=604800; HttpOnly; Secure; SameSite=Lax$/);
  const me = await t.call('GET', '/me', { cookie: s.cookie });
  assert.deepEqual(me.json, { account_id: s.account, addresses: [a.checksum] });
  // signing in again with the same wallet is the same account
  assert.equal((await t.signIn(a)).account, s.account);
  assert.notEqual((await t.signIn(wallet(2))).account, s.account);
});

test('the message says it is not a transaction and names the site', async () => {
  const t = await rig();
  const m = await t.message(wallet(1));
  assert.ok(m.startsWith('digi.directory wants you to sign in with your Ethereum account:'));
  assert.match(STATEMENT, /not a transaction/);
});

test('a replayed sign-in message is refused', async () => {
  const t = await rig(); const a = wallet(1);
  const message = await t.message(a); const signature = a.sign(message);
  assert.equal((await t.call('POST', '/auth/verify', { body: { message, signature } })).status, 200);
  const again = await t.call('POST', '/auth/verify', { body: { message, signature } });
  assert.equal(again.status, 401); assert.equal(again.code, 'bad_nonce');
});

test('a code the server never issued, or an expired one, is refused', async () => {
  const t = await rig(); const a = wallet(1);
  let message = await t.message(a, { nonce: 'abcdef0123456789abcdef0123456789' });
  assert.equal((await t.call('POST', '/auth/verify', { body: { message, signature: a.sign(message) } })).code, 'bad_nonce');
  const nonce = (await t.call('POST', '/auth/nonce')).json.nonce;
  t.tick(301);
  message = await t.message(a, { nonce });
  assert.equal((await t.call('POST', '/auth/verify', { body: { message, signature: a.sign(message) } })).code, 'bad_nonce');
});

test('an expired message is refused even with an unused code', async () => {
  const t = await rig({ nonceTtl: 3600 }); const a = wallet(1);
  const message = await t.message(a);
  t.tick(301);
  const r = await t.call('POST', '/auth/verify', { body: { message, signature: a.sign(message) } });
  assert.equal(r.json.error.reason, 'expired');
});

test('messages for another site, chain, address form or shape are refused', async () => {
  const t = await rig(); const a = wallet(1);
  const cases = {
    wrong_domain: { domain: 'evil.example' },
    wrong_uri: { uri: 'https://evil.example/account/' },
    wrong_chain: { chainId: 1 },
    bad_checksum: { address: a.address },
    lifetime_too_long: { expirationTime: new Date(t.clock.ms + 86400e3).toISOString() },
    not_yet_valid: { issuedAt: new Date(t.clock.ms + 3600e3).toISOString(), expirationTime: new Date(t.clock.ms + 3660e3).toISOString() },
  };
  for (const [reason, over] of Object.entries(cases)) {
    const message = await t.message(a, over);
    const r = await t.call('POST', '/auth/verify', { body: { message, signature: a.sign(message) } });
    assert.equal(r.status, 400, reason); assert.equal(r.json.error.reason, reason);
  }
  for (const mutate of [(m) => m + '\nResources:\n- https://evil.example', (m) => m.replace(STATEMENT, 'Approve all my tokens'), (m) => m.replace('Version: 1', 'Version: 2')]) {
    const message = mutate(await t.message(a));
    const r = await t.call('POST', '/auth/verify', { body: { message, signature: a.sign(message) } });
    assert.equal(r.status, 400);
  }
});

test('a signature from a different wallet is refused, and does not burn the code', async () => {
  const t = await rig(); const a = wallet(1), b = wallet(2);
  const message = await t.message(a);
  const bad = await t.call('POST', '/auth/verify', { body: { message, signature: b.sign(message) } });
  assert.equal(bad.status, 401); assert.equal(bad.code, 'bad_signature');
  assert.equal((await t.call('POST', '/auth/verify', { body: { message, signature: a.sign(message) } })).status, 200);
});

test('the malleable twin of a signature is refused', async () => {
  const t = await rig(); const a = wallet(1);
  const message = await t.message(a);
  const sig = unhex(a.sign(message));
  const n = secp256k1.CURVE.n;
  const s = n - BigInt('0x' + hex(sig.slice(32, 64)));
  const twin = '0x' + hex(sig.slice(0, 32)) + s.toString(16).padStart(64, '0') + (sig[64] === 27 ? '1c' : '1b');
  assert.equal((await t.call('POST', '/auth/verify', { body: { message, signature: twin } })).code, 'bad_signature');
});

test('sign-in must come from the digi.directory page', async () => {
  const t = await rig(); const a = wallet(1);
  const message = await t.message(a);
  for (const origin of ['https://evil.example', null]) {
    const r = await t.call('POST', '/auth/verify', { origin, body: { message, signature: a.sign(message) } });
    assert.equal(r.status, 403);
  }
});

test('a smart contract wallet can sign in through ERC-1271, with no transaction', async () => {
  const t = await rig();
  const addr = '0x' + 'c0'.repeat(20);
  t.node.contractWallets.set(addr, 'ab'.repeat(70));
  const message = await t.message({ checksum: checksumAddress(addr) });
  assert.equal((await t.call('POST', '/auth/verify', { body: { message, signature: '0x' + 'cd'.repeat(70) } })).code, 'bad_signature');
  assert.equal((await t.call('POST', '/auth/verify', { body: { message, signature: '0x' + 'ab'.repeat(70) } })).status, 200);
});

test('sessions: stored hashed, end on logout, end after a week', async () => {
  const t = await rig(); const a = wallet(1);
  const s = await t.signIn(a);
  const raw = s.cookie.split('=')[1];
  const rows = await t.db.all('SELECT * FROM sessions');
  assert.ok(!JSON.stringify(rows).includes(raw));
  assert.equal((await t.call('POST', '/auth/logout', { cookie: s.cookie, origin: 'https://evil.example' })).status, 403);
  assert.equal((await t.call('POST', '/auth/logout', { cookie: s.cookie })).status, 200);
  assert.equal((await t.call('GET', '/me', { cookie: s.cookie })).status, 401);
  const s2 = await t.signIn(a);
  t.tick(7 * 86400 + 1);
  assert.equal((await t.call('GET', '/me', { cookie: s2.cookie })).status, 401);
  assert.equal((await t.call('GET', '/me', { cookie: '__Host-digi_session=dgs_guess' })).status, 401);
  assert.equal((await t.call('GET', '/me')).status, 401);
});

test('sign-in codes are rate limited per address', async () => {
  const t = await rig();
  let last;
  for (let i = 0; i < 21; i++) last = await t.call('POST', '/auth/nonce', { ip: '9.9.9.9' });
  assert.equal(last.status, 429); assert.ok(Number(last.headers.get('retry-after')) > 0);
  t.tick(61);
  assert.equal((await t.call('POST', '/auth/nonce', { ip: '9.9.9.9' })).status, 200);
});

test('the service has no code that sends a transaction, signs, or handles a private key', () => {
  const files = [...readdirSync(new URL('../src/', import.meta.url)).map((f) => '../src/' + f), '../web/account/index.html', '../web/account/account.js'];
  for (const f of files) {
    const text = readFileSync(new URL(f, import.meta.url), 'utf8');
    for (const banned of ['eth_sendTransaction', 'eth_sendRawTransaction', 'eth_signTransaction', 'eth_signTypedData', 'wallet_sendCalls', 'getPublicKey', 'secp256k1.sign', 'privateKey', 'mnemonic'])
      assert.ok(!text.includes(banned), `${f} contains ${banned}`);
  }
});

test('errors never leak internals, unknown routes are 404', async () => {
  const t = await rig();
  assert.equal((await t.call('GET', '/nope')).status, 404);
  assert.equal((await t.call('POST', '/auth/verify', { body: '{not json' })).status, 400);
  assert.equal((await t.call('POST', '/auth/verify', { body: { message: 'x', signature: '0x00', extra: 1 } })).code, 'unknown_field');
  assert.equal(await t.app.handle(new Request(ORIGIN + '/account/')), null);
});

test('the server can write the message for the page, and accepts it back signed', async () => {
  const t = await rig(); const a = wallet(1);
  const n = await t.call('POST', '/auth/nonce', { body: { address: a.address } }); // lowercase in, checksummed out
  assert.ok(n.json.message.includes(a.checksum));
  assert.equal((await t.call('POST', '/auth/verify', { body: { message: n.json.message, signature: a.sign(n.json.message) } })).status, 200);
  assert.equal((await t.call('POST', '/auth/nonce', { body: { address: 'nope' } })).status, 400);
});

test('deleting an account removes everything tied to it and kills its passes', async () => {
  const t = await rig(); const a = wallet(1); t.node.spawn(1, a.address, 5);
  const s = await t.signIn(a); const pass = await t.pair(s.cookie);
  await t.report(pass, 1, 500);
  assert.equal((await t.call('POST', '/me/delete', { cookie: s.cookie, body: { confirm: 'yes' } })).status, 400);
  assert.equal((await t.call('POST', '/me/delete', { cookie: s.cookie, origin: 'https://evil.example', body: { confirm: 'delete my account' } })).status, 403);
  assert.equal((await t.call('POST', '/me/delete', { cookie: s.cookie, body: { confirm: 'delete my account' } })).status, 200);
  assert.equal((await t.call('GET', '/me', { cookie: s.cookie })).status, 401);
  assert.equal((await t.call('GET', '/platform/digis', { bearer: pass.access_token, origin: null })).status, 401);
  for (const table of ['accounts', 'wallets', 'sessions', 'passes', 'growth', 'growth_daily'])
    assert.equal((await t.db.first(`SELECT COUNT(*) AS n FROM ${table}`)).n, 0, table);
  // the wallet can come back as a brand new account, with no growth
  const again = await t.signIn(a);
  assert.notEqual(again.account, s.account);
  const fresh = await t.pair(again.cookie);
  assert.equal((await t.call('GET', '/platform/digis', { bearer: fresh.access_token, origin: null })).json.digis[0].total, 0);
});

test('the account service cannot reach a key: it imports nothing from signers/', () => {
  for (const f of readdirSync(new URL('../src/', import.meta.url))) {
    const text = readFileSync(new URL('../src/' + f, import.meta.url), 'utf8');
    assert.ok(!/signers\//.test(text), f + ' imports from signers/');
  }
  // and the sign-in pages never ask a wallet for a transaction; only the spawn page does, for spawn itself
  const spawn = readFileSync(new URL('../web/spawn/spawn.js', import.meta.url), 'utf8');
  assert.equal(spawn.split('eth_sendTransaction').length - 1, 1);
});
