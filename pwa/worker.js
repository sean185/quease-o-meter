import { loadReplay } from './replay-data.js';
import { analyzeSpectra } from './spectra.js';
/**
 * Background Web Worker for Quease-o-meter PWA.
 * Offloads heavy post-ride DSP/FFT analysis, cross-ride comparison,
 * and DEFLATE ZIP export/import off the UI thread.
 */
import {
  annotateEventsWithInfra,
  auditSampling,
  buildJourneyVerdict,
  compareJourneys,
  computeCarFingerprint,
  computeDriverStyle,
  computeRideIsolation,
  computeVibBands,
  detectBuzzWindows,
  detectEvents,
  detectHandlingWindows,
  detectMicRouteShift,
  filterAccurateGps,
  splitVertHoriz
} from './analysis.js';
import {
  DEFAULT_METER_CONFIG,
  percentile,
  recomputeBuildup,
  replayTimelineFromRaw
} from './dsp.js';
import {
  buildSensorLoggerZipAsync,
  parseJourneyZip
} from './zip-export.js';

function maxOf(arr, floor = 0) {
  let m = floor;
  if (arr) {
    for (let i = 0; i < arr.length; i++) if (arr[i] > m) m = arr[i];
  }
  return m;
}

function computeStreamStatsFromRows(rows) {
  const count = rows ? rows.length : 0;
  if (count < 2) {
    return { rows: count, hz: 0, max_gap_s: 0, gaps_over_1s: 0, gaps_over_5s: 0 };
  }
  let maxGap = 0, g1 = 0, g5 = 0;
  for (let i = 1; i < count; i++) {
    const dt = rows[i].t - rows[i - 1].t;
    if (dt > maxGap) maxGap = dt;
    if (dt > 1.0) g1++;
    if (dt > 5.0) g5++;
  }
  const span = Math.max(rows[count - 1].t - rows[0].t, 0.001);
  return {
    rows: count,
    hz: Number(((count - 1) / span).toFixed(1)),
    max_gap_s: Number(maxGap.toFixed(3)),
    gaps_over_1s: g1,
    gaps_over_5s: g5
  };
}

function handleAnalyzeReview(p) {
  const { journey, timeline, accel, gravity, gyro, loc, infra, meterConfig, driverStyleEnabled, showTrimmed } = p;
  const recDb = journey.meter_config?.noise_deadband_ms2 ?? 0;
  const curDb = meterConfig.noise_deadband_ms2 ?? 0;
  let activeTimeline = timeline;
  let timelineRecomputed = false;
  let calmPct = null;
  let p50 = null;

  if (Math.abs(curDb - recDb) > 1e-4 && accel.length >= 10) {
    const recomputed = replayTimelineFromRaw(accel, gravity, timeline, meterConfig);
    if (recomputed && recomputed.length > 0) {
      activeTimeline = recomputed;
      timelineRecomputed = true;
      const sc = activeTimeline.map((pt) => pt.nausea_proxy);
      const calmN = activeTimeline.filter((pt) => pt.band === 'calm').length;
      calmPct = Math.round((calmN / activeTimeline.length) * 100);
      p50 = Number((percentile(sc, 50) ?? 0).toFixed(1));
    }
  }

  const precomputed = accel.length >= 10
    ? { ...splitVertHoriz(accel, gravity), sampling: auditSampling(accel) }
    : null;
  const cleanLoc = filterAccurateGps(loc);
  const pickupWindows = detectHandlingWindows(gravity, gyro).map((w) => ({ ...w, kind: 'handling' }));
  const buzzWindows = detectBuzzWindows(accel, gravity, gyro, cleanLoc, { precomputed });
  const handlingWindows = [...pickupWindows, ...buzzWindows].sort((a, b) => a.start_s - b.start_s);
  const isHandled = (t) => handlingWindows.some((w) => t >= w.start_s && t <= w.end_s);
  const rawEvents = detectEvents(accel, gravity, activeTimeline, { precomputed });
  const allEvents = annotateEventsWithInfra(rawEvents, cleanLoc, infra, 35);
  const events = showTrimmed && handlingWindows.length
    ? allEvents.filter((e) => !isHandled(e.t))
    : allEvents;
  const vib = computeVibBands(accel, gravity, { precomputed });
  const ds = driverStyleEnabled ? computeDriverStyle(accel, gravity, { precomputed }) : { available: false, label: 'OFF' };
  const buildup = recomputeBuildup(activeTimeline, meterConfig);
  const placement = journey.mount_placement || 'console_rigid';
  const fingerprint = computeCarFingerprint(accel, gravity, gyro, loc, { mountPlacement: placement, precomputed, infra, buzzWindows });
  const verdict = buildJourneyVerdict(journey, activeTimeline, events, fingerprint, ds, buildup);
  const rideIso = computeRideIsolation(fingerprint);
  const coarseGpsCount = loc.length - cleanLoc.length;
  const micShift = detectMicRouteShift(activeTimeline);

  return {
    activeTimeline,
    timelineRecomputed,
    calmPct,
    p50,
    handlingWindows,
    allEvents,
    events,
    vib,
    ds,
    buildup,
    fingerprint,
    verdict,
    rideIso,
    cleanLoc,
    coarseGpsCount,
    micShift
  };
}

function handleAnalyzeCompare(p) {
  const { journeyA, journeyB, accA, grvA, gyrA, locA, accB, grvB, gyrB, locB, meterConfig, infra } = p;
  const fpA = accA.length >= 256
    ? computeCarFingerprint(accA, grvA, gyrA, locA, { targetFs: 40, mountPlacement: journeyA.mount_placement || 'console_rigid', infra })
    : null;
  const fpB = accB.length >= 256
    ? computeCarFingerprint(accB, grvB, gyrB, locB, { targetFs: 40, mountPlacement: journeyB.mount_placement || 'console_rigid', infra })
    : null;
  const cmp = compareJourneys(journeyA, journeyB, { fpA, fpB, cfg: meterConfig });
  return { cmp };
}

async function handleExportZip(p) {
  const blob = await buildSensorLoggerZipAsync(p.journey, p.streams, p.annotations, p.options);
  return { blob };
}

async function handleImportZip(p) {
  const { arrayBuffer, filename, meterConfig } = p;
  const { meta, streams, annotations } = await parseJourneyZip(arrayBuffer, filename);
  const cfg = { ...DEFAULT_METER_CONFIG, ...(meta.meter_config || meterConfig) };
  const timeline = replayTimelineFromRaw(streams.accel, streams.gravity, [], cfg) || [];

  const loc = streams.loc || [];
  const mic = streams.mic || [];
  let li = 0, mi = 0;
  for (let i = 0; i < timeline.length; i++) {
    const pt = timeline[i];
    if (loc.length > 0) {
      while (li + 1 < loc.length && Math.abs(loc[li + 1].t - pt.t) <= Math.abs(loc[li].t - pt.t)) li++;
      const l = loc[li];
      pt.speed_kmh = (Math.abs(l.t - pt.t) <= 5.0 && l.speed !== null && l.speed >= 0)
        ? Number((l.speed * 3.6).toFixed(1))
        : null;
    } else {
      pt.speed_kmh = null;
    }
    if (mic.length > 0) {
      while (mi + 1 < mic.length && Math.abs(mic[mi + 1].t - pt.t) <= Math.abs(mic[mi].t - pt.t)) mi++;
      const m = mic[mi];
      pt.dbfs = (Math.abs(m.t - pt.t) <= 2.0 && m.dbfs !== null)
        ? Number(m.dbfs.toFixed(1))
        : null;
    } else {
      pt.dbfs = null;
    }
  }

  const maxT = Math.max(
    streams.accel.length ? streams.accel[streams.accel.length - 1].t : 0,
    timeline.length ? timeline[timeline.length - 1].t : 0
  );
  const durationS = Math.max(1, Math.round(maxT));
  const scores = timeline.map((pt) => pt.nausea_proxy);
  const calmCount = timeline.filter((pt) => pt.band === 'calm').length;
  const calmPct = timeline.length ? Math.round((calmCount / timeline.length) * 100) : 0;
  const gapsLogged = annotations.filter((a) => /pause|background|gap/i.test(a.text)).length;

  const streamStats = {
    accel: computeStreamStatsFromRows(streams.accel),
    gravity: computeStreamStatsFromRows(streams.gravity),
    gyro: computeStreamStatsFromRows(streams.gyro),
    loc: computeStreamStatsFromRows(streams.loc),
    mic: computeStreamStatsFromRows(streams.mic)
  };
  const summary = {
    samples_emitted: timeline.length,
    calm_pct: calmPct,
    p50_score: Number((percentile(scores, 50) ?? 0).toFixed(1)),
    p95_score: Number((percentile(scores, 95) ?? 0).toFixed(1)),
    max_score: Number(maxOf(scores, 0).toFixed(1)),
    gaps_logged: gapsLogged
  };

  return { meta, streams, annotations, timeline, cfg, durationS, streamStats, summary };
}

self.onmessage = async (ev) => {
  const { id, type, payload } = ev.data || {};
  try {
    let result;
    if (type === 'motionReplay') result = await loadReplay(payload);
    else if (type === 'spectra') result = await analyzeSpectra(payload);
    else if (type === 'analyzeReview') result = handleAnalyzeReview(payload);
    else if (type === 'analyzeCompare') result = handleAnalyzeCompare(payload);
    else if (type === 'exportZip') result = await handleExportZip(payload);
    else if (type === 'importZip') result = await handleImportZip(payload);
    else throw new Error(`Unknown worker task: ${type}`);
    self.postMessage({ id, ok: true, result });
  } catch (err) {
    self.postMessage({ id, ok: false, error: err?.message || String(err) });
  }
};
