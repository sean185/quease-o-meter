import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_METER_CONFIG,
  LiveMeter,
  horizontalAccelMag,
  percentile,
  recomputeBuildup,
  replayTimelineFromRaw
} from '../pwa/dsp.js';
import {
  annotateEventsWithInfra,
  auditSampling,
  buildJourneyVerdict,
  computeCarFingerprint,
  computeDriverStyle,
  computeVibBands,
  detectEvents,
  detectHandlingWindows,
  detectMicRouteShift,
  discoverSegments,
  filterAccurateGps,
  gpsAtTime,
  splitVertHoriz
} from '../pwa/analysis.js';
import { buildSensorLoggerZip, parseJourneyZip } from '../pwa/zip-export.js';

function makeSyntheticRide(durationS = 30, fs = 60) {
  const n = Math.floor(durationS * fs);
  const accel = new Array(n);
  const gravity = new Array(n);
  const gyro = new Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / fs;
    const ax = 0.25 * Math.sin(2 * Math.PI * 0.25 * t) + 0.08 * Math.sin(2 * Math.PI * 2.5 * t);
    const ay = 0.15 * Math.cos(2 * Math.PI * 0.3 * t);
    const bump = (Math.abs(t - 10.0) < 0.05) ? 3.5 : 0;
    const az = 0.35 * Math.sin(2 * Math.PI * 6.0 * t) + 0.2 * Math.sin(2 * Math.PI * 14.0 * t) + bump;
    accel[i] = { time_ns: String(Math.round(t * 1e9)), t, x: ax, y: ay, z: az };
    gravity[i] = { time_ns: String(Math.round(t * 1e9)), t, x: 0, y: 0, z: 9.81 };
    gyro[i] = { time_ns: String(Math.round(t * 1e9)), t, x: 0.02 * Math.sin(t), y: 0.01, z: 0.01 };
  }
  const loc = [];
  for (let s = 0; s <= durationS; s++) {
    loc.push({
      time_ns: String(s * 1e9),
      t: s,
      lat: 1.3000 + s * 0.00012,
      lon: 103.8500 + s * 0.00005,
      speed: s < 5 ? 0.1 : 18.0,
      bearing: 22,
      altitude: 10,
      accuracy: s === 15 ? 450 : 6
    });
  }
  return { accel, gravity, gyro, loc };
}

test('precomputed splitVertHoriz + auditSampling produces identical analysis results', () => {
  const { accel, gravity, gyro, loc } = makeSyntheticRide(30, 60);
  const timeline = replayTimelineFromRaw(accel, gravity, [], DEFAULT_METER_CONFIG);
  const precomputed = { ...splitVertHoriz(accel, gravity), sampling: auditSampling(accel) };

  assert.deepEqual(
    computeVibBands(accel, gravity, { precomputed }),
    computeVibBands(accel, gravity)
  );
  assert.deepEqual(
    computeDriverStyle(accel, gravity, { precomputed }),
    computeDriverStyle(accel, gravity)
  );
  assert.deepEqual(
    detectEvents(accel, gravity, timeline, { precomputed }),
    detectEvents(accel, gravity, timeline)
  );
  assert.deepEqual(
    computeCarFingerprint(accel, gravity, gyro, loc, { precomputed }),
    computeCarFingerprint(accel, gravity, gyro, loc)
  );
});

test('gpsAtTime binary search skips coarse tunnel fixes (>100m) and finds nearest accurate fix', () => {
  const { loc } = makeSyntheticRide(30, 60);
  const at15 = gpsAtTime(loc, 15.0, 5.0);
  assert.ok(at15, 'should fall back to adjacent accurate fix');
  assert.ok(at15.accuracy <= 100);
  assert.notEqual(at15.t, 15);
  assert.equal(gpsAtTime(loc, 100.0, 5.0), null);
});

test('annotateEventsWithInfra matches humps within radius using bounding-box pre-check', () => {
  const { loc } = makeSyntheticRide(20, 60);
  const cleanLoc = filterAccurateGps(loc);
  const fix10 = gpsAtTime(cleanLoc, 10.0, 5.0);
  const infra = {
    layers: {
      RoadHump: [[1.45, 103.99], [fix10.lat + 0.00005, fix10.lon]],
      SpeedRegulatingStrip: [[1.20, 103.70]]
    }
  };
  const annotated = annotateEventsWithInfra([{ t: 10.0, type: 'bump', value: 3.5 }], cleanLoc, infra, 35);
  assert.equal(annotated[0].infra, 'road_hump');
  assert.ok(annotated[0].infra_dist_m <= 15);
});

test('discoverSegments BFS & bounds work without stack overflow', () => {
  const { loc } = makeSyntheticRide(20, 60);
  const segs = discoverSegments([
    { journey_id: 'a', loc },
    { journey_id: 'b', loc }
  ]);
  assert.ok(segs.length >= 1);
  assert.equal(segs[0].n_trips, 2);
  assert.equal(segs[0].bounds.length, 4);
  assert.ok(segs[0].bounds[0] < segs[0].bounds[1]);
});

test('detectHandlingWindows merges gravity tilt + gyro spikes in O(N)', () => {
  const { gravity, gyro } = makeSyntheticRide(20, 60);
  // Inject a pickup tilt around t = 5s and a gyro twist around t = 12s
  for (let i = 280; i < 340; i++) {
    gravity[i] = { ...gravity[i], x: 7.0, y: 0, z: 6.8 };
  }
  for (let i = 700; i < 720; i++) {
    gyro[i] = { ...gyro[i], x: 2.5, y: 0, z: 0 };
  }
  const wins = detectHandlingWindows(gravity, gyro);
  assert.equal(wins.length, 2);
  assert.ok(wins[0].start_s <= 5 && wins[0].end_s >= 5);
  assert.ok(wins[1].start_s <= 12 && wins[1].end_s >= 12);
});

test('ZIP export -> import round-trip preserves null mic gaps and quoted annotations', async () => {
  const { accel, gravity, gyro, loc } = makeSyntheticRide(5, 60);
  const mic = [
    { time_ns: '1000', t: 0.1, dbfs: -42.5 },
    { time_ns: '2000', t: 0.2, dbfs: null },
    { time_ns: '3000', t: 0.3, dbfs: -40.1 }
  ];
  const annotations = [
    { time_ns: '1500', t: 1.5, text: 'feel_queasy, "speed bump"' }
  ];
  const journey = {
    journey_id: 'test_rt',
    started_at_iso: '2026-01-01T08:00:00.000Z',
    mode: 'car',
    sensors_enabled: { imu: true, gps: true, mic: true },
    meter_config: DEFAULT_METER_CONFIG
  };
  const blob = buildSensorLoggerZip(journey, { accel, gravity, gyro, loc, mic }, annotations, { gpsMode: 'full' });
  const parsed = await parseJourneyZip(await blob.arrayBuffer(), 'test.zip');

  assert.equal(parsed.streams.accel.length, accel.length);
  assert.equal(parsed.streams.loc.length, loc.length);
  assert.equal(parsed.streams.mic.length, 3);
  assert.equal(parsed.streams.mic[1].dbfs, null, 'missing mic reading must stay null, never 0');
  assert.equal(parsed.annotations.length, 1);
  assert.equal(parsed.annotations[0].text, 'feel_queasy, "speed bump"');
});

test('analysis pipeline handles 60k-sample ride (~17 min @ 60 Hz) quickly', () => {
  const { accel, gravity, gyro, loc } = makeSyntheticRide(1000, 60);
  const t0 = performance.now();
  const precomputed = { ...splitVertHoriz(accel, gravity), sampling: auditSampling(accel) };
  const vib = computeVibBands(accel, gravity, { precomputed });
  const ds = computeDriverStyle(accel, gravity, { precomputed });
  const fp = computeCarFingerprint(accel, gravity, gyro, loc, { precomputed });
  const elapsedMs = performance.now() - t0;
  assert.ok(vib.available);
  assert.ok(ds.available);
  assert.ok(fp.available);
  assert.ok(elapsedMs < 1500, `Expected <1500 ms for 60k samples, took ${elapsedMs.toFixed(0)} ms`);
});
