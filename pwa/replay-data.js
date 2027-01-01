import { Biquad } from './dsp.js';
import { detectBuzzWindows, detectHandlingWindows, filterAccurateGps, resampleUniform } from './analysis.js';
import { getRawStreamRows } from './storage.js';

export const HZ = 40;
const dot = (a,b) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const cross = ([x,y,z],[a,b,c]) => [y*c-z*b,z*a-x*c,x*b-y*a];
const unit = a => { const n = Math.hypot(...a); return n > 1e-6 ? a.map(x=>x/n) : null; };
const vec = p => [p.x,p.y,p.z];
const valid = p => [p.t,p.x,p.y,p.z].every(Number.isFinite);
const project = (a,u) => a.map((x,i)=>x-dot(a,u)*u[i]);

// Streams are timestamped independently. Never stretch a fix across a pause.
function nearest(rows, tolerance) {
  let i=0;
  return t=>{
    while(i+1<rows.length && Math.abs(rows[i+1].t-t)<=Math.abs(rows[i].t-t)) i++;
    return rows[i] && Math.abs(rows[i].t-t)<=tolerance ? rows[i] : null;
  };
}
function smooth(values, cutoff) {
  const out=Float32Array.from(values);
  for(let pass=0;pass<2;pass++){
    const filter=Biquad.lowpass(cutoff,HZ);
    for(let i=0;i<out.length;i++) out[i]=filter.step(out[i]);
    out.reverse();
  }
  return out;
}

// Estimate forward from speed changes, then check the direction independently
// in each half. Without sufficient agreement, use the phone's projected axes.
function heading(rows,loc,up) {
  const groups=[[],[]];
  const middle=(rows[0].t+rows.at(-1).t)/2;
  let k=0;
  for(let i=0;i+2<loc.length;i+=2){
    const a=loc[i], b=loc[i+2], dt=b.t-a.t, dv=(b.speed-a.speed)/dt;
    if(dt<1.6||dt>2.4||Math.abs(dv)<.35)continue;
    if(Number.isFinite(a.bearing)&&Number.isFinite(b.bearing)&&
       Math.cos((b.bearing-a.bearing)*Math.PI/180)<.98)continue;
    while(k<rows.length&&rows[k].t<a.t)k++;
    const sum=[0,0,0];
    let n=0, prev=a.t, broken=false;
    for(let j=k;j<rows.length&&rows[j].t<b.t;j++){
      const r=rows[j];
      if(r.t-prev>.25)broken=true;
      prev=r.t;
      for(let q=0;q<3;q++)sum[q]+=r.force[q];
      n++;
    }
    if(n>=16&&!broken&&b.t-prev<=.25)groups[+(a.t>=middle)].push({v:project(sum.map(x=>x/n),up),dv});
  }
  if(groups.some(g=>g.length<3))return null;
  const fit=g=>unit([0,1,2].map(j=>g.reduce((s,r)=>s+r.v[j]*r.dv,0)));
  const [a,b]=groups.map(fit);
  if(!a||!b||dot(a,b)<.94)return null;
  const agrees=(g,f)=>{
    let xy=0,xx=0,yy=0;
    for(const r of g){const x=dot(f,r.v);xy+=x*r.dv;xx+=x*x;yy+=r.dv*r.dv;}
    return xy>.7*Math.sqrt(xx*yy);
  };
  return agrees(groups[0],b)&&agrees(groups[1],a)?fit(groups.flat()):null;
}

export function prepareReplay(journey,acc,gravity,gyro,gps) {
  const loc=filterAccurateGps(gps).filter(p=>Number.isFinite(p.speed)&&p.speed>=0&&Number.isFinite(p.t));
  const grav=nearest(gravity.filter(valid),.12);
  const angular=nearest(gyro.filter(valid),.08);
  const rows=[];
  const mean=[0,0,0];
  for(const p of acc){
    if(!valid(p)||p.t<0||(rows.length && p.t<=rows.at(-1).t))continue;
    const g=grav(p.t),u=g&&unit(vec(g));
    if(!u)continue;
    const w=angular(p.t);
    // Legacy DeviceMotion stores alpha, beta, gamma in x, y, z order.
    const rate=!w?null:journey.motion_source==='DeviceMotion'?[w.y,w.z,w.x]:vec(w);
    const force=vec(p).map((x,j)=>x+9.81*u[j]);
    for(let j=0;j<3;j++)mean[j]+=u[j];
    rows.push({t:p.t,u,force,vertical:dot(vec(p),u),rate});
  }
  const up=unit(mean);
  if(!up||rows.length<20)throw Error('No usable acceleration and gravity recorded together.');
  const mounted=journey.mode==='car'&&journey.mount_confirmed===true&&
    ['console_rigid','dash_vent'].includes(journey.mount_placement);
  const forward=mounted?heading(rows,loc,up):null;
  const x=forward||unit(project([0,1,0],up))||unit(project([1,0,0],up));
  const y=cross(up,x);
  const fix=nearest(loc,1.1);
  const buzz=detectBuzzWindows(acc,gravity,gyro,loc);
  const handling=detectHandlingWindows(gravity,gyro);
  const segments=[];
  let start=0;
  for(let end=1;end<=rows.length;end++){
    if(end<rows.length&&rows[end].t-rows[end-1].t<=.25)continue;
    const part=rows.slice(start,end);start=end;
    const t=part[0].t, span=part.at(-1).t-t;
    if(span<.75||(part.length-1)/span<10)continue;
    const times=part.map(r=>r.t);
    const res=fn=>resampleUniform(times,part.map(fn),HZ).vs;
    const raw=res(r=>r.vertical);
    const body=smooth(raw,3.2), base=smooth(raw,.32);
    for(let i=0;i<body.length;i++)body[i]-=base[i];
    const axes=[x,y].map(dir=>smooth(res(r=>dot(r.force,dir)),3.2));
    axes.push(body);
    for(const dir of [x,y,null]){
      const rates=res(r=>!r.rate?0:(dir?dot(project(r.rate,r.u),dir):dot(r.rate,r.u))*180/Math.PI);
      axes.push(smooth(rates,dir?3.2:1.5));
    }
    const nearestRow=nearest(part,.125);
    const speed=new Float32Array(raw.length);
    const angularValid=new Uint8Array(raw.length);
    for(let i=0;i<raw.length;i++){
      const time=t+i/HZ;
      speed[i]=(fix(time)?.speed??NaN)*3.6;
      angularValid[i]=+!!nearestRow(time)?.rate;
    }
    segments.push({t,raw,axes,speed,angularValid,lows:[.7,2.3,5].map(f=>smooth(raw,f)),
      limited:(part.length-1)/span<39});
  }
  if(!segments.length)throw Error('Replay needs continuous acceleration and gravity at 10 Hz or more.');
  return {segments,aligned:!!forward,mounted,handling,buzz,gyroKnown:!!journey.motion_source};
}

export function mixVertical(segment,mode,enabled){
  if(mode===0)return segment.axes[2];
  if(mode===1||enabled.every(Boolean))return segment.raw;
  const [a,b,c]=segment.lows;
  return segment.raw.map((v,i)=>(enabled[0]?a[i]:0)+(enabled[1]?b[i]-a[i]:0)+
    (enabled[2]?c[i]-b[i]:0)+(enabled[3]?v-c[i]:0));
}

export async function loadReplay(journey){
  const streams=await Promise.all(['accel','gravity','gyro','loc'].map(name=>getRawStreamRows(journey.journey_id,name)));
  return prepareReplay(journey,...streams);
}
