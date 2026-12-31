import { auditSampling, detectBuzzWindows, distMeters, fftRadix2, filterAccurateGps, resampleUniform, splitVertHoriz } from './analysis.js';
import { getJourney, getRawStreamRows } from './storage.js';

// Matched spectra share a clock rate. Single rides retain clean native sampling.
export function spectra(acc, gravity, gyro, loc, mode, shared = false) {
  const slow = mode.startsWith('slow');
  const horizontal = mode.endsWith('H');
  const seconds = slow ? 64 : mode === 'impact' ? 1 : 4;
  if (acc.length < 32 || gravity.length < 2) throw Error('Raw acceleration and gravity are required. Archived rides may lack these streams.');
  const sampling = auditSampling(acc);
  const fs = shared ? 40 : sampling.mean_hz;
  if (!Number.isFinite(fs) || fs>1000 || !(fs >= 10) || sampling.mean_hz < (slow ? 10 : 40)) throw Error('Sampling rate too low for this frequency range.');
  const uniform = shared || sampling.frame_drop_pct > 5 || sampling.rate_ratio > 1.05;
  const {vert, horiz} = splitVertHoriz(acc, gravity);
  const excluded = detectBuzzWindows(acc, gravity, gyro, loc, {precomputed:{vert,horiz}});
  for (const rows of [acc,gravity]) {
    for (let i=1;i<rows.length;i++) {
      if (rows[i].t - rows[i-1].t > .25) excluded.push({start_s:rows[i-1].t,end_s:rows[i].t});
    }
  }
  const t = acc.map(p=>p.t);
  const grid = values => uniform ? resampleUniform(t,values,fs).vs : values;
  const axes = horizontal ? ['x','y','z'].map(key=>{
    let j=0;
    return grid(Float32Array.from(acc,(a,i)=>{
      while(j+1<gravity.length && Math.abs(gravity[j+1].t-a.t)<Math.abs(gravity[j].t-a.t)) j++;
      const g=gravity[j];
      return a[key]-vert[i]*g[key]/(Math.hypot(g.x,g.y,g.z)||1);
    }));
  }) : [grid(vert)];
  const length=Math.round(seconds*fs), n=2**Math.ceil(Math.log2(length));
  const hop=Math.max(1,Math.round(fs*(slow?2:mode==='impact'?.1:.5)),Math.ceil(axes[0].length/6000));
  const win=Float64Array.from({length},(_,i)=>.5-.5*Math.cos(2*Math.PI*i/(length-1)));
  const scale=2/(fs*win.reduce((s,v)=>s+v*v,0));
  const df=fs/n, lo=slow?.05:mode==='impact'?1:.5, hi=slow?1:19.2;
  const start=Math.ceil(lo/df), end=Math.ceil(hi/df);
  const limits=slow?[.05,.1,.2,.3,.5,1]:mode==='impact'?[1,2,4,8,10,19.2]:[.5,2,4,8,10,19.2];
  const re=new Float64Array(n),im=new Float64Array(n);
  const frames=[];
  const time=i=>uniform?t[0]+i/fs:t[i];
  for(let s=0;s+length<=axes[0].length;s+=hop) {
    const left=time(s),right=time(s+length-1),mid=(left+right)/2;
    if(left<gravity[0].t || right>gravity.at(-1).t || excluded.some(e=>e.start_s<=right&&e.end_s>=left)){
      frames.push({t:mid});
      continue;
    }
    const power=new Float64Array(end-start);
    for(const v of axes){
      let avg=0;
      for(let i=0;i<length;i++) avg+=v[s+i]/length;
      re.fill(0); im.fill(0);
      for(let i=0;i<length;i++) re[i]=(v[s+i]-avg)*win[i];
      fftRadix2(re,im);
      for(let k=start;k<end;k++) power[k-start]+=(re[k]**2+im[k]**2)*scale;
    }
    const bands=limits.slice(1).map((upper,j)=>{
      let ms=0;
      for(let k=Math.ceil(limits[j]/df); k<Math.ceil(upper/df); k++) ms+=power[k-start]*df;
      return Math.sqrt(ms);
    });
    const pixels=Uint8Array.from(power,v=>Math.max(0,Math.min(255,Math.round((10*Math.log10(v+1e-15)+55)*5.1))));
    frames.push({t:mid,bands,pixels});
  }
  if(!frames.some(f=>f.bands)) throw Error('No usable '+seconds+' s windows. Check recording length, gaps and vibration exclusions.');
  const gps=filterAccurateGps(loc);
  let j=0;
  for(const frame of frames){
    while(j+1<gps.length && Math.abs(gps[j+1].t-frame.t)<Math.abs(gps[j].t-frame.t)) j++;
    const fix=gps[j];
    if(fix && Math.abs(fix.t-frame.t)<=1.5 && Number.isFinite(fix.speed)&&fix.speed>=0) frame.speed=fix.speed*3.6;
  }
  return {frames,limits,seconds,df,start,end};
}

// Use nearby, forward-progressing GPS fixes. Keep discontinuous sections separate.
export function matchRoad(a,b) {
  const eligible=p=>p.speed>=15/3.6 && Number.isFinite(p.lat)&&Number.isFinite(p.lon);
  const clean=list=>filterAccurateGps(list).filter(eligible).map((p,i,all)=>{
    const prev=all[i-1],next=all[i+1];
    if(!prev||!next||next.t-prev.t>4||distMeters(prev.lat,prev.lon,next.lat,next.lon)<4) return null;
    return {...p,angle:Math.atan2(next.lat-prev.lat,(next.lon-prev.lon)*Math.cos(p.lat*Math.PI/180))};
  }).filter(Boolean);
  const cell=p=>[Math.floor(p.lat*4000),Math.floor(p.lon*4000)];
  const lookup=new Map();
  for(const p of clean(b)){
    const k=cell(p).join('/');
    if(!lookup.has(k)) lookup.set(k,[]);
    lookup.get(k).push(p);
  }
  const runs=[];
  for(const p of clean(a)){
    let nearest=15,q=null;
    const [x,y]=cell(p);
    for(let i=x-1;i<=x+1;i++) for(let j=y-1;j<=y+1;j++){
      for(const r of lookup.get(i+'/'+j)||[]){
        if(Math.abs(r.speed-p.speed)*3.6>10||Math.cos(r.angle-p.angle)<Math.cos(Math.PI/6)) continue;
        const d=distMeters(p.lat,p.lon,r.lat,r.lon);
        if(d<nearest){ nearest=d;q=r; }
      }
    }
    if(!q)continue;
    const prev=runs.at(-1)?.at(-1);
    const step=prev?distMeters(p.lat,p.lon,prev.p.lat,prev.p.lon):0;
    if(prev && prev.q===q)continue;
    const split=!prev||p.t-prev.p.t>3||q.t-prev.q.t>3||q.t<=prev.q.t||step>65;
    if(split)runs.push([]);
    runs.at(-1).push({p,q,d:split?0:prev.d+step});
  }
  return runs.filter(r=>r.length>=5&&r.at(-1).d>=60).sort((x,y)=>y.at(-1).d-x.at(-1).d)
    .map(r=>r.map(v=>[v.d,v.p.t,v.q.t]));
}

export async function analyzeSpectra({ids,mode}){
  const series=[],routes=[];
  for(const id of ids){
    const rows=await Promise.all(['accel','gravity','gyro','loc'].map(s=>getRawStreamRows(id,s)));
    const analysis=spectra(...rows,mode,ids.length===2);
    const {journey}=await getJourney(id);
    const marks=[];
    for(const a of journey?.annotations||[]){
      if(Number.isFinite(a.t)&&String(a.text).startsWith('feel_')) marks.push({t:a.t,label:a.text.slice(5)});
    }
    const recall=journey?.passenger_recall;
    if(Number.isFinite(recall?.from))marks.push({t:recall.from,label:recall.timing==='interval'?'Onset range start':'Recalled onset'});
    if(recall?.timing==='interval')marks.push({t:recall.to,label:'Onset range end'});
    const gps=filterAccurateGps(rows[3]);
    let last=-Infinity;
    for(let i=2;i<gps.length;i++){
      const p=gps[i],q=gps[i-2],dt=p.t-q.t;
      if(dt>=1&&dt<=3&&q.speed!=null&&p.speed!=null&&(p.speed-q.speed)/dt>=2.5&&q.t-last>6){
        marks.push({t:q.t,label:'Strong acceleration'});
        last=q.t;
      }
    }
    const peaks=analysis.frames.filter(f=>f.bands).sort((a,b)=>Math.hypot(...b.bands)-Math.hypot(...a.bands));
    const top=[];
    for(const p of peaks){
      if(top.every(v=>Math.abs(v.t-p.t)>analysis.seconds)) top.push({t:p.t,label:'High RMS'});
      if(top.length===5) break;
    }
    analysis.marks=marks.concat(top).sort((a,b)=>a.t-b.t);
    series.push(analysis);
    routes.push(rows[3]);
  }
  return {series,sections:ids.length===2?matchRoad(...routes):[]};
}
