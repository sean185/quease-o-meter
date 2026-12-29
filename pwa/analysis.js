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
 * Welch-averaged Hann-windowed FFT band RMS on vertical acceleration.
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

  const n = accelRows.length;
  const span = Math.max(accelRows[n - 1].t - accelRows[0].t, 0.001);
  const fs = (n - 1) / span;
  const nyquist = fs / 2;

  const { vert } = splitVertHoriz(accelRows, gravityRows);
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

/**
 * Find GPS coordinate at time tSec (only if within maxGapS of a fix).
 */
export function gpsAtTime(locRows, tSec, maxGapS = 5.0) {
  if (!locRows || locRows.length === 0) return null;
  let best = null;
  let bestDt = Infinity;
  for (let i = 0; i < locRows.length; i++) {
    const dt = Math.abs(locRows[i].t - tSec);
    if (dt < bestDt) {
      bestDt = dt;
      best = locRows[i];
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
    const { journey_id, loc } = item;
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
