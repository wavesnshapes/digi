// Ethereum helpers: hashing, addresses, signature recovery, the few ABI encodings the service needs.
// The service only ever verifies signatures. It never signs and never holds a key.
import { secp256k1 } from '@noble/curves/secp256k1';
import { keccak_256 } from '@noble/hashes/sha3';

const enc = new TextEncoder();
export const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
export const unhex = (h) => {
  const s = h.startsWith('0x') ? h.slice(2) : h;
  if (s.length % 2 || !/^[0-9a-fA-F]*$/.test(s)) throw new Error('bad hex');
  const out = new Uint8Array(s.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.substr(i * 2, 2), 16);
  return out;
};
export const keccak = (data) => keccak_256(typeof data === 'string' ? enc.encode(data) : data);
export const ZERO_ADDRESS = '0x' + '0'.repeat(40);

// EIP-55 mixed-case checksum
export function checksumAddress(addr) {
  const a = addr.toLowerCase().replace(/^0x/, '');
  if (!/^[0-9a-f]{40}$/.test(a)) throw new Error('bad address');
  const h = hex(keccak(a));
  let out = '0x';
  for (let i = 0; i < 40; i++) out += parseInt(h[i], 16) >= 8 ? a[i].toUpperCase() : a[i];
  return out;
}

// EIP-191 "personal_sign" digest of a text message
export function personalHash(message) {
  const m = enc.encode(message);
  const p = enc.encode('\x19Ethereum Signed Message:\n' + m.length);
  const all = new Uint8Array(p.length + m.length);
  all.set(p); all.set(m, p.length);
  return keccak(all);
}

// Returns the lowercase address that signed `hash`, or null if the signature is not a valid 65-byte one.
export function recoverAddress(hash, signatureHex) {
  let sig;
  try { sig = unhex(signatureHex); } catch { return null; }
  if (sig.length !== 65) return null;
  let v = sig[64];
  if (v >= 27) v -= 27;
  if (v !== 0 && v !== 1) return null;
  try {
    const s = secp256k1.Signature.fromCompact(sig.slice(0, 64)).addRecoveryBit(v);
    if (s.hasHighS()) return null; // reject the malleable twin
    const pub = s.recoverPublicKey(hash).toRawBytes(false);
    return '0x' + hex(keccak(pub.slice(1)).slice(12));
  } catch { return null; }
}

export const selector = (sig) => hex(keccak(sig).slice(0, 4));
export const topic = (sig) => '0x' + hex(keccak(sig));
export const word = (n) => BigInt(n).toString(16).padStart(64, '0');
export const wordToAddress = (w) => '0x' + w.replace(/^0x/, '').slice(-40).toLowerCase();
