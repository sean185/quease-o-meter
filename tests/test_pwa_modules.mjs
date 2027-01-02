import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  DEFAULT_METER_CONFIG,
  LiveMeter,
  horizontalAccelMag,
  percentile,
  recomputeBuildup,
  replayTimelineFromRaw
} from '../pwa/dsp.js';
import {
  SCORE_EXPLAINERS,
  annotateEventsWithInfra,
  auditSampling,
  buildJourneyVerdict,
  classifyJourneyVerdict,
  compareJourneys,
  computeCarFingerprint,
  computeDriverStyle,
  computeVehicleStatCard,
  computeVibBands,
  detectBuzzWindows,
  detectEvents,
  detectHandlingWindows,
  detectMicRouteShift,
  discoverSegments,
  filterAccurateGps,
  gpsAtTime,
  iso2631WfGain,
  resampleUniform,
  splitVertHoriz
} from '../pwa/analysis.js';
import { buildSensorLoggerZip, buildSensorLoggerZipAsync, parseJourneyZip } from '../pwa/zip-export.js';
import { packChunkRows, unpackChunkRows } from '../pwa/storage.js';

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
  assert.ok(elapsedMs < 3000, `Expected <3000 ms for 60k samples, took ${elapsedMs.toFixed(0)} ms`);
});

test('detectEvents per-type quotas prevent qpeak from crowding out bumps and surges', () => {
  const { accel, gravity } = makeSyntheticRide(60, 60);
  // Inject 6 strong bumps and 6 strong surges
  for (let k = 0; k < 6; k++) {
    const idxB = (5 + k * 8) * 60;
    accel[idxB].z = 4.2;
    const idxS = (7 + k * 8) * 60;
    accel[idxS].x = 3.1;
  }
  // Inject 20 high QScore peaks spaced 3s apart
  const timeline = [];
  for (let s = 0; s < 60; s++) {
    timeline.push({ t: s, nausea_proxy: s % 3 === 0 ? 75 : 15 });
  }
  const evs = detectEvents(accel, gravity, timeline, { maxEvents: 12 });
  assert.equal(evs.length, 12);
  const bumps = evs.filter((e) => e.type === 'bump').length;
  const surges = evs.filter((e) => e.type === 'surge').length;
  const qpeaks = evs.filter((e) => e.type === 'qpeak').length;
  assert.equal(bumps, 4);
  assert.equal(surges, 4);
  assert.equal(qpeaks, 4);
});

test('LiveMeter.reconfigureRate ignores 54-60 Hz jitter and preserves Biquad delay lines', () => {
  const meter = new LiveMeter(DEFAULT_METER_CONFIG, 60.0);
  // Warm up past initial 3 rate ticks with steady 0.25 Hz sway
  for (let i = 0; i < 600; i++) {
    const t = i / 60;
    meter.pushSample(t, 0.4 * Math.sin(2 * Math.PI * 0.25 * t), 0, 0, 0, 0, 9.81);
  }
  meter.reconfigureRate(60);
  meter.reconfigureRate(60);
  meter.reconfigureRate(60);
  const prevY1 = meter.swayLp.y1;
  assert.ok(Math.abs(prevY1) > 1e-4, 'filter should have non-zero state');

  // Thermal/GC jitter between 54 and 58 Hz should NOT reconfigure or zero state
  meter.reconfigureRate(54);
  meter.reconfigureRate(56);
  meter.reconfigureRate(54);
  assert.equal(meter.fs, 60.0);
  assert.equal(meter.swayLp.y1, prevY1);

  // Sustained >15% drop (45 Hz for 5 consecutive ticks) reconfigures in-place WITHOUT zeroing y1
  for (let k = 0; k < 5; k++) meter.reconfigureRate(45);
  assert.equal(meter.fs, 45);
  assert.equal(meter.swayLp.y1, prevY1);
});

test('DEFLATE ZIP export shrinks payload significantly and round-trips cleanly', async () => {
  const { accel, gravity, gyro, loc } = makeSyntheticRide(20, 60);
  const journey = {
    journey_id: 'test_deflate',
    started_at_iso: '2026-01-01T08:00:00.000Z',
    mode: 'car',
    sensors_enabled: { imu: true, gps: true, mic: false },
    meter_config: DEFAULT_METER_CONFIG
  };
  const storeBlob = buildSensorLoggerZip(journey, { accel, gravity, gyro, loc, mic: [] }, [], { gpsMode: 'full' });
  const deflateBlob = await buildSensorLoggerZipAsync(journey, { accel, gravity, gyro, loc, mic: [] }, [], { gpsMode: 'full' });
  assert.ok(deflateBlob.size < storeBlob.size * 0.5, `Expected DEFLATE (${deflateBlob.size}B) < 50% of STORE (${storeBlob.size}B)`);

  const parsed = await parseJourneyZip(await deflateBlob.arrayBuffer(), 'test_deflate.zip');
  assert.equal(parsed.streams.accel.length, accel.length);
  assert.equal(parsed.streams.loc.length, loc.length);
});

test('packChunkRows / unpackChunkRows round-trips XYZ TypedArrays and supports legacy rows', () => {
  const sample = [
    { time_ns: 1700000000000000000, t: 0.0, x: 0.1234, y: -0.5678, z: 9.81 },
    { time_ns: 1700000000016666624, t: 0.016667, x: -0.05, y: 0.25, z: 9.79 }
  ];
  const packed = packChunkRows('accel', sample);
  assert.ok(packed.packed);
  assert.equal(packed.packed.fmt, 'xyz_f32_v1');
  assert.equal(packed.packed.n, 2);

  const unpacked = [];
  unpackChunkRows(packed, unpacked);
  assert.equal(unpacked.length, 2);
  assert.equal(unpacked[0].x, 0.1234);
  assert.equal(unpacked[0].y, -0.5678);
  assert.equal(unpacked[1].z, 9.79);

  // Backwards-compatible legacy object-row chunk
  const legacyOut = [];
  unpackChunkRows({ rows: sample }, legacyOut);
  assert.deepEqual(legacyOut, sample);
});

test('styles.css never combines overflow-x: hidden and overscroll-behavior-y: contain on html, body', () => {
  const css = fs.readFileSync(new URL('../pwa/styles.css', import.meta.url), 'utf8');
  const htmlBodyBlock = css.match(/html\s*,\s*body\s*\{[^}]*\}/);
  assert.ok(htmlBodyBlock, 'expected html, body rule');
  assert.doesNotMatch(htmlBodyBlock[0], /overflow-x\s*:\s*hidden/, 'overflow-x: hidden on body creates a nested scroll container');
  assert.doesNotMatch(htmlBodyBlock[0], /overscroll-behavior-y\s*:\s*contain/, 'overscroll-behavior-y: contain on body traps vertical touch scroll chaining');
});

test('classifyJourneyVerdict and buildJourneyVerdict highlight key contributor cleanly', () => {
  assert.equal(classifyJourneyVerdict(52, 18).badge, 'Mixed Comfort');
  assert.equal(classifyJourneyVerdict(82, 10).badge, 'Smooth Ride');
  assert.equal(classifyJourneyVerdict(25, 70).badge, 'Motion-Heavy');

  const vAgg = buildJourneyVerdict(
    { summary: { calm_pct: 52, p50_score: 36 } },
    [{ fast_score: 48, slow_score: 22 }],
    [{ type: 'surge' }, { type: 'surge' }],
    null,
    { available: true, label: 'Aggressive', p50_jerk: 1.32, p95_jerk: 3.2 },
    [0, 12, 18]
  );
  assert.equal(vAgg.badge, 'Mixed Comfort');
  assert.match(vAgg.key_factor, /Aggressive driving inputs/);
  assert.ok(!vAgg.bullets.some((b) => /Driving inputs rated/i.test(b)), 'bullets should not duplicate driver key_factor');

  const vSmooth = buildJourneyVerdict(
    { summary: { calm_pct: 85, p50_score: 14 } },
    [{ fast_score: 12, slow_score: 10 }],
    [],
    null,
    { available: true, label: 'Gentle', p50_jerk: 0.35, p95_jerk: 1.1 },
    [0, 2, 4]
  );
  assert.equal(vSmooth.badge, 'Smooth Ride');
  assert.match(vSmooth.key_factor, /Gentle driving inputs/);
  assert.ok(!vSmooth.bullets.some((b) => /^(Driving inputs rated|Motion buildup)/i.test(b)), 'bullets should not duplicate calm_driver key_factor');
});

test('storage.js reqPromise never mutates results and readwrite txs never await reqPromise', () => {
  const src = fs.readFileSync(new URL('../pwa/storage.js', import.meta.url), 'utf8');
  const reqFn = src.match(/function reqPromise\(req\)\s*\{[\s\S]*?\n\}/);
  assert.ok(reqFn, 'expected reqPromise helper');
  assert.doesNotMatch(reqFn[0], /onversionchange|dbPromise/, 'reqPromise must only resolve(req.result) without mutating req.result');
  // Verify no function with a readwrite transaction awaits reqPromise
  const fns = src.split(/(?=export\s+async\s+function\s+)/);
  for (const fn of fns) {
    if (fn.includes("'readwrite'")) {
      assert.doesNotMatch(fn, /await\s+reqPromise\(/, 'readwrite IDB tx must not await reqPromise before mutating store');
    }
  }
});

test('computeVehicleStatCard reports evidence coverage and SCORE_EXPLAINERS covers all metrics', () => {
  const fp = {
    available: true,
    metric_version: 2, mount_placement: 'console_rigid',
    mount_stability: { likely_handheld: false },
    psd: {
      urban: { steady_gated: true, windows: 15, rms_1_2: 0.12, rms_2_4: 0.10, rms_4_8: 0.12, rms_10_20: 0.11 },
      highway: { steady_gated: true, windows: 20, rms_1_2: 0.11, rms_2_4: 0.09, rms_4_8: 0.10, rms_10_20: 0.10 },
      stopped: { windows: 15, rms_10_20: 0.025 }
    },
    body_compliance: { corner_roll_dps_per_ms2: 1.5, corner_n: 20, manoeuvres: 2 }
  };
  const card = computeVehicleStatCard([fp]);
  assert.ok(card.available);
  assert.equal(card.readiness.bands.length, 4);
  const byId = Object.fromEntries(card.readiness.bands.map((b) => [b.id, b]));
  assert.equal(byId.urban.actual, 15);
  assert.equal(byId.highway.actual, 20);
  assert.equal(byId.corners.actual, 2);
  assert.equal(byId.stopped.actual, 15);
  assert.equal(card.readiness.overall_pct, undefined);
  assert.equal(card.car_class, 'Provisional');
  assert.equal(computeVehicleStatCard([{...fp,metric_version:1}]).available,false);

  for (const st of card.stats) {
    assert.ok(SCORE_EXPLAINERS[st.id], `Missing SCORE_EXPLAINERS entry for ${st.id}`);
  }
  for (const id of ['overall', 'calm', 'p50q']) {
    assert.ok(SCORE_EXPLAINERS[id], `Missing SCORE_EXPLAINERS entry for ${id}`);
  }
});

test('detectBuzzWindows masks stopped & moving haptic buzzes without flagging real road bumps', () => {
  const { accel, gravity, gyro, loc } = makeSyntheticRide(30, 60);
  // 1) Stopped haptic buzz at t = 2.0..2.8s (aliased 22 Hz chatter, low gyro)
  for (let i = 120; i < 168; i++) {
    const t = accel[i].t;
    accel[i] = { ...accel[i], z: 1.3 * Math.sin(2 * Math.PI * 22 * t) };
    gyro[i] = { ...gyro[i], x: 0.005, y: 0.005, z: 0.005 };
  }
  // 2) Moving haptic buzz at t = 18.0..19.0s (high-freq chatter, zero low-freq heave, low gyro)
  for (let i = 1080; i < 1140; i++) {
    const t = accel[i].t;
    accel[i] = { ...accel[i], x: 0.4 * Math.cos(2 * Math.PI * 24 * t), y: 0, z: 1.5 * Math.sin(2 * Math.PI * 22 * t) };
    gyro[i] = { ...gyro[i], x: 0.01, y: 0.01, z: 0.01 };
  }
  // Note: makeSyntheticRide already has a real 3.5 m/s² road bump at t = 10.0s
  const wins = detectBuzzWindows(accel, gravity, gyro, loc);
  assert.ok(wins.some((w) => w.reason === 'buzz_stopped' && w.start_s <= 2.4 && w.end_s >= 2.4), 'should detect stopped buzz');
  assert.ok(wins.some((w) => w.reason === 'buzz_moving' && w.start_s <= 18.5 && w.end_s >= 18.5), 'should detect moving buzz');
  assert.ok(!wins.some((w) => w.start_s <= 10.0 && w.end_s >= 10.0), 'must NOT mask real road bump at t=10s');

  const fp = computeCarFingerprint(accel, gravity, gyro, loc, { buzzWindows: wins });
  assert.ok(fp.steady_gate.buzz_excluded > 0, 'fingerprint FFT must exclude buzz-contaminated windows');
});

test('detectBuzzWindows does NOT false-trigger buzz_moving on normal rough road texture', () => {
  const { accel, gravity, gyro, loc } = makeSyntheticRide(25, 60);
  // Inject realistic highway road texture (hfRms ~0.55 m/s^2, low gyro) from t=8..20s
  for (let i = 480; i < 1200; i++) {
    const t = accel[i].t;
    accel[i] = {
      ...accel[i],
      x: 0.25 * Math.sin(2 * Math.PI * 15 * t),
      y: 0.20 * Math.cos(2 * Math.PI * 18 * t),
      z: 0.55 * Math.sin(2 * Math.PI * 16 * t) + 0.15 * Math.sin(2 * Math.PI * 1.3 * t)
    };
    gyro[i] = { ...gyro[i], x: 0.04, y: 0.03, z: 0.02 };
  }
  const wins = detectBuzzWindows(accel, gravity, gyro, loc);
  assert.equal(wins.filter((w) => w.reason === 'buzz_moving').length, 0, 'normal road texture must not trigger buzz_moving');
});

test('resampleUniform anti-aliases 30 Hz energy when downsampling 100 Hz -> 40 Hz', () => {
  const fs = 100;
  const n = 2000;
  const ts = new Float64Array(n);
  const vs = new Float32Array(n);
  // Pure 30 Hz sine (amplitude 1.0) would alias to 10 Hz at 40 Hz without an anti-aliasing LPF
  for (let i = 0; i < n; i++) {
    ts[i] = i / fs;
    vs[i] = Math.sin(2 * Math.PI * 30 * ts[i]);
  }
  const out = resampleUniform(ts, vs, 40);
  // Measure RMS of middle 60% (avoiding edge transients)
  const i0 = Math.floor(out.vs.length * 0.2);
  const i1 = Math.floor(out.vs.length * 0.8);
  let sum2 = 0;
  for (let i = i0; i < i1; i++) sum2 += out.vs[i] * out.vs[i];
  const rms = Math.sqrt(sum2 / (i1 - i0));
  assert.ok(rms < 0.25, `30 Hz out-of-band sine should be attenuated by anti-aliasing LPF (got RMS=${rms.toFixed(3)})`);
});

test('iso2631WfGain matches ISO 2631-1:1997 Table 4 curve and 3-regime stat card + compare work', () => {
  assert.ok(Math.abs(iso2631WfGain(0.16) - 1.006) < 0.02);
  assert.ok(Math.abs(iso2631WfGain(0.25) - 0.854) < 0.02);
  assert.ok(Math.abs(iso2631WfGain(0.50) - 0.224) < 0.02);
  assert.ok(iso2631WfGain(1.0) < 0.03);

  const fpUrbanGoodHwyFloaty = {
    available: true,
    metric_version: 2, mount_placement: 'console_rigid',
    mount_stability: { likely_handheld: false },
    psd: {
      urban: { steady_gated: true, windows: 18, rms_wf: 0.035, rms_1_2: 0.14, rms_2_4: 0.10, rms_4_8: 0.10, rms_10_20: 0.14 },
      highway: { steady_gated: true, windows: 18, rms_wf: 0.090, rms_1_2: 0.32, rms_2_4: 0.14, rms_4_8: 0.16, rms_10_20: 0.25 },
      stopped: { windows: 15, rms_10_20: 0.025 }
    },
    body_compliance: { corner_roll_dps_per_ms2: 1.4, corner_n: 20, manoeuvres: 2, urban_roll_dps_per_ms2: 1.4, urban_n: 12, creep_tilt_dps_per_ms2: 1.5, creep_n: 25 }
  };
  const card = computeVehicleStatCard([fpUrbanGoodHwyFloaty]);
  assert.equal(card.regimes.length, 3);
  assert.equal(card.archetype, 'Urban Composed · Hwy Floaty');
  assert.ok(SCORE_EXPLAINERS.regimes, 'SCORE_EXPLAINERS.regimes must exist');

  const cmp = compareJourneys(
    { duration_s: 600, mode: 'car', summary: { calm_pct: 70, p50_score: 25, p95_score: 45, max_score: 60 } },
    { duration_s: 600, mode: 'car', summary: { calm_pct: 72, p50_score: 24, p95_score: 44, max_score: 58 } },
    { fpA: fpUrbanGoodHwyFloaty, fpB: fpUrbanGoodHwyFloaty }
  );
  assert.ok(cmp.rows.some((r) => r.label === 'Urban Wf Heave (proxy)'));
  assert.ok(cmp.rows.some((r) => r.label === 'Expressway Wf Heave'));
  assert.ok(cmp.rows.some((r) => r.label === 'Stop-Start Tilt (2–20)'));
});

test('app.js only invokes real storage.js exports for journey updates', () => {
  const appSrc = fs.readFileSync(new URL('../pwa/app.js', import.meta.url), 'utf8');
  assert.doesNotMatch(appSrc, /\bupdateJourneyMeta\s*\(/, 'use updateJourneyFields from storage.js');
});

test('Ride Refinement includes a 9 Hz vertical sine in its broadband RMS', () => {
  const a = Array.from({length: 1600}, (_, i) => ({
    t: i / 40, x: 0, y: 0, z: Math.SQRT2 * 0.2 * Math.sin(2 * Math.PI * 9 * i / 40)
  }));
  const g = a.map(({t}) => ({t, x: 0, y: 0, z: 9.81}));
  const loc = a.map(({t}) => ({t, speed: 10}));
  const fp = computeCarFingerprint(a, g, [], loc, {targetFs: 40, buzzWindows: []});
  assert.ok(Math.abs(fp.psd.urban.rms_2_20 - 0.2) < 0.005, String(fp.psd.urban.rms_2_20));
  assert.equal(computeVehicleStatCard([fp]).stats.find(st => st.id === 'isolation').score, 70);
});

test('One sustained four-second bend counts as one manoeuvre', () => {
  const a = Array.from({length: 1600}, (_, i) => ({
    t: i / 40, x: i >= 400 && i < 560 ? 1.5 : 0, y: 0, z: 0
  }));
  const g = a.map(({t}) => ({t, x: 0, y: 0, z: 9.81}));
  const w = a.map(({t, x}) => ({t, x: 0, y: 0, z: x / 10}));
  const loc = a.map(({t}) => ({t, speed: 10}));
  const fp = computeCarFingerprint(a, g, w, loc, {targetFs: 40});
  const card = computeVehicleStatCard([fp]);
  assert.equal(card.readiness.bands.find(b => b.id === 'corners').actual, 1);
});

import { countManoeuvres, computeRideIsolation } from '../pwa/analysis.js';
import { normalizeRecall, passengerReplay } from '../pwa/passenger.js';
import { matchRoad, spectra } from '../pwa/spectra.js';

test('Manoeuvres split at a reversal or a gap, rejecting isolated samples', () => {
  const ticks = [0,.1,.2,.3,.4,.5,1.5,1.6,1.7,3].map(t=>({t,sign:t<.3?1:-1}));
  assert.equal(countManoeuvres(ticks),3);
  const {accel,gravity,gyro}=makeSyntheticRide(40,60);
  const fp=computeCarFingerprint(accel,gravity,gyro,[],{targetFs:40});
  assert.equal(fp.body_compliance.manoeuvres,0);
  assert.equal(computeRideIsolation(fp).available,false);
});

function sineRide(hz, duration=64, fs=40) {
  const a=Array.from({length:duration*fs},(_,i)=>{
    const t=i/fs,f=typeof hz==='function'?hz(t):hz;
    return {t,x:0,y:0,z:.2*Math.SQRT2*Math.sin(2*Math.PI*f*t)};
  });
  return [a,a.map(({t})=>({t,x:0,y:0,z:9.81})),[],a.filter((_,i)=>i%fs===0).map(({t})=>({t,speed:10}))];
}

test('Continuous broadband power covers boundaries and alternating bands before taking medians',()=>{
  for (const f of [4,8,9,10, t=>t<32?3:12]){
    const fp=computeCarFingerprint(...sineRide(f),{targetFs:40,buzzWindows:[]});
    assert.ok(Math.abs(fp.psd.urban.rms_2_20-.2)<.003);
    assert.equal(computeRideIsolation(fp).score,70);
  }
});

test('Spectral power integrates to RMS, horizontal vectors retain sign and gaps stay empty',()=>{
  const args=sineRide(9,100,60);
  const result=spectra(...args,'ride');
  assert.ok(Math.abs(result.frames[0].bands[3]-.2)<.001);
  const slow=sineRide(.25,100,60);
  const moved=slow[0].map(({t,z})=>({t,x:z,y:0,z:0}));
  assert.ok(Math.abs(spectra(moved,...slow.slice(1),'slowH').frames[0].bands[2]-.2)<.001);
  const frames=spectra(args[0].filter(p=>p.t<30||p.t>31),...args.slice(1),'ride').frames;
  assert.ok(frames.some(f=>f.t>30&&f.t<31&&!f.pixels));
  assert.throws(()=>spectra([],[],[],[],'ride'),/Raw/);
});

test('Matched sections require accurate fixes, similar speed and same direction',()=>{
  const track=Array.from({length:18},(_,t)=>({t,lat:t/10000,lon:0,speed:11,accuracy:4}));
  assert.equal(matchRoad(track,track).length,1);
  assert.equal(matchRoad(track,track.map(p=>({...p,accuracy:101}))).length,0);
  assert.equal(matchRoad(track,track.map(p=>({...p,speed:22}))).length,0);
  assert.equal(matchRoad(track,[...track].reverse()).length,0);
});

test('Recall respects interval bounds, prior symptoms, missing reports, gaps and future spikes',()=>{
  const j={duration_s:180,passenger_recall:{timing:'interval',from:130,to:150}};
  const tl=Array.from({length:180},(_,i)=>({t:i+1,nausea_proxy:i>=129?100:20}));
  const r=passengerReplay(j,tl);
  assert.equal(r.q120,20);
  assert.ok(r.profiles.every(p=>p.peak===0));
  assert.equal(passengerReplay({...j,passenger_recall:null},tl).end,null);
  assert.equal(passengerReplay({...j,passenger_recall:{timing:'before'},annotations:[{text:'feel_queasy',t:120}]},tl).end,null);
  assert.equal(normalizeRecall({timing:'interval',from:60,to:30},100).timing,'unknown');
  assert.equal(passengerReplay(j,tl.filter(p=>p.t<110||p.t>120)).profiles.length,0);
  assert.equal(passengerReplay(j,tl.filter(p=>p.t<110||p.t>120)).q30,null);
});

test('Recall metadata follows annotation export choice',async()=>{
  const passenger_recall={timing:'around',from:5,to:5,seat:'rear'};
  const j={mode:'car',started_at_iso:'2026-01-01T00:00:00Z',passenger_recall};
  const rows=makeSyntheticRide(10,60);
  for(const includeAnnotations of [true,false]){
    const blob=buildSensorLoggerZip(j,rows,[],{includeAnnotations});
    const {meta}=await parseJourneyZip(await blob.arrayBuffer(),'test.zip');
    assert.deepEqual(meta.passenger_recall,includeAnnotations?passenger_recall:null);
  }
});
test('passenger priorities weight moving measures 40/35/25 and rescale missing evidence', () => {
  const fp = {
    available: true, metric_version: 2, mount_placement: 'console_rigid',
    psd: { urban: { steady_gated: true, windows: 20, rms_1_2: 0.09, rms_2_20: 0.45, rms_wf: 0.03 } },
    body_compliance: { corner_roll_dps_per_ms2: 1.5, manoeuvres: 3, corner_n: 30 }
  };
  const card = computeVehicleStatCard([fp]);
  assert.deepEqual(card.stats.slice(0, 3).map(s => s.label), ['Body Composure', 'Cornering', 'Ride Refinement']);
  const [body, corner, ride] = card.stats.map(s => s.score);
  assert.ok([body, corner, ride].every(Number.isFinite));
  assert.equal(card.overall, Math.round((40 * body + 35 * corner + 25 * ride) / 100));
  const partial = computeVehicleStatCard([{ ...fp, body_compliance: null }]);
  assert.equal(partial.overall, Math.round((40 * body + 25 * ride) / 65));
});

test('Lab ignores missing Q readings and preserves motion band boundaries', async () => {
  const {motionDistribution} = await import('../pwa/analysis.js');
  const rows = [null,undefined,NaN,Infinity,0,29.9,30,59.9,60,100].map(nausea_proxy=>({nausea_proxy}));
  const {scores,counts} = motionDistribution(rows);
  assert.equal(scores.length,6);
  assert.deepEqual(counts,[1,0,1,1,0,1,1,0,0,1]);
});

test('18 Hz unquantized horizontal console chatter does not rectify into fake aggressive jerk or QScore', async () => {
  const { TIMELINE_METRIC_VERSION } = await import('../pwa/dsp.js');
  assert.ok(TIMELINE_METRIC_VERSION >= 2);
  const fs = 60;
  const durS = 20;
  const n = fs * durS;
  const accel = [];
  const gravity = [];
  const meter = new LiveMeter(DEFAULT_METER_CONFIG, fs);
  let lastSnap = null;
  for (let i = 0; i < n; i++) {
    const t = i / fs;
    const chatter = 0.6 * Math.sin(2 * Math.PI * 18 * t);
    accel.push({ t, x: chatter, y: 0.4 * Math.cos(2 * Math.PI * 18 * t), z: 0 });
    gravity.push({ t, x: 0, y: 0, z: -9.81 });
    meter.pushSample(t, accel[i].x, accel[i].y, 0, 0, 0, -9.81);
    if (i > 0 && i % fs === 0) lastSnap = meter.snapshot(t, 1.0);
  }
  const ds = computeDriverStyle(accel, gravity);
  assert.equal(ds.available, true);
  assert.ok(ds.p50_jerk < 0.25, `Expected 18 Hz chatter p50_jerk < 0.25, got ${ds.p50_jerk}`);
  assert.equal(ds.label, 'Gentle');
  assert.ok(lastSnap.fast_score < 10, `Expected 18 Hz chatter fast_score < 10, got ${lastSnap.fast_score}`);
  assert.ok(lastSnap.nausea_proxy < 10, `Expected 18 Hz chatter QScore < 10, got ${lastSnap.nausea_proxy}`);
});
import { calculateTimelineUpdate, currentMeterConfig, needsTimelineUpdate } from '../pwa/dsp.js';

test('migration preserves calibration and timed observations and matches live manoeuvres', () => {
  const journey = { meter_config: { jerk_lpf_hz: 5, noise_deadband_ms2: 0.04 } };
  const cfg = currentMeterConfig(journey.meter_config);
  assert.equal(cfg.jerk_lpf_hz, 3);
  assert.equal(cfg.noise_deadband_ms2, 0.04);
  const meter = new LiveMeter(cfg, 60);
  const accel = [], gravity = [], timeline = [], live = [];
  for (let i = 0; i <= 60 * 16; i++) {
    const t = i / 60;
    const pulse = (t >= 3 && t < 5) || (t >= 9 && t < 11)
      ? 3 * Math.sin(Math.PI * (t - (t < 6 ? 3 : 9)) / 2) * (t < 6 ? 1 : -1) : 0;
    const x = pulse + 0.3 * Math.sin(36 * Math.PI * t);
    accel.push({ t, x, y: 0, z: 0 });
    gravity.push({ t, x: 0, y: 0, z: -9.81 });
    meter.pushSample(t, x, 0, 0, 0, 0, -9.81);
    if (i && i % 60 === 0) {
      live.push(meter.snapshot(t, 1));
      timeline.push({ t, speed_kmh: t, dbfs: -42, nausea_proxy: 99 });
    }
  }
  const input = { journey, timeline, accel, gravity };
  const result = calculateTimelineUpdate(input);
  assert.deepEqual(result.points, live.map(p => ({ ...p, speed_kmh: p.t, dbfs: -42 })));
  assert.ok(live[4].fast_score > live[1].fast_score + 10);
  assert.ok(live[10].fast_score > live[7].fast_score + 10);
  assert.equal(timeline[0].nausea_proxy, 99);
  assert.equal(needsTimelineUpdate({ summary: result.summary }), false);
  for (const key of ['raw_imu_archived', 'in_progress', 'interrupted', 'is_sample']) {
    assert.equal(needsTimelineUpdate({ [key]: true }), false);
  }
  assert.equal(calculateTimelineUpdate({ ...input, accel: accel.slice(0, 100) }), null);
  assert.equal(calculateTimelineUpdate({ ...input, gravity: [{ t: 0, x: NaN }] }), null);
});
test('Garage counts comparable journeys per metric without dropping other scores', () => {
  const ride = (mount = 'console_rigid', band = 'urban', steady = true, roll = 1.5) => ({
    available: true, metric_version: 2, mount_placement: mount,
    psd: { [band]: { steady_gated: steady, windows: 9, rms_wf: .04, rms_1_2: .13, rms_2_20: .22 } },
    body_compliance: { manoeuvres: 4, corner_roll_dps_per_ms2: roll }
  });
  const a = ride(), b = ride(), other = ride('dash_vent', 'highway', false, null);
  other.psd.highway.rms_2_20 = .48;
  const card = computeVehicleStatCard([a, b, other]);
  assert.equal(card.confidence.tier, 'pooled');
  assert.deepEqual(card.stats.slice(0, 3).map(st => st.evidence.count), [2, 2, 2]);
  assert.equal(card.n_rigid, 3);
  assert.equal(computeVehicleStatCard([a]).confidence.tier, 'provisional');
  assert.equal(computeVehicleStatCard([a, ride('dash_vent')]).confidence.tier, 'provisional');
  const mixed = computeVehicleStatCard([a, ride('console_rigid','highway')]);
  assert.deepEqual(mixed.stats.slice(0, 3).map(st => st.evidence.count), [1, 2, 1]);
  assert.equal(mixed.confidence.tier, 'provisional');
  const fallback = computeVehicleStatCard([a, ride('console_rigid','urban',false)]);
  assert.equal(fallback.confidence.tier, 'provisional');
  const missing = computeVehicleStatCard([a, ride('console_rigid','urban',true,null)]);
  assert.equal(missing.stats[1].evidence.count, 1);
  assert.equal(missing.confidence.tier, 'provisional');
  assert.ok(computeVehicleStatCard([a, other]).stats[2].score < card.stats[2].score);
  const impact = computeVehicleStatCard([other, a], { newestFirst: true }).readiness.newestRide;
  assert.equal(impact.without, computeVehicleStatCard([a]).overall);
  assert.ok(impact.withRide < impact.without);
  assert.deepEqual(impact.changes.map(row => row.label), ['Ride Refinement']);
  assert.equal(computeVehicleStatCard([a, other], { newestFirst: true }).readiness.newestRide.sameMetrics, false);
});
