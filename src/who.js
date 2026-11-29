// Who a companion shows. This is the wall between free and owned. With nobody signed in to digi.directory, every seed
// goes through the free generator and the digi is at the AI stage. Only a digi that digi.directory says the owner
// holds goes through makeDigi, with the stage digi.directory gave it. Platforms never call a generator themselves:
// they ask here, so the rule lives in one place.
// owned: {token_id, seed, stage} as the account layer holds it, or nothing for the free digi of seed.
function digiFrom(seed,owned){
  if(owned){
    const d=makeDigi(owned.seed>>>0);
    d.token=String(owned.token_id);d.owned=true;d.stage=stageOf(owned.stage);
    return d;
  }
  const d=makeFreeDigi(seed>>>0);
  d.stage="AI";
  return d;
}
// What a stage changes besides the voice. Cosmetic only.
// AGI and ASI cast a move on a click more often than AI does.
const castChance=d=>d.stage==="AI"?.22:.36;
// ASI: every few seconds a bright line moves down the screen of its head. Inside the screen and nowhere else.
// sg is the small glitch of this frame, which wins when it lights a row of its own.
function litRow(d,t,sg){
  if(sg&&sg.row>=0)return sg.row;
  if(d.stage!=="ASI")return -1;
  const ph=(t%7)/1.4;
  return ph<1?d.scr.y0+Math.floor(ph*(d.scr.y1-d.scr.y0+1)):-1;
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
