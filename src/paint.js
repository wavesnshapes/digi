/* ---------- drawing one digi on a canvas ---------- */
const CH=[[],[],[]];
for(let v=0;v<256;v++){CH[0].push(`rgb(${v},0,0)`);CH[1].push(`rgb(0,${v},0)`);CH[2].push(`rgb(0,0,${v})`)}

function paint(ctx,d,o){
  const {cell,ox,oy,ab}=o, rev=o.rev===undefined?H:o.rev, edge=Math.floor(rev), pulse=o.pulse||0;
  // Screen effects (colour split, scanlines, the bright arrival line) are drawn only inside the screen of the head.
  // The head frame and the body are drawn clean. ab is the colour split in pixels, 0 turns the screen effects off.
  const sc=d.scr, SX=ox+sc.x0*cell, SY=oy+sc.y0*cell, SW=(sc.x1-sc.x0+1)*cell, SH=(sc.y1-sc.y0+1)*cell;
  ctx.globalCompositeOperation="lighter";
  for(let y=0;y<H&&y<=edge;y++){
    const rs=o.shift?(o.shift[y]||0):0, inScr=y>=sc.y0&&y<=sc.y1;
    for(let pass=0;pass<(inScr?2:1);pass++){ // 0 everything but the screen, 1 the screen cells, kept inside the screen
      const scr=pass===1;
      if(scr){ctx.save();ctx.beginPath();ctx.rect(SX+rs*cell,oy+y*cell,SW,cell);ctx.clip()}
      for(let p=0;p<3;p++){
        const off=scr?(p-1)*ab:0;
        for(let x=0;x<24;x++){
          const id=d.G[y][x]; if(!id||(id===10)!==scr)continue;
          const c=d.rgb[y][x]; let v=c[p];
          if(scr&&y===edge&&rev<H)v=255;
          else if(scr&&o.gl===y)v=glitchRow(d,c)[p];
          else if(id===7||(id===3&&d.rar>=3)||(id===6&&d.rar>=2))v=Math.round(v+(255-v)*pulse*(id===7?1:.55));
          else if(id===11&&o.flick)v=p===0?255:p===1?Math.round(110+Math.random()*130):30;
          ctx.fillStyle=CH[p][v];
          ctx.fillRect(ox+(x+rs)*cell+off,oy+y*cell,cell,cell);
        }
      }
      if(scr)ctx.restore();
    }
  }
  if(rev>d.scr.y1+1){
    const f=o.face||d.face, s=d.scr;
    const X=ox+s.x0*cell, Y=oy+s.y0*cell, W=(s.x1-s.x0+1)*cell, Hh=(s.y1-s.y0+1)*cell, cx=X+W/2;
    const it=[], talk=o.say; let ey, fs;
    if(f.line&&!talk){fs=Math.min(Hh*.62,W/3.8);ey=Y+Hh*.55;it.push([f.eyes[0],cx-W*.27,ey,fs],[f.eyes[1],cx+W*.27,ey,fs],[f.mouth,cx,ey+fs*.06,fs*.9])}
    else{fs=Math.min(Hh*.46,W/4);ey=Y+Hh*.4;it.push([f.eyes[0],cx-W*.22,ey,fs],[f.eyes[1],cx+W*.22,ey,fs]);if(!talk)it.push([f.mouth,cx,Y+Hh*.77,fs*.8])}
    const exo=f.line&&!talk?W*.27:W*.22;
    if(f.brow)it.push([f.brow[0],cx-exo,ey-fs*.62,fs*.6],[f.brow[1],cx+exo,ey-fs*.62,fs*.6]);
    if(f.cheek){if(f.cheek!==";")it.push([f.cheek,cx-W*.41,ey+fs*.5,fs*.42]);it.push([f.cheek,cx+W*.41,ey+(f.cheek===";"?-fs*.2:fs*.5),fs*.42])}
    ctx.save();ctx.beginPath();ctx.rect(X,Y,W,Hh);ctx.clip();
    ctx.textAlign="center";ctx.textBaseline="middle";
    for(let p=0;p<3;p++){
      ctx.fillStyle=CH[p][d.faceRGB[p]];
      for(const q of it){ctx.font=`${Math.max(4,Math.round(q[3]))}px ${FONT}`;ctx.fillText(q[0],q[1]+(p-1)*ab,q[2])}
    }
    if(talk){ // the mouth is a ticker: text scrolls right to left in steps
      ctx.font=`${Math.max(8,Math.round(fs*.72))}px ${FONT}`;ctx.textAlign="left";
      const tw=ctx.measureText(talk.text).width, q=cell*.25, fits=tw<=W-cell*2; // needs a cell of breathing room on each side
      // short lines sit still in the middle, long ones scroll
      const x=fits?X+(W-tw)/2:X+W-Math.round(talk.off/q)*q;
      for(let p=0;p<3;p++){ctx.fillStyle=CH[p][d.faceRGB[p]];ctx.fillText(talk.text,x+(p-1)*ab,Y+Hh*.77)}
      if(fits?talk.off>(1500+70*talk.text.length)*.17:x+tw<X)talk.done=true;
    }
    ctx.restore();
  }
  ctx.globalCompositeOperation="source-over";
  if(ab){ // scanlines, on the screen only
    const shown=Math.min(SH,(edge+1-sc.y0)*cell);
    if(shown>0){
      ctx.save();ctx.beginPath();ctx.rect(SX,SY,SW,shown);ctx.clip();
      ctx.fillStyle="rgba(0,0,0,.3)";
      const step=cell/2, th=Math.max(1,cell*.14);
      for(let y=SY;y<SY+SH;y+=step)ctx.fillRect(SX,y,SW,th);
      ctx.restore();
    }
  }
}
