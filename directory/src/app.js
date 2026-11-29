// digi.directory service. One request handler, built from a database, a chain reader and a config.
// See ../API.md for the contract and ../THREAT-MODEL.md for what this must never do.
import { checkMessage, buildMessage } from './siwe.js';
import { personalHash, recoverAddress, checksumAddress, selector, ZERO_ADDRESS } from './eth.js';

export const STAGES = ['AI', 'AGI', 'ASI'];
export const PLATFORMS = ['claude-desktop', 'claude-code', 'opencode-desktop', 'opencode-terminal'];
const API = '/api/v1';
const COOKIE = '__Host-digi_session';
const CODE_ALPHABET = 'BCDFGHJKLMNPQRSTVWXZ'; // no vowels (no words), no digits (no 0/O, 1/I mixups)

export const DEFAULTS = {
  domain: 'digi.directory',
  origin: 'https://digi.directory',
  chainId: 11155111,
  deployBlock: 0,
  platforms: PLATFORMS,
  nonceTtl: 5 * 60, sessionTtl: 7 * 86400, pairTtl: 10 * 60, pollInterval: 5,
  accessTtl: 3600, refreshTtl: 30 * 86400,
  ownershipMaxAge: 60, logChunk: 2000, maxChunksPerSync: 10, reorgDepth: 12,
  maxPassesPerAccount: 20, maxReportTokens: 1e9,
  adminToken: '', ipHeader: 'cf-connecting-ip',
  mainnetSpawn: '', // spawning through this site is refused on Ethereum mainnet until this is 'audit-done'
  contract: '',
  // Card spawn through Stripe. Off unless a Stripe client is passed in and a price is set.
  cardUnitAmount: 0, cardCurrency: 'usd', cardMaxQuantity: 5,
};

class HttpError extends Error {
  constructor(status, code, message, extra) { super(message); this.status = status; this.code = code; this.extra = extra; }
}
const fail = (status, code, message, extra) => { throw new HttpError(status, code, message, extra); };

const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const randomToken = (prefix, n = 32) => prefix + b64url(crypto.getRandomValues(new Uint8Array(n)));
const randomHex = (n) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (x) => x.toString(16).padStart(2, '0')).join('');
async function sha256(text) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(d), (x) => x.toString(16).padStart(2, '0')).join('');
}
function userCode() {
  // rejection sampling keeps every letter equally likely
  let out = '';
  while (out.length < 8) {
    for (const b of crypto.getRandomValues(new Uint8Array(16))) {
      if (b < 240 && out.length < 8) out += CODE_ALPHABET[b % 20];
    }
  }
  return out.slice(0, 4) + '-' + out.slice(4);
}
const normalizeCode = (c) => {
  const s = String(c).toUpperCase().replace(/[^A-Z]/g, '');
  return s.length === 8 ? s.slice(0, 4) + '-' + s.slice(4) : null;
};

// Body validation. Unknown keys are refused, so a client cannot send anything the contract does not name
// (chat text, prompts, file names) and have the service accept it.
const is = {
  str: (max, re) => (v) => typeof v === 'string' && v.length > 0 && v.length <= max && (!re || re.test(v)),
  int: (min, max) => (v) => Number.isSafeInteger(v) && v >= min && v <= max,
  tokenId: (v) => typeof v === 'string' && /^(0|[1-9]\d{0,77})$/.test(v),
};
async function readBody(request, shape) {
  if (!/^application\/json\b/i.test(request.headers.get('content-type') || '')) fail(415, 'json_only', 'Send JSON.');
  const text = await request.text();
  if (text.length > 4096) fail(413, 'too_large', 'Body too large.');
  let body; try { body = JSON.parse(text); } catch { fail(400, 'bad_json', 'Body is not JSON.'); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) fail(400, 'bad_body', 'Body must be an object.');
  for (const k of Object.keys(body)) if (!(k in shape)) fail(400, 'unknown_field', `Unknown field "${k.slice(0, 40)}".`);
  for (const [k, ok] of Object.entries(shape)) if (!ok(body[k])) fail(400, 'bad_field', `Missing or invalid "${k}".`);
  return body;
}

// onError gets internal failures (chain unreachable, database errors) for the host's log. Never request bodies.
export function createApp({ db, chain, stripe = null, config: given = {}, now = () => Date.now(), onError = () => {} }) {
  const cfg = { ...DEFAULTS, ...given };
  const sec = () => Math.floor(now() / 1000);
  const mainnetBlocked = cfg.chainId === 1 && cfg.mainnetSpawn !== 'audit-done';

  async function limit(key, max, windowSec) {
    const start = Math.floor(sec() / windowSec) * windowSec;
    const row = await db.first(
      `INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, 1)
       ON CONFLICT(key) DO UPDATE SET count = CASE WHEN window_start = excluded.window_start THEN count + 1 ELSE 1 END,
         window_start = excluded.window_start RETURNING count`, key, start);
    if (row.count > max) fail(429, 'rate_limited', 'Too many requests. Try again shortly.', { retry_after: start + windowSec - sec() });
  }
  const ip = (request) => request.headers.get(cfg.ipHeader) || 'unknown';

  // ---------- ownership: the chain is the truth, the tokens table is a cache ----------
  async function syncChain() {
    const head = await chain.blockNumber();
    const cur = await db.first('SELECT next_block FROM chain_cursor WHERE id = 1');
    let from = cur ? cur.next_block : cfg.deployBlock;
    const touched = new Set();
    let chunks = 0;
    while (from <= head && chunks < cfg.maxChunksPerSync) {
      const to = Math.min(from + cfg.logChunk - 1, head);
      for (const log of await chain.transfers(from, to)) {
        await db.run(
          `INSERT INTO tokens (token_id, owner, updated_block) VALUES (?, ?, ?)
           ON CONFLICT(token_id) DO UPDATE SET owner = excluded.owner, updated_block = excluded.updated_block
           WHERE excluded.updated_block >= tokens.updated_block`, log.tokenId, log.to, log.block);
        touched.add(log.tokenId);
      }
      from = to + 1; chunks++;
    }
    const caughtUp = from > head;
    // once caught up, rescan the last few blocks every time so a reorg cannot leave a stale owner behind
    const next = caughtUp ? Math.max(cfg.deployBlock, head - cfg.reorgDepth + 1) : from;
    await db.run(
      `INSERT INTO chain_cursor (id, next_block) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET next_block = excluded.next_block`, next);
    await confirm([...touched]);
    return { head, caughtUp, touched: touched.size };
  }
  // Ask the contract directly and overwrite the cache with its answer.
  async function confirm(tokenIds) {
    if (!tokenIds.length) return;
    const info = await chain.digis(tokenIds);
    for (let i = 0; i < tokenIds.length; i++) {
      const d = info[i];
      if (d) await db.run('UPDATE tokens SET owner = ?, seed = ?, gen_version = ? WHERE token_id = ?', d.owner, d.seed, d.genVersion, tokenIds[i]);
      else await db.run('UPDATE tokens SET owner = ? WHERE token_id = ?', ZERO_ADDRESS, tokenIds[i]);
    }
  }
  const heldBy = (accountId) => db.all(
    `SELECT t.token_id, t.seed, t.gen_version FROM tokens t JOIN wallets w ON w.address = t.owner
     WHERE w.account_id = ? AND t.seed IS NOT NULL ORDER BY length(t.token_id), t.token_id`, accountId);

  // The digis an account holds right now. Rechecks on chain unless it did so within ownershipMaxAge.
  // If the chain cannot be reached the cached answer is returned with stale: true.
  async function ownedDigis(accountId, { force = false } = {}) {
    const acct = await db.first('SELECT checked_at FROM accounts WHERE id = ?', accountId);
    let stale = false;
    if (force || sec() - acct.checked_at >= cfg.ownershipMaxAge) {
      try {
        await syncChain();
        const mine = await db.all('SELECT t.token_id FROM tokens t JOIN wallets w ON w.address = t.owner WHERE w.account_id = ?', accountId);
        await confirm(mine.map((r) => r.token_id));
        await db.run('UPDATE accounts SET checked_at = ? WHERE id = ?', sec(), accountId);
      } catch (e) { stale = true; onError('ownership', e); }
    }
    return { digis: await heldBy(accountId), stale };
  }

  // ---------- growth ----------
  const settings = async () => db.first(
    'SELECT id, agi_threshold, asi_threshold, daily_cap, effective_at FROM growth_settings WHERE effective_at <= ? ORDER BY id DESC LIMIT 1', sec());
  const publicSettings = (s) => ({ version: s.id, agi_threshold: s.agi_threshold, asi_threshold: s.asi_threshold, daily_cap: s.daily_cap, stages: STAGES });
  const stageFor = (total, s) => (total >= s.asi_threshold ? 2 : total >= s.agi_threshold ? 1 : 0);
  const today = () => new Date(now()).toISOString().slice(0, 10);

  // Reads growth for one digi on one platform and raises the stored stage if the total has earned it. Never lowers it.
  async function growthOf(accountId, platform, tokenId, s) {
    const sum = await db.first('SELECT COALESCE(SUM(counted), 0) AS total FROM growth_daily WHERE account_id = ? AND platform = ? AND token_id = ?', accountId, platform, tokenId);
    const row = await db.first(
      `INSERT INTO growth (account_id, platform, token_id, stage, updated_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(account_id, platform, token_id) DO UPDATE SET stage = MAX(stage, excluded.stage), updated_at = excluded.updated_at
       RETURNING stage`, accountId, platform, tokenId, stageFor(sum.total, s), sec());
    return { total: sum.total, stage: STAGES[row.stage] };
  }

  // ---------- who is asking ----------
  async function session(request) {
    const m = /(?:^|;\s*)__Host-digi_session=([A-Za-z0-9_-]+)/.exec(request.headers.get('cookie') || '');
    if (!m) fail(401, 'not_signed_in', 'Sign in first.');
    const hash = await sha256(m[1]);
    const row = await db.first('SELECT account_id FROM sessions WHERE token_hash = ? AND expires_at > ?', hash, sec());
    if (!row) fail(401, 'not_signed_in', 'Sign in first.');
    return { accountId: row.account_id, hash };
  }
  // Browser requests that change something must come from the site's own pages.
  function sameOrigin(request) {
    if (request.headers.get('origin') !== cfg.origin) fail(403, 'wrong_origin', 'This request must come from digi.directory.');
  }
  async function pass(request) {
    const m = /^Bearer (dga_[A-Za-z0-9_-]+)$/.exec(request.headers.get('authorization') || '');
    if (!m) fail(401, 'no_pass', 'A platform pass is required.');
    const row = await db.first('SELECT id, account_id, platform, access_expires_at, revoked_at FROM passes WHERE access_hash = ?', await sha256(m[1]));
    if (!row) fail(401, 'bad_pass', 'Unknown pass.');
    if (row.revoked_at) fail(401, 'pass_revoked', 'This pass was revoked. Pair again.');
    if (row.access_expires_at <= sec()) fail(401, 'pass_expired', 'Pass expired. Renew it.');
    await db.run('UPDATE passes SET last_used_at = ? WHERE id = ?', sec(), row.id);
    return { passId: row.id, accountId: row.account_id, platform: row.platform };
  }
  async function issuePassTokens() {
    const access = randomToken('dga_'), refresh = randomToken('dgr_');
    return { access, refresh, accessHash: await sha256(access), refreshHash: await sha256(refresh) };
  }
  const passBody = (t) => ({ access_token: t.access, refresh_token: t.refresh, expires_in: cfg.accessTtl, refresh_expires_in: cfg.refreshTtl });

  // ---------- routes ----------
  const routes = {
    // --- sign-in: a signed message, never a transaction ---
    'POST /auth/nonce': async (request) => {
      await limit('nonce:' + ip(request), 20, 60);
      // with an address, the reply carries the exact message to sign, so the page needs no hashing code of its own
      const hasBody = request.headers.get('content-type');
      const { address } = hasBody ? await readBody(request, { address: is.str(42, /^0x[0-9a-fA-F]{40}$/) }) : {};
      const nonce = randomHex(16);
      await db.run('INSERT INTO nonces (nonce, expires_at) VALUES (?, ?)', nonce, sec() + cfg.nonceTtl);
      const out = { nonce, expires_in: cfg.nonceTtl, domain: cfg.domain, uri: cfg.origin + '/account/', chain_id: cfg.chainId };
      if (address) out.message = buildMessage({ domain: cfg.domain, address: checksumAddress(address), uri: out.uri, chainId: cfg.chainId, nonce,
        issuedAt: new Date(now()).toISOString(), expirationTime: new Date(now() + cfg.nonceTtl * 1000).toISOString() });
      return out;
    },
    'POST /auth/verify': async (request) => {
      sameOrigin(request);
      await limit('verify:' + ip(request), 20, 60);
      const { message, signature } = await readBody(request, { message: is.str(1000), signature: is.str(4200, /^0x[0-9a-fA-F]+$/) });
      const checked = checkMessage(message, { domain: cfg.domain, origin: cfg.origin, chainId: cfg.chainId, nowMs: now(), maxLifetimeMs: cfg.nonceTtl * 2000 });
      if (!checked.ok) fail(400, 'bad_message', 'Sign-in message refused: ' + checked.reason + '.', { reason: checked.reason });
      const { address, nonce } = checked.fields;
      const hash = personalHash(message);
      let valid = recoverAddress(hash, signature) === address;
      if (!valid) { // a smart contract wallet can vouch for the signature itself (ERC-1271), still without any transaction
        try { valid = await chain.isValidSignature(address, hash, signature); } catch { valid = false; }
      }
      if (!valid) fail(401, 'bad_signature', 'The signature does not match the address.');
      // spend the one-time code last and atomically, so a failed attempt cannot burn someone's code and a replay cannot pass
      const spent = await db.run('UPDATE nonces SET used_at = ? WHERE nonce = ? AND used_at IS NULL AND expires_at > ?', sec(), nonce, sec());
      if (spent.changes !== 1) fail(401, 'bad_nonce', 'This sign-in code was already used or has expired.');
      let wallet = await db.first('SELECT account_id FROM wallets WHERE address = ?', address);
      if (!wallet) {
        const id = 'acct_' + randomHex(12);
        await db.run('INSERT INTO accounts (id, created_at) VALUES (?, ?)', id, sec());
        const made = await db.run('INSERT OR IGNORE INTO wallets (address, account_id, created_at) VALUES (?, ?, ?)', address, id, sec());
        if (made.changes !== 1) await db.run('DELETE FROM accounts WHERE id = ?', id); // lost a race with a parallel first sign-in
        wallet = await db.first('SELECT account_id FROM wallets WHERE address = ?', address);
      }
      const token = randomToken('dgs_');
      await db.run('INSERT INTO sessions (token_hash, account_id, created_at, expires_at) VALUES (?, ?, ?, ?)', await sha256(token), wallet.account_id, sec(), sec() + cfg.sessionTtl);
      return {
        body: { account_id: wallet.account_id, address: checksumAddress(address) },
        headers: { 'set-cookie': `${COOKIE}=${token}; Path=/; Max-Age=${cfg.sessionTtl}; HttpOnly; Secure; SameSite=Lax` },
      };
    },
    'POST /auth/logout': async (request) => {
      sameOrigin(request);
      const s = await session(request);
      await db.run('DELETE FROM sessions WHERE token_hash = ?', s.hash);
      return { body: { ok: true }, headers: { 'set-cookie': `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax` } };
    },

    // --- the signed-in owner ---
    'GET /me': async (request) => {
      const s = await session(request);
      const wallets = await db.all('SELECT address FROM wallets WHERE account_id = ?', s.accountId);
      return { account_id: s.accountId, addresses: wallets.map((w) => checksumAddress(w.address)) };
    },
    'GET /me/digis': async (request) => {
      const s = await session(request);
      const { digis, stale } = await ownedDigis(s.accountId);
      const st = await settings();
      const out = [];
      for (const d of digis) {
        const growth = {};
        for (const p of cfg.platforms) growth[p] = await growthOf(s.accountId, p, d.token_id, st);
        out.push({ token_id: d.token_id, seed: d.seed, generator_version: d.gen_version, growth });
      }
      return { digis: out, stale, settings: publicSettings(st) };
    },
    'GET /pair/lookup': async (request, url) => {
      const s = await session(request);
      await limit('lookup:' + s.accountId, 10, 60);
      const code = normalizeCode(url.searchParams.get('code') || '');
      const row = code && await db.first("SELECT platform, install_name, expires_at FROM pairings WHERE user_code = ? AND status = 'pending' AND expires_at > ?", code, sec());
      if (!row) fail(404, 'no_such_code', 'That code is not waiting for approval. It may have expired.');
      return { user_code: code, platform: row.platform, install_name: row.install_name, expires_in: row.expires_at - sec() };
    },
    'POST /pair/approve': (request) => decide(request, 'approved'),
    'POST /pair/deny': (request) => decide(request, 'denied'),
    'GET /passes': async (request) => {
      const s = await session(request);
      const rows = await db.all('SELECT id, platform, install_name, created_at, last_used_at FROM passes WHERE account_id = ? AND revoked_at IS NULL AND refresh_expires_at > ? ORDER BY created_at DESC', s.accountId, sec());
      return { passes: rows };
    },
    'POST /passes/revoke': async (request) => {
      sameOrigin(request);
      const s = await session(request);
      const { pass_id } = await readBody(request, { pass_id: is.str(64, /^pass_[0-9a-f]+$/) });
      const done = await db.run('UPDATE passes SET revoked_at = ? WHERE id = ? AND account_id = ? AND revoked_at IS NULL', sec(), pass_id, s.accountId);
      if (done.changes !== 1) fail(404, 'no_such_pass', 'No such approved platform.');
      return { ok: true };
    },

    // --- platforms: pairing. These are the first requests a companion ever makes, and only after its owner chose to sign in ---
    'POST /platform/pair/start': async (request) => {
      await limit('pair:' + ip(request), 10, 60);
      const { platform, install_name } = await readBody(request, { platform: (v) => cfg.platforms.includes(v), install_name: is.str(40, /^[\x20-\x7e]+$/) });
      const device = randomToken('dgd_');
      for (let tries = 0; ; tries++) {
        const code = userCode();
        const made = await db.run('INSERT OR IGNORE INTO pairings (device_hash, user_code, platform, install_name, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)',
          await sha256(device), code, platform, install_name, sec(), sec() + cfg.pairTtl);
        if (made.changes === 1) return { device_code: device, user_code: code, verification_uri: cfg.origin + '/account/#pair', expires_in: cfg.pairTtl, interval: cfg.pollInterval };
        if (tries > 4) fail(503, 'try_again', 'Could not make a code. Try again.');
      }
    },
    'POST /platform/pair/poll': async (request) => {
      await limit('poll:' + ip(request), 60, 60);
      const { device_code } = await readBody(request, { device_code: is.str(80, /^dgd_[A-Za-z0-9_-]+$/) });
      const hash = await sha256(device_code);
      const row = await db.first('SELECT status, account_id, platform, install_name, expires_at, last_poll_at FROM pairings WHERE device_hash = ?', hash);
      if (!row) fail(404, 'no_such_pairing', 'Unknown pairing. Start again.');
      if (row.status === 'denied') fail(403, 'denied', 'The owner refused this pairing.');
      if (row.status === 'claimed') fail(410, 'already_claimed', 'This pairing was already used. Start again.');
      if (row.expires_at <= sec()) fail(410, 'expired', 'The code expired. Start again.');
      if (sec() - row.last_poll_at < Math.max(1, cfg.pollInterval - 2)) fail(429, 'slow_down', 'Polling too fast.', { interval: cfg.pollInterval });
      await db.run('UPDATE pairings SET last_poll_at = ? WHERE device_hash = ?', sec(), hash);
      if (row.status === 'pending') return { status: 'pending', interval: cfg.pollInterval };
      // approved: hand over the pass exactly once
      const claim = await db.run("UPDATE pairings SET status = 'claimed' WHERE device_hash = ? AND status = 'approved'", hash);
      if (claim.changes !== 1) fail(410, 'already_claimed', 'This pairing was already used. Start again.');
      const t = await issuePassTokens();
      const id = 'pass_' + randomHex(12);
      await db.run('INSERT INTO passes (id, account_id, platform, install_name, access_hash, access_expires_at, refresh_hash, refresh_expires_at, created_at, last_used_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        id, row.account_id, row.platform, row.install_name, t.accessHash, sec() + cfg.accessTtl, t.refreshHash, sec() + cfg.refreshTtl, sec(), sec());
      return { status: 'approved', pass: passBody(t) };
    },
    'POST /platform/pass/refresh': async (request) => {
      await limit('refresh:' + ip(request), 30, 60);
      const { refresh_token } = await readBody(request, { refresh_token: is.str(80, /^dgr_[A-Za-z0-9_-]+$/) });
      const hash = await sha256(refresh_token);
      const row = await db.first('SELECT id, revoked_at, refresh_expires_at FROM passes WHERE refresh_hash = ?', hash);
      if (!row) {
        // a renewal code that was already replaced is being used again: someone has a copy, so the pass is cut off
        const reused = await db.first('SELECT id FROM passes WHERE prev_refresh_hash = ?', hash);
        if (reused) await db.run('UPDATE passes SET revoked_at = COALESCE(revoked_at, ?) WHERE id = ?', sec(), reused.id);
        fail(401, 'bad_refresh', 'Unknown renewal code. Pair again.');
      }
      if (row.revoked_at) fail(401, 'pass_revoked', 'This pass was revoked. Pair again.');
      if (row.refresh_expires_at <= sec()) fail(401, 'pass_expired', 'This pass ran out. Pair again.');
      const t = await issuePassTokens();
      const swap = await db.run('UPDATE passes SET access_hash = ?, access_expires_at = ?, refresh_hash = ?, prev_refresh_hash = ?, refresh_expires_at = ?, last_used_at = ? WHERE id = ? AND refresh_hash = ? AND revoked_at IS NULL',
        t.accessHash, sec() + cfg.accessTtl, t.refreshHash, hash, sec() + cfg.refreshTtl, sec(), row.id, hash);
      if (swap.changes !== 1) fail(401, 'bad_refresh', 'Unknown renewal code. Pair again.');
      return { pass: passBody(t) };
    },
    'POST /platform/pass/revoke': async (request) => {
      const p = await pass(request);
      await db.run('UPDATE passes SET revoked_at = ? WHERE id = ?', sec(), p.passId);
      return { ok: true };
    },

    // --- platforms: the three things a pass can do ---
    'GET /platform/digis': async (request) => {
      const p = await pass(request);
      await limit('digis:' + p.passId, 30, 60);
      const { digis, stale } = await ownedDigis(p.accountId);
      const st = await settings();
      const out = [];
      for (const d of digis) out.push({ token_id: d.token_id, seed: d.seed, generator_version: d.gen_version, ...(await growthOf(p.accountId, p.platform, d.token_id, st)) });
      return { platform: p.platform, digis: out, stale, settings: publicSettings(st) };
    },
    'GET /platform/settings': async (request) => {
      await pass(request);
      return { settings: publicSettings(await settings()) };
    },
    'POST /platform/activity': async (request) => {
      const p = await pass(request);
      await limit('activity:' + p.passId, 60, 60);
      const { report_id, token_id, tokens } = await readBody(request, { report_id: is.str(64, /^[A-Za-z0-9_-]+$/), token_id: is.tokenId, tokens: is.int(0, cfg.maxReportTokens) });
      // only a digi this account holds right now can grow; a free digi has no token id and can never be reported
      const { digis } = await ownedDigis(p.accountId);
      if (!digis.some((d) => d.token_id === token_id)) fail(403, 'not_your_digi', 'This account does not hold that digi.');
      const st = await settings();
      const day = today();
      const fresh = await db.run('INSERT OR IGNORE INTO activity_reports (pass_id, report_id, created_at) VALUES (?, ?, ?)', p.passId, report_id, sec());
      if (fresh.changes === 1 && tokens > 0) {
        try {
          // the cap is applied here, by the server. MAX keeps a day's count from dropping if the cap is lowered later.
          await db.run(
            `INSERT INTO growth_daily (account_id, platform, token_id, day, counted) VALUES (?, ?, ?, ?, MIN(?, ?))
             ON CONFLICT(account_id, platform, token_id, day) DO UPDATE SET counted = MAX(counted, MIN(?, counted + ?))`,
            p.accountId, p.platform, token_id, day, st.daily_cap, tokens, st.daily_cap, tokens);
        } catch (e) {
          await db.run('DELETE FROM activity_reports WHERE pass_id = ? AND report_id = ?', p.passId, report_id);
          throw e;
        }
      }
      const g = await growthOf(p.accountId, p.platform, token_id, st);
      const d = await db.first('SELECT counted FROM growth_daily WHERE account_id = ? AND platform = ? AND token_id = ? AND day = ?', p.accountId, p.platform, token_id, day);
      return { token_id, stage: g.stage, total: g.total, today: { counted: d ? d.counted : 0, cap: st.daily_cap }, duplicate: fresh.changes !== 1, settings: publicSettings(st) };
    },

    // --- spawning. The wallet path is a transaction the buyer sends from the spawn page: this service only describes it.
    'GET /spawn/info': async (request) => {
      await limit('info:' + ip(request), 60, 60);
      let st; try { st = await chain.spawnState(); } catch (e) { onError('spawn', e); fail(503, 'chain_unreachable', 'I could not reach Ethereum just now.'); }
      // no spawn on mainnet before the independent audit: the site reports it closed there, whatever the contract says
      if (mainnetBlocked) st = { ...st, open: false };
      const cardOn = Boolean(stripe && cfg.cardUnitAmount > 0) && !mainnetBlocked;
      const cardMax = Math.min(cfg.cardMaxQuantity, st.maxPerTx, st.cardAllowance, Math.max(0, st.remaining));
      return {
        chain_id: cfg.chainId, contract: cfg.contract, open: st.open, price_wei: st.price.toString(), remaining: Math.max(0, st.remaining), max_per_tx: st.maxPerTx,
        call: { spawn: '0x' + selector('spawn(uint256)'), balance_of: '0x' + selector('balanceOf(address)') },
        card: { enabled: cardOn, available: cardOn && st.open && cardMax > 0, test_mode: Boolean(stripe && stripe.testMode), unit_amount: cfg.cardUnitAmount, currency: cfg.cardCurrency, max_quantity: Math.max(0, cardMax), hold_seconds: st.cardHold },
      };
    },
    // Card spawn: the signed-in owner is sent to Stripe's checkout page. The digi goes to the wallet they signed in with.
    'POST /checkout': async (request) => {
      sameOrigin(request);
      if (mainnetBlocked) fail(403, 'spawn_closed', 'Spawning is closed right now.');
      const s = await session(request);
      await limit('checkout:' + s.accountId, 5, 600);
      const { quantity } = await readBody(request, { quantity: is.int(1, 255) });
      if (!stripe || !(cfg.cardUnitAmount > 0)) fail(503, 'card_off', 'Card spawn is not available.');
      let st; try { st = await chain.spawnState(); } catch (e) { onError('spawn', e); fail(503, 'chain_unreachable', 'I could not reach Ethereum just now. Nothing was charged.'); }
      if (!st.open) fail(409, 'spawn_closed', 'Spawning is closed right now.');
      if (quantity > Math.min(cfg.cardMaxQuantity, st.maxPerTx)) fail(400, 'bad_field', 'That is more digis than one checkout allows.');
      if (quantity > st.remaining) fail(409, 'sold_out', 'Not enough digis left.');
      if (quantity > st.cardAllowance) fail(409, 'card_paused', 'Card spawn is paused for a moment. Try again later, or spawn with a wallet.');
      const wallet = await db.first('SELECT address FROM wallets WHERE account_id = ? ORDER BY created_at LIMIT 1', s.accountId);
      let made;
      try {
        made = await stripe.checkoutSession({ address: checksumAddress(wallet.address), quantity, unitAmount: cfg.cardUnitAmount, currency: cfg.cardCurrency,
          successUrl: cfg.origin + '/account/?paid=1', cancelUrl: cfg.origin + '/spawn/', expiresAt: sec() + 31 * 60 });
      } catch (e) { onError('stripe', e); fail(502, 'stripe_failed', 'The card checkout could not be started. Nothing was charged.'); }
      await db.run('INSERT INTO card_orders (stripe_session, account_id, address, quantity, unit_amount, currency, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        made.id, s.accountId, wallet.address, quantity, cfg.cardUnitAmount, cfg.cardCurrency, sec());
      return { url: made.url };
    },
    // Deletes the account and everything tied to it. The wallet and its digis are untouched: they were never here.
    'POST /me/delete': async (request) => {
      sameOrigin(request);
      const s = await session(request);
      const { confirm } = await readBody(request, { confirm: (v) => v === 'delete my account' });
      void confirm;
      for (const t of ['sessions', 'passes', 'growth', 'growth_daily', 'wallets']) await db.run(`DELETE FROM ${t} WHERE account_id = ?`, s.accountId);
      await db.run("DELETE FROM pairings WHERE account_id = ?", s.accountId);
      await db.run('UPDATE card_orders SET account_id = NULL WHERE account_id = ?', s.accountId);
      await db.run('DELETE FROM accounts WHERE id = ?', s.accountId);
      return { body: { ok: true }, headers: { 'set-cookie': `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax` } };
    },

    // --- growth settings: public to read, with their dated change log ---
    'GET /growth/settings': async () => {
      const log = await db.all('SELECT id AS version, agi_threshold, asi_threshold, daily_cap, effective_at, note FROM growth_settings ORDER BY id DESC LIMIT 50');
      return { settings: publicSettings(await settings()), log };
    },
    'POST /admin/growth-settings': async (request) => {
      await limit('admin:' + ip(request), 5, 60);
      const m = /^Bearer (.+)$/.exec(request.headers.get('authorization') || '');
      if (!cfg.adminToken || !m || (await sha256(m[1])) !== (await sha256(cfg.adminToken))) fail(404, 'not_found', 'Not found.');
      const b = await readBody(request, { agi_threshold: is.int(1, 1e15), asi_threshold: is.int(1, 1e15), daily_cap: is.int(1, 1e12), note: is.str(200) });
      if (b.agi_threshold >= b.asi_threshold) fail(400, 'bad_field', 'AGI must come before ASI.');
      await db.run('INSERT INTO growth_settings (agi_threshold, asi_threshold, daily_cap, effective_at, note) VALUES (?, ?, ?, ?, ?)', b.agi_threshold, b.asi_threshold, b.daily_cap, sec(), b.note);
      return { settings: publicSettings(await settings()) };
    },
  };

  async function decide(request, status) {
    sameOrigin(request);
    const s = await session(request);
    await limit('approve:' + s.accountId, 10, 60);
    const { user_code } = await readBody(request, { user_code: is.str(20) });
    const code = normalizeCode(user_code);
    if (!code) fail(404, 'no_such_code', 'That code is not waiting for approval. It may have expired.');
    if (status === 'approved') {
      const n = await db.first('SELECT COUNT(*) AS n FROM passes WHERE account_id = ? AND revoked_at IS NULL AND refresh_expires_at > ?', s.accountId, sec());
      if (n.n >= cfg.maxPassesPerAccount) fail(409, 'too_many_passes', 'Too many approved platforms. Remove one first.');
    }
    const done = await db.run("UPDATE pairings SET status = ?, account_id = ? WHERE user_code = ? AND status = 'pending' AND expires_at > ?", status, s.accountId, code, sec());
    if (done.changes !== 1) fail(404, 'no_such_code', 'That code is not waiting for approval. It may have expired.');
    return { ok: true, status };
  }

  const baseHeaders = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
  // Platform routes are called with a pass in a header, never a cookie, so any origin may call them. Nothing else gets CORS.
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-max-age': '86400' };

  async function handle(request) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith(API + '/')) return null; // not ours: let the host serve the static pages
    const path = url.pathname.slice(API.length);
    const extra = path.startsWith('/platform/') ? cors : {};
    if (request.method === 'OPTIONS' && path.startsWith('/platform/')) return new Response(null, { status: 204, headers: cors });
    const send = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { ...baseHeaders, ...extra, ...headers } });
    try {
      const route = routes[request.method + ' ' + path];
      if (!route) fail(404, 'not_found', 'Not found.');
      const out = await route(request, url);
      return out && out.body && out.headers ? send(200, out.body, out.headers) : send(200, out);
    } catch (e) {
      if (e instanceof HttpError) {
        const headers = e.extra && e.extra.retry_after ? { 'retry-after': String(e.extra.retry_after) } : {};
        return send(e.status, { error: { code: e.code, message: e.message, ...(e.extra || {}) } }, headers);
      }
      onError('request', e);
      return send(500, { error: { code: 'server_error', message: 'Something broke on our side.' } }); // never echo internals
    }
  }

  // Scheduled work: keep the ownership cache moving and drop rows that have run out.
  async function scheduled() {
    const t = sec();
    let chainResult = null;
    try { chainResult = await syncChain(); } catch (e) { onError('sync', e); /* the chain being down must not stop cleanup */ }
    await db.run('DELETE FROM nonces WHERE expires_at < ?', t - 3600);
    await db.run('DELETE FROM sessions WHERE expires_at < ?', t);
    await db.run('DELETE FROM pairings WHERE expires_at < ?', t - 3600);
    await db.run('DELETE FROM activity_reports WHERE created_at < ?', t - 2 * 86400);
    await db.run('DELETE FROM rate_limits WHERE window_start < ?', t - 3600);
    await db.run('DELETE FROM passes WHERE (revoked_at IS NOT NULL AND revoked_at < ?) OR refresh_expires_at < ?', t - 30 * 86400, t - 30 * 86400);
    return chainResult;
  }

  return { handle, scheduled, syncChain, config: cfg };
}
