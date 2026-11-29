// Cloudflare Workers entry. API under /api/v1, static pages from the assets binding, ownership sync on a cron.
import { createApp } from './app.js';
import { d1Database } from './db.js';
import { RpcChain } from './chain.js';
import { Stripe } from './stripe.js';

let app;
function get(env) {
  if (!app) {
    // Card spawn is on only with a Stripe key and a price. A live key is refused unless legal review is flagged done.
    const stripe = env.STRIPE_KEY && Number(env.CARD_UNIT_AMOUNT) > 0
      ? new Stripe({ key: env.STRIPE_KEY, allowLive: env.ALLOW_LIVE_PAYMENTS === 'legal-review-done' }) : null;
    app = createApp({
      stripe,
      onError: (where, e) => console.error('digi.directory', where, e && e.message),
      db: d1Database(env.DB),
      chain: new RpcChain({ rpcUrl: env.RPC_URL, contract: env.DIGI_CONTRACT }),
      config: {
        domain: env.SITE_DOMAIN, origin: env.SITE_ORIGIN,
        chainId: Number(env.CHAIN_ID), deployBlock: Number(env.DEPLOY_BLOCK || 0),
        adminToken: env.ADMIN_TOKEN || '', mainnetSpawn: env.ALLOW_MAINNET_SPAWN || '', contract: env.DIGI_CONTRACT,
        cardUnitAmount: Number(env.CARD_UNIT_AMOUNT || 0), cardCurrency: env.CARD_CURRENCY || 'usd', cardMaxQuantity: Number(env.CARD_MAX_QUANTITY || 5),
      },
    });
  }
  return app;
}

export default {
  async fetch(request, env) {
    return (await get(env).handle(request)) || env.ASSETS.fetch(request);
  },
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(get(env).scheduled());
  },
};
