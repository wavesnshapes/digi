// One funded account that sends transactions to the digi contract: fees, nonces, simulation, broadcast, receipts.
import { addressOf, signTx } from './tx.js';

const GWEI = 1_000_000_000n;
const isRevert = (e) => e && (e.code === 3 || /revert/i.test(e.message || ''));

export class Sender {
  // chain is an RpcChain. maxFeeGwei is a hard ceiling: above it the sender refuses, so a fee spike cannot drain the key.
  constructor({ chain, key, chainId, maxFeeGwei = 50, gasCap = 12_000_000 }) {
    this.chain = chain; this.key = key.replace(/^0x/, ''); this.chainId = chainId;
    this.maxFee = BigInt(maxFeeGwei) * GWEI; this.gasCap = gasCap; this.address = addressOf(this.key);
  }
  async one(method, params) {
    const [r] = await this.chain.rpc([[method, params]]);
    if (r.error) throw Object.assign(new Error('rpc ' + method + ': ' + r.error.message), { rpc: r.error });
    return r.result;
  }
  async nonce(tag = 'latest') { return Number(BigInt(await this.one('eth_getTransactionCount', [this.address, tag]))); }
  async balance() { return BigInt(await this.one('eth_getBalance', [this.address, 'latest'])); }
  async fees() {
    const block = await this.one('eth_getBlockByNumber', ['latest', false]);
    const base = BigInt(block.baseFeePerGas || '0x0');
    let tip = GWEI;
    try { tip = BigInt(await this.one('eth_maxPriorityFeePerGas', [])); } catch { /* not every node has it */ }
    if (tip > 3n * GWEI) tip = 3n * GWEI;
    const maxFeePerGas = base * 2n + tip;
    if (maxFeePerGas > this.maxFee) throw new Error('fee too high: ' + maxFeePerGas / GWEI + ' gwei is over the ceiling');
    return { maxFeePerGas, maxPriorityFeePerGas: tip };
  }
  // Dry run from this account. { ok:true, result } or { ok:false, revert: '0x...' } for a revert. Throws if the node fails.
  async simulate(to, data) {
    const [r] = await this.chain.rpc([['eth_call', [{ from: this.address, to, data }, 'latest']]]);
    if (!r.error) return { ok: true, result: r.result };
    if (isRevert(r.error)) return { ok: false, revert: typeof r.error.data === 'string' ? r.error.data : '0x' };
    throw new Error('rpc eth_call: ' + r.error.message);
  }
  async estimate(to, data) {
    return Number(BigInt(await this.one('eth_estimateGas', [{ from: this.address, to, data }])));
  }
  sign({ nonce, fees, gas, to, data }) {
    return { ...signTx({ chainId: this.chainId, nonce, ...fees, gas, to, data }, this.key), maxFeePerGas: fees.maxFeePerGas };
  }
  // Broadcasting the same raw transaction twice is harmless. Returns { ok } and never throws for the node saying no.
  async broadcast(raw) {
    const [r] = await this.chain.rpc([['eth_sendRawTransaction', [raw]]]);
    if (!r.error) return { ok: true };
    return { ok: /already known|known transaction/i.test(r.error.message || ''), reason: r.error.message };
  }
  async receipts(hashes) {
    const rs = await this.chain.rpc(hashes.map((h) => ['eth_getTransactionReceipt', [h]]));
    return rs.map((r) => { if (r.error) throw new Error('rpc receipt: ' + r.error.message); return r.result; });
  }
}
