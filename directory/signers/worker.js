// The signer worker: the spawn keeper and the card spawner. It is deployed apart from the account service, with
// its own database and its own two low-balance keys. It has no route that reads or returns anything about accounts.
import { RpcChain } from '../src/chain.js';
import { d1Database } from '../src/db.js';
import { Stripe } from '../src/stripe.js';
import { Sender } from './sender.js';
import { runKeeper } from './keeper.js';
import { createCardSpawner } from './card.js';

const log = (where, e) => console.error('digi signers', where, e && e.message);

function build(env) {
  const chain = new RpcChain({ rpcUrl: env.RPC_URL, contract: env.DIGI_CONTRACT });
  const chainId = Number(env.CHAIN_ID), maxFeeGwei = Number(env.MAX_FEE_GWEI || 50);
  const keeper = env.KEEPER_KEY ? new Sender({ chain, key: env.KEEPER_KEY, chainId, maxFeeGwei }) : null;
  let card = null;
  if (env.CARD_KEY && env.STRIPE_KEY && env.STRIPE_WEBHOOK_SECRET) {
    const allowLive = env.ALLOW_LIVE_PAYMENTS === 'legal-review-done';
    card = createCardSpawner({
      db: d1Database(env.DB), contract: env.DIGI_CONTRACT, onError: log,
      sender: new Sender({ chain, key: env.CARD_KEY, chainId, maxFeeGwei }),
      stripe: new Stripe({ key: env.STRIPE_KEY, allowLive }),
      config: { webhookSecret: env.STRIPE_WEBHOOK_SECRET, unitAmount: Number(env.CARD_UNIT_AMOUNT), currency: env.CARD_CURRENCY || 'usd', maxQuantity: Number(env.CARD_MAX_QUANTITY || 5), allowLive },
    });
  }
  return { keeper, card, contract: env.DIGI_CONTRACT };
}
async function work(s) {
  if (s.card) await s.card.process().catch((e) => log('card', e));
  if (s.keeper) await runKeeper({ sender: s.keeper, contract: s.contract }).catch((e) => log('keeper', e));
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (request.method === 'POST' && url.pathname === '/stripe/webhook') {
      const s = build(env);
      if (!s.card) return new Response('card path is off', { status: 503 });
      const status = await s.card.webhook(await request.text(), request.headers.get('stripe-signature'));
      if (status === 200) ctx.waitUntil(work(s)); // start on it now instead of at the next minute
      return new Response(status === 200 ? 'ok' : 'bad signature', { status });
    }
    return new Response('not found', { status: 404 });
  },
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(work(build(env)));
  },
};
