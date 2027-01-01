import test from 'node:test';
import assert from 'node:assert/strict';
import {rideCardFinding,renderJourneySummary} from '../pwa/journey-summary.js';
import {discoverRide, qSegments} from '../pwa/discovery.js';
import {passengerReplay} from '../pwa/passenger.js';
import {cropRect} from '../pwa/avatar.js';

function drive(values) {
  return {journey:{duration_s:values.length,mode:'car'},timeline:values.map((n,t)=>({t,nausea_proxy:n})),events:[]};
}
const constant = (n,q) => Array(n).fill(q);

test('Two exceptions in an otherwise calm trip are separate even without GPS',()=>{
  const mild = drive([10,30,10,10,10,10,50,10,10,10]);
  assert.equal(discoverRide(mild).kind,'distribution');
  const pronounced = drive([10,60,10,10,10,10,90,10,10,10]);
  const finding = discoverRide(pronounced);
  assert.equal(finding.calm,80);
  assert.deepEqual(finding.moments.map(m=>m.start),[1,6]);
  pronounced.timeline[2].nausea_proxy=70;
  assert.equal(discoverRide(pronounced).moments[0].end,2);
  pronounced.handlingWindows=[{start_s:5.8,end_s:6.1}];
  assert.equal(discoverRide(pronounced).moments.length,1);
});

test('Gaps, loose mounts, interrupted recordings and sparse streams limit claims',()=>{
  const d = drive(constant(60,45));
  assert.equal(discoverRide(d).kind,'sustained');
  d.timeline[29].nausea_proxy=null;
  d.timeline[30].nausea_proxy=null;
  assert.notEqual(discoverRide(d).kind,'sustained');
  assert.equal(discoverRide({...d, fingerprint:{mount_stability:{likely_handheld:true}}}).kind,'limited');
  assert.equal(discoverRide({...d, journey:{...d.journey,interrupted:true}}).kind,'limited');
  assert.equal(discoverRide({...d,timeline:d.timeline.slice(25)}).kind,'limited');
  assert.equal(discoverRide(drive([])).kind,'limited');
});

test('A change in the final third links both comparable intervals',()=>{
  const d=drive([...constant(80,10),...constant(40,40)]);
  const result=discoverRide(d);
  assert.equal(result.kind,'contrast');
  assert.deepEqual(result.moments.map(m=>m.start),[0,80]);
  assert.match(result.text,/100%.*0%/);
});

test('Earlier bound leads recall, ignores later peaks, and requires local coverage',()=>{
  const d=drive([...constant(120,10),...constant(30,40),...constant(30,80)]);
  d.journey.passenger_recall={timing:'interval',from:150,to:170};
  const replay=passengerReplay(d.journey,d.timeline);
  const result=discoverRide(d,replay);
  assert.equal(result.kind,'report');
  assert.deepEqual(result.moments,[{start:30,end:150,lead:0}]);
  assert.match(result.text,/0%.*100%/);
  assert.notEqual(discoverRide(d).kind,'report');
  d.handlingWindows=[{start_s:97,end_s:98}];
  assert.equal(discoverRide(d,replay).kind,'missing');
  d.handlingWindows=[];
  d.timeline.splice(100,4);
  assert.equal(discoverRide(d,replay).kind,'missing');
  assert.equal(discoverRide(d,{end:0}).kind,'missing');
});

test('Photo framing remains inside portrait and panoramic originals at the edges',()=>{
  for(const [w,h] of [[400,1200],[3200,360]]) for(const aspect of [2.6,300/135]) {
    for(const x of [0,.5,1]) for(const zoom of [1,4]) {
      const r=cropRect(w,h,aspect,{x,y:1-x,zoom});
      assert.ok(r.left>=0 && r.top>=0 && r.left+r.w<=w+.001 && r.top+r.h<=h+.001);
      assert.ok(Math.abs(r.w/r.h-aspect)<1e-5);
    }
  }
});


test('Missing readings split chart paths and do not count as calm in card evidence',()=>{
  const d=drive([20,null,60,60,10]);
  d.timeline[4].t=7;
  assert.deepEqual(qSegments(d.timeline).map(rows=>rows.length),[1,2,1]);
  assert.equal(rideCardFinding(d).calm,50);
  assert.equal(rideCardFinding(drive([])).median,null);
});

test('Shared finding ignores reports, notes, legacy verdicts and labels',()=>{
  const d=drive(constant(60,40));
  const before=rideCardFinding(d);
  d.journey.passenger_recall={timing:'around',from:30,to:30};
  d.journey.annotations=[{text:'feel_queasy',t:22}];
  d.journey.notes='PRIVATE';
  d.verdict={key_factor:'Aggressive'};
  assert.deepEqual(rideCardFinding(d),before);
});

test('Modes preserve findings, keep symptom timing optional and avoid unsupported causes',()=>{
  const node = () => ({
    children:[], style:{}, setAttribute(){},replaceChildren(){},
    append(...nodes){this.children.push(...nodes)},
    get text(){return this.textContent || this.children.map(child=>child.text).join(' ')}
  });
  const previous = globalThis.document;
  globalThis.document = {createElement:node};
  try {
    const d=drive(constant(120,15));
    d.events=[];
    Object.assign(d.journey,{mount_confirmed:true,mount_placement:'console_rigid'});
    d.fingerprint={available:true,metric_version:2,target_fs_hz:40,mount_placement:'console_rigid',
      psd:{urban:{windows:12,steady_gated:true,rms_1_2:.14,rms_wf:.05,rms_2_20:1,upper_hz:19.2}},quality:{}};
    d.buildup=constant(120,130);
    function summary(motion,advanced) {
      const box=node();
      renderJourneySummary(box,d,{motion,advanced,format:t=>String(t)});
      return box.children[0].text;
    }
    const text=summary(true,false);
    assert.match(text,/vertical vibration/);
    assert.match(text,/130%/);
    assert.doesNotMatch(text,/sway|no bumps|aggressive|defect/i);
    d.journey.passenger_recall={timing:'interval',from:90,to:99};
    for (const advanced of [false,true]) {
      assert.match(summary(true,advanced),/90–99.*earliest time/);
      assert.doesNotMatch(summary(false,advanced),/report|onset|buildup/i);
    }
  } finally { globalThis.document=previous; }
});
