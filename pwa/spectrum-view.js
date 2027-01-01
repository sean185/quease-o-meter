import { analyzeSpectra } from './spectra.js';

const colors=['#440154','#472c7a','#3b528b','#2c718e','#21918c','#27ad81','#5ec962','#addc30','#fde725'];
const palette=Array.from({length:256},(_,i)=>{
  const x=i*8/255,j=Math.min(7,Math.floor(x));
  return [1,3,5].map(k=>Math.round(parseInt(colors[j].slice(k,k+2),16)*(1-x+j)+parseInt(colors[j+1].slice(k,k+2),16)*(x-j)));
});
function median(a){
  a.sort((x,y)=>x-y);
  return a.length?(a[Math.floor(a.length/2)]+a[Math.floor((a.length-1)/2)])/2:null;
}
function distanceFrames(series,section,k){
  if(!section)return series.frames;
  const out=[];
  let i=1,j=0;
  for(let d=0;d<=section.at(-1)[0];d+=2){
    while(section[i][0]<d)i++;
    const a=section[i-1],b=section[i];
    const t=a[k+1]+(b[k+1]-a[k+1])*(d-a[0])/(b[0]-a[0]||1);
    while(j+1<series.frames.length && Math.abs(series.frames[j+1].t-t)<Math.abs(series.frames[j].t-t))j++;
    const frame=series.frames[j];
    out.push(Math.abs(frame.t-t)<Math.max(2,series.seconds/2)?{...frame,d}:{t,d});
  }
  return out;
}

function raster(frames,height){
  const canvas=document.createElement('canvas');
  canvas.width=frames.length;canvas.height=height;
  const ctx=canvas.getContext('2d'),im=ctx.createImageData(canvas.width,height);
  frames.forEach(({pixels},i)=>pixels?.forEach((v,j)=>{
    const p=4*((height-j-1)*frames.length+i);
    im.data.set(palette[v],p); im.data[p+3]=255;
  }));
  ctx.putImageData(im,0,0);
  return canvas;
}

function draw(panel,frac,format,matched){
  const {canvas,frames,image,series,readout}=panel;
  const width=canvas.clientWidth,ratio=Math.min(devicePixelRatio,2),w=width-52;
  if(w<40)return;
  const style=getComputedStyle(canvas),color=k=>style.getPropertyValue('--'+k).trim();
  canvas.width=width*ratio;canvas.height=202*ratio;
  const g=canvas.getContext('2d');
  g.scale(ratio,ratio);
  const x=43,y=49,h=125;
  g.font='11px system-ui';g.textAlign='right';g.fillStyle=color('muted');
  g.fillText('km/h',x-6,12);g.fillText('0',x-6,41);g.fillText('Hz',x-6,193);
  const ceiling=Math.max(100,Math.ceil(Math.max(...frames.map(f=>f.speed||0))/20)*20);
  g.fillText(ceiling,x-6,26);
  g.strokeStyle=color('border');g.beginPath();g.moveTo(x,41);g.lineTo(x+w,41);g.stroke();
  g.strokeStyle=color('accent');g.beginPath();g.lineWidth=1.6;
  let pen=false;
  frames.forEach((p,i)=>{
    if(p.speed==null){pen=false;return}
    g[pen?'lineTo':'moveTo'](x+(i+.5)*w/frames.length,41-36*p.speed/ceiling);pen=true;
  });
  g.stroke();
  g.fillStyle=color('surface');g.fillRect(x,y,w,h);
  g.save();g.beginPath();g.rect(x,y,w,h);g.clip();
  g.lineWidth=1;g.strokeStyle=color('muted');g.beginPath();
  for(let i=-h;i<w;i+=7){g.moveTo(x+i,y+h);g.lineTo(x+i+h,y)}
  g.stroke();g.restore();
  g.imageSmoothingEnabled=false;g.drawImage(image,x,y,w,h);
  g.fillStyle=color('muted');
  const {df,start,end}=series;
  for(const tick of (series.seconds===64?[.1,.3,.5,.7,.9]:[1,4,8,12,16,19])){
    g.fillText(tick,x-6,y+h*(end-.5-tick/df)/(end-start)+3);
  }
  const ticks=w<400?3:5;
  for(let i=0;i<=ticks;i++){
    g.textAlign=i===0?'left':i===ticks?'right':'center';
    const f=frames[Math.round(i*(frames.length-1)/ticks)];
    g.fillText(matched?f.d+' m':format(f.t),x+w*i/ticks,194);
  }
  const f=frames[Math.round(frac*(frames.length-1))];
  readout.textContent=[format(f.t),f.speed==null?'':Math.round(f.speed)+' km/h',f.bands?Math.hypot(...f.bands).toFixed(3)+' m/s²':'Excluded'].filter(Boolean).join(' · ');
  for(const [ink,l] of [['#101820',3],['#fff',1]]){
    g.strokeStyle=ink;g.lineWidth=l;g.beginPath();g.moveTo(x+w*frac,1);g.lineTo(x+w*frac,y+h);g.stroke();
  }
}

export function explorer(host,run,format,seek){
  let ids=[],labels=[],revision=0,panels=[],result,matched=false;
  host.innerHTML=`<summary class="acc-summary"><span><svg class="nav-ico section-icon" aria-hidden="true"><use href="#ico-spectrum"/></svg>${host.id === 'labSpectrum' ? 'Explore vibration over time' : 'Vibration analysis'}</span></summary>
    <div class="acc-body spectrum">
      <label>Motion<select class="text-input">
        <option value="ride">Vertical · ride and harshness</option>
        <option value="impact">Vertical · short impacts</option>
        <option value="fastH">Horizontal · acceleration and turns</option>
        <option value="slowV">Vertical · slow heave</option>
        <option value="slowH">Horizontal · slow sway and surge</option>
      </select></label>
      <label hidden>Road section<select class="text-input"></select></label>
      <div class="sub" role="status"></div>
      <div class="spec-summary"></div>
      <label hidden>Jump to<select class="text-input" data-jump></select></label>
      <button class="btn-mini" type="button">Zoom around cursor</button>
      <div class="spec-plots"></div>
      <div class="spec-controls" hidden>
        <label>Inspect <span class="mono"></span><input type="range" min="0" max="10000" value="5000"></label>
        <div class="spec-key">−55 <i></i> −5 dB</div>
        <div class="sub">Power density relative to 1 (m/s²)²/Hz. Hatching marks missing or excluded windows. Slower motion needs longer windows, which blur event timing. Phone proxies only.</div>
      </div>
    </div>`;
  const [mode,section]=host.querySelectorAll('select'),status=host.querySelector('[role=status]');
  const summary=host.querySelector('.spec-summary'),plots=host.querySelector('.spec-plots');
  const jump=host.querySelector('[data-jump]'),zoom=host.querySelector('button');
  let focus=null;
  const controls=host.querySelector('.spec-controls'),slider=host.querySelector('input');
  function paint(){
    if(!panels.length||!host.open)return;
    const frac=slider.value/10000;
    for(const p of panels)draw(p,frac,format,matched);
    const f=panels[0].frames[Math.round(frac*(panels[0].frames.length-1))];
    controls.querySelector('span').textContent=matched?f.d+' m':panels.length===1?format(f.t):'relative journey position';
  }
  function scrub(){
    paint();
    if(seek&&panels.length)seek(panels[0].frames[Math.round(slider.value/10000*(panels[0].frames.length-1))].t);
  }
  function display(){
    const road=result.sections[Number(section.value)];
    matched=!!road;
    plots.replaceChildren();summary.replaceChildren();
    const {seconds,limits}=result.series[0];
    jump.replaceChildren(new Option('Choose a point',''));
    panels=result.series.map((series,k)=>{
      const all=distanceFrames(series,road,k),header=document.createElement('div');
      const center=all[Math.round((focus??.5)*(all.length-1))];
      const extent=matched?50:series.seconds===64?120:series.seconds===1?4:15;
      const frames=focus==null?all:all.filter(f=>Math.abs(matched?f.d-center.d:f.t-center.t)<=extent);
      for(const mark of series.marks){
        if(mark.t<frames[0].t || mark.t>frames.at(-1).t)continue;
        const index=frames.findIndex(f=>f.t>=mark.t);
        jump.add(new Option(labels[k]+' · '+format(mark.t)+' · '+mark.label,index/Math.max(1,frames.length-1)));
      }
      header.className='spec-header';
      const name=document.createElement('strong'),readout=document.createElement('span');
      name.textContent=labels[k];readout.className='mono';
      header.append(name,readout);
      const canvas=document.createElement('canvas');
      canvas.setAttribute('aria-label',labels[k]+' speed and vibration spectrogram');
      plots.append(header,canvas);
      const point=e=>{
        const box=canvas.getBoundingClientRect();
        slider.value=10000*(e.clientX-box.left-43)/(box.width-52);scrub();
      };
      canvas.onpointerdown=e=>{canvas.setPointerCapture(e.pointerId);point(e)};
      canvas.onpointermove=e=>{if(canvas.hasPointerCapture(e.pointerId))point(e)};
      return {series,frames,canvas,readout,image:raster(frames,series.end-series.start)};
    });
    jump.parentElement.hidden=jump.options.length<2;
    zoom.hidden=false;
    zoom.textContent=focus==null?'Zoom around cursor':'Show full span';
    const counts=panels.map(p=>p.frames.filter(f=>f.bands).length);
    status.textContent=seconds+' s Hann windows · '+(matched?'GPS match within 15 m and 10 km/h. Distance follows A. Windows may extend beyond the section.':panels.length===2?'Independent trips, aligned by progress only. '+(result.sections.length?'':'No matched road found.'):'Full journey including stops.')+' '+counts.join(' / ')+' valid positions.';
    const values=limits.slice(1).map((_,i)=>panels.map(p=>median(p.frames.filter(f=>f.bands).map(f=>f.bands[i]))));
    const peak=Math.max(.001,...values.flat());
    summary.innerHTML='<div class="sub">Median RMS · m/s² '+(panels.length===2?' · A / B':'')+'</div>'+values.map((v,i)=>
      '<div class="spec-band"><span>'+limits[i]+'–'+limits[i+1]+' Hz</span><div>'+v.map(x=>'<i style="width:'+100*x/peak+'%"></i>').join('')+'</div><span class="mono">'+v.map(x=>x==null?'—':x.toFixed(3)).join(' / ')+'</span></div>').join('');
    controls.hidden=false;paint();
  }
  async function load(){
    const ticket=++revision;
    focus=null;zoom.hidden=true;jump.parentElement.hidden=true;panels=[];result=null;summary.replaceChildren();plots.replaceChildren();
    section.parentElement.hidden=true;controls.hidden=true;
    if(!host.open)return;
    if(!ids.every(Boolean)||!ids.length||new Set(ids).size!==ids.length){status.textContent='Choose distinct recorded journeys.';return}
    status.textContent='Computing local spectra…';
    const payload={ids,mode:mode.value};
    try{
      const data=await run('spectra',payload).catch(e=>{
        if(e.message==='Worker unavailable'||e.message==='Unknown worker task: spectra')return analyzeSpectra(payload);
        throw e;
      });
      if(ticket!==revision)return;
      result=data;
      section.replaceChildren(new Option('Full journeys','-1'),...data.sections.map((r,i)=>new Option('Section '+(i+1)+' · '+Math.round(r.at(-1)[0])+' m',i)));
      section.parentElement.hidden=!data.sections.length;
      section.value=data.sections.length?'0':'-1';
      display();
    }catch(e){if(ticket===revision)status.textContent=e.message}
  }
  host.ontoggle=load;mode.onchange=load;section.onchange=()=>{focus=null;display()};slider.oninput=scrub;
  jump.onchange=()=>{if(jump.value!==''){slider.value=10000*Number(jump.value);scrub()}};
  zoom.onclick=()=>{
    if(!panels.length)return;
    const anchor=panels[0].frames[Math.round(slider.value/10000*(panels[0].frames.length-1))];
    focus=focus==null?slider.value/10000:null;
    display();
    const frames=panels[0].frames;
    slider.value=10000*frames.findIndex(f=>f.t>=anchor.t)/Math.max(1,frames.length-1);
    paint();
  };
  new ResizeObserver(paint).observe(host);
  return {
    set(next,names){ids=next;labels=names;slider.value=5000;load()},
    follow(t){
      if(!host.open||!panels.length)return;
      const frames=panels[0].frames;
      if(focus!=null&&(t<frames[0].t||t>frames.at(-1).t)){focus=null;display();return this.follow(t)}
      slider.value=10000*(t-frames[0].t)/(frames.at(-1).t-frames[0].t||1);paint();
    }
  };
}
