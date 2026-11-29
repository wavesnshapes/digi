// Transaction signing for the two signer jobs (keeper and card spawner). This file is the only place in the
// repo's services that touches a private key, and the keys are the service's own: never a user's.
// The account service (../src) must never import this. A test enforces that.
import { secp256k1 } from '@noble/curves/secp256k1';
import { keccak, hex, unhex } from '../src/eth.js';

const big = (n) => { let h = BigInt(n).toString(16); if (h === '0') return new Uint8Array(0); if (h.length % 2) h = '0' + h; return unhex(h); };
const cat = (parts) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out; };
function rlpLen(len, base) {
  if (len < 56) return Uint8Array.of(base + len);
  const l = big(len); return cat([Uint8Array.of(base + 55 + l.length), l]);
}
export function rlp(item) {
  if (Array.isArray(item)) { const body = cat(item.map(rlp)); return cat([rlpLen(body.length, 0xc0), body]); }
  if (item.length === 1 && item[0] < 0x80) return item;
  return cat([rlpLen(item.length, 0x80), item]);
}

export function addressOf(keyHex) {
  return '0x' + hex(keccak(secp256k1.getPublicKey(unhex(keyHex), false).slice(1)).slice(12));
}

// Signs an EIP-1559 (type 2) transaction. Returns the raw bytes to broadcast and the transaction hash.
export function signTx({ chainId, nonce, maxPriorityFeePerGas, maxFeePerGas, gas, to, value = 0n, data = '0x' }, keyHex) {
  const fields = [big(chainId), big(nonce), big(maxPriorityFeePerGas), big(maxFeePerGas), big(gas), unhex(to), big(value), unhex(data), []];
  const digest = keccak(cat([Uint8Array.of(2), rlp(fields)]));
  const sig = secp256k1.sign(digest, unhex(keyHex));
  const raw = cat([Uint8Array.of(2), rlp([...fields, big(sig.recovery), big(sig.r), big(sig.s)])]);
  return { raw: '0x' + hex(raw), hash: '0x' + hex(keccak(raw)) };
}
