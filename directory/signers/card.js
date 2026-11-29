// The card spawner. A buyer pays on Stripe's checkout page. Stripe tells this worker with a signed webhook.
// This worker then calls spawnHeld(to, quantity) on the contract with the card spawner key. The keeper delivers.
//
// The contract has no idempotency of its own, so the rules here are strict:
//   - one Stripe session id is one row, and a row gets one nonce: every transaction signed for it shares that
//     nonce, so at most one of them can ever be mined
//   - a transaction is stored before it is broadcast
//   - money is refunded when the order cannot be placed
import { selector, word } from '../src/eth.js';
import { verifyWebhook } from '../src/stripe.js';

const SPAWN_HELD = '0x' + selector('spawnHeld(address,uint256)');
const ERR = Object.fromEntries(['NotCardSpawner()', 'ZeroAddress()', 'CardAllowanceUsedUp()', 'SpawnClosed()', 'BadQuantity()', 'SoldOut()'].map((s) => ['0x' + selector(s), s.slice(0, -2)]));
// Reverts that will not fix themselves: refund at once. The others (allowance used up, spawner not set) are for
// the owner to fix, so the order waits and is refunded only if nobody fixes it in time.
const FINAL = new Set(['SoldOut', 'SpawnClosed', 'BadQuantity', 'ZeroAddress']);

export function createCardSpawner({ db, sender, stripe, contract, config = {}, now = () => Date.now(), onError = () => {} }) {
  const cfg = { webhookSecret: '', unitAmount: 0, currency: 'usd', maxQuantity: 5, allowLive: false, waitForOwnerSec: 24 * 3600, bumpAfterSec: 180, gas: 250_000, batch: 5, ...config };
  const sec = () => Math.floor(now() / 1000);
  const data = (row) => SPAWN_HELD + word(row.to_address) + word(row.quantity);
  const set = (id, from, fields) => {
    const keys = Object.keys(fields);
    return db.run(`UPDATE card_deliveries SET ${keys.map((k) => k + ' = ?').join(', ')}, updated_at = ? WHERE session_id = ? AND status = ?`, ...keys.map((k) => fields[k]), sec(), id, from);
  };

  // POST body exactly as received, plus the Stripe-Signature header. Returns an HTTP status.
  async function webhook(payload, signature) {
    const event = await verifyWebhook(payload, signature, cfg.webhookSecret, sec());
    if (!event) return 400;
    if (event.livemode && !cfg.allowLive) { onError('card', new Error('live Stripe event refused: real payments are off')); return 200; }
    const o = event.data && event.data.object;
    if (event.type === 'charge.dispute.created' && o) {
      await db.run('INSERT OR IGNORE INTO card_disputes (id, payment_intent, created_at) VALUES (?, ?, ?)', String(o.id), String(o.payment_intent || ''), sec());
      onError('card', new Error('card dispute opened: ' + o.id));
      return 200;
    }
    if (event.type !== 'checkout.session.completed' || !o) return 200;
    const m = o.metadata || {};
    const quantity = Number(m.digi_quantity);
    const good = o.mode === 'payment' && o.payment_status === 'paid' && typeof o.id === 'string' && typeof o.payment_intent === 'string'
      && /^0x[0-9a-fA-F]{40}$/.test(m.digi_address || '') && !/^0x0{40}$/.test(m.digi_address)
      && Number.isInteger(quantity) && quantity >= 1 && quantity <= cfg.maxQuantity
      && o.currency === cfg.currency && o.amount_total === cfg.unitAmount * quantity; // paid in full, at our price
    if (!good) { onError('card', new Error('paid session does not match what we sell: ' + o.id)); return 200; }
    // stored before Stripe gets its 200, and a repeat of the same session changes nothing
    await db.run("INSERT OR IGNORE INTO card_deliveries (session_id, payment_intent, to_address, quantity, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'paid', ?, ?)",
      o.id, o.payment_intent, m.digi_address.toLowerCase(), quantity, sec(), sec());
    return 200;
  }

  async function place(row) {
    const sim = await sender.simulate(contract, data(row));
    if (!sim.ok) {
      const why = ERR[sim.revert.slice(0, 10)] || 'unknown revert';
      if (FINAL.has(why) || sec() - row.created_at > cfg.waitForOwnerSec) return set(row.session_id, 'paid', { status: 'refund_due', note: why });
      onError('card', new Error('card order waiting on the owner: ' + why));
      return set(row.session_id, 'paid', { note: 'waiting: ' + why });
    }
    const fees = await sender.fees();
    const top = await db.first('SELECT MAX(tx_nonce) AS n FROM card_deliveries');
    const nonce = Math.max(await sender.nonce('pending'), top.n === null ? 0 : top.n + 1);
    const tx = sender.sign({ nonce, fees, gas: cfg.gas, to: contract, data: data(row) });
    try { // the unique index on tx_nonce makes this the claim: two rows can never share a nonce
      const claimed = await set(row.session_id, 'paid', { status: 'signed', tx_nonce: nonce, raw_tx: tx.raw, tx_hashes: JSON.stringify([tx.hash]), max_fee: String(tx.maxFeePerGas), lost_checks: 0, note: null });
      if (claimed.changes !== 1) return;
    } catch { return; } // another run took this nonce: try again next time
    await sender.broadcast(tx.raw);
  }

  async function follow(row) {
    const confirmed = await sender.nonce('latest');
    const hashes = JSON.parse(row.tx_hashes);
    const receipt = (await sender.receipts(hashes)).find(Boolean);
    if (receipt) {
      if (BigInt(receipt.status) === 1n) return set(row.session_id, 'signed', { status: 'ordered', note: receipt.transactionHash });
      return set(row.session_id, 'signed', { status: 'refund_due', note: 'reverted on chain ' + receipt.transactionHash });
    }
    if (confirmed > row.tx_nonce) {
      // The nonce was used and none of our transactions has a receipt. Believe it only after three looks in a row,
      // then start over with a fresh nonce. The old transactions can never be mined once their nonce is spent.
      if (row.lost_checks + 1 < 3) return set(row.session_id, 'signed', { lost_checks: row.lost_checks + 1 });
      return set(row.session_id, 'signed', { status: 'paid', tx_nonce: null, raw_tx: null, lost_checks: 0, note: 'nonce was taken, signing again' });
    }
    if (sec() - row.updated_at > cfg.bumpAfterSec) { // stuck: same nonce, higher fee
      const fees = await sender.fees();
      if (fees.maxFeePerGas * 100n >= BigInt(row.max_fee) * 113n) {
        const tx = sender.sign({ nonce: row.tx_nonce, fees, gas: cfg.gas, to: contract, data: data(row) });
        await set(row.session_id, 'signed', { raw_tx: tx.raw, tx_hashes: JSON.stringify([...hashes, tx.hash]), max_fee: String(tx.maxFeePerGas) });
        return sender.broadcast(tx.raw);
      }
    }
    return sender.broadcast(row.raw_tx); // harmless if the node already has it
  }

  async function refund(row) {
    await stripe.refund(row.payment_intent, 'digi-refund-' + row.session_id); // the key makes a repeat a no-op at Stripe
    return set(row.session_id, 'refund_due', { status: 'refunded' });
  }

  // One pass over everything unfinished. Safe to run as often as you like, and from overlapping runs.
  async function process() {
    const done = { placed: 0, followed: 0, refunded: 0, failed: 0 };
    const step = async (status, fn, key) => {
      for (const row of await db.all('SELECT * FROM card_deliveries WHERE status = ? ORDER BY created_at LIMIT ?', status, cfg.batch)) {
        try { await fn(row); done[key]++; } catch (e) { done.failed++; onError('card', e); }
      }
    };
    await step('signed', follow, 'followed');
    await step('paid', place, 'placed');
    await step('refund_due', refund, 'refunded');
    return done;
  }

  return { webhook, process, address: sender.address };
}
