// Cloudflare Workers entry. API under /api/v1, static pages from the assets binding, ownership sync on a cron.
import { createApp } from './app.js';
import { d1Database } from './db.js';
import { RpcChain } from './chain.js';

let app;
function get(env) {
  if (!app) {
    app = createApp({
      onError: (where, e) => console.error('digi.directory', where, e && e.message),
      db: d1Database(env.DB),
      chain: new RpcChain({ rpcUrl: env.RPC_URL, contract: env.DIGI_CONTRACT }),
      config: {
        domain: env.SITE_DOMAIN, origin: env.SITE_ORIGIN,
        chainId: Number(env.CHAIN_ID), deployBlock: Number(env.DEPLOY_BLOCK || 0),
        adminToken: env.ADMIN_TOKEN || '', spawnPage: env.SPAWN_PAGE === '1',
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
