import { isDemoMode } from './storage.js';
import { HZ, loadReplay, mixVertical } from './replay-data.js';

const markup = `
<style>
:host{display:block;min-width:0;color:var(--text);font:14px/1.45 system-ui,sans-serif}
*{box-sizing:border-box}
[hidden]{display:none!important}
button,select,summary,label{font:inherit;cursor:pointer;min-height:44px}
button,select{font-size:13px;font-weight:600;color:inherit;padding:6px 10px;background:var(--canvas-bg);border:1px solid var(--border);border-radius:10px}
button[aria-pressed=true]{color:var(--accent);border-color:var(--accent)}
button:disabled{opacity:.55;cursor:default}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
p{margin:6px 0;color:var(--muted);font-size:13px}
.row,.controls,.overlay,#groups,#presets{display:flex;flex-wrap:wrap;align-items:center;gap:6px}
.row,.overlay{justify-content:space-between}
.controls{margin-top:8px}
#clock{font-variant-numeric:tabular-nums;font-size:13px}
.scene{color-scheme:dark;position:relative;overflow:hidden;background:radial-gradient(ellipse at center,#163748,#091522 78%);color:#eef8ff;border-radius:14px;container-type:inline-size}
canvas{display:block;width:100%}
#world{height:clamp(280px,58cqw,395px);touch-action:none;cursor:grab}
#world:active{cursor:grabbing}
.overlay{position:absolute;top:8px;left:8px;right:8px;flex-wrap:nowrap}
.scene select,.scene button{background:#0b1929dd;color:#eef8ff;border-color:#36536a;min-width:0;padding:4px}
#roadSpeed{position:absolute;bottom:0;left:8px;color:#94e8db;border:0;background:transparent}
.foot{position:absolute;right:10px;bottom:14px;font-size:12px;color:#c6d6ea;pointer-events:none}
#axes{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:5px;margin:8px 0}
#axes button{display:grid;gap:3px;padding:7px 2px;font-size:12px}
#axes button[aria-pressed=true]{background:#0b1929;color:var(--ink);border-color:var(--ink)}
#axes b{font-variant-numeric:tabular-nums}
#trace{border-radius:8px;background:#0c1929;touch-action:none;cursor:crosshair}
#scrub{min-height:44px;width:100%;margin:0;accent-color:var(--accent)}
#mixer{position:fixed;#mixer{position:fixed;inset:auto;margin:0;background:#132235;color:white;border:1px solid #527084;border-radius:14px;width:min(340px,94vw);max-height:85dvh;padding:14px;overflow:auto}
@supports (corner-shape: squircle){
  button,select,.scene,#trace,#mixer{corner-shape:squircle}
  button,select,#trace{border-radius:16px}
  .scene,#mixer{border-radius:24px}
}
#mixer button{background:#192b40;border-color:#60788f}
#mixer p{color:#c3d0dd}
#mixer button[aria-pressed=true]{color:#56e4ca;border-color:#56e4ca}
#bands label{display:flex;align-items:center;gap:8px}
#bands input{width:20px;height:20px;accent-color:#56e4ca}
#bands span{margin-left:auto}
#presets{margin-top:8px}
summary{display:flex;align-items:center;font-weight:600}
summary::after{content:'⌄';margin-left:auto}
details[open] summary::after{content:'⌃'}
#play{background:#56e4ca;color:#061824;border:none;min-width:70px}
#gap{position:absolute;top:45%;left:0;right:0;text-align:center;color:white}
#seats{margin:8px 0;display:flex;gap:6px;flex-wrap:wrap}
#seats select{flex:1;min-width:0}
@media(max-width:450px){.controls button,.controls select{font-size:12px;padding:4px 6px;min-width:44px}.controls{gap:4px}.overlay select{font-size:12px}#play{min-width:60px}#clock{font-size:12px}}
</style>
<p id="status" role="status"></p>
<div id="panel" hidden>
<div class="scene">
<canvas id=world aria-label="Three-dimensional motion indicator. Drag horizontally to orbit, vertically to change elevation. Arrow keys rotate. Home resets the camera." tabindex="0"></canvas>
<div class=overlay><select id=mode aria-label="Visual style"><option>Car + orb</option><option>Orb only</option><option>Car only</option></select><select id=rotate aria-label="Camera"><option value=".57">3D view</option><option value="1.57079633">Front</option><option value="-1.57079633">Rear</option><option value="0">Right</option><option value="3.14159265">Left</option><option value="free" disabled>Free orbit</option></select><select id=gain aria-label="Visual gain"><option value=".5">½× gain</option><option selected value="1">1× gain</option><option value="2">2× gain</option></select></div>
<button id=roadSpeed aria-pressed=true aria-label="Moving ground grid" title="Toggle ground motion · GPS speed and estimated turn rate">GPS</button><div class=foot id=foot></div>
<span id="gap" hidden>Gap in recorded motion</span></div>
<div class="controls">
<button id="prev" aria-label="Previous event">‹ Ev</button><button id="play">▶ Play</button><button id="next" aria-label="Next event">Ev ›</button>
<select id="rate" aria-label="Playback speed"></select><button id="loop" aria-pressed="false">Loop 9s</button>
<span id="clock"></span></div>
<input id="scrub" type="range" min="0" max="1" step="0.025" aria-label="Seek through journey">
<div id="seats"><select id="seat" aria-label="Simulated passenger seat">
<option value="rear">Behind driver</option><option value="middle">Rear centre</option><option value="opposite">Rear opposite</option><option value="front">Front passenger</option><option value="driver">Driver</option></select>
<select id="steering" aria-label="Driver side"><option value="1">Driver right</option><option value="-1">Driver left</option></select></div>
<p>The trail shows two seconds of simulated motion. Seat choice moves the marker. The phone can’t measure each passenger’s movement.</p>
<p id="quality"></p><p id="warning"></p>
<details id="channels"><summary>Motion channels &amp; vertical mixer</summary>
<div class="row"><small>Tap to isolate</small><div id="groups"><button>All</button><button>XYZ</button><button>Rotation</button></div></div>
<div id="axes"></div>
<div class="row"><span id="window"></span><button id="zMix" popovertarget="mixer">Z · Body ▾</button></div>
<div id=mixer popover>
<div class=row><strong>Vertical motion</strong><button popovertarget=mixer popovertargetaction=hide aria-label="Close mixer">Done</button></div>
<div id=presets><button>Body</button><button>Full</button><button>Custom</button></div>
<p id=mixNote></p>
<div id=bands>
<label><input type=checkbox checked>Undulation <span>Below 0.7 Hz</span></label>
<label><input type=checkbox checked>Bounce <span>0.7–2.3 Hz</span></label>
<label><input type=checkbox>Vibration <span>2.3–5 Hz</span></label>
<label><input type=checkbox>Fine vibration <span>Above 5 Hz</span></label>
</div></div>

<canvas id="trace" aria-label="Motion around playback position"></canvas>
<p>Tap the chart to seek. Arrows show estimated acceleration and rotation rates. The car exaggerates rotation. Grid travel is slowed for visibility. Gain changes only the illustration. Drag to orbit or choose a level camera.</p>
</details></div>`;

export function createReplay(host,worker,controls){
 const root=host.querySelector('.replay-content').attachShadow({mode:'open'});
 root.innerHTML=markup;
 const $=id=>root.getElementById(id);
 const muted='#a8bcd0';
 let clip=null,pos=0,theta=.57,elevation=.32;
 let request=null,data=null,journey=null,time=0,duration=0,loop=null,windowStart=0;
 let mask=[true,true,true,true,true,true],preset=0;
 const labels=['X · Surge','Y · Sway','Z · Bounce','Roll rate','Pitch rate','Yaw rate'];
 const inks=['#87adff','#e7bcff','#56e4ca','#ffad76','#ffe37d','#fc91bc'];


  function ctx(id){
   const el=$(id),w=el.clientWidth,h=el.clientHeight,d=Math.min(3,devicePixelRatio||1)
   if(el.width!==Math.round(w*d)||el.height!==Math.round(h*d)){el.width=Math.round(w*d);el.height=Math.round(h*d)}
   let c=el.getContext('2d');c.setTransform(d,0,0,d,0,0);c.clearRect(0,0,w,h);return [c,w,h]
  }
  function sample(arr,i){i=Math.max(0,Math.min(arr.length-1,i));let n=Math.floor(i);return arr[n]+(arr[Math.min(arr.length-1,n+1)]-arr[n])*(i-n)}
  function path(c,pts,col,width=1,fill=null){
   c.beginPath();for(let [x,y] of pts)c.lineTo(x,y)
   if(fill){c.closePath();c.fillStyle=fill;c.fill()}if(col){c.strokeStyle=col;c.lineWidth=width;c.stroke()}
  }
  function circle(c,x,y,r,fill){c.beginPath();c.arc(x,y,r,0,Math.PI*2);c.fillStyle=fill;c.fill()}
  function arrow(c,p,q,color){
   let a=Math.atan2(q[1]-p[1],q[0]-p[0]),size=Math.min(10,Math.hypot(q[1]-p[1],q[0]-p[0])*.76),tip=t=>[q[0]-size*Math.cos(a+t),q[1]-size*Math.sin(a+t)]
   path(c,[p,q],color,3);path(c,[tip(.46),q,tip(-.46)],color,3,color)
  }
  const reduced=matchMedia('(prefers-reduced-motion: reduce)')
  const gridButton=$('roadSpeed')
  gridButton.setAttribute('aria-pressed',String(!reduced.matches))
  reduced.onchange=()=>{if(reduced.matches){gridButton.setAttribute('aria-pressed','false');scene()}}
  function groundTrack(o){
   let x=0,z=0,a=0
   const track={x:new Float32Array(o.speed.length),z:new Float32Array(o.speed.length),a:new Float32Array(o.speed.length)}
   for(let i=0;i<o.speed.length;i++){
    if(i){
     const v=(o.speed[i]+o.speed[i-1])/2
     if(Number.isFinite(v)&&v>=.5){
      const da=(!o.angularValid[i]||!o.angularValid[i-1])?0:(o.axes[5][i]+o.axes[5][i-1])*.5*Math.PI/180/40
      const step=v/3.6*.055/40
      x+=step*Math.cos(a+da/2);z-=step*Math.sin(a+da/2);a+=da
     }
    }
    track.x[i]=x;track.z[i]=z;track.a[i]=a
   }
   return track
  }
  function scene(){
   if(!clip||host.hidden)return;
   const [c,w,h]=ctx('world'),s=Math.min(w/6.25,h/(5.05+Math.sin(elevation)*1.6)),sin=Math.sin(theta),cos=Math.cos(theta),gain=+$('gain').value
   const motionAt=t=>clip.axes.map((a,i)=>mask[i]&&(i<3||clip.angularValid[Math.round(t)])?sample(a,t):0)
   const values=motionAt(pos)
   const rot=(x,y,a)=>[x*Math.cos(a)-y*Math.sin(a),y*Math.cos(a)+x*Math.sin(a)]
   let bodyMode=false
   function transform([x,y,z],[ax,ay,az,roll,pitch,yaw]){
     const lift=.35*Math.tanh(az*.75*gain)
     ;[y,z]=rot(y,z,.33*Math.tanh(roll*gain/7))
     ;[x,y]=rot(x,y,-.25*Math.tanh(pitch*gain/7))
     ;[x,z]=rot(x,z,-.4*Math.tanh(yaw*gain/25))
     return [x+Math.tanh(ax*gain*.4)*.24,y+lift,z-Math.tanh(ay*gain*.4)*.24]
   }
   const ce=Math.cos(elevation),se=Math.sin(elevation)
   function camera(point,motion=values){
    const [x,y,z]=bodyMode?transform(point,motion):point
    const d=z*cos+x*sin
    return [x*cos-z*sin,se*d-ce*y,ce*d+se*y]
   }
   function proj(point,motion=values){
    const [x,y,d]=camera(point,motion),k=s*10/(10-d)
    return [w/2+x*k,h*.525+y*k]
   }
   $('foot').textContent=(elevation<.001?'Level':Math.round(elevation*180/Math.PI)+'° up')+($('mode').selectedIndex===2?' · Wireframe':' · Simulated orb')
   const line=(pts,ink,th=1,fill)=>path(c,pts.map(p=>proj(p)),ink,th,fill)
   c.lineJoin='round';c.lineCap='round'
   c.save()
   c.beginPath();c.rect(0,50,w,h-82);c.clip()
   const enabled=gridButton.getAttribute('aria-pressed')==='true'
   const speed=clip.speed[Math.min(clip.speed.length-1,Math.round(pos))]
   const label=(enabled?'Grid on':'Grid off')+' · '+(Number.isFinite(speed)?Math.round(speed)+' km/h':'GPS —')
   if(gridButton.textContent!==label)gridButton.textContent=label
   const track=clip.track??=groundTrack(clip),t=enabled?pos:0
   const gx=sample(track.x,t),gz=sample(track.z,t),a=sample(track.a,t)
   const ca=Math.cos(a),sa=Math.sin(a)
   const ground=(x,z)=>[x*ca-z*sa,-1,x*sa+z*ca]
   const fade=c.createRadialGradient(w/2,h*.58,0,w/2,h*.58,s*4.6)
   fade.addColorStop(0,'#6ba7c24d');fade.addColorStop(.62,'#548fb035');fade.addColorStop(1,'#39587900')
   for(let n=-12;n<=12;n++){
    const x=n*.5-gx%.5,z=n*.5-gz%.5
    line([ground(x,-6),ground(x,6)],fade)
    line([ground(-6,z),ground(6,z)],fade)
   }
   c.restore()
   bodyMode=true
   if($('mode').selectedIndex!==1){
    const edges=[]
    function rail(pts,weight=1){
     for(let i=1;i<pts.length;i++){
      let a=pts[i-1],b=pts[i],depth=(camera(a)[2]+camera(b)[2])*.5
      edges.push({a,b,depth,weight})
     }
    }
    // Longitudinal profile, each joint specifies half-width and height.
    const profile=[[-2.31,-.43,.85],[-2.34,.08,.92],[-2.19,.34,.91],
     [-1.67,.93,.72],[-1.45,1.00,.71],[.26,1.00,.71],[.50,.92,.73],
     [1.28,.32,.90],[2.03,.19,.87],[2.29,.03,.82],[2.29,-.36,.83],[2.08,-.49,.85]]
    function onSide(i,sign){let [x,y,r]=profile[i];return [x,y,r*sign]}
    for(const sign of [-1,1]){
     const side=i=>onSide(i,sign)
     rail(profile.map((_,i)=>side(i)),1.5)
     rail([side(2),[-.36,.33,.94*sign],side(7)],1.15)
     rail([[-.36,1,.71*sign],[-.36,.33,.94*sign]],1)
     const rim=(x,r)=>Array.from({length:49},(_,j)=>{
       let t=j*Math.PI/24;return [x+r*Math.cos(t),-.53+r*Math.sin(t),sign*.91]
     })
     for(const x of [-1.51,1.48])rail(rim(x,.43),1.25)
     rail([side(0),[-2.02,-.49,.9*sign]],1.2)
     rail([[-1,-.49,.9*sign],[.97,-.49,.9*sign]],1.3)
     for(const x of [-1.51,1.48])rail(Array.from({length:19},(_,j)=>{
       let t=j*Math.PI/18;return [x+.51*Math.cos(t),-.49+.51*Math.sin(t),sign*.91]
     }),.9)
     rail([side(11),[1.99,-.49,.9*sign]],1.1)
    }
    for(const j of [0,2,4,5,7,9,10]){
     let [x,y]=profile[j]
     rail([onSide(j,-1),[x,y+([4,5].includes(j)?.038:0),0],onSide(j,1)],1.18)
    }
    // Reduce visual competition between the far and near edges.
    edges.sort((a,b)=>a.depth-b.depth)
    for(const e of edges){
     const k=.5+.5*Math.tanh(e.depth*1.4)
     const color='rgba('+Math.round(73+115*k)+','+Math.round(151+86*k)+','+Math.round(179+76*k)+','+(.25+.73*k)+')'
     line([e.a,e.b],color,e.weight*(.76+.52*k))
    }
   }
   const seat=$('seat').value,side=Number($('steering').value);
   const front=seat==='front'||seat==='driver';
   const origin=[front ? .34 : -.96,.51,seat==='middle'?0:(seat==='rear'||seat==='driver'?side:-side)*.42];
   function orb(i){
     const d=j=>mask[j]?Math.tanh(sample(clip.lags[j],i)*gain):0;
     return [origin[0]-.52*d(0),origin[1]-.46*d(2),origin[2]+.42*d(1)];
   }
   let [u,v]=proj(orb(pos))
   if($('mode').selectedIndex!==2){
    c.setLineDash([4,5]);line([[-1.4,origin[1],origin[2]],[1.25,origin[1],origin[2]]],'#eefaff70');c.setLineDash([])
    let previous=null
    const trailFrames=2*HZ;
    for(let j=trailFrames;j>=0;j--){
     const t=pos-j
     if(t<0)continue
     const point=proj(orb(t),motionAt(t))
     const strength=1-j/trailFrames
     if(previous){
       path(c,[previous,point],'rgba(147,95,255,'+(.05+.36*strength)+')',4+strength*3);
       path(c,[previous,point],'rgba(245,220,255,'+(.2+.8*strength)+')',1.5+strength*2);
     }
     if(j%10===0&&j>0)circle(c,...point,1.1+strength*1.3,'rgba(255,245,255,'+(.2+.8*strength)+')')
     previous=point
    }
    let r=Math.max(5,s*.1)
    circle(c,u,v,r,'rgba(195,157,255,.28)');
    c.strokeStyle='#f1dfff';c.lineWidth=1.7;c.stroke();

   }
   for(let j=0;j<3;j++){
    let len=1.3*Math.tanh(values[j]*gain*(j===2?1:.38))
    let base=[1.46,.6,0],tip=base.slice()
    tip[[0,2,1][j]]+=j===1?-len:len
    let p=proj(base),q=proj(tip)
    if(Math.hypot(p[0]-q[0],p[1]-q[1])>12)arrow(c,p,q,inks[j])
   }
   for(let j=3;j<6;j++){
    let arc=Math.tanh(values[j]*gain/(j===5?20:6))*1.7
    if(Math.abs(arc)<.13)continue
    let pts=Array.from({length:21},(_,k)=>{let a=arc*k/20,u=Math.cos(a),v=Math.sin(a);return proj(j===3?[0,u*1.32,v*1.32]:j===4?[1.6*u,-1.6*v,0]:[2.45*u,.05,-2.45*v])})
    path(c,pts,inks[j],2.5);arrow(c,pts[14],pts[20],inks[j])
   }
  }

  function lag(arr,j){
    let x=0,v=0,omega=12
    return arr.map(a=>{
     let u=a*(j===2?1.25:.36)
     for(let k=0;k<5;k++){v+=.005*(omega*omega*(u-x)-2*omega*v);x+=.005*v}return x})
   }
  $('roadSpeed').onclick=()=>{
   const b=$('roadSpeed')
   b.setAttribute('aria-pressed',b.getAttribute('aria-pressed')!=='true')
   scene()
  }
  const orbit=(az,el)=>{
   theta=az;elevation=Math.max(0,Math.min(Math.PI/3,el))
   $('rotate').value='free';scene()
  }
  $('rotate').onchange=()=>{
   theta=+$('rotate').value
   elevation=$('rotate').selectedIndex===0 ? .32 : 0
   scene()
  }
  let drag
  $('world').onpointerdown=e=>{
   if(!e.isPrimary||e.button!==0)return
   drag={x:e.clientX,y:e.clientY,az:theta,el:elevation}
   e.target.setPointerCapture(e.pointerId)
  }
  $('world').onpointermove=e=>{
   if(drag&&e.isPrimary)orbit(drag.az+(e.clientX-drag.x)*.012,drag.el+(e.clientY-drag.y)*.006)
  }
  $('world').onlostpointercapture=()=>drag=null
  $('world').onkeydown=e=>{
   const keys={ArrowUp:[0,.08],ArrowDown:[0,-.08],ArrowLeft:[-.1,0],ArrowRight:[.1,0]}
   if(e.key==='Home'){$('rotate').selectedIndex=0;$('rotate').onchange();e.preventDefault()}
   else if(keys[e.key]){e.preventDefault();let [a,b]=keys[e.key];orbit(theta+a,elevation+b)}
  }
  const inputs=Array.from($('bands').querySelectorAll('input'))
  function positionMixer(){
   const m=$('mixer'),b=$('zMix').getBoundingClientRect()
   m.style.left=Math.max(8,Math.min(innerWidth-m.offsetWidth-8,b.right-m.offsetWidth))+'px'
   m.style.top=Math.max(8,Math.min(innerHeight-m.offsetHeight-8,b.top>m.offsetHeight+12?b.top-m.offsetHeight-6:b.bottom+6))+'px'
  }
  function applyPreset(n){
   preset=n
   $('zMix').textContent='Z · '+['Body','Full','Custom'][n]+' ▾'
   Array.from($('presets').children).forEach((b,i)=>b.setAttribute('aria-pressed',i===n))
   $('bands').hidden=n!==2
   $('mixNote').textContent=['Smoothed vertical movement.','All recorded vertical frequencies retained after resampling.','Combine bands in one Z trace. Choose at least one.'][n]
   inputs.forEach(i=>i.disabled=i.checked&&inputs.filter(e=>e.checked).length===1)

   if(clip)updateZ();
   setMask(mask.map((active,i)=>active||i===2));
   if($('mixer').matches(':popover-open'))positionMixer();
  }
  function updateZ(){
   clip.axes[2]=mixVertical(clip.source,preset,inputs.map(i=>i.checked));
   clip.lags[2]=lag(clip.axes[2],2);
  }
  $('mixer').ontoggle=positionMixer
  window.addEventListener('resize',positionMixer)
  Array.from($('presets').children).forEach((b,i)=>b.onclick=()=>applyPreset(i))
  $('bands').onchange=()=>applyPreset(2)
  function setMask(m){
   mask=m
   Array.from($('axes').children).forEach((b,i)=>b.setAttribute('aria-pressed',!!m[i]))
   $('trace').style.height=(Math.max(132,m.filter(Boolean).length*42+18))+'px'
   draw()
  }
  labels.forEach((label,i)=>{
   let b=document.createElement('button');b.style.setProperty('--ink',inks[i]);b.innerHTML=label+'<b></b>';b.onclick=()=>setMask(mask.filter(Boolean).length===1&&mask[i]?[1,1,1,1,1,1]:labels.map((_,j)=>i===j))
   $('axes').append(b)
  })
  Array.from($('groups').children).forEach((b,i)=>b.onclick=()=>setMask(labels.map((_,j)=>!i||(i===1?j<3:j>=3))))

  const clock=t=>Math.floor(t/60)+':'+String(Math.floor(t%60)).padStart(2,'0');
  function chart(){
    const [c,w,h]=ctx('trace');
    const count=mask.filter(Boolean).length;
    const dy=(h-20)/count;
    const x=i=>36+(w-46)*i/360;
    windowStart=Math.max(0,Math.min(clip.raw.length-361,Math.floor(pos)-180));
    $('window').textContent=clock(clip.t+windowStart/HZ)+' – '+clock(clip.t+Math.min(clip.raw.length-1,windowStart+360)/HZ);
    c.font='11px system-ui';
    let row=0;
    clip.axes.forEach((values,j)=>{
      const value=sample(values,pos);
      const available=j<3||clip.angularValid[Math.round(pos)];
      $('axes').children[j].querySelector('b').textContent=available?value.toFixed(j<3?2:1)+(j<3?' m/s²':' °/s'):'—';
      if(!mask[j])return;
      const range=[5,5,preset?3:1.5,10,15,50][j];
      const mid=(row+++.5)*dy;
      c.fillStyle=inks[j];
      c.fillText(['X','Y','Z','Rx','Ry','Rz'][j],2,mid+5);
      c.fillStyle=muted;c.fillText('±'+range,2,mid-8);
      path(c,[[36,mid],[w-10,mid]],'#486073');
      c.save();c.beginPath();c.rect(36,mid-dy/2,w-46,dy);c.clip();
      c.beginPath();
      let pen=false;
      for(let i=windowStart;i<=windowStart+360&&i<values.length;i++){
        if(j>=3&&!clip.angularValid[i]){pen=false;continue}
        const xx=x(i-windowStart),yy=mid-values[i]*dy*.43/range;
        if(pen)c.lineTo(xx,yy);else c.moveTo(xx,yy);
        pen=true;
      }
      c.strokeStyle=inks[j];c.lineWidth=1.7;c.stroke();c.restore();
    });
    const cursor=x(pos-windowStart);
    path(c,[[cursor,0],[cursor,h-20]],'white',1.3);
    for(let k=0;k<9&&windowStart+k*HZ<clip.raw.length;k+=w<450?3:2){
      c.fillStyle=muted;c.fillText(clock(clip.t+windowStart/HZ+k),x(k*HZ)-10,h-4);
    }
  }

  function draw(){
    if(!data||host.hidden||!host.clientWidth)return;
    const segment=data.segments.find(s=>time>=s.t-.025&&time<s.t+s.raw.length/HZ);
    $('clock').textContent=clock(time)+' / '+clock(duration);
    $('scrub').value=time;
    $('gap').hidden=!!segment;
    $('channels').hidden=!segment;
    if(!segment){
      clip=null;
      ctx('world');
      gridButton.hidden=true;
      $('foot').textContent='';
      $('warning').textContent='Seek to a recorded section to continue.';
      return;
    }
    gridButton.hidden=false;
    if(clip?.source!==segment){
      clip={...segment,source:segment,axes:[...segment.axes],lags:segment.axes.slice(0,2).map(lag)};
      updateZ();
    }
    pos=Math.max(0,Math.min(clip.raw.length-1,(time-clip.t)*HZ));
    const contains=w=>w.start_s<=time&&time<=w.end_s;
    const warnings=[];
    if(data.handling.some(contains))warnings.push('Possible phone handling or strong tilt.');
    if(data.buzz.some(contains))warnings.push('Possible phone vibration.');
    if(!clip.angularValid[Math.round(pos)])warnings.push('No rotation readings here.');
    if(clip.limited)warnings.push('Low sampling rate limits fine vibration.');
    $('warning').textContent=warnings.join(' ');
    scene();
    if($('channels').open)chart();
  }

  function clearLoop(){
    loop=null;
    $('loop').setAttribute('aria-pressed','false');
  }
  function seek(t){
    clearLoop();
    controls.pause();
    controls.seek(t);
  }
  $('play').onclick=controls.toggle;
  $('prev').onclick=()=>{clearLoop();controls.event(-1)};
  $('next').onclick=()=>{clearLoop();controls.event(1)};
  $('loop').onclick=()=>{
    if(loop){clearLoop();return}
    const from=Math.max(0,Math.min(time-2.5,duration-9));
    loop={from,to:Math.min(duration,from+9)};
    $('loop').setAttribute('aria-pressed','true');
    controls.seek(from);
  };
  $('scrub').oninput=()=>seek(+$('scrub').value);
  $('rate').innerHTML=controls.rate.innerHTML;
  $('rate').onchange=()=>controls.speed(+$('rate').value);
  $('mode').onchange=$('seat').onchange=$('steering').onchange=draw;
  $('channels').ontoggle=draw;
  $('trace').onpointerdown=e=>{
    if(!clip)return;
    const fraction=(e.offsetX-36)/Math.max(1,e.target.clientWidth-46);
    seek(clip.t+Math.max(0,Math.min(clip.raw.length-1,windowStart+360*fraction))/HZ);
  };
  new ResizeObserver(draw).observe($('world'));
  function reset(next){
    request=null;data=null;clip=null;journey=next;time=0;
    clearLoop();
    $('panel').hidden=true;
    $('status').textContent='';
    host.hidden=true;
    if($('mixer').matches(':popover-open'))$('mixer').hidePopover();
  }
  async function show(visible){
    host.hidden=!visible;
    if(host.hidden){
      clearLoop();
      if($('mixer').matches(':popover-open'))$('mixer').hidePopover();
      return;
    }
    if(!journey||request)return;
    if(!duration){$('status').textContent='No timed journey available for replay.';return}
    if(data){if(+controls.rate.value>1)controls.speed(1);draw();return}
    if(journey.raw_imu_archived){
      $('status').textContent='Raw motion was archived. The journey timeline is still available.';
      return;
    }
    const key=request={};
    $('status').textContent='Preparing motion from this recording…';
    const meta={journey_id:journey.journey_id,mode:journey.mode,mount_confirmed:journey.mount_confirmed,
      mount_placement:journey.mount_placement,motion_source:journey.motion_source};
    try{
      const result=isDemoMode()?await loadReplay(meta):await worker('motionReplay',meta).catch(err=>{
        if(err.message==='Worker unavailable')return loadReplay(meta);
        throw err;
      });
      if(request!==key)return;
      data=result;
      $('status').textContent='';
      $('panel').hidden=false;
      const measured=data.aligned&&data.gyroKnown;
      const names=data.aligned?['Surge','Sway']:['Phone A','Phone B'];
      const rates=measured?['Roll','Pitch','Yaw']:['Rate X','Rate Y','Rate Z'];
      [...names,'Bounce',...rates].forEach((name,i)=>$('axes').children[i].firstChild.textContent=name);
      $('quality').textContent=(data.aligned?'Estimated vehicle axes. ':'Phone-relative axes. Vehicle heading unconfirmed. ')+
        (measured?'Rotation rates can include tilt and turn effects.':'Rotation axes are illustrative. ')+
        (data.mounted?'':'Mount unconfirmed. ')+(journey.is_sample?'Sample recording.':'');
      $('mode').selectedIndex=journey.mode==='car'?0:1;
      $('seats').hidden=journey.mode!=='car';
      if(!host.hidden && +controls.rate.value>1)controls.speed(1);
      $('rate').value=controls.rate.value;
      setMask([1,1,1,1,1,1]);
      applyPreset(0);
    }catch(err){
      if(request===key)$('status').textContent=err.message+' Switch to Timeline.';
    }finally{if(request===key)request=null}
  };
  return {
    reset, show,
    follow(t,total){
      duration=total;
      $('scrub').max=total;
      time=t;
      if(loop&&(t<loop.from||t>loop.to))clearLoop();
      draw();
    },
    frame(t){time=t;draw()},
    wrap(t){return loop&&t>=loop.to?loop.from:t},
    playing(on){$('play').textContent=on?'Ⅱ Pause':'▶ Play'},
    speed(v){$('rate').value=String(v)}
  };
}
