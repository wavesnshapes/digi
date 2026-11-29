// The spawn page and the route that switches it on. The page sends real transactions from the owner's wallet, so
// what it may ask a wallet for is pinned here, and its copy of the contract's interface is checked against the ABI.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { rig, CONTRACT_ADDRESS } from './helpers.js';
import { selector, topic } from '../src/eth.js';

const page = readFileSync(new URL('../web/spawn/spawn.js', import.meta.url), 'utf8');
const abi = JSON.parse(readFileSync(new URL('../../contracts/abi/Digi.json', import.meta.url), 'utf8'));
const sig = (e) => e.name + '(' + e.inputs.map((i) => i.type).join(',') + ')';

test('GET /site says which chain and contract, and the spawn page is off unless switched on', async () => {
  const off = await rig();
  assert.deepEqual((await off.call('GET', '/site', { origin: null })).json, { chain_id: 11155111, contract: CONTRACT_ADDRESS, spawn_page: false });
  const on = await rig({ spawnPage: true });
  assert.equal((await on.call('GET', '/site', { origin: null })).json.spawn_page, true);
});

test('the spawn page cannot be switched on for mainnet', async () => {
  const t = await rig({ spawnPage: true, chainId: 1 });
  assert.equal((await t.call('GET', '/site', { origin: null })).json.spawn_page, false);
  assert.match(page, /site\.chain_id === 1\) \{ show\('closed'\)/, 'the page refuses mainnet on its own too');
});

test("the page's copy of the contract interface matches the ABI", () => {
  const sel = Object.fromEntries([...page.match(/const SEL = \{([\s\S]*?)\};/)[1].matchAll(/(\w+): '([0-9a-f]{8})'/g)].map((m) => [m[1], m[2]]));
  assert.ok(Object.keys(sel).length >= 11);
  for (const [name, s] of Object.entries(sel)) {
    const fn = abi.find((e) => e.type === 'function' && e.name === name);
    assert.ok(fn, name + ' is in the ABI'); assert.equal(s, selector(sig(fn)), name);
  }
  // the only two functions it ever sends as transactions
  assert.equal(abi.find((e) => e.name === 'spawn').stateMutability, 'payable');
  assert.deepEqual([...page.matchAll(/data: '0x' \+ SEL\.(\w+)[^}]*\}[;,]?\n?[^\n]*?/g)].map((m) => m[1]).filter((n) => !['orderOf'].includes(n)).sort(), ['deliver', 'spawn']);
  for (const [name, t] of [...page.match(/const TOPIC = \{([\s\S]*?)\};/)[1].matchAll(/(\w+): '(0x[0-9a-f]{64})'/g)].map((m) => [m[1], m[2]])) {
    assert.equal(t, topic(sig(abi.find((e) => e.type === 'event' && e.name === name))), name);
  }
  const errs = [...page.match(/const ERRORS = \{([\s\S]*?)\};/)[1].matchAll(/'([0-9a-f]{8})'/g)].map((m) => m[1]).sort();
  assert.deepEqual(errs, ['SpawnClosed', 'BadQuantity', 'WrongPayment', 'SoldOut'].map((n) => selector(sig(abi.find((e) => e.type === 'error' && e.name === n)))).sort());
});

test('the page asks a wallet only for an account, the chain, reads, and a transaction', () => {
  const asked = new Set([...page.matchAll(/rpc\('([a-zA-Z_]+)'/g)].map((m) => m[1]));
  assert.deepEqual([...asked].sort(), ['eth_blockNumber', 'eth_call', 'eth_chainId', 'eth_getCode', 'eth_getLogs', 'eth_getTransactionReceipt', 'eth_requestAccounts', 'eth_sendTransaction', 'wallet_switchEthereumChain']);
  assert.ok(!/personal_sign|eth_sign|signTypedData|approve|setApprovalForAll|wallet_addEthereumChain/.test(page), 'no signature and no approval, ever');
  // every transaction goes to the contract the service named, and nowhere else
  for (const m of page.matchAll(/const tx = \{([^}]*)\}/g)) assert.match(m[1], /to: site\.contract/);
  assert.equal([...page.matchAll(/eth_sendTransaction', \[(\w+)\]/g)].every((m) => m[1] === 'tx'), true);
  assert.equal([...page.matchAll(/fetch\(([^)]*)\)/g)].length, 1, 'one request to the service: /site');
});
