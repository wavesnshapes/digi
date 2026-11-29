// Rule 3 guard: the list of functions that can change anything on the contract is written down here, and this
// fails if the built contract has one more or one less. Adding a state-changing function means editing this list
// on purpose, in a diff a reviewer sees.
//   forge build && node script/check-surface.mjs
import { readFileSync } from 'node:fs';
const built = JSON.parse(readFileSync(new URL('../out/Digi.sol/Digi.json', import.meta.url), 'utf8')).abi;
const committed = JSON.parse(readFileSync(new URL('../abi/Digi.json', import.meta.url), 'utf8'));
const sig = f => `${f.name}(${f.inputs.map(i => i.type).join(',')})`;
const writers = abi => abi.filter(f => f.type === 'function' && f.stateMutability !== 'view' && f.stateMutability !== 'pure').map(sig).sort();
const allowed = [
  // anyone: order, then deliver
  'spawn(uint256)',
  'deliver(uint256)',
  // the card spawner
  'spawnHeld(address,uint256)',
  // a token's owner or someone they approved (standard ERC-721)
  'approve(address,uint256)',
  'setApprovalForAll(address,bool)',
  'transferFrom(address,address,uint256)',
  'safeTransferFrom(address,address,uint256)',
  'safeTransferFrom(address,address,uint256,bytes)',
  // the contract owner: run the spawn, withdraw, hand over or give up ownership
  'setOpen(bool)',
  'setPrice(uint256)',
  'setCardSpawner(address)',
  'setCardAllowance(uint256)',
  'withdraw(address)',
  'transferOwnership(address)',
  'acceptOwnership()',
  'renounceOwnership()',
].sort();
const got = writers(built);
const extra = got.filter(s => !allowed.includes(s)), missing = allowed.filter(s => !got.includes(s));
if (extra.length || missing.length) {
  console.error('state-changing functions do not match the allowed list', { extra, missing });
  process.exit(1);
}
if (JSON.stringify(built) !== JSON.stringify(committed)) {
  console.error('abi/Digi.json is out of date. Run: forge inspect Digi abi --json > abi/Digi.json');
  process.exit(1);
}
console.log(`ok: ${got.length} state-changing functions, all on the allowed list, and abi/Digi.json is current`);
