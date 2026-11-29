// The only file that knows the digi contract's interface. Read-only: the service never sends a transaction.
// If the contract names something differently, change CONTRACT below and nothing else.
import { selector, topic, word, wordToAddress, hex } from './eth.js';

export const CONTRACT = {
  // digi(uint256) returns (address owner, uint32 seed, uint16 generatorVersion, uint64 heldUntil). Reverts for a missing token.
  digi: 'digi(uint256)',
  transfer: 'Transfer(address,address,uint256)',
};
const ERC1271 = 'isValidSignature(bytes32,bytes)';
const ERC1271_MAGIC = '1626ba7e';

export class RpcChain {
  // fetchFn is injectable so tests can stand in for the node.
  // The default is wrapped: Workers refuse a bare `fetch` called as a method of another object.
  constructor({ rpcUrl, contract, fetchFn = (url, init) => fetch(url, init), batchSize = 50 }) {
    this.rpcUrl = rpcUrl; this.contract = contract.toLowerCase(); this.fetchFn = fetchFn; this.batchSize = batchSize; this.id = 0;
  }
  async rpc(calls) {
    const out = [];
    for (let i = 0; i < calls.length; i += this.batchSize) {
      const chunk = calls.slice(i, i + this.batchSize).map(([method, params]) => ({ jsonrpc: '2.0', id: ++this.id, method, params }));
      const res = await this.fetchFn(this.rpcUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(chunk) });
      if (!res.ok) throw new Error('rpc http ' + res.status);
      const body = await res.json();
      if (!Array.isArray(body) || body.length !== chunk.length) throw new Error('rpc bad batch reply');
      const byId = new Map(body.map((r) => [r.id, r]));
      for (const c of chunk) out.push(byId.get(c.id) || { error: { message: 'missing reply' } });
    }
    return out;
  }
  call(to, data) { return ['eth_call', [{ to, data: '0x' + data }, 'latest']]; }

  async blockNumber() {
    const [r] = await this.rpc([['eth_blockNumber', []]]);
    if (r.error) throw new Error('rpc ' + r.error.message);
    return Number(BigInt(r.result));
  }
  // Transfer events of the digi contract, oldest first.
  async transfers(fromBlock, toBlock) {
    const [r] = await this.rpc([['eth_getLogs', [{ address: this.contract, topics: [topic(CONTRACT.transfer)],
      fromBlock: '0x' + fromBlock.toString(16), toBlock: '0x' + toBlock.toString(16) }]]]);
    if (r.error) throw new Error('rpc ' + r.error.message);
    return r.result.filter((l) => l.topics.length === 4 && !l.removed).map((l) => ({
      block: Number(BigInt(l.blockNumber)), index: Number(BigInt(l.logIndex)),
      to: wordToAddress(l.topics[2]), tokenId: BigInt(l.topics[3]).toString(),
    })).sort((a, b) => a.block - b.block || a.index - b.index);
  }
  // Current owner, seed and generator version of each token, read in one call per token.
  // A token that does not exist (the call reverts) comes back as null. Seed and version are fixed at spawn.
  async digis(tokenIds) {
    const rs = await this.rpc(tokenIds.map((id) => this.call(this.contract, selector(CONTRACT.digi) + word(id))));
    return rs.map((r) => {
      if (r.error) {
        // a revert is an answer ("no such token"); anything else is the node failing
        if (r.error.code === 3 || /revert/i.test(r.error.message || '')) return null;
        throw new Error('rpc ' + r.error.message);
      }
      if (typeof r.result !== 'string' || r.result.length < 2 + 64 * 3) throw new Error('rpc bad digi reply');
      const w = (i) => r.result.slice(2 + 64 * i, 66 + 64 * i);
      return { owner: wordToAddress(w(0)), seed: BigInt('0x' + w(1)).toString(), genVersion: Number(BigInt('0x' + w(2))) };
    });
  }
  // What the spawn looks like right now. Read-only, like everything else here.
  async spawnState() {
    const names = ['open()', 'price()', 'totalSupply()', 'pending()', 'MAX_SUPPLY()', 'MAX_PER_TX()', 'cardAllowance()', 'CARD_HOLD()'];
    const rs = await this.rpc(names.map((n) => this.call(this.contract, selector(n))));
    const v = rs.map((r) => { if (r.error || typeof r.result !== 'string' || r.result.length !== 66) throw new Error('rpc bad spawn state'); return BigInt(r.result); });
    return { open: v[0] === 1n, price: v[1], remaining: Number(v[4] - v[2] - v[3]), maxPerTx: Number(v[5]), cardAllowance: Number(v[6]), cardHold: Number(v[7]) };
  }
  // ERC-1271: lets a smart contract wallet vouch for a signature. Still only a read.
  async isValidSignature(address, hash, signatureHex) {
    const sig = signatureHex.replace(/^0x/, '');
    if (sig.length % 2 || sig.length > 4096 || !/^[0-9a-fA-F]*$/.test(sig)) return false;
    const len = sig.length / 2;
    const data = selector(ERC1271) + hex(hash) + word(64) + word(len) + sig.padEnd(Math.ceil(len / 32) * 64, '0');
    const [r] = await this.rpc([this.call(address, data)]);
    if (r.error) {
      if (r.error.code === 3 || /revert/i.test(r.error.message || '')) return false;
      throw new Error('rpc ' + r.error.message);
    }
    return typeof r.result === 'string' && r.result.length === 66 && r.result.slice(2, 10) === ERC1271_MAGIC && /^0+$/.test(r.result.slice(10));
  }
}
