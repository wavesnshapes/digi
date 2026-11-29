// Sign-in with a signed message, in the "Sign-In with Ethereum" (EIP-4361) format.
// The service accepts exactly one message shape, the one buildMessage() makes. Anything else is refused.
import { checksumAddress } from './eth.js';

export const STATEMENT = 'Sign in to digi.directory. This is only a signature. It is not a transaction and costs nothing.';

export function buildMessage({ domain, address, uri, chainId, nonce, issuedAt, expirationTime }) {
  return `${domain} wants you to sign in with your Ethereum account:\n${address}\n\n${STATEMENT}\n\n` +
    `URI: ${uri}\nVersion: 1\nChain ID: ${chainId}\nNonce: ${nonce}\nIssued At: ${issuedAt}\nExpiration Time: ${expirationTime}`;
}

const ISO = '\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(?:\\.\\d{1,3})?Z';
const RE = new RegExp(
  '^([^\\s]+) wants you to sign in with your Ethereum account:\\n(0x[0-9a-fA-F]{40})\\n\\n([^\\n]+)\\n\\n' +
  'URI: ([^\\n]+)\\nVersion: 1\\nChain ID: (\\d{1,12})\\nNonce: ([A-Za-z0-9]{8,64})\\n' +
  `Issued At: (${ISO})\\nExpiration Time: (${ISO})$`);

// Parses and checks every field that does not need the database or the signature.
// Returns { ok:true, fields } or { ok:false, reason }.
export function checkMessage(message, { domain, origin, chainId, nowMs, maxLifetimeMs = 10 * 60e3, skewMs = 60e3 }) {
  if (typeof message !== 'string' || message.length > 1000) return { ok: false, reason: 'malformed' };
  const m = RE.exec(message);
  if (!m) return { ok: false, reason: 'malformed' };
  const [, d, address, statement, uri, chain, nonce, issuedAt, expirationTime] = m;
  if (d !== domain) return { ok: false, reason: 'wrong_domain' };
  if (statement !== STATEMENT) return { ok: false, reason: 'wrong_statement' };
  let u; try { u = new URL(uri); } catch { return { ok: false, reason: 'wrong_uri' }; }
  if (u.origin !== origin) return { ok: false, reason: 'wrong_uri' };
  if (Number(chain) !== chainId) return { ok: false, reason: 'wrong_chain' };
  let sum; try { sum = checksumAddress(address); } catch { return { ok: false, reason: 'malformed' }; }
  if (sum !== address) return { ok: false, reason: 'bad_checksum' };
  const iat = Date.parse(issuedAt), exp = Date.parse(expirationTime);
  if (!Number.isFinite(iat) || !Number.isFinite(exp)) return { ok: false, reason: 'malformed' };
  if (iat > nowMs + skewMs) return { ok: false, reason: 'not_yet_valid' };
  if (exp <= nowMs) return { ok: false, reason: 'expired' };
  if (exp - iat > maxLifetimeMs || exp <= iat) return { ok: false, reason: 'lifetime_too_long' };
  return { ok: true, fields: { address: address.toLowerCase(), nonce, issuedAt: iat, expirationTime: exp } };
}
