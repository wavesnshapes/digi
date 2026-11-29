// Builds a throwaway seed pool for test networks: `count` distinct 32-bit seeds as one line of hex, 8 digits each.
//   node script/make-seeds.mjs 1000 > seeds/sepolia.hex
// This is NOT the mainnet pool builder. The real pool is built from the frozen generator, and if every spawn has to
// be a unique trait combination that rule is enforced there, when the list is built. The contract only promises
// that each seed in the pool is handed out at most once.
const count = Number(process.argv[2] || 1000);
let a = Number(process.argv[3] || 0xd161) >>> 0;
if (!Number.isInteger(count) || count < 1) throw new Error('count must be a positive whole number');
// mulberry32, the same generator the digi core uses
const next = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return (t ^ (t >>> 14)) >>> 0; };
const seen = new Set();
while (seen.size < count) seen.add(next());
process.stdout.write('0x' + [...seen].map(s => s.toString(16).padStart(8, '0')).join('') + '\n');
