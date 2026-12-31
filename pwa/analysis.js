/**
 * Pure-JS on-device ride analysis for Quease-o-meter PWA.
 * Zero dependencies, deterministic, offline-safe.
 *
 * All vibration/motion metrics derived from phone IMU are uncalibrated proxies
 * (NOT true ISO 2631-1 seat/floor compliance).
 */

import { formatMmss } from './dsp.js';

function mag3(x, y, z) {
  return Math.sqrt(x * x + y * y + z * z);
}

/**
 * Project linear accel onto gravity axis (vertical) and orthogonal plane (horizontal).
 */
export function splitVertHoriz(accelRows, gravityRows) {
  const n = accelRows.length;
  const ng = gravityRows ? gravityRows.length : 0;
  const vert = new Float32Array(n);
  const horiz = new Float32Array(n);
  let gi = 0;

  for (let i = 0; i < n; i++) {
    const a = accelRows[i];
    if (ng > 0) {
      while (gi + 1 < ng && Math.abs(gravityRows[gi + 1].t - a.t) <= Math.abs(gravityRows[gi].t - a.t)) {
        gi++;
      }
      const g = gravityRows[gi];
      const gn = mag3(g.x, g.y, g.z);
      if (gn > 1e-6) {
        const gux = g.x / gn, guy = g.y / gn, guz = g.z / gn;
        const av = a.x * gux + a.y * guy + a.z * guz;
        const hx = a.x - av * gux;
        const hy = a.y - av * guy;
        const hz = a.z - av * guz;
        vert[i] = av;
        horiz[i] = mag3(hx, hy, hz);
        continue;
      }
    }
    vert[i] = a.z;
    horiz[i] = mag3(a.x, a.y, 0);
  }
  return { vert, horiz };
}

/**
 * Detect spaced events (vertical bumps, horizontal surges/braking, high-QScore peaks).
 */
export function detectEvents(accelRows, gravityRows, timeline, opts = {}) {
  const vertThresh = opts.vertThresh ?? 2.2;
  const horizThresh = opts.horizThresh ?? 2.0;
  const mergeS = opts.mergeS ?? 3.0;
  const maxEvents = opts.maxEvents ?? 12;

  const candidates = [];

  if (accelRows && accelRows.length > 10) {
    const { vert, horiz } = splitVertHoriz(accelRows, gravityRows);
    for (let i = 0; i < accelRows.length; i++) {
      const t = accelRows[i].t;
      const av = Math.abs(vert[i]);
      const ah = horiz[i];
      if (av >= vertThresh) {
        candidates.push({
          t,
          mmss: formatMmss(t),
          type: 'bump',
          label: 'Vertical Bump',
          value: Number(av.toFixed(2)),
          unit: 'm/s²'
        });
      }
      if (ah >= horizThresh) {
        candidates.push({
          t,
          mmss: formatMmss(t),
          type: 'surge',
          label: 'Horiz Surge / Brake',
          value: Number(ah.toFixed(2)),
          unit: 'm/s²'
        });
      }
    }
  }

  // Also include watch/rough QScore peaks from 1 Hz timeline
  if (timeline && timeline.length > 0) {
    for (const p of timeline) {
      if (p.nausea_proxy >= 30) {
        candidates.push({
          t: p.t,
          mmss: formatMmss(p.t),
          type: 'qpeak',
          label: p.nausea_proxy >= 60 ? 'Rough QScore Peak' : 'Watch QScore Peak',
          value: Number(p.nausea_proxy.toFixed(1)),
          unit: 'Q'
        });
      }
    }
  }

  // Sort strongest within each type first, then merge nearby duplicates of the same type
  candidates.sort((a, b) => b.value - a.value);
  const kept = [];
  for (const c of candidates) {
    const dup = kept.some((k) => k.type === c.type && Math.abs(k.t - c.t) < mergeS);
    if (dup) continue;
    kept.push(c);
    if (kept.length >= maxEvents) break;
  }
  kept.sort((a, b) => a.t - b.t);
  return kept;
}

/**
 * In-place iterative radix-2 Cooley-Tukey FFT.
 */
function fftRadix2(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i]; re[i] = re[j]; re[j] = tr;
      const ti = im[i]; im[i] = im[j]; im[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wRe = Math.cos(ang);
    const wIm = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let curRe = 1, curIm = 0;
      const half = len >> 1;
      for (let k = 0; k < half; k++) {
        const uRe = re[i + k], uIm = im[i + k];
        const vRe = re[i + k + half] * curRe - im[i + k + half] * curIm;
        const vIm = re[i + k + half] * curIm + im[i + k + half] * curRe;
        re[i + k] = uRe + vRe;
        im[i + k] = uIm + vIm;
        re[i + k + half] = uRe - vRe;
        im[i + k + half] = uIm - vIm;
        const nextRe = curRe * wRe - curIm * wIm;
        curIm = curRe * wIm + curIm * wRe;
        curRe = nextRe;
      }
    }
  }
}

const VIB_BANDS = [
  { id: 'sway_low', label: '0.2–0.8 Hz', desc: 'Float / roll sway', lo: 0.2, hi: 0.8 },
  { id: 'body_float', label: '1.0–2.0 Hz', desc: 'Body float', lo: 1.0, hi: 2.0 },
  { id: 'torso', label: '4.0–8.0 Hz', desc: 'Torso resonance', lo: 4.0, hi: 8.0 },
  { id: 'tyre_harsh', label: '10–20 Hz', desc: 'Wheel-hop / harshness', lo: 10.0, hi: 20.0 },
  { id: 'texture', label: '20–45 Hz', desc: 'Road texture / buzz', lo: 20.0, hi: 45.0 }
];

/**
 * Audit IMU timestamp regularity (median rate vs effective mean rate) to catch
 * browser frame drops that otherwise warp raw-index FFT frequencies upward.
 */
export function auditSampling(rows) {
  const n = rows ? rows.length : 0;
  if (n < 2) return { mean_hz: 0, median_hz: 0, frame_drop_pct: 0, rate_ratio: 1 };
  const span = Math.max(rows[n - 1].t - rows[0].t, 1e-6);
  const meanHz = (n - 1) / span;
  const dts = [];
  for (let i = 1; i < n; i++) {
    const dt = rows[i].t - rows[i - 1].t;
    if (dt > 0) dts.push(dt);
  }
  if (!dts.length) return { mean_hz: Number(meanHz.toFixed(2)), median_hz: 0, frame_drop_pct: 0, rate_ratio: 1 };
  const sorted = dts.slice().sort((a, b) => a - b);
  const medDt = sorted[sorted.length >> 1];
  const medHz = medDt > 0 ? 1 / medDt : meanHz;
  let drops = 0;
  for (let i = 0; i < dts.length; i++) {
    if (dts[i] > 1.5 * medDt) drops++;
  }
  const dropPct = (drops / dts.length) * 100;
  const ratio = meanHz > 1e-6 ? medHz / meanHz : 1;
  return {
    mean_hz: Number(meanHz.toFixed(2)),
    median_hz: Number(medHz.toFixed(2)),
    frame_drop_pct: Number(dropPct.toFixed(1)),
    rate_ratio: Number(ratio.toFixed(3))
  };
}

/**
 * Linearly resample a sorted (ts, vs) stream onto a uniform time grid at targetFs Hz.
 */
export function resampleUniform(ts, vs, targetFs, maxGapS = 0.25) {
  const n = ts.length;
  if (n < 2 || targetFs <= 0) return { ts: Float64Array.from(ts), vs: Float32Array.from(vs) };
  const t0 = ts[0], t1 = ts[n - 1];
  const dt = 1 / targetFs;
  const outN = Math.floor((t1 - t0) / dt) + 1;
  const outT = new Float64Array(outN);
  const outV = new Float32Array(outN);
  let j = 0;
  for (let i = 0; i < outN; i++) {
    const t = t0 + i * dt;
    outT[i] = t;
    while (j + 1 < n && ts[j + 1] < t) j++;
    if (j + 1 >= n) {
      outV[i] = Math.abs(t - ts[n - 1]) <= maxGapS ? vs[n - 1] : 0;
    } else {
      const a = ts[j], b = ts[j + 1];
      if (b - a > maxGapS) {
        outV[i] = 0;
      } else if (b === a) {
        outV[i] = vs[j];
      } else {
        const alpha = (t - a) / (b - a);
        outV[i] = vs[j] + alpha * (vs[j + 1] - vs[j]);
      }
    }
  }
  return { ts: outT, vs: outV };
}

/**
 * Estimate sensor quantization step (e.g. 0.1 m/s^2 on Android Chrome Generic Sensor).
 */
export function detectQuantizationStep(accelRows) {
  const n = Math.min(accelRows ? accelRows.length : 0, 4000);
  if (n < 10) return { step_ms2: null, exact_dup_pct: null };
  let dups = 0;
  let minNz = Infinity;
  for (let i = 1; i < n; i++) {
    const d = Math.abs(accelRows[i].z - accelRows[i - 1].z);
    if (d === 0) dups++;
    else if (d > 1e-9 && d < minNz) minNz = d;
  }
  return {
    step_ms2: Number.isFinite(minNz) ? Number(minNz.toFixed(4)) : 0,
    exact_dup_pct: Number(((dups / (n - 1)) * 100).toFixed(1))
  };
}

/**
 * Welch-averaged Hann-windowed FFT band RMS on vertical acceleration.
 * Automatically resamples irregular-dt streams onto a uniform grid before FFT.
 * Honestly flags bands exceeding Nyquist (~fs / 2).
 */
export function computeVibBands(accelRows, gravityRows) {
  if (!accelRows || accelRows.length < 128) {
    return {
      available: false,
      reason: 'Need at least ~3 s of IMU samples (128+ rows) for FFT.',
      fs_hz: 0,
      nyquist_hz: 0,
      windows: 0,
      bands: []
    };
  }

  const samp = auditSampling(accelRows);
  const { vert: rawVert } = splitVertHoriz(accelRows, gravityRows);
  let fs = samp.median_hz || samp.mean_hz;
  let vert = rawVert;
  let resampled = false;

  const irregular = Math.abs(samp.rate_ratio - 1) > 0.02 || samp.frame_drop_pct > 5;
  if (irregular && samp.mean_hz >= 20) {
    fs = Math.max(20, Math.min(samp.median_hz, Math.floor(samp.mean_hz)));
    const rawTs = new Float64Array(accelRows.length);
    for (let i = 0; i < accelRows.length; i++) rawTs[i] = accelRows[i].t;
    vert = resampleUniform(rawTs, rawVert, fs).vs;
    resampled = true;
  } else {
    fs = samp.mean_hz;
  }

  const n = vert.length;
  const nyquist = fs / 2;

  // Choose largest power-of-2 window <= 512 that fits sample count
  let winSize = 512;
  while (winSize > n && winSize > 128) winSize >>= 1;
  const hop = winSize >> 1;

  // Hann window + energy normalization
  const hann = new Float32Array(winSize);
  let winPowSum = 0;
  for (let i = 0; i < winSize; i++) {
    const w = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (winSize - 1)));
    hann[i] = w;
    winPowSum += w * w;
  }

  const halfBins = (winSize >> 1) + 1;
  const psd = new Float64Array(halfBins);
  const re = new Float64Array(winSize);
  const im = new Float64Array(winSize);
  let windows = 0;

  for (let start = 0; start + winSize <= n; start += hop) {
    let mean = 0;
    for (let i = 0; i < winSize; i++) mean += vert[start + i];
    mean /= winSize;

    for (let i = 0; i < winSize; i++) {
      re[i] = (vert[start + i] - mean) * hann[i];
      im[i] = 0;
    }
    fftRadix2(re, im);

    for (let k = 0; k < halfBins; k++) {
      const p2 = re[k] * re[k] + im[k] * im[k];
      const scale = (k === 0 || k === winSize >> 1) ? 1 : 2;
      psd[k] += (scale * p2) / (fs * winPowSum);
    }
    windows++;
  }

  const df = fs / winSize;
  const bands = VIB_BANDS.map((b) => {
    if (b.hi > nyquist * 0.98) {
      return {
        ...b,
        rms_ms2: null,
        available: false,
        note: `Needs >${Math.ceil(b.hi * 2.1)} Hz IMU (got ${fs.toFixed(0)} Hz)`
      };
    }
    let power = 0;
    for (let k = 1; k < halfBins; k++) {
      const freq = k * df;
      if (freq >= b.lo && freq <= b.hi) {
        power += (psd[k] / Math.max(windows, 1)) * df;
      }
    }
    return {
      ...b,
      rms_ms2: Number(Math.sqrt(Math.max(0, power)).toFixed(4)),
      available: true,
      note: null
    };
  });

  return {
    available: true,
    fs_hz: Number(fs.toFixed(1)),
    nyquist_hz: Number(nyquist.toFixed(1)),
    resampled,
    sampling_audit: samp,
    windows,
    win_size: winSize,
    bands
  };
}

/**
 * Compare two saved journeys side-by-side (A = baseline, B = comparison).
 */
export function compareJourneys(jA, jB) {
  const sA = jA.summary || {};
  const sB = jB.summary || {};
  const stA = jA.stream_stats?.accel || {};
  const stB = jB.stream_stats?.accel || {};
  const notes = [];

  if (Math.abs((stA.hz || 0) - (stB.hz || 0)) > 8) {
    notes.push(`Sample rates differ (${stA.hz || 0} Hz vs ${stB.hz || 0} Hz) — treat high-band comparisons cautiously.`);
  }
  if (jA.mode !== jB.mode) {
    notes.push(`Modes differ (${jA.mode.toUpperCase()} vs ${jB.mode.toUpperCase()}).`);
  }

  return {
    rows: [
      { label: 'Duration', a: formatMmss(jA.duration_s), b: formatMmss(jB.duration_s), delta: `${jB.duration_s - jA.duration_s >= 0 ? '+' : ''}${jB.duration_s - jA.duration_s}s`, better: null },
      { label: 'Calm %', a: `${sA.calm_pct ?? 0}%`, b: `${sB.calm_pct ?? 0}%`, delta: `${(sB.calm_pct ?? 0) - (sA.calm_pct ?? 0) >= 0 ? '+' : ''}${(sB.calm_pct ?? 0) - (sA.calm_pct ?? 0)}%`, better: (sB.calm_pct ?? 0) > (sA.calm_pct ?? 0) ? 'b' : ((sB.calm_pct ?? 0) < (sA.calm_pct ?? 0) ? 'a' : null) },
      { label: 'P50 QScore', a: `${sA.p50_score ?? 0}`, b: `${sB.p50_score ?? 0}`, delta: `${((sB.p50_score ?? 0) - (sA.p50_score ?? 0)) >= 0 ? '+' : ''}${((sB.p50_score ?? 0) - (sA.p50_score ?? 0)).toFixed(1)}`, better: (sB.p50_score ?? 0) < (sA.p50_score ?? 0) ? 'b' : ((sB.p50_score ?? 0) > (sA.p50_score ?? 0) ? 'a' : null) },
      { label: 'P95 QScore', a: `${sA.p95_score ?? 0}`, b: `${sB.p95_score ?? 0}`, delta: `${((sB.p95_score ?? 0) - (sA.p95_score ?? 0)) >= 0 ? '+' : ''}${((sB.p95_score ?? 0) - (sA.p95_score ?? 0)).toFixed(1)}`, better: (sB.p95_score ?? 0) < (sA.p95_score ?? 0) ? 'b' : ((sB.p95_score ?? 0) > (sA.p95_score ?? 0) ? 'a' : null) },
      { label: 'Max QScore', a: `${sA.max_score ?? 0}`, b: `${sB.max_score ?? 0}`, delta: `${((sB.max_score ?? 0) - (sA.max_score ?? 0)) >= 0 ? '+' : ''}${((sB.max_score ?? 0) - (sA.max_score ?? 0)).toFixed(1)}`, better: (sB.max_score ?? 0) < (sA.max_score ?? 0) ? 'b' : ((sB.max_score ?? 0) > (sA.max_score ?? 0) ? 'a' : null) },
      { label: 'IMU Rate', a: `${stA.hz || 0} Hz`, b: `${stB.hz || 0} Hz`, delta: `${((stB.hz || 0) - (stA.hz || 0)) >= 0 ? '+' : ''}${((stB.hz || 0) - (stA.hz || 0)).toFixed(1)} Hz`, better: null }
    ],
    notes
  };
}

/**
 * Fast equirectangular distance in meters (accurate to <0.1% across Singapore).
 */
export function distMeters(lat1, lon1, lat2, lon2) {
  const rad = Math.PI / 180;
  const x = (lon2 - lon1) * rad * Math.cos(((lat1 + lat2) * 0.5) * rad);
  const y = (lat2 - lat1) * rad;
  return Math.sqrt(x * x + y * y) * 6371000;
}

export const MAX_GPS_PLOT_ACCURACY_M = 100;

/**
 * Filter out coarse cell-tower / Wi-Fi fallback fixes (e.g. >100 m inside tunnels)
 * while preserving rows that lack an accuracy field.
 */
export function filterAccurateGps(locRows, maxAccM = MAX_GPS_PLOT_ACCURACY_M) {
  if (!locRows || locRows.length === 0) return [];
  return locRows.filter((r) => r && (r.accuracy == null || !Number.isFinite(r.accuracy) || r.accuracy <= maxAccM));
}

/**
 * Find accurate GPS coordinate at time tSec (only if within maxGapS of a fix).
 */
export function gpsAtTime(locRows, tSec, maxGapS = 5.0, maxAccM = MAX_GPS_PLOT_ACCURACY_M) {
  if (!locRows || locRows.length === 0) return null;
  let best = null;
  let bestDt = Infinity;
  for (let i = 0; i < locRows.length; i++) {
    const r = locRows[i];
    if (r.accuracy != null && Number.isFinite(r.accuracy) && r.accuracy > maxAccM) continue;
    const dt = Math.abs(r.t - tSec);
    if (dt < bestDt) {
      bestDt = dt;
      best = r;
    }
  }
  if (!best || bestDt > maxGapS) return null;
  return best;
}

/**
 * Match detected bump events against bundled Singapore humps & strips (offline).
 */
export function annotateEventsWithInfra(events, locRows, infra, radiusM = 35) {
  if (!events || events.length === 0) return [];
  const humps = infra?.layers?.RoadHump || [];
  const strips = infra?.layers?.SpeedRegulatingStrip || [];

  return events.map((ev) => {
    if (ev.type !== 'bump' || !locRows || locRows.length === 0) return ev;
    const fix = gpsAtTime(locRows, ev.t, 5.0);
    if (!fix) return { ...ev, infra: 'no_gps', infra_dist_m: null };

    let bestType = null;
    let bestD = radiusM;
    for (let i = 0; i < humps.length; i++) {
      const d = distMeters(fix.lat, fix.lon, humps[i][0], humps[i][1]);
      if (d <= bestD) { bestD = d; bestType = 'road_hump'; }
    }
    for (let i = 0; i < strips.length; i++) {
      const d = distMeters(fix.lat, fix.lon, strips[i][0], strips[i][1]);
      if (d <= bestD) { bestD = d; bestType = 'speed_strip'; }
    }
    if (bestType) {
      return { ...ev, lat: fix.lat, lon: fix.lon, infra: bestType, infra_dist_m: Math.round(bestD) };
    }
    return { ...ev, lat: fix.lat, lon: fix.lon, infra: 'unmapped_bump', infra_dist_m: null };
  });
}

/**
 * Driver Style proxy (separates driving inputs from road bumps via horizontal jerk P50/P95).
 */
export function computeDriverStyle(accelRows, gravityRows) {
  if (!accelRows || accelRows.length < 30) {
    return { available: false, label: 'Insufficient data', p50_jerk: 0, p95_jerk: 0 };
  }
  const { horiz } = splitVertHoriz(accelRows, gravityRows);
  const jerks = [];
  for (let i = 1; i < accelRows.length; i++) {
    const dt = accelRows[i].t - accelRows[i - 1].t;
    if (dt < 0.004 || dt > 0.25) continue;
    jerks.push(Math.abs((horiz[i] - horiz[i - 1]) / dt));
  }
  if (jerks.length < 10) {
    return { available: false, label: 'Insufficient data', p50_jerk: 0, p95_jerk: 0 };
  }
  jerks.sort((a, b) => a - b);
  const p50 = jerks[Math.floor(jerks.length * 0.5)];
  const p95 = jerks[Math.floor(jerks.length * 0.95)];
  let label = 'Gentle';
  if (p50 >= 1.1) label = 'Aggressive';
  else if (p50 >= 0.75) label = 'Brisk';
  else if (p50 >= 0.5) label = 'Balanced';
  return {
    available: true,
    label,
    p50_jerk: Number(p50.toFixed(3)),
    p95_jerk: Number(p95.toFixed(3))
  };
}

function unlockTierForCount(n) {
  if (n >= 10) return { tier: 'high_confidence', label: 'High Confidence (N≥10)' };
  if (n >= 5) return { tier: 'baseline_locked', label: 'Baseline Locked (N≥5)' };
  if (n >= 3) return { tier: 'early_trend', label: 'Route Detected (N≥3)' };
  return { tier: 'discovered', label: 'Shared Spot (N=2)' };
}

/**
 * Lightweight on-device corridor discovery across saved journeys using ~60 m spatial cells.
 */
export function discoverSegments(journeysWithLoc, cellDeg = 0.00055, minTrips = 2) {
  const cellMap = new Map();
  for (const item of journeysWithLoc) {
    const { journey_id } = item;
    const loc = filterAccurateGps(item.loc);
    if (!loc || loc.length < 2) continue;
    for (let i = 0; i < loc.length; i++) {
      const p = loc[i];
      const key = `${Math.floor(p.lat / cellDeg)},${Math.floor(p.lon / cellDeg)}`;
      let set = cellMap.get(key);
      if (!set) { set = new Set(); cellMap.set(key, set); }
      set.add(journey_id);
    }
  }

  const shared = new Set();
  for (const [key, set] of cellMap.entries()) {
    if (set.size >= minTrips) shared.add(key);
  }
  const visited = new Set();
  const segments = [];

  for (const startKey of shared) {
    if (visited.has(startKey)) continue;
    const queue = [startKey];
    visited.add(startKey);
    const comp = [];
    const tripIds = new Set();
    while (queue.length > 0) {
      const cur = queue.shift();
      comp.push(cur);
      for (const tid of cellMap.get(cur)) tripIds.add(tid);
      const [cy, cx] = cur.split(',').map(Number);
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nk = `${cy + dy},${cx + dx}`;
          if (shared.has(nk) && !visited.has(nk)) {
            visited.add(nk);
            queue.push(nk);
          }
        }
      }
    }
    const approxLengthM = Math.round(comp.length * 60);
    if (approxLengthM < 120) continue;
    const nTrips = tripIds.size;
    const cellCoords = comp.map((k) => {
      const [cy, cx] = k.split(',').map(Number);
      return [(cy + 0.5) * cellDeg, (cx + 0.5) * cellDeg];
    });
    const lats = cellCoords.map((p) => p[0]);
    const lons = cellCoords.map((p) => p[1]);
    segments.push({
      id: `SEG-${String(segments.length + 1).padStart(2, '0')}`,
      trip_ids: Array.from(tripIds),
      n_trips: nTrips,
      approx_length_m: approxLengthM,
      cells: comp.length,
      cell_coords: cellCoords,
      bounds: [Math.min(...lats), Math.max(...lats), Math.min(...lons), Math.max(...lons)],
      ...unlockTierForCount(nTrips)
    });
  }
  segments.sort((a, b) => b.n_trips - a.n_trips || b.approx_length_m - a.approx_length_m);
  return segments;
}

/**
 * Detect phone pickup / handling windows using gravity tilt shift (>12 deg from ride median)
 * or strong gyro rotation (>1.2 rad/s), merged into [start_s, end_s] intervals.
 */
export function detectHandlingWindows(gravityRows, gyroRows, opts = {}) {
  const tiltDegThresh = opts.tiltDegThresh ?? 12.0;
  const gyroThresh = opts.gyroThresh ?? 1.2;
  const mergeGapS = opts.mergeGapS ?? 3.0;
  const flaggedTimes = [];

  if (gravityRows && gravityRows.length > 20) {
    // Reference gravity unit vector from middle 60% of ride
    const i0 = Math.floor(gravityRows.length * 0.2);
    const i1 = Math.max(i0 + 1, Math.floor(gravityRows.length * 0.8));
    let rx = 0, ry = 0, rz = 0, cnt = 0;
    for (let i = i0; i < i1; i++) {
      const g = gravityRows[i];
      rx += g.x; ry += g.y; rz += g.z; cnt++;
    }
    const rn = Math.sqrt(rx * rx + ry * ry + rz * rz);
    if (rn > 1e-6) {
      rx /= rn; ry /= rn; rz /= rn;
      const cosThresh = Math.cos((tiltDegThresh * Math.PI) / 180);
      for (let i = 0; i < gravityRows.length; i += 3) {
        const g = gravityRows[i];
        const gn = Math.sqrt(g.x * g.x + g.y * g.y + g.z * g.z);
        if (gn > 1e-6) {
          const dot = (g.x * rx + g.y * ry + g.z * rz) / gn;
          if (dot < cosThresh) flaggedTimes.push(g.t);
        }
      }
    }
  }

  if (gyroRows && gyroRows.length > 10) {
    for (let i = 0; i < gyroRows.length; i += 2) {
      const w = gyroRows[i];
      const mag = Math.sqrt(w.x * w.x + w.y * w.y + w.z * w.z);
      if (mag > gyroThresh) flaggedTimes.push(w.t);
    }
  }

  if (!flaggedTimes.length) return [];
  flaggedTimes.sort((a, b) => a - b);
  const windows = [];
  let s = flaggedTimes[0], e = flaggedTimes[0];
  for (let i = 1; i < flaggedTimes.length; i++) {
    if (flaggedTimes[i] - e <= mergeGapS) {
      e = flaggedTimes[i];
    } else {
      windows.push({ start_s: Number(Math.max(0, s - 1.0).toFixed(1)), end_s: Number((e + 1.0).toFixed(1)) });
      s = e = flaggedTimes[i];
    }
  }
  windows.push({ start_s: Number(Math.max(0, s - 1.0).toFixed(1)), end_s: Number((e + 1.0).toFixed(1)) });
  return windows;
}

function medianOf(arr) {
  if (!arr || !arr.length) return null;
  const s = arr.slice().sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function lookupSpeedMs(locRows, t, maxGapS = 5.0) {
  if (!locRows || !locRows.length) return null;
  let lo = 0, hi = locRows.length - 1;
  if (t < locRows[0].t - maxGapS || t > locRows[hi].t + maxGapS) return null;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (locRows[mid].t < t) lo = mid + 1;
    else hi = mid;
  }
  const i1 = lo;
  const i0 = Math.max(0, i1 - 1);
  const r0 = locRows[i0], r1 = locRows[i1];
  if (Math.abs(r1.t - r0.t) > maxGapS) {
    if (Math.abs(t - r0.t) <= maxGapS && r0.speed != null) return Math.max(0, r0.speed);
    if (Math.abs(t - r1.t) <= maxGapS && r1.speed != null) return Math.max(0, r1.speed);
    return null;
  }
  if (r0.speed == null && r1.speed == null) return null;
  if (r0.speed == null) return Math.max(0, r1.speed);
  if (r1.speed == null) return Math.max(0, r0.speed);
  const span = r1.t - r0.t;
  if (span <= 1e-6) return Math.max(0, r0.speed);
  const alpha = Math.max(0, Math.min(1, (t - r0.t) / span));
  return Math.max(0, r0.speed + alpha * (r1.speed - r0.speed));
}

/**
 * Compute mount-agnostic Car Fingerprint proxies with per-recording adaptive resampling.
 * - Clean streams (<=5% drops, rate_ratio <=1.05): run at native rate (no resampling).
 * - Irregular / frame-dropping streams: resample uniformly at effective mean Hz.
 * - Cross-car comparison: pass opts.targetFs to align two rides to a shared rate.
 * All metrics are uncalibrated phone proxies (NOT ISO 2631-1 seat/floor compliance).
 */
export function computeCarFingerprint(accelRows, gravityRows, gyroRows, locRows, opts = {}) {
  const forcedFs = opts.targetFs ?? null;
  const placement = opts.mountPlacement || 'console_rigid';
  if (!accelRows || accelRows.length < 256) {
    return { available: false, reason: 'Need at least ~15 s of IMU data for a car fingerprint.' };
  }

  const samp = auditSampling(accelRows);
  const quant = detectQuantizationStep(accelRows);
  const { vert } = splitVertHoriz(accelRows, gravityRows);

  const rawTs = new Float64Array(accelRows.length);
  for (let i = 0; i < accelRows.length; i++) rawTs[i] = accelRows[i].t;

  const needsUniform = forcedFs != null
    || samp.frame_drop_pct > 5
    || samp.rate_ratio > 1.05
    || samp.mean_hz < 25;
  let effectiveFs;
  let uts;
  let uav;
  let resampled = false;
  if (forcedFs != null) {
    effectiveFs = forcedFs;
    ({ ts: uts, vs: uav } = resampleUniform(rawTs, vert, effectiveFs));
    resampled = true;
  } else if (needsUniform) {
    effectiveFs = Math.max(25, Math.min(100, Math.round(samp.mean_hz || 40)));
    ({ ts: uts, vs: uav } = resampleUniform(rawTs, vert, effectiveFs));
    resampled = true;
  } else {
    effectiveFs = samp.mean_hz;
    uts = rawTs;
    uav = vert;
  }

  const fftSize = effectiveFs >= 80 ? 1024 : 512;
  const hop = fftSize >> 1;
  const hann = new Float32Array(fftSize);
  let winPow = 0;
  for (let i = 0; i < fftSize; i++) {
    const w = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (fftSize - 1)));
    hann[i] = w;
    winPow += w * w;
  }
  const norm = 2 / (fftSize * winPow);
  const binHz = effectiveFs / fftSize;
  const nBins = (fftSize >> 1) + 1;
  const hasLoc = locRows && locRows.length >= 5;

  const buckets = { stopped: new Float64Array(nBins), urban: new Float64Array(nBins), highway: new Float64Array(nBins), all: new Float64Array(nBins) };
  const counts = { stopped: 0, urban: 0, highway: 0, all: 0 };
  const re = new Float64Array(fftSize);
  const im = new Float64Array(fftSize);

  for (let s = 0; s + fftSize <= uav.length; s += hop) {
    let mean = 0;
    for (let k = 0; k < fftSize; k++) mean += uav[s + k];
    mean /= fftSize;
    for (let k = 0; k < fftSize; k++) {
      re[k] = (uav[s + k] - mean) * hann[k];
      im[k] = 0;
    }
    fftRadix2(re, im);

    const centerT = uts[s + (fftSize >> 1)];
    const spMs = hasLoc ? lookupSpeedMs(locRows, centerT, 5.0) : null;
    const kmh = spMs != null ? spMs * 3.6 : null;
    let b = null;
    if (kmh != null) {
      if (kmh < 1.5) b = 'stopped';
      else if (kmh >= 20 && kmh < 55) b = 'urban';
      else if (kmh >= 70) b = 'highway';
    }
    counts.all++;
    const allArr = buckets.all;
    const bArr = b ? buckets[b] : null;
    if (b) counts[b]++;
    for (let k = 0; k < nBins; k++) {
      const p = (re[k] * re[k] + im[k] * im[k]) * norm;
      allArr[k] += p;
      if (bArr) bArr[k] += p;
    }
  }

  function summarizeBucket(name) {
    const cnt = counts[name];
    if (!cnt) return null;
    const arr = buckets[name];
    const ms = new Float64Array(nBins);
    for (let k = 0; k < nBins; k++) ms[k] = arr[k] / cnt;

    function bandStats(fLo, fHi) {
      const k0 = Math.max(1, Math.floor(fLo / binHz));
      const k1 = Math.min(nBins - 1, Math.ceil(fHi / binHz));
      if (k1 <= k0) return { pk: null, rms: null };
      let sum = 0, bk = k0;
      for (let k = k0; k <= k1; k++) {
        sum += ms[k];
        if (ms[k] > ms[bk]) bk = k;
      }
      let pk = bk * binHz;
      if (bk > k0 && bk < k1) {
        const y0 = ms[bk - 1], y1 = ms[bk], y2 = ms[bk + 1];
        const den = y0 - 2 * y1 + y2;
        if (Math.abs(den) > 1e-12) {
          const delta = (0.5 * (y0 - y2)) / den;
          if (delta >= -0.5 && delta <= 0.5) pk = (bk + delta) * binHz;
        }
      }
      return { pk: Number(pk.toFixed(2)), rms: Number(Math.sqrt(Math.max(0, sum)).toFixed(4)) };
    }

    const sp = bandStats(0.7, 2.5);
    const wh = bandStats(9.0, 18.0);
    const b12 = bandStats(1.0, 2.0);
    const b24 = bandStats(2.0, 4.0);
    const b48 = bandStats(4.0, 8.0);
    const b1020 = bandStats(10.0, Math.min(19.5, effectiveFs * 0.48));
    return {
      windows: cnt,
      sprung_peak_hz: sp.pk,
      wheel_hop_peak_hz: wh.pk,
      rms_1_2: b12.rms,
      rms_2_4: b24.rms,
      rms_4_8: b48.rms,
      rms_10_20: b1020.rms,
      ratio_1_2_to_2_4: b12.rms != null && b24.rms > 1e-6 ? Number((b12.rms / b24.rms).toFixed(2)) : null,
      ratio_4_8_to_10_20: b48.rms != null && b1020.rms > 1e-6 ? Number((b48.rms / b1020.rms).toFixed(2)) : null
    };
  }

  const psd = {
    stopped: summarizeBucket('stopped'),
    urban: summarizeBucket('urban'),
    highway: summarizeBucket('highway'),
    all: summarizeBucket('all')
  };

  // Mount-orientation-agnostic roll & pitch compliance: |omega_tilt| / |a_h|
  let cornerRoll = null;
  let straightPitch = null;
  let cornerN = 0;
  let straightN = 0;
  if (gyroRows && gyroRows.length >= 50 && gravityRows && gravityRows.length >= 50) {
    const tStart = Math.max(gyroRows[0].t, gravityRows[0].t, accelRows[0].t);
    const tEnd = Math.min(gyroRows[gyroRows.length - 1].t, gravityRows[gravityRows.length - 1].t, accelRows[accelRows.length - 1].t);
    if (tEnd - tStart >= 10) {
      let iw = 0, ig = 0, ia = 0;
      const nw = gyroRows.length, ng = gravityRows.length, na = accelRows.length;
      const cRat = [], sRat = [];
      for (let t = tStart; t <= tEnd; t += 0.1) {
        if (hasLoc) {
          const sp = lookupSpeedMs(locRows, t, 5.0);
          if (sp == null || sp * 3.6 < 15) continue;
        }
        while (iw + 1 < nw && Math.abs(gyroRows[iw + 1].t - t) <= Math.abs(gyroRows[iw].t - t)) iw++;
        while (ig + 1 < ng && Math.abs(gravityRows[ig + 1].t - t) <= Math.abs(gravityRows[ig].t - t)) ig++;
        while (ia + 1 < na && Math.abs(accelRows[ia + 1].t - t) <= Math.abs(accelRows[ia].t - t)) ia++;

        const g = gravityRows[ig];
        const gn = mag3(g.x, g.y, g.z);
        if (gn < 1e-6) continue;
        const ux = g.x / gn, uy = g.y / gn, uz = g.z / gn;

        const a = accelRows[ia];
        const av = a.x * ux + a.y * uy + a.z * uz;
        const ah = Math.sqrt(Math.max(0, (a.x - av * ux) ** 2 + (a.y - av * uy) ** 2 + (a.z - av * uz) ** 2));
        if (ah < 1.2) continue;

        const w = gyroRows[iw];
        const wyaw = w.x * ux + w.y * uy + w.z * uz;
        const wtilt = Math.sqrt(Math.max(0, (w.x - wyaw * ux) ** 2 + (w.y - wyaw * uy) ** 2 + (w.z - wyaw * uz) ** 2));
        const yawDps = Math.abs((wyaw * 180) / Math.PI);
        const tiltDps = (wtilt * 180) / Math.PI;
        if (yawDps >= 6) cRat.push(tiltDps / ah);
        else if (yawDps <= 2) sRat.push(tiltDps / ah);
      }
      cornerN = cRat.length;
      straightN = sRat.length;
      if (cRat.length >= 10) cornerRoll = Number(medianOf(cRat).toFixed(2));
      if (sRat.length >= 10) straightPitch = Number(medianOf(sRat).toFixed(2));
    }
  }

  // Quality grade & honest caveats
  const qualityGrade = samp.frame_drop_pct > 25 || samp.mean_hz < 35
    ? 'Fair (frame drops)'
    : (samp.frame_drop_pct > 10 ? 'Good (minor drops)' : 'Clean');
  const aliasingNote = samp.mean_hz < 55
    ? `Effective IMU ${samp.mean_hz} Hz (Nyquist ~${(samp.mean_hz / 2).toFixed(0)} Hz): 4-cyl ICE idle (23–30 Hz) aliases into 15–22 Hz.`
    : null;
  const isSeatCushion = placement === 'front_seat_cushion' || placement === 'rear_seat_cushion';
  const placementNote = isSeatCushion
    ? 'Seat cushion absorbs 10–20 Hz tyre harshness (~30–60%); corner roll & 1–2 Hz ride remain comparable.'
    : null;

  // Plain-English trait tags
  const traits = [];
  if (cornerRoll != null) {
    if (cornerRoll <= 1.55) traits.push('Flat cornering');
    else if (cornerRoll >= 1.85) traits.push('Tall-body roll');
    else traits.push('Balanced roll');
  }
  const primary = psd.urban || psd.all;
  if (primary?.ratio_1_2_to_2_4 != null) {
    if (primary.ratio_1_2_to_2_4 >= 1.15) traits.push('Soft body-float bias');
    else if (primary.ratio_1_2_to_2_4 <= 0.98) traits.push('Firm primary ride');
  }
  if (psd.stopped?.rms_10_20 != null) {
    if (psd.stopped.rms_10_20 <= 0.036) traits.push('Quiet EV-like idle');
    else if (psd.stopped.rms_10_20 >= 0.048) traits.push('Active ICE-like idle');
  }
  if (isSeatCushion) traits.push('Seat-cushioned');

  const modeLabel = `${Math.round(effectiveFs)} Hz ${resampled ? 'resampled' : 'native'}`;

  return {
    available: true,
    target_fs_hz: Number(effectiveFs.toFixed(1)),
    effective_fs_hz: Number(effectiveFs.toFixed(1)),
    resampled,
    mode_label: modeLabel,
    mount_placement: placement,
    quality: {
      grade: qualityGrade,
      mean_hz: samp.mean_hz,
      median_hz: samp.median_hz,
      frame_drop_pct: samp.frame_drop_pct,
      quantization_step_ms2: quant.step_ms2,
      exact_dup_pct: quant.exact_dup_pct
    },
    psd,
    body_compliance: {
      corner_roll_dps_per_ms2: cornerRoll,
      corner_n: cornerN,
      straight_pitch_dps_per_ms2: straightPitch,
      straight_n: straightN
    },
    traits,
    aliasing_note: aliasingNote,
    placement_note: placementNote
  };
}

/**
 * Generate a clear, validating plain-English verdict card for the post-ride Review screen.
 */
export function buildJourneyVerdict(journey, timeline, events, fingerprint, driverStyle, buildupSeries) {
  const calmPct = journey?.summary?.calm_pct ?? 0;
  const peakBuild = buildupSeries && buildupSeries.length ? Math.round(Math.max(...buildupSeries)) : 0;
  const bumps = (events || []).filter((e) => e.type === 'bump').length;
  const surges = (events || []).filter((e) => e.type === 'surge').length;

  let tone = 'calm';
  let badge = 'Smooth Ride';
  let headline = `Smooth sailing — ${calmPct}% calm`;
  if (calmPct >= 75 && peakBuild < 35) {
    tone = 'calm';
    badge = 'Smooth Ride';
    headline = `Smooth sailing — ${calmPct}% calm`;
  } else if (calmPct >= 55 && peakBuild < 60) {
    tone = 'calm';
    badge = 'Steady Trip';
    headline = `Steady trip — ${calmPct}% calm overall`;
  } else if (calmPct >= 35) {
    tone = 'watch';
    badge = 'Mixed Comfort';
    headline = `Mixed comfort — ${calmPct}% calm`;
  } else {
    tone = 'rough';
    badge = 'Motion-Heavy';
    headline = `Motion-heavy drive — ${calmPct}% calm`;
  }

  const bullets = [];
  if (peakBuild < 25) {
    bullets.push(`Motion buildup stayed low (peak ${peakBuild}%) — well below the queasy zone.`);
  } else if (peakBuild < 60) {
    bullets.push(`Moderate motion buildup (peak ${peakBuild}%) — noticeable sway/braking stretches.`);
  } else {
    bullets.push(`High motion buildup (peak ${peakBuild}%) — sustained sway or repeated surges.`);
  }

  if (driverStyle?.available) {
    bullets.push(`Driving inputs rated ${driverStyle.label} (median jerk ${driverStyle.p50_jerk.toFixed(2)} m/s³; ${bumps} bump${bumps === 1 ? '' : 's'}, ${surges} surge${surges === 1 ? '' : 's'}).`);
  } else {
    bullets.push(`Detected ${bumps} notable bump${bumps === 1 ? '' : 's'} and ${surges} horizontal surge${surges === 1 ? '' : 's'}.`);
  }

  if (fingerprint?.available && fingerprint.traits?.length) {
    const rollStr = fingerprint.body_compliance?.corner_roll_dps_per_ms2 != null
      ? ` · roll ${fingerprint.body_compliance.corner_roll_dps_per_ms2} °/s per m/s²`
      : '';
    bullets.push(`Car feel: ${fingerprint.traits.slice(0, 3).join(' · ')}${rollStr}.`);
  }

  return { tone, badge, headline, bullets };
}

/**
 * Detect persistent mid-drive microphone gain/route flips (e.g. Android Auto voice assistant
 * or phone call resetting Samsung/Chrome's hardware noise gate by +20 to +55 dB).
 * Works on 1 Hz timeline points or 10 Hz raw mic rows ({ t, dbfs }).
 */
export function detectMicRouteShift(rows, opts = {}) {
  const stepThreshDb = opts.stepThreshDb ?? 18;
  const sustainDb = opts.sustainDb ?? 14;
  const winS = opts.winS ?? 15;
  if (!rows || rows.length < winS * 2) {
    return { shifted: false, step_db: 0, at_s: null, at_mmss: null, pre_db: null, post_db: null, note: null };
  }

  // Bucket into 1-second medians so 1 Hz timelines and 10 Hz raw mic behave identically
  const secBuckets = new Map();
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (r == null || r.dbfs == null || !Number.isFinite(r.dbfs)) continue;
    const s = Math.floor(r.t);
    let arr = secBuckets.get(s);
    if (!arr) { arr = []; secBuckets.set(s, arr); }
    arr.push(r.dbfs);
  }
  const secs = Array.from(secBuckets.keys()).sort((a, b) => a - b);
  if (secs.length < winS * 2) {
    return { shifted: false, step_db: 0, at_s: null, at_mmss: null, pre_db: null, post_db: null, note: null };
  }
  const series = secs.map((s) => {
    const arr = secBuckets.get(s).slice().sort((a, b) => a - b);
    return { t: s, db: arr[Math.floor(arr.length / 2)] };
  });

  const medSlice = (start, end) => {
    const vals = [];
    for (let i = start; i < end; i++) vals.push(series[i].db);
    vals.sort((a, b) => a - b);
    return vals[Math.floor(vals.length / 2)];
  };

  let best = null;
  for (let i = winS; i <= series.length - winS; i++) {
    const pre = medSlice(i - winS, i);
    const post = medSlice(i, i + winS);
    const delta = post - pre;
    if (Math.abs(delta) < stepThreshDb) continue;
    // Confirm the shift persists beyond a brief shout/horn (next 30 s or end of recording)
    const sustainEnd = Math.min(series.length, i + winS * 3);
    const later = medSlice(i, sustainEnd);
    if (Math.sign(later - pre) !== Math.sign(delta) || Math.abs(later - pre) < sustainDb) continue;
    if (!best || Math.abs(delta) > Math.abs(best.delta)) {
      best = { t: series[i].t, pre, post, delta };
    }
  }

  if (!best) {
    return { shifted: false, step_db: 0, at_s: null, at_mmss: null, pre_db: null, post_db: null, note: null };
  }
  const stepRounded = Math.round(best.delta);
  const mmss = formatMmss(best.t);
  return {
    shifted: true,
    step_db: stepRounded,
    at_s: best.t,
    at_mmss: mmss,
    pre_db: Number(best.pre.toFixed(1)),
    post_db: Number(best.post.toFixed(1)),
    note: `Mic route changed mid-drive (${stepRounded > 0 ? '+' : ''}${stepRounded} dB at ${mmss}) — dBFS not comparable`
  };
}
