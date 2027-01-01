import { transitDetails, transitLabel, transitMemory } from '../pwa/transit.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { comfortFeedback, resolveExperience, visibility } from '../pwa/experience.js';
import { normalizeGarageState, normalizeJourneyFeedback, isDemoMode } from '../pwa/storage.js';
import { primaryRideTrait } from '../pwa/analysis.js';
import { rideCharacter } from '../pwa/trip-evidence.js';
import { journeySummary, motionContrast } from '../pwa/journey-summary.js';
import { buildPrivacySafeSummary, buildSensorLoggerZip, parseJourneyZip } from '../pwa/zip-export.js';

test('T01 defaults, invalid settings and explicit false values survive two boots', () => {
  for (const returning of [false,true]) {
    for (const old of [null, 'broken', {version:1,detail:'bad',motionFocus:'false'}]) {
      const prefs = resolveExperience(old,returning);
      assert.equal(prefs.detail,returning ? 'advanced' : 'casual');
      assert.equal(prefs.motionFocus,returning);
      assert.deepEqual(resolveExperience(resolveExperience(prefs,true),true),prefs);
    }
  }
});

test('T02 neutral Garage and multiword optional identity survive storage normalization', () => {
  assert.equal(normalizeGarageState(null).vehicle_name,'');
  const raw = {cars:[{vehicle_name:'Old label',brand:'Land Rover',model:'Range Rover Sport'}]};
  const once = normalizeGarageState(raw);
  const twice = normalizeGarageState(once);
  assert.deepEqual(twice,once);
  assert.equal(twice.cars[0].model,'Range Rover Sport');
  assert.equal(twice.vehicle_name,'Old label');
});

const data = {
  journey:{mode:'car',duration_s:180,passenger_recall:{timing:'interval',from:150,to:165}},
  events:[{t:2,type:'surge'},{t:55,type:'bump'},{t:150,type:'bump'}],
  timeline:Array.from({length:181},(_,t)=>({t,nausea_proxy:30}))
};

test('T03 all eight combinations preserve evidence and stored data', () => {
  const before = structuredClone(data);
  const expected = journeySummary(data,false).rows;
  for (const detail of ['advanced','casual']) for (const motionFocus of [false,true]) {
    for (const experimental of [false,true]) {
      const view = visibility({detail,motionFocus,experimental},'car');
      assert.equal(view.advanced,detail === 'advanced');
      assert.equal(view.motion,motionFocus);
      const summary = journeySummary(data,view.motion);
      assert.deepEqual(summary.rows,expected);
      assert.equal(summary.replay !== null,motionFocus);
    }
  }
  assert.deepEqual(data,before);
});

test('T04 comfort is independent of symptoms and excluded from journey exports', async () => {
  for (const v of [0,6,2.5,null,'3']) assert.equal(comfortFeedback(v,'observer'),null);
  const j = {journey_id:'test',mode:'car',started_at_iso:'2020-01-01T00:00:00Z',
    passenger_rating:'queasy',comfort_feedback:comfortFeedback(5,'observer')};
  assert.equal(j.comfort_feedback.value,5);
  assert.ok(!JSON.stringify(buildPrivacySafeSummary(j,null,null)).includes('comfort_feedback'));
  const blob = buildSensorLoggerZip(j,{accel:Array.from({length:12},(_,t)=>({t,x:1,y:2,z:3})),gravity:[],gyro:[],loc:[],mic:[]});
  const parsed = await parseJourneyZip(await blob.arrayBuffer());
  assert.ok(!JSON.stringify(parsed).includes('comfort_feedback'));
});

test('T05 recall uses earliest bound and excludes later events, flags gaps', () => {
  const summary = journeySummary(data,true);
  assert.equal(summary.from,30);
  assert.deepEqual(summary.observed,[data.events[1]]);
  assert.equal(summary.replay.q120,30);
  const sparse = journeySummary({...data,timeline:data.timeline.slice(100)},true);
  assert.equal(sparse.replay.q120,null);
  assert.deepEqual(sparse.replay.profiles,[]);
  assert.equal(journeySummary({...data,journey:{mode:'train'}},true).from,null);
});

test('Transit service, model and generation stay separate and local', async () => {
  const transit = transitDetails('bus',{service:' 190 ',brand:'A',model:'B',generation:'2',fleet:'CANARY',line:'unused'});
  assert.equal(transit.service,'190');
  assert.equal(transit.line,undefined);
  assert.equal(transitDetails('train',{service:'190'}),null);
  assert.equal(transitDetails('car',transit),null);
  assert.equal(transitLabel({mode:'bus',transit:{service:'190'}}),'Bus 190');
  const j = {mode:'bus',transit,journey_id:'test',started_at_iso:'2020-01-01T00:00:00Z'};
  assert.notEqual(transitLabel(j),transitLabel({...j,transit:{...transit,generation:'3'}}));
  const zip = buildSensorLoggerZip(j,{accel:Array.from({length:12},(_,t)=>({t,x:1,y:2,z:3})),gravity:[],gyro:[],loc:[],mic:[]});
  const parsed = await parseJourneyZip(await zip.arrayBuffer());
  for (const exported of [parsed,buildPrivacySafeSummary(j,null,null)]) {
    assert.ok(!JSON.stringify(exported).includes('CANARY'));
  }
});

test('Transit memory respects a blank latest ride and excludes fleet numbers and demos', () => {
  const ride = {mode:'bus',transit:{service:'190',model:'City',fleet:'private'}};
  const journeys = [{...ride,is_sample:true},{...ride,source:'pwa_simulator'},
    {...ride,in_progress:true},{mode:'train',transit:{model:'Metro'}},
    {mode:'bus'},ride,ride];
  assert.deepEqual(transitMemory('bus',journeys),{latest:null,previous:[{service:'190',model:'City'}]});
  assert.equal(transitMemory('train',journeys).latest.model,'Metro');
  assert.equal(ride.transit.fleet,'private');
  assert.equal(transitMemory('bus',[]).latest,null);
});

test('Motion bands cannot masquerade as passenger reports on cached sample journeys', () => {
  const sample = {is_sample:true,passenger_rating:'Watch'};
  assert.equal(normalizeJourneyFeedback(sample).passenger_rating,null);
  assert.equal(sample.passenger_rating,'Watch');
  for (const passenger_rating of ['fine','queasy','puked']) {
    assert.equal(normalizeJourneyFeedback({...sample,passenger_rating}).passenger_rating,passenger_rating);
  }
});

test('Tips default on and stay independent of detail and motion focus', () => {
  assert.equal(resolveExperience(null,false).showTips,true);
  const pref = resolveExperience({version:1,showTips:false},true);
  assert.equal(pref.showTips,false);
  assert.equal(pref.detail,'advanced');
  assert.equal(pref.motionFocus,true);
});

test('P14 Demo mode defaults off outside browser demo session', () => {
  assert.equal(isDemoMode(), false);
});

test('Primary ride traits require a measured ratio and eligible urban evidence', () => {
  for (const value of [null, undefined, NaN, Infinity, -1, 1]) assert.equal(primaryRideTrait(value), null);
  assert.equal(primaryRideTrait(.98), 'Firm primary ride');
  const journey = {mode:'car',mount_confirmed:true,mount_placement:'console_rigid'};
  const urban = {windows:12,steady_gated:true,rms_1_2:.14,rms_wf:.05,rms_2_20:.28,upper_hz:19.2,ratio_1_2_to_2_4:1.15};
  const fp = {available:true,metric_version:2,target_fs_hz:40,mount_placement:'console_rigid',psd:{urban},quality:{}};
  assert.equal(rideCharacter(journey,fp)?.label,'Soft body-float bias');
  assert.equal(rideCharacter({...journey,raw_imu_archived:true,archived_fingerprint:fp},null)?.ratio,1.15);
  assert.equal(rideCharacter({...journey,mount_confirmed:false},fp),null);
  assert.equal(rideCharacter({...journey,mode:'bus'},fp),null);
  urban.steady_gated=false;
  assert.equal(rideCharacter(journey,fp).steady,false);
  urban.windows=1;
  assert.equal(rideCharacter(journey,fp),null);
});

test('Equal calm shares distinguish mild readings from pronounced readings', () => {
  const calm = Array(8).fill(20);
  assert.match(motionContrast([...calm,30,59]),/80%.*none in Rough/);
  assert.match(motionContrast([...calm,60,90]),/80%.*Two readings reached Rough/);
});
