// Small glitches for Rare and Epic digis, always inside the screen of the head and nowhere else: now and then one
// character of the face flickers, and on an Epic one row of the screen lights up for a moment. Glitched digis keep
// their own, bigger effects. Worked out from the time alone, so it looks the same at any frame rate.
// p: how likely a glitch is in any eighth of a second. row: whether a row of the screen lights up too.
const GLITCH_SMALL = {2:{p:.035,row:false}, 3:{p:.07,row:true}};
function smallGlitch(d,t){
  const g=GLITCH_SMALL[d.rar]; if(!g)return null;
  const slot=Math.floor(t*8), k=d.seed%977, u=hsh(slot,k);
  if(u>=g.p)return null;
  const v=hsh(slot+.5,k), rows=d.scr.y1-d.scr.y0+1;
  return {ch:"#?%&"[Math.floor(v*4)], eye:hsh(slot,k+.5)<.5, row:g.row&&v<.6?d.scr.y0+Math.floor(hsh(k,slot)*rows):-1};
}
const glitchFace=(face,g)=>g?Object.assign({},face,g.eye?{eyes:[g.ch,face.eyes[1]]}:{mouth:g.ch}):face;
// a lit row of the screen: the screen's own colour, pulled a third of the way to the colour of the face
const glitchRow=(d,c)=>[0,1,2].map(i=>Math.round(c[i]+(d.faceRGB[i]-c[i])*.33));
