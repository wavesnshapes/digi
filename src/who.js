// Who a companion shows. With nobody signed in to digi.directory, every seed goes through the free generator and the
// digi is at the AI stage. Platforms never call a generator themselves: they ask here, so the rule lives in one place.
function digiFrom(seed){
  const d=makeFreeDigi(seed>>>0);
  d.stage="AI";
  return d;
}
// what it says with no model: its stage's phrases, then its own
const bankOf=d=>stageBank(d,d.stage);
// what it yells when it is poked too much: sometimes its stage's line, sometimes its own
const yellOf=d=>{const y=TEND[d.tend[0]]||MEME, own=String((y&&y.y)||"quit poking me");return (Math.random()<.5?STAGE[stageOf(d.stage)].y:own).toUpperCase()};
const kindOf=d=>(d.free?"Free ":"")+RARITY[d.rar];
// What a spawned digi unlocks, shown inside every companion.
const UNLOCKS={
  title:"What a spawned digi unlocks",
  free:"This is a free digi: basic layers, Common to Rare, AI stage, yours to keep. It runs on your machine and talks to nobody.",
  lines:[
    "The full look: all 16 frames, every head, antenna and face, full colour, every attachment.",
    "Epic and Glitched rarity, with auras, more skills and combos, and the big effects.",
    "Stages: it grows from AI to AGI to ASI as you use it, with a new voice each time.",
    "The same digi in every companion, through your digi.directory account.",
    "It is yours: an NFT on Ethereum, fixed at spawn. Nothing changes it afterward."],
  where:"Spawning is not open yet. Watch digi.directory."
};
const unlocksText=()=>[UNLOCKS.free,""].concat(UNLOCKS.lines.map(l=>"- "+l),["",UNLOCKS.where]).join("\n");
