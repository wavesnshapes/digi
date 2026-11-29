// The few Stripe calls the services make, over plain HTTPS. No SDK. Card data never touches these services:
// the buyer types it on Stripe's own checkout page.
//
// LEGAL GATE: real payments stay off until legal review is done. Everything here refuses a live key or a live
// event unless allowLive is set on purpose.
const API = 'https://api.stripe.com/v1';
const enc = new TextEncoder();

export const isTestKey = (key) => /^(sk|rk)_test_/.test(key || '');

function form(obj, prefix, out = []) {
  for (const [k, v] of Object.entries(obj)) {
    const name = prefix ? `${prefix}[${k}]` : k;
    if (v && typeof v === 'object') form(v, name, out);
    else out.push(encodeURIComponent(name) + '=' + encodeURIComponent(String(v)));
  }
  return out;
}

export class Stripe {
  constructor({ key, allowLive = false, fetchFn = (url, init) => fetch(url, init) }) {
    if (!key) throw new Error('no Stripe key');
    if (!isTestKey(key) && !allowLive) throw new Error('refusing a live Stripe key: real payments are off until legal review');
    this.key = key; this.fetchFn = fetchFn; this.testMode = isTestKey(key);
  }
  async post(path, params, idempotencyKey) {
    const res = await this.fetchFn(API + path, {
      method: 'POST',
      headers: { authorization: 'Bearer ' + this.key, 'content-type': 'application/x-www-form-urlencoded', ...(idempotencyKey ? { 'idempotency-key': idempotencyKey } : {}) },
      body: form(params).join('&'),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error('stripe ' + path + ' ' + res.status + ': ' + ((json.error && json.error.message) || 'failed'));
    return json;
  }
  // A hosted checkout page for `quantity` digis, delivered to `address`. Cards only, so "completed" means paid.
  checkoutSession({ address, quantity, unitAmount, currency, successUrl, cancelUrl, expiresAt }) {
    const metadata = { digi_address: address, digi_quantity: quantity };
    return this.post('/checkout/sessions', {
      mode: 'payment', success_url: successUrl, cancel_url: cancelUrl, expires_at: expiresAt,
      payment_method_types: ['card'],
      line_items: [{ quantity, price_data: { currency, unit_amount: unitAmount, product_data: { name: 'digi' } } }],
      metadata, payment_intent_data: { metadata },
    });
  }
  refund(paymentIntent, idempotencyKey) {
    return this.post('/refunds', { payment_intent: paymentIntent, reason: 'requested_by_customer' }, idempotencyKey);
  }
}

const hexOf = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
export async function hmacHex(secret, text) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hexOf(await crypto.subtle.sign('HMAC', key, enc.encode(text)));
}
// Checks the Stripe-Signature header against the exact bytes received. Returns the event, or null if it is not
// genuinely from Stripe, too old, or malformed.
export async function verifyWebhook(payload, header, secret, nowSec, toleranceSec = 300) {
  if (!secret || typeof header !== 'string') return null;
  let t = null; const sigs = [];
  for (const part of header.split(',')) {
    const i = part.indexOf('='); const k = part.slice(0, i).trim(), v = part.slice(i + 1).trim();
    if (k === 't') t = v; else if (k === 'v1') sigs.push(v);
  }
  if (!t || !/^\d+$/.test(t) || !sigs.length || Math.abs(nowSec - Number(t)) > toleranceSec) return null;
  const want = await hmacHex(secret, t + '.' + payload);
  let ok = false;
  for (const s of sigs) { // compare without an early exit
    let diff = s.length ^ want.length;
    for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ (s.charCodeAt(i) || 0);
    if (diff === 0) ok = true;
  }
  if (!ok) return null;
  try { return JSON.parse(payload); } catch { return null; }
}
