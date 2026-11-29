// The spawn keeper. Step two of every spawn is deliver(maxOrders), which anyone may call. This sends it, so a buyer
// signs one transaction. It is stateless: everything it needs is read from the chain on each run.
// If it is down, nothing is lost: orders wait, and the buyer or anyone else can call deliver themselves.
import { selector, word } from '../src/eth.js';

const sel = (s) => '0x' + selector(s);

export async function runKeeper({ sender, contract, maxOrders = 10 }) {
  const call = (data) => ['eth_call', [{ to: contract, data }, 'latest']];
  const [last, count, head] = await sender.chain.rpc([call(sel('lastDelivered()')), call(sel('orderCount()')), ['eth_blockNumber', []]]);
  for (const r of [last, count, head]) if (r.error) throw new Error('rpc ' + r.error.message);
  const lastDelivered = Number(BigInt(last.result)), orderCount = Number(BigInt(count.result)), block = Number(BigInt(head.result));
  if (lastDelivered >= orderCount) return { status: 'idle' };

  // Count the orders at the front that are ready now. Deliver exactly that many, never more, so the gas estimate
  // made here still covers the call when it is mined a block or two later.
  const want = Math.min(maxOrders, orderCount - lastDelivered);
  const orders = await sender.chain.rpc(Array.from({ length: want }, (_, i) => call(sel('orderOf(uint256)') + word(lastDelivered + 1 + i))));
  let ready = 0;
  for (const o of orders) {
    if (o.error) throw new Error('rpc ' + o.error.message);
    const readyBlock = Number(BigInt('0x' + o.result.slice(2 + 128, 2 + 192)));
    if (block <= readyBlock) break;
    ready++;
  }
  if (!ready) return { status: 'waiting', orders: orderCount - lastDelivered };

  let n = ready, gas;
  for (;;) { // shrink the batch until it fits under the gas ceiling
    gas = await sender.estimate(contract, sel('deliver(uint256)') + word(n));
    if (gas <= sender.gasCap || n === 1) break;
    n = Math.ceil(n / 2);
  }
  if (gas > sender.gasCap) throw new Error('one order needs ' + gas + ' gas, over the ceiling');
  const fees = await sender.fees();
  // Always the next confirmed nonce. If an earlier delivery is still in flight this either replaces it (fees rose)
  // or the node refuses it as underpriced, and both are fine: the earlier one is already doing the job.
  const nonce = await sender.nonce('latest');
  const tx = sender.sign({ nonce, fees, gas: Math.ceil(gas * 1.25) + 30_000, to: contract, data: sel('deliver(uint256)') + word(n) });
  const sent = await sender.broadcast(tx.raw);
  return { status: sent.ok ? 'sent' : 'in_flight', orders: n, hash: tx.hash, reason: sent.reason };
}
