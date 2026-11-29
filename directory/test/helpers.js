// Test rig: the real app, a real SQLite database from schema.sql, and a stand-in chain that speaks JSON-RPC,
// so the RpcChain encoding and decoding is exercised too.
import { secp256k1 } from '@noble/curves/secp256k1';
import { createApp } from '../src/app.js';
import { sqliteDatabase } from '../src/db-sqlite.js';
import { RpcChain, CONTRACT } from '../src/chain.js';
import { buildMessage } from '../src/siwe.js';
import { keccak, hex, unhex, checksumAddress, personalHash, selector, topic, word } from '../src/eth.js';

export const ORIGIN = 'https://digi.directory';
export const CONTRACT_ADDRESS = '0x' + 'd1'.repeat(20);

export function wallet(n) {
  const key = keccak('test wallet ' + n);
  const pub = secp256k1.getPublicKey(key, false);
  const address = '0x' + hex(keccak(pub.slice(1)).slice(12));
  return {
    address, checksum: checksumAddress(address),
    sign(message) {
      const s = secp256k1.sign(personalHash(message), key);
      return '0x' + hex(s.toCompactRawBytes()) + (27 + s.recovery).toString(16);
    },
  };
}

// A pretend Ethereum node holding the digi contract's state.
export class FakeNode {
  constructor() { this.block = 100; this.owners = new Map(); this.seeds = new Map(); this.logs = []; this.down = false; this.genVersion = 1; this.contractWallets = new Map(); this.calls = 0; }
  spawn(id, to, seed) { this.seeds.set(String(id), seed); this.move(id, to); }
  move(id, to) { this.block++; this.owners.set(String(id), to.toLowerCase()); this.logs.push({ block: this.block, index: 0, to: to.toLowerCase(), id: String(id) }); }
  one({ method, params }) {
    this.calls++;
    if (method === 'eth_blockNumber') return { result: '0x' + this.block.toString(16) };
    if (method === 'eth_getLogs') {
      const [f] = params; const from = Number(f.fromBlock), to = Number(f.toBlock);
      if (f.address !== CONTRACT_ADDRESS || f.topics[0] !== topic(CONTRACT.transfer)) return { result: [] };
      return { result: this.logs.filter((l) => l.block >= from && l.block <= to).map((l) => ({
        blockNumber: '0x' + l.block.toString(16), logIndex: '0x' + l.index.toString(16), removed: false,
        topics: [topic(CONTRACT.transfer), '0x' + word(0), '0x' + '0'.repeat(24) + l.to.slice(2), '0x' + word(l.id)] })) };
    }
    if (method === 'eth_call') {
      const { to, data } = params[0];
      if (to === CONTRACT_ADDRESS && data.startsWith('0x' + selector(CONTRACT.digi))) {
        const id = BigInt('0x' + data.slice(10)).toString();
        if (!this.owners.has(id)) return { error: { code: 3, message: 'execution reverted' } };
        return { result: '0x' + '0'.repeat(24) + this.owners.get(id).slice(2) + word(this.seeds.get(id)) + word(this.genVersion) + word(0) };
      }
      if (this.contractWallets.has(to)) { // an ERC-1271 wallet that accepts exactly one signature
        const sigLen = Number(BigInt('0x' + data.slice(10 + 128, 10 + 192)));
        const sig = data.slice(10 + 192, 10 + 192 + sigLen * 2);
        return { result: '0x' + (sig === this.contractWallets.get(to) ? '1626ba7e' : 'ffffffff') + '0'.repeat(56) };
      }
      return { error: { code: 3, message: 'execution reverted' } };
    }
    return { error: { code: -32601, message: 'no such method' } };
  }
  fetch = async (_url, init) => {
    if (this.down) throw new Error('node unreachable');
    const calls = JSON.parse(init.body);
    return new Response(JSON.stringify(calls.map((c) => ({ jsonrpc: '2.0', id: c.id, ...this.one(c) }))), { status: 200 });
  };
}

export async function rig(config = {}) {
  const db = await sqliteDatabase();
  const node = new FakeNode();
  const chain = new RpcChain({ rpcUrl: 'http://node.test', contract: CONTRACT_ADDRESS, fetchFn: node.fetch });
  const clock = { ms: Date.parse('2026-12-01T10:00:00Z') };
  const app = createApp({ db, chain, config: { deployBlock: 100, adminToken: 'admin-secret', ...config }, now: () => clock.ms });
  let ipN = 0;
  const t = {
    db, node, chain, app, clock,
    tick(seconds) { clock.ms += seconds * 1000; },
    // every call gets its own IP unless told otherwise, so rate limits only bite in the tests about them
    async call(method, path, { body, cookie, bearer, origin = ORIGIN, ip, headers = {} } = {}) {
      const h = { 'cf-connecting-ip': ip || '10.0.' + ((++ipN >> 8) & 255) + '.' + (ipN & 255), ...headers };
      if (origin) h.origin = origin;
      if (cookie) h.cookie = cookie;
      if (bearer) h.authorization = 'Bearer ' + bearer;
      if (body !== undefined) h['content-type'] = 'application/json';
      const res = await app.handle(new Request(ORIGIN + '/api/v1' + path, { method, headers: h, body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)) }));
      const json = res.status === 204 ? null : await res.json();
      return { status: res.status, json, headers: res.headers, code: json && json.error && json.error.code };
    },
    async message(w, over = {}) {
      const n = over.nonce || (await t.call('POST', '/auth/nonce')).json.nonce;
      return buildMessage({ domain: 'digi.directory', address: w.checksum, uri: ORIGIN + '/account/', chainId: 11155111, nonce: n,
        issuedAt: new Date(clock.ms).toISOString(), expirationTime: new Date(clock.ms + 5 * 60e3).toISOString(), ...over });
    },
    async signIn(w) {
      const message = await t.message(w);
      const r = await t.call('POST', '/auth/verify', { body: { message, signature: w.sign(message) } });
      if (r.status !== 200) throw new Error('sign-in failed: ' + JSON.stringify(r.json));
      return { cookie: r.headers.get('set-cookie').split(';')[0], account: r.json.account_id, setCookie: r.headers.get('set-cookie') };
    },
    async pair(cookie, platform = 'opencode-desktop', install = 'my laptop') {
      const start = (await t.call('POST', '/platform/pair/start', { body: { platform, install_name: install }, origin: null })).json;
      const ok = await t.call('POST', '/pair/approve', { cookie, body: { user_code: start.user_code } });
      if (ok.status !== 200) throw new Error('approve failed: ' + JSON.stringify(ok.json));
      const poll = await t.call('POST', '/platform/pair/poll', { body: { device_code: start.device_code }, origin: null });
      return { ...poll.json.pass, start };
    },
    report(pass, token_id, tokens, report_id = 'r' + Math.random().toString(36).slice(2)) {
      return t.call('POST', '/platform/activity', { bearer: pass.access_token, body: { report_id, token_id: String(token_id), tokens }, origin: null });
    },
  };
  return t;
}
export { unhex, hex };

// A wallet from a given private key (hex, no 0x), for tests that need a funded account on a real local chain.
export function walletFromKey(keyHex) {
  const key = unhex(keyHex);
  const address = '0x' + hex(keccak(secp256k1.getPublicKey(key, false).slice(1)).slice(12));
  return { address, checksum: checksumAddress(address), sign(message) { const s = secp256k1.sign(personalHash(message), key); return '0x' + hex(s.toCompactRawBytes()) + (27 + s.recovery).toString(16); } };
}
