// A real local chain (anvil) with the real digi contract, compiled from ../contracts/src with the same compiler
// version and settings as contracts/foundry.toml. Used by chain.mjs.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { selector, word, hex } from '../src/eth.js';

const require = createRequire(import.meta.url);
const contracts = new URL('../../contracts/', import.meta.url);

export function compile() {
  const files = ['src/Digi.sol', 'src/SeedStore.sol', 'script/SeedChunkWriter.sol'];
  const sources = Object.fromEntries(files.map((f) => [f, { content: readFileSync(new URL(f, contracts), 'utf8') }]));
  const key = createHash('sha256').update(JSON.stringify(sources)).digest('hex').slice(0, 16);
  const cacheDir = new URL('../.cache/', import.meta.url); const cache = new URL(`contracts-${key}.json`, cacheDir);
  if (existsSync(cache)) return JSON.parse(readFileSync(cache, 'utf8'));
  const solc = require('solc');
  const findImport = (path) => {
    for (const base of [new URL('node_modules/', contracts), contracts]) {
      try { return { contents: readFileSync(new URL(path, base), 'utf8') }; } catch { /* try the next place */ }
    }
    return { error: 'not found: ' + path + ' (run npm ci in contracts/ first)' };
  };
  const out = JSON.parse(solc.compile(JSON.stringify({
    language: 'Solidity', sources,
    settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: 'cancun', metadata: { bytecodeHash: 'none' }, outputSelection: { '*': { '*': ['evm.bytecode.object'] } } },
  }), { import: findImport }));
  const errors = (out.errors || []).filter((e) => e.severity === 'error');
  if (errors.length) throw new Error(errors.map((e) => e.formattedMessage).join('\n'));
  const built = { digi: out.contracts['src/Digi.sol'].Digi.evm.bytecode.object, writer: out.contracts['script/SeedChunkWriter.sol'].SeedChunkWriter.evm.bytecode.object };
  mkdirSync(cacheDir, { recursive: true }); writeFileSync(cache, JSON.stringify(built));
  return built;
}

function anvilPath() {
  if (process.env.ANVIL) return process.env.ANVIL;
  const arch = { x64: 'amd64', arm64: 'arm64' }[process.arch];
  try { return require.resolve(`@foundry-rs/anvil-${process.platform}-${arch}/bin/anvil`); } catch { return 'anvil'; }
}

// anvil's well-known test accounts. These keys are public and worthless: never use them anywhere real.
export const KEYS = [
  'ac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80', '59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d',
  '5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a', '7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6',
  '47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a',
];

export async function startChain(port = 8545) {
  const proc = spawn(anvilPath(), ['--port', String(port), '--silent'], { stdio: 'ignore' });
  const url = 'http://127.0.0.1:' + port;
  let id = 0;
  const rpc = async (method, params = []) => {
    const r = await (await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) })).json();
    if (r.error) throw Object.assign(new Error(method + ': ' + r.error.message), { data: r.error.data });
    return r.result;
  };
  for (let i = 0; ; i++) { try { await rpc('eth_chainId'); break; } catch (e) { if (i > 100) throw new Error('anvil did not start: ' + e.message); await new Promise((r) => setTimeout(r, 100)); } }
  const accounts = await rpc('eth_accounts');
  // anvil holds these accounts unlocked, so test setup can send from them without signing
  const send = async (from, to, data, value = 0n) => {
    const hash = await rpc('eth_sendTransaction', [{ from, ...(to ? { to } : {}), data, value: '0x' + value.toString(16), gas: '0x1c9c380' }]);
    const receipt = await wait(hash);
    if (BigInt(receipt.status) !== 1n) throw new Error('reverted');
    return receipt;
  };
  // the receipt can trail the send by a moment even when every transaction is mined at once
  const wait = async (hash) => {
    for (let i = 0; i < 200; i++) { const r = await rpc('eth_getTransactionReceipt', [hash]); if (r) return r; await new Promise((ok) => setTimeout(ok, 10)); }
    throw new Error('no receipt for ' + hash);
  };
  const call = (to, sig, ...args) => rpc('eth_call', [{ to, data: '0x' + selector(sig) + args.map(word).join('') }, 'latest']);
  const mine = (n = 1) => rpc('anvil_mine', ['0x' + n.toString(16)]);
  return { url, rpc, accounts, send, wait, call, mine, stop: () => proc.kill('SIGTERM') };
}

// Deploys the seed pool and the contract the way contracts/script/Deploy.s.sol does.
export async function deployDigi(chain, { seeds, owner, price = 10n ** 15n, cardHold = 3600, maxPerTx = 5, genVersion = 1, baseURI = 'ipfs://test/' }) {
  const built = compile();
  const pool = seeds.map((s) => s.toString(16).padStart(8, '0')).join('');
  const bytesArg = word(32) + word(pool.length / 2) + pool.padEnd(Math.ceil(pool.length / 64) * 64, '0');
  const w = await chain.send(owner, null, '0x' + built.writer + bytesArg);
  const chunk = '0x' + (await chain.call(w.contractAddress, 'chunk()')).slice(26);
  const uri = hex(new TextEncoder().encode(baseURI));
  // (address, uint16, string, address[], uint256, uint64, uint256): 7 head words, then the string, then the array
  const args = word(owner) + word(genVersion) + word(7 * 32) + word(7 * 32 + 64) + word(price) + word(cardHold) + word(maxPerTx)
    + word(uri.length / 2) + uri.padEnd(64, '0') + word(1) + word(chunk);
  if (uri.length > 64) throw new Error('test base URI too long for this little encoder');
  const d = await chain.send(owner, null, '0x' + built.digi + args);
  return { address: d.contractAddress.toLowerCase(), block: Number(BigInt(d.blockNumber)) };
}
