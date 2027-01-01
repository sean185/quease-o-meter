import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareReplay, mixVertical } from '../pwa/replay-data.js';

const car={mode:'car',mount_confirmed:true,mount_placement:'console_rigid',motion_source:'GenericSensor'};
function streams(){
  const samples=Array.from({length:1200},(_,i)=>i/40);
  return [
    samples.map(t=>({t,x:0,y:Math.sin(t),z:Math.cos(7*t)+.3*Math.sin(54*t)})),
    samples.map(t=>({t,x:0,y:0,z:9.81})),
    samples.map(t=>({t,x:.1,y:0,z:0})),
    Array.from({length:30},(_,t)=>({t,speed:10-Math.cos(t),accuracy:9}))
  ];
}
test('Replay checks heading, vertical mix reconstruction and coarse speed rejection',()=>{
  const [a,g,w,l]=streams();
  const result=prepareReplay(car,a,g,w,l);
  assert.ok(result.aligned);
  const seg=result.segments[0];
  assert.ok(seg.axes.every(arr=>arr.every(Number.isFinite)));
  assert.ok(seg.axes[0][60]>.9);
  const bands=[0,1,2,3].map(j=>mixVertical(seg,2,[0,1,2,3].map(i=>i===j)));
  seg.raw.forEach((v,i)=>assert.ok(Math.abs(v-bands.reduce((n,row)=>n+row[i],0))<1e-5));
  const coarse=prepareReplay(car,a,g,w,l.map(p=>({...p,accuracy:200})));
  assert.equal(coarse.aligned,false);
  assert.ok(coarse.segments[0].speed.every(Number.isNaN));
  assert.equal(prepareReplay({...car,mount_confirmed:false},a,g,w,l).aligned,false);
});
test('Replay respects acceleration and gyro gaps and missing gravity',()=>{
  const [a,g,w,l]=streams();
  const result=prepareReplay(car,a.filter(p=>p.t<4||p.t>7),g,w.filter(p=>p.t<10),l);
  assert.equal(result.segments.length,2);
  assert.equal(result.segments[1].angularValid.at(-1),0);
  assert.throws(()=>prepareReplay(car,a,[],w,l),/gravity/);
});
test('DeviceMotion alpha rotates around Z and Generic Sensor x stays around x',()=>{
  const s=streams();
  const generic=prepareReplay(car,...s).segments[0];
  const fallback=prepareReplay({...car,motion_source:'DeviceMotion'},...s).segments[0];
  assert.equal(generic.axes[5][200],0);
  assert.ok(Math.abs(fallback.axes[5][200]-180*.1/Math.PI)<.01);
});
