// Local run on Node: the same app, SQLite on disk, static pages from web/. For development only.
//   RPC_URL=http://127.0.0.1:8545 DIGI_CONTRACT=0x... CHAIN_ID=31337 npm run dev
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createApp } from './app.js';
import { sqliteDatabase } from './db-sqlite.js';
import { RpcChain } from './chain.js';

const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', woff2: 'font/woff2', txt: 'text/plain; charset=utf-8' };
// Sent with every page. No inline script, no third-party anything.
export const PAGE_HEADERS = {
  'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer',
};

export function serve(app, port) {
  const web = new URL('../web/', import.meta.url);
  const server = createServer(async (req, res) => {
    const chunks = []; for await (const c of req) chunks.push(c);
    const url = 'http://' + req.headers.host + req.url;
    const request = new Request(url, { method: req.method, headers: req.headers, body: chunks.length ? Buffer.concat(chunks) : undefined });
    const out = await app.handle(request);
    if (out) {
      res.writeHead(out.status, Object.fromEntries(out.headers));
      return res.end(Buffer.from(await out.arrayBuffer()));
    }
    let path = new URL(url).pathname; if (path.endsWith('/')) path += 'index.html';
    if (path.includes('..')) { res.writeHead(400); return res.end(); }
    try {
      const file = await readFile(new URL('.' + path, web));
      res.writeHead(200, { 'content-type': TYPES[path.split('.').pop()] || 'application/octet-stream', ...PAGE_HEADERS });
      res.end(file);
    } catch { res.writeHead(404); res.end('not found'); }
  });
  return new Promise((ok) => server.listen(port, '127.0.0.1', () => ok(server)));
}

if (import.meta.url === new URL(process.argv[1], 'file:').href) {
  const port = Number(process.env.PORT || 8787);
  const { RPC_URL, DIGI_CONTRACT, CHAIN_ID = '31337', DEPLOY_BLOCK = '0', ADMIN_TOKEN = '', SPAWN_PAGE = '' } = process.env;
  if (!RPC_URL || !DIGI_CONTRACT) { console.error('Set RPC_URL and DIGI_CONTRACT.'); process.exit(1); }
  const app = createApp({
    db: await sqliteDatabase(process.env.DB_PATH || 'dev.sqlite'),
    chain: new RpcChain({ rpcUrl: RPC_URL, contract: DIGI_CONTRACT }),
    config: { domain: 'localhost:' + port, origin: 'http://localhost:' + port, chainId: Number(CHAIN_ID), deployBlock: Number(DEPLOY_BLOCK), adminToken: ADMIN_TOKEN, ipHeader: 'x-forwarded-for', spawnPage: SPAWN_PAGE === '1' },
  });
  await serve(app, port);
  setInterval(() => app.scheduled().catch(() => {}), 60_000);
  console.log('digi.directory service on http://localhost:' + port + '/account/');
}
