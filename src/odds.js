// How often each look turns up across all spawned digis, worked out from the generator's own odds
const ODDS=[.55,.27,.12,.05,.01];
const ANT_ODDS={"rabbit ears":.3,"mast":.2,"loop":.15,"handle":.15,"dish":.1,"no antenna":.1};
const SET_ODDS={"Wide head":.5,"Cube head":.25,"Slim head":.25};
const poolOf=a=>a==="double blades"?4:(a==="blade"||a==="shield")?5:6;
const pairOk=(a,b)=>!((a==="double blades"&&(b==="blade"||b==="shield"))||(b==="double blades"&&(a==="blade"||a==="shield")));
function attOdds(a){
  let pe=1/7;
  Object.keys(ATT).forEach(f=>{if(f!==a&&pairOk(f,a))pe+=(1/7)/poolOf(f)});
  return .12/7+.05*pe+.01*(.5/7+.5*pe);
}
const pairOdds=(a,b)=>(1/7)/poolOf(a)+(1/7)/poolOf(b);
function lookOdds(d){
  let combo=ODDS[d.rar]*(1/7)*frameOdds(d.plan)*SET_ODDS[d.setName]*ANT_ODDS[d.ant];
  if(d.rar===2)combo/=7;
  else if(d.rar===3)combo*=pairOdds(d.ups[0],d.ups[1]);
  else if(d.rar===4)combo*=d.ups.length===1?.5/7:.5*pairOdds(d.ups[0],d.ups[1]);
  const cap=x=>x[0].toUpperCase()+x.slice(1);
  const rows=[[RARITY[d.rar],ODDS[d.rar]],[d.type+" type",1/7],[cap(d.plan)+" frame",frameOdds(d.plan)],[d.setName,SET_ODDS[d.setName]],[cap(d.ant),ANT_ODDS[d.ant]]]
    .concat(d.ups.map(u=>[cap(u),attOdds(u)]));
  return {rows,combo};
}
