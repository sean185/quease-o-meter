import test from 'node:test';
import assert from 'node:assert/strict';
import { eligibleCarRide, pressureValues } from '../pwa/vehicle-match.js';
import { pressureGroup } from '../pwa/analysis.js';

const cars = [{car_id:'one', vehicle_name:'Car'}, {car_id:'two', vehicle_name:'Car'}];
const journey = {mode:'car', car_id:'one', mount_confirmed:true, mount_placement:'console_rigid', tyre_pressure_kpa:270};
const steady = {windows:10, steady_gated:true, rms_1_2:.13, rms_wf:.04, rms_2_20:.22};
const fp = {available:true, metric_version:2, target_fs_hz:40, mount_placement:'console_rigid',
  psd:{urban:steady, highway:{...steady, rms_2_20:.5}},
  body_compliance:{manoeuvres:2, corner_roll_dps_per_ms2:1.4}};

test('setup groups respect recorded pressure, vehicle identity and mount confirmation', () => {
  assert.deepEqual(pressureValues([journey,journey,{tyre_pressure_kpa:250},{tyre_pressure_kpa:null},
    {tyre_pressure_kpa:-1},{tyre_pressure_kpa:'250'},{}]), [250,270]);
  assert.ok(eligibleCarRide(journey,cars,'one'));
  for (const patch of [{mode:'bus'},{car_id:'two'},{car_id:null,vehicle_name:'Car'},
    {is_test_car:true},{is_sample:true},{in_progress:true},{interrupted:true},{source:'pwa_simulator'},
    {mount_confirmed:false},{mount_placement:'handheld'}]) {
    assert.equal(eligibleCarRide({...journey,...patch},cars,'one'),false);
  }
});

test('pressure comparison uses only complete steady windows in the chosen band', () => {
  const group = (band, ...fps) => pressureGroup(fps.map(fp=>({journey,fp})), 'console_rigid', band);
  const urban = group('urban',fp);
  const highway = group('highway',fp);
  assert.ok(urban.card.stats[2].score > highway.card.stats[2].score);
  assert.equal(urban.card.confidence.tier,'provisional');
  assert.equal(group('urban',fp,{...fp,body_compliance:null}).card.stats[1].evidence.count,1);
  for (const patch of [{target_fs_hz:60},{metric_version:1},{mount_placement:'dash_vent'},
    {mount_stability:{likely_handheld:true}},{psd:{highway:steady}},
    {psd:{urban:{...steady,steady_gated:false}}},{psd:{urban:{...steady,rms_wf:null}}}]) {
    assert.equal(group('urban',{...fp,...patch}).rides.length,0);
  }
});
