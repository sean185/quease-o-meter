/**
 * Pure-JS on-device ride analysis for Quease-o-meter PWA.
 * Zero dependencies, deterministic, offline-safe.
 *
 * All vibration/motion metrics derived from phone IMU are uncalibrated proxies
 * (NOT true ISO 2631-1 seat/floor compliance).
 */

import { Biquad, formatMmss, horizontalAccelVec } from './dsp.js';

function mag3(x, y, z) {
  return Math.sqrt(x * x + y * y + z * z);
}

/**
 * Exact ISO 2631-1:1997 Wf vertical motion-sickness frequency weighting |Wf(j*2*pi*f)|.
 * Peaks near 0.16–0.20 Hz (~1.00), rolls off above 0.5 Hz (~0.22) and 1.0 Hz (~0.02).
 * Applied to phone IMU vertical PSD as an uncalibrated proxy (NOT seat/floor compliance).
 */
export function iso2631WfGain(f) {
  if (!Number.isFinite(f) || f <= 0) return 0;
  // Band-limiting: f1 = 0.08 Hz, f2 = 0.63 Hz, Q = 1/sqrt(2)
  const r1 = 0.08 / f;
  const hh = 1 / Math.sqrt((1 - r1 * r1) ** 2 + 2 * r1 * r1);
  const r2 = f / 0.63;
  const hl = 1 / Math.sqrt((1 - r2 * r2) ** 2 + 2 * r2 * r2);
  // Acceleration-velocity transition: f3 = inf, f4 = 0.25 Hz, Q4 = 0.86
  const r4 = f / 0.25;
  const ht = 1 / Math.sqrt((1 - r4 * r4) ** 2 + (r4 / 0.86) ** 2);
  // Upward step: f5 = 0.0625 Hz, f6 = 0.10 Hz, Q5 = Q6 = 0.80
  const r5 = f / 0.0625;
  const r6 = f / 0.1;
  const hsNum = Math.sqrt((1 - r5 * r5) ** 2 + (r5 / 0.8) ** 2);
  const hsDen = Math.sqrt((1 - r6 * r6) ** 2 + (r6 / 0.8) ** 2);
  const hs = (0.0625 / 0.1) ** 2 * (hsNum / hsDen);
  return hh * hl * ht * hs;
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
    const { vert, horiz } = opts.precomputed?.vert && opts.precomputed?.horiz
      ? opts.precomputed
      : splitVertHoriz(accelRows, gravityRows);
    for (let i = 0; i < accelRows.length; i++) {
      const av = Math.abs(vert[i]);
      const ah = horiz[i];
      if (av >= vertThresh) {
        candidates.push({ t: accelRows[i].t, type: 'bump', value: av });
      }
      if (ah >= horizThresh) {
        candidates.push({ t: accelRows[i].t, type: 'surge', value: ah });
      }
    }
  }

  // Also include watch/rough QScore peaks from 1 Hz timeline
  if (timeline && timeline.length > 0) {
    for (let i = 0; i < timeline.length; i++) {
      const p = timeline[i];
      if (p.nausea_proxy >= 30) {
        candidates.push({ t: p.t, type: 'qpeak', value: p.nausea_proxy });
      }
    }
  }

  // Rank and deduplicate per event type so QScore peaks (30-100 Q) never crowd out
  // bumps/surges (2-15 m/s^2). Allocate balanced per-type quotas, then backfill unused slots.
  const byType = { bump: [], surge: [], qpeak: [] };
  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    if (byType[c.type]) byType[c.type].push(c);
  }
  const dedupeType = (list) => {
    list.sort((a, b) => b.value - a.value);
    const out = [];
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      let dup = false;
      for (let j = 0; j < out.length; j++) {
        if (Math.abs(out[j].t - c.t) < mergeS) { dup = true; break; }
      }
      if (!dup) out.push(c);
    }
    return out;
  };
  const deduped = {
    bump: dedupeType(byType.bump),
    surge: dedupeType(byType.surge),
    qpeak: dedupeType(byType.qpeak)
  };
  const quota = Math.max(1, Math.floor(maxEvents / 3));
  const selected = [];
  const leftovers = [];
  for (const type of ['bump', 'surge', 'qpeak']) {
    const list = deduped[type];
    for (let i = 0; i < list.length; i++) {
      if (i < quota) selected.push(list[i]);
      else leftovers.push({ ...list[i], rank: i });
    }
  }
  // Fill any remaining slots round-robin by rank across types
  leftovers.sort((a, b) => a.rank - b.rank || b.value - a.value);
  for (let i = 0; i < leftovers.length && selected.length < maxEvents; i++) {
    selected.push(leftovers[i]);
  }
  const kept = selected.slice(0, maxEvents).map((c) => {
    if (c.type === 'bump') {
      return { t: c.t, mmss: formatMmss(c.t), type: 'bump', label: 'Vertical Bump', value: Number(c.value.toFixed(2)), unit: 'm/s²' };
    }
    if (c.type === 'surge') {
      return { t: c.t, mmss: formatMmss(c.t), type: 'surge', label: 'Horiz Surge / Brake', value: Number(c.value.toFixed(2)), unit: 'm/s²' };
    }
    return { t: c.t, mmss: formatMmss(c.t), type: 'qpeak', label: c.value >= 60 ? 'Rough QScore Peak' : 'Watch QScore Peak', value: Number(c.value.toFixed(1)), unit: 'Q' };
  });
  kept.sort((a, b) => a.t - b.t);
  return kept;
}

const FFT_PLAN_CACHE = new Map();

function getFftPlan(n) {
  let plan = FFT_PLAN_CACHE.get(n);
  if (plan) return plan;
  const rev = new Uint16Array(n);
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    rev[i] = j;
  }
  const cos = new Float64Array(n >> 1);
  const sin = new Float64Array(n >> 1);
  for (let k = 0; k < (n >> 1); k++) {
    const ang = (-2 * Math.PI * k) / n;
    cos[k] = Math.cos(ang);
    sin[k] = Math.sin(ang);
  }
  plan = { rev, cos, sin };
  FFT_PLAN_CACHE.set(n, plan);
  return plan;
}

/**
 * In-place iterative radix-2 Cooley-Tukey FFT with cached bit-reversal & twiddles.
 */
export function fftRadix2(re, im) {
  const n = re.length;
  const { rev, cos, sin } = getFftPlan(n);
  for (let i = 1; i < n; i++) {
    const j = rev[i];
    if (i < j) {
      const tr = re[i]; re[i] = re[j]; re[j] = tr;
      const ti = im[i]; im[i] = im[j]; im[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const step = n / len;
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < half; k++) {
        const tw = k * step;
        const curRe = cos[tw];
        const curIm = sin[tw];
        const idxU = i + k;
        const idxV = idxU + half;
        const uRe = re[idxU], uIm = im[idxU];
        const vRe = re[idxV] * curRe - im[idxV] * curIm;
        const vIm = re[idxV] * curIm + im[idxV] * curRe;
        re[idxU] = uRe + vRe;
        im[idxU] = uIm + vIm;
        re[idxV] = uRe - vRe;
        im[idxV] = uIm - vIm;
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
  const dtsBuf = new Float64Array(n - 1);
  let m = 0;
  for (let i = 1; i < n; i++) {
    const dt = rows[i].t - rows[i - 1].t;
    if (dt > 0) dtsBuf[m++] = dt;
  }
  if (!m) return { mean_hz: Number(meanHz.toFixed(2)), median_hz: 0, frame_drop_pct: 0, rate_ratio: 1 };
  const sorted = dtsBuf.subarray(0, m);
  sorted.sort();
  const medDt = sorted[m >> 1];
  const medHz = medDt > 0 ? 1 / medDt : meanHz;
  const dropThresh = 1.5 * medDt;
  // Sorted array: count tail elements > 1.5 * medDt via binary search
  let lo = 0, hi = m;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] <= dropThresh) lo = mid + 1;
    else hi = mid;
  }
  const drops = m - lo;
  const dropPct = (drops / m) * 100;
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
 * Applies a zero-phase Butterworth anti-aliasing LPF at 0.45 * targetFs when downsampling
 * (srcFs > 1.1 * targetFs) so 20–45 Hz road texture never aliases into 8–20 Hz.
 */
export function resampleUniform(ts, vs, targetFs, maxGapS = 0.25) {
  const n = ts.length;
  if (n < 2 || targetFs <= 0) return { ts: Float64Array.from(ts), vs: Float32Array.from(vs) };
  const t0 = ts[0], t1 = ts[n - 1];
  const span = Math.max(t1 - t0, 1e-6);
  const srcFs = (n - 1) / span;
  let srcV = vs;
  if (srcFs > targetFs * 1.1 && n >= 16) {
    const fc = Math.max(1.0, Math.min(targetFs * 0.45, srcFs * 0.45));
    const fwd = Biquad.lowpass(fc, srcFs);
    const tmp = new Float32Array(n);
    for (let i = 0; i < n; i++) tmp[i] = fwd.step(vs[i]);
    const bwd = Biquad.lowpass(fc, srcFs);
    const filt = new Float32Array(n);
    for (let i = n - 1; i >= 0; i--) filt[i] = bwd.step(tmp[i]);
    srcV = filt;
  }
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
      outV[i] = Math.abs(t - ts[n - 1]) <= maxGapS ? srcV[n - 1] : 0;
    } else {
      const a = ts[j], b = ts[j + 1];
      if (b - a > maxGapS) {
        outV[i] = 0;
      } else if (b === a) {
        outV[i] = srcV[j];
      } else {
        const alpha = (t - a) / (b - a);
        outV[i] = srcV[j] + alpha * (srcV[j + 1] - srcV[j]);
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
export function computeVibBands(accelRows, gravityRows, opts = {}) {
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

  const samp = opts.precomputed?.sampling || auditSampling(accelRows);
  const rawVert = opts.precomputed?.vert || splitVertHoriz(accelRows, gravityRows).vert;
  let fs = samp.median_hz || samp.mean_hz;
  let vert = rawVert;
  let resampled = false;

  const irregular = samp.rate_ratio > 1.05 || samp.frame_drop_pct > 5;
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
 * Human-readable QScore anchor ladder (uncalibrated phone-derived proxy).
 * Maps 0–100 QScore to plain-English passenger feel and quadratic buildup speed.
 */
export const QSCORE_ANCHOR_BANDS = Object.freeze([
  { min: 0, max: 20, id: 'glassy', label: 'Glassy', tone: 'calm', feel: 'Low horizontal motion', anchor: 'Steady expressway cruise' },
  { min: 20, max: 30, id: 'smooth', label: 'Smooth', tone: 'calm', feel: 'Gentle urban driving', anchor: 'Calm family city drive' },
  { min: 30, max: 45, id: 'active', label: 'Active', tone: 'watch', feel: 'Noticeable stops and turns', anchor: 'Normal city traffic' },
  { min: 45, max: 60, id: 'choppy', label: 'Choppy', tone: 'watch', feel: 'Sway-heavy or brisk', anchor: 'Brisk stop-go / spirited pull' },
  { min: 60, max: 100, id: 'rough', label: 'Rough', tone: 'rough', feel: 'Large or sustained motion', anchor: 'Spiral ramp / harsh surges' }
]);

/**
 * Instantaneous motion buildup rate (%/min) at a steady QScore under cfg.
 */
export function buildupRatePerMin(q, cfg = {}) {
  const thr = cfg.puke_threshold ?? 38.0;
  const rate = cfg.puke_rate_per_s ?? 0.35;
  if (!Number.isFinite(q) || q <= thr) return 0;
  const ex = (q - thr) / 25.0;
  return Number((ex * ex * rate * 60.0).toFixed(1));
}

/**
 * Translate a QScore value into its human-feel tier and buildup pace.
 */
export function describeQScore(q, cfg = {}) {
  const val = Number.isFinite(q) ? Math.max(0, Math.min(100, q)) : 0;
  const band = QSCORE_ANCHOR_BANDS.find((b) => val < b.max) || QSCORE_ANCHOR_BANDS[QSCORE_ANCHOR_BANDS.length - 1];
  const rate = buildupRatePerMin(val, cfg);
  const minsTo100 = rate > 0.05 ? Number((100 / rate).toFixed(1)) : null;
  return {
    score: Number(val.toFixed(1)),
    ...band,
    buildup_pct_per_min: rate,
    mins_to_100: minsTo100
  };
}

/**
 * Translate a QScore difference (B minus A) into human-meaningful smoothness & buildup terms.
 */
export function translateQDelta(qA, qB, cfg = {}) {
  const a = Number.isFinite(qA) ? qA : 0;
  const b = Number.isFinite(qB) ? qB : 0;
  const dq = Number((b - a).toFixed(1));
  const absDq = Math.abs(dq);
  const tiers = Number((absDq / 10).toFixed(1));
  const rateA = buildupRatePerMin(a, cfg);
  const rateB = buildupRatePerMin(b, cfg);

  if (absDq < 2.0) {
    return {
      delta_q: dq,
      direction: 'same',
      tier_shift: 0,
      buildup_note: 'essentially identical driving smoothness',
      summary: `Nearly identical driving smoothness (${dq >= 0 ? '+' : ''}${dq} Q).`
    };
  }

  const calmer = dq < 0;
  const tierTxt = tiers >= 0.4 ? `≈ ${tiers} tier${tiers === 1 ? '' : 's'} ${calmer ? 'calmer' : 'rougher'}` : (calmer ? 'slightly calmer' : 'slightly rougher');
  let buildupNote = 'both below buildup zone';
  if (rateA > 0.1 && rateB > 0.1) {
    const ratio = rateB / rateA;
    if (ratio < 0.85) {
      buildupNote = `~${Math.round((1 - ratio) * 100)}% slower buildup`;
    } else if (ratio > 1.15) {
      buildupNote = `~${ratio.toFixed(1)}× faster buildup`;
    } else {
      buildupNote = 'similar buildup pace';
    }
  } else if (rateB > 0.1 && rateA <= 0.1) {
    buildupNote = `enters buildup zone (${rateB}%/min)`;
  } else if (rateA > 0.1 && rateB <= 0.1) {
    buildupNote = `drops out of buildup zone (was ${rateA}%/min)`;
  }

  return {
    delta_q: dq,
    direction: calmer ? 'calmer' : 'rougher',
    tier_shift: tiers,
    buildup_note: buildupNote,
    summary: `Ride B is ${dq >= 0 ? '+' : ''}${dq} Q (${tierTxt} · ${buildupNote}).`
  };
}

/**
 * Compute a 0–100 Ride Refinement proxy (higher = calmer chassis) from a Car Fingerprint's
 * vertical 2–20 Hz Welch PSD bands (2–4 Hz chassis, 4–8 Hz torso resonance, 10–20 Hz wheel-hop).
 * Separates suspension/tyre isolation from horizontal driver-input QScore.
 * Uncalibrated phone-derived proxy — NOT ISO 2631-1 seat/floor compliance.
 */
export function computeRideIsolation(fingerprint) {
  if (!fingerprint || !fingerprint.available || !fingerprint.psd) {
    return { available: false, score: null, label: 'Need more data', rms_2_20: null, rms_4_8: null, bucket: null };
  }
  const bucket = fingerprint.psd.urban ? 'urban' : (fingerprint.psd.highway ? 'highway' : (fingerprint.psd.all ? 'all' : null));
  const b = bucket && bucket !== 'all' ? fingerprint.psd[bucket] : null;
  if (!b || fingerprint.metric_version !== 2 || !Number.isFinite(b.rms_2_20)) {
    return { available: false, score: null, label: 'Need current full-band data', bucket };
  }
  const rms220 = b.rms_2_20;
  // Smooth monotonic 0–100 scale (higher = calmer suspension; well-behaved across native & PWA tiers)
  const score = Math.max(0, Math.min(100, Math.round(100 * Math.exp(-1.8 * rms220))));
  let label = 'Busy / Harsh';
  let tone = 'rough';
  if (score >= 70) { label = 'Plush / Well-Isolated'; tone = 'calm'; }
  else if (score >= 60) { label = 'Composed'; tone = 'calm'; }
  else if (score >= 48) { label = 'Firm / Moderate'; tone = 'watch'; }
  return {
    available: true,
    score,
    label,
    tone,
    upper_hz: b.upper_hz, steady: !!b.steady_gated,
    rms_2_20: Number(rms220.toFixed(4)),
    rms_4_8: b.rms_4_8,
    rms_10_20: b.rms_10_20,
    bucket
  };
}

/**
 * Aggregate empirical human comfort feedback across saved journeys:
 * pairs live quick-feel taps (Queasy/Dizzy/Uncomfy) with preceding 30 s & 120 s QScore windows,
 * and groups post-drive ratings (fine/queasy/puked) by P50 & P95 QScore.
 */
export function computePersonalComfortCurve(items) {
  const FEEL_KEYS = {
    feel_queasy: 'Queasy',
    feel_dizzy: 'Dizzy',
    feel_uncomfortable: 'Uncomfy'
  };
  const tapsByType = { Queasy: [], Dizzy: [], Uncomfy: [] };
  const allTaps = [];
  const byRating = { fine: [], queasy: [], puked: [] };

  const meanWindowQ = (timeline, tEnd, winS) => {
    if (!timeline || !timeline.length) return null;
    const tStart = tEnd - winS;
    let sum = 0, cnt = 0;
    for (let i = 0; i < timeline.length; i++) {
      const p = timeline[i];
      if (p.t >= tStart && p.t < tEnd && Number.isFinite(p.nausea_proxy)) {
        sum += p.nausea_proxy;
        cnt++;
      }
    }
    return cnt > 0 ? Number((sum / cnt).toFixed(1)) : null;
  };

  for (const item of (items || [])) {
    const j = item.journey || item;
    const tl = item.timeline || [];
    if (!j) continue;

    if (j.passenger_rating && byRating[j.passenger_rating]) {
      byRating[j.passenger_rating].push({
        p50: j.summary?.p50_score ?? null,
        p95: j.summary?.p95_score ?? null,
        calm_pct: j.summary?.calm_pct ?? null
      });
    }

    const anns = j.annotations || [];
    for (const a of anns) {
      const label = FEEL_KEYS[a.text];
      if (!label) continue;
      const q30 = Number.isFinite(a.q_30s) ? a.q_30s : meanWindowQ(tl, a.t, 30);
      const q120 = Number.isFinite(a.q_120s) ? a.q_120s : meanWindowQ(tl, a.t, 120);
      const rec = { label, t: a.t, q30, q120 };
      tapsByType[label].push(rec);
      allTaps.push(rec);
    }
  }

  const med = (arr) => {
    const clean = arr.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
    if (!clean.length) return null;
    const m = clean.length >> 1;
    return Number((clean.length % 2 ? clean[m] : (clean[m - 1] + clean[m]) / 2).toFixed(1));
  };

  const tapStats = Object.entries(tapsByType).map(([label, list]) => ({
    label,
    count: list.length,
    med_q30: med(list.map((r) => r.q30)),
    med_q120: med(list.map((r) => r.q120))
  }));

  const ratingStats = ['fine', 'queasy', 'puked'].map((key) => ({
    key,
    label: key === 'fine' ? 'Fine' : (key === 'queasy' ? 'Queasy' : 'Puked'),
    count: byRating[key].length,
    med_p50: med(byRating[key].map((r) => r.p50)),
    med_p95: med(byRating[key].map((r) => r.p95))
  }));

  const ratedTotal = ratingStats.reduce((s, r) => s + r.count, 0);
  const insights = [];
  if (allTaps.length > 0) {
    const m30 = med(allTaps.map((r) => r.q30));
    const m120 = med(allTaps.map((r) => r.q120));
    insights.push(`Across ${allTaps.length} live discomfort tap${allTaps.length === 1 ? '' : 's'}, median preceding Q was ${m30 ?? '--'} (30 s) and ${m120 ?? '--'} (2 min).`);
  }
  const fineStat = ratingStats[0];
  const queasyStat = ratingStats[1];
  if (fineStat.count > 0 && fineStat.med_p50 != null) {
    insights.push(`Rides rated Fine (n=${fineStat.count}) had median P50 Q ${fineStat.med_p50} (P95 ${fineStat.med_p95 ?? '--'}).`);
  }
  if (queasyStat.count > 0 && queasyStat.med_p50 != null) {
    insights.push(`Rides rated Queasy (n=${queasyStat.count}) had median P50 Q ${queasyStat.med_p50} (P95 ${queasyStat.med_p95 ?? '--'}).`);
  }
  return {
    tap_total: allTaps.length,
    rated_total: ratedTotal,
    has_data: allTaps.length > 0 || ratedTotal > 0,
    tap_stats: tapStats,
    rating_stats: ratingStats,
    insights
  };
}

/**
 * Compare two saved journeys side-by-side (A = baseline, B = comparison).
 * Optionally accepts uniform 40 Hz Car Fingerprints (fpA, fpB) to separate
 * horizontal driving smoothness (QScore) from vertical suspension isolation.
 */
export function compareJourneys(jA, jB, opts = {}) {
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

  const p50A = sA.p50_score ?? 0;
  const p50B = sB.p50_score ?? 0;
  const qDelta = translateQDelta(p50A, p50B, opts.cfg);

  const rows = [
    { label: 'Duration', a: formatMmss(jA.duration_s), b: formatMmss(jB.duration_s), delta: `${jB.duration_s - jA.duration_s >= 0 ? '+' : ''}${jB.duration_s - jA.duration_s}s`, better: null },
    { label: 'Calm %', a: `${sA.calm_pct ?? 0}%`, b: `${sB.calm_pct ?? 0}%`, delta: `${(sB.calm_pct ?? 0) - (sA.calm_pct ?? 0) >= 0 ? '+' : ''}${(sB.calm_pct ?? 0) - (sA.calm_pct ?? 0)}%`, better: (sB.calm_pct ?? 0) > (sA.calm_pct ?? 0) ? 'b' : ((sB.calm_pct ?? 0) < (sA.calm_pct ?? 0) ? 'a' : null) },
    { label: 'P50 QScore (driving)', a: `${p50A}`, b: `${p50B}`, delta: `${(p50B - p50A) >= 0 ? '+' : ''}${(p50B - p50A).toFixed(1)}`, better: p50B < p50A ? 'b' : (p50B > p50A ? 'a' : null) },
    { label: 'P95 QScore', a: `${sA.p95_score ?? 0}`, b: `${sB.p95_score ?? 0}`, delta: `${((sB.p95_score ?? 0) - (sA.p95_score ?? 0)) >= 0 ? '+' : ''}${((sB.p95_score ?? 0) - (sA.p95_score ?? 0)).toFixed(1)}`, better: (sB.p95_score ?? 0) < (sA.p95_score ?? 0) ? 'b' : ((sB.p95_score ?? 0) > (sA.p95_score ?? 0) ? 'a' : null) },
    { label: 'Max QScore', a: `${sA.max_score ?? 0}`, b: `${sB.max_score ?? 0}`, delta: `${((sB.max_score ?? 0) - (sA.max_score ?? 0)) >= 0 ? '+' : ''}${((sB.max_score ?? 0) - (sA.max_score ?? 0)).toFixed(1)}`, better: (sB.max_score ?? 0) < (sA.max_score ?? 0) ? 'b' : ((sB.max_score ?? 0) > (sA.max_score ?? 0) ? 'a' : null) }
  ];

  let rideNote = null;
  if (opts.fpA && opts.fpB) {
    const isoA = computeRideIsolation(opts.fpA);
    const isoB = computeRideIsolation(opts.fpB);
    const comparable = isoA.available && isoB.available && isoA.bucket === isoB.bucket &&
      isoA.steady === isoB.steady && isoA.upper_hz === isoB.upper_hz &&
      ![opts.fpA, opts.fpB].some(fp => fp.mount_stability?.likely_handheld || fp.mount_placement === 'handheld');
    if (!comparable || opts.fpA.mount_placement !== opts.fpB.mount_placement) rideNote = 'Isolation comparison unavailable. Check bandwidth, speed group, steady cruising and mount.';
    const qStepA = opts.fpA.quality?.quantization_step_ms2;
    const qStepB = opts.fpB.quality?.quantization_step_ms2;
    const tierMismatch = qStepA != null && qStepB != null && Math.abs(qStepA - qStepB) > 0.04;
    if (comparable && !tierMismatch && opts.fpA.mount_placement === opts.fpB.mount_placement) {
      const dIso = isoB.score - isoA.score;
      const pctRms = isoA.rms_2_20 > 0 ? ((isoB.rms_2_20 - isoA.rms_2_20) / isoA.rms_2_20) * 100 : 0;
      rows.push({
        label: 'Ride Refinement (proxy)',
        a: `${isoA.score}`,
        b: `${isoB.score}`,
        delta: `${dIso >= 0 ? '+' : ''}${dIso}`,
        better: isoB.score > isoA.score ? 'b' : (isoB.score < isoA.score ? 'a' : null)
      });
      rows.push({
        label: '2–19.2 Hz Vert RMS',
        a: `${isoA.rms_2_20}`,
        b: `${isoB.rms_2_20}`,
        delta: `${pctRms >= 0 ? '+' : ''}${pctRms.toFixed(1)}%`,
        better: isoB.rms_2_20 < isoA.rms_2_20 ? 'b' : (isoB.rms_2_20 > isoA.rms_2_20 ? 'a' : null)
      });
      if (Math.abs(pctRms) >= 5) {
        rideNote = `Recorded vibration (2–19.2 Hz vertical, 40 Hz grid): Ride B is ${Math.abs(pctRms).toFixed(0)}% ${pctRms < 0 ? 'calmer' : 'firmer/busier'} (${isoB.score} vs ${isoA.score}).`;
      } else {
        rideNote = `Recorded vibration (2–19.2 Hz vertical) is similar (${isoB.score} vs ${isoA.score}).`;
      }
    }
    const rA = opts.fpA.body_compliance?.corner_roll_dps_per_ms2;
    const rB = opts.fpB.body_compliance?.corner_roll_dps_per_ms2;
    if (rA != null && rB != null) {
      const pctRoll = rA > 0 ? ((rB - rA) / rA) * 100 : 0;
      rows.push({
        label: 'Cornering · experimental (°/s per m/s²)',
        a: `${rA}`,
        b: `${rB}`,
        delta: `${pctRoll >= 0 ? '+' : ''}${pctRoll.toFixed(0)}%`,
        better: null
      });
    }
    const pushWfRow = (label, wfA, wfB) => {
      if (wfA == null || wfB == null) return;
      const key = label.startsWith('Urban') ? 'urban' : 'highway';
      if (opts.fpA.psd[key].steady_gated !== opts.fpB.psd[key].steady_gated) return;
      const pct = wfA > 1e-6 ? ((wfB - wfA) / wfA) * 100 : 0;
      rows.push({
        label,
        a: `${wfA.toFixed(3)}`,
        b: `${wfB.toFixed(3)}`,
        delta: `${pct >= 0 ? '+' : ''}${pct.toFixed(0)}%`,
        better: wfB < wfA ? 'b' : (wfB > wfA ? 'a' : null)
      });
    };
    pushWfRow('Urban Wf Heave (proxy)', opts.fpA.psd?.urban?.rms_wf, opts.fpB.psd?.urban?.rms_wf);
    pushWfRow('Expressway Wf Heave', opts.fpA.psd?.highway?.rms_wf, opts.fpB.psd?.highway?.rms_wf);
    const crA = opts.fpA.body_compliance?.creep_tilt_dps_per_ms2;
    const crB = opts.fpB.body_compliance?.creep_tilt_dps_per_ms2;
    if (crA != null && crB != null) {
      const pctCr = crA > 1e-6 ? ((crB - crA) / crA) * 100 : 0;
      rows.push({
        label: 'Stop-Start Tilt (2–20)',
        a: `${crA}`,
        b: `${crB}`,
        delta: `${pctCr >= 0 ? '+' : ''}${pctCr.toFixed(0)}%`,
        better: crB < crA ? 'b' : (crB > crA ? 'a' : null)
      });
    }
    if (tierMismatch) {
      notes.push(`Sensor quantization differs (±${qStepA} vs ±${qStepB} m/s²) — compare high-band RMS only within the same capture tier.`);
    }
  }

  rows.push({
    label: 'IMU Rate',
    a: `${stA.hz || 0} Hz`,
    b: `${stB.hz || 0} Hz`,
    delta: `${((stB.hz || 0) - (stA.hz || 0)) >= 0 ? '+' : ''}${((stB.hz || 0) - (stA.hz || 0)).toFixed(1)} Hz`,
    better: null
  });

  return { rows, notes, q_delta: qDelta, ride_note: rideNote };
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
  const n = locRows ? locRows.length : 0;
  if (n === 0) return null;
  let lo = 0, hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (locRows[mid].t < tSec) lo = mid + 1;
    else hi = mid;
  }
  let best = null;
  let bestDt = maxGapS;
  // Scan outward from lo within maxGapS until timestamps exceed bestDt
  for (let i = lo; i < n; i++) {
    const r = locRows[i];
    const dt = Math.abs(r.t - tSec);
    if (dt > bestDt) break;
    if (r.accuracy != null && Number.isFinite(r.accuracy) && r.accuracy > maxAccM) continue;
    best = r;
    bestDt = dt;
  }
  for (let i = lo - 1; i >= 0; i--) {
    const r = locRows[i];
    const dt = Math.abs(r.t - tSec);
    if (dt > bestDt) break;
    if (r.accuracy != null && Number.isFinite(r.accuracy) && r.accuracy > maxAccM) continue;
    best = r;
    bestDt = dt;
  }
  return best;
}

/**
 * Match detected bump events against bundled Singapore humps & strips (offline).
 */
export function annotateEventsWithInfra(events, locRows, infra, radiusM = 35) {
  if (!events || events.length === 0) return [];
  const humps = infra?.layers?.RoadHump || [];
  const strips = infra?.layers?.SpeedRegulatingStrip || [];
  // Cheap degree bounding box (~1.3x safety margin around equator/SG) to skip 99.9% of trig
  const degMargin = (radiusM / 111000) * 1.3;

  return events.map((ev) => {
    if (ev.type !== 'bump' || !locRows || locRows.length === 0) return ev;
    const fix = gpsAtTime(locRows, ev.t, 5.0);
    if (!fix) return { ...ev, infra: 'no_gps', infra_dist_m: null };

    let bestType = null;
    let bestD = radiusM;
    const fLat = fix.lat, fLon = fix.lon;
    for (let i = 0; i < humps.length; i++) {
      const h = humps[i];
      if (Math.abs(fLat - h[0]) > degMargin || Math.abs(fLon - h[1]) > degMargin) continue;
      const d = distMeters(fLat, fLon, h[0], h[1]);
      if (d <= bestD) { bestD = d; bestType = 'road_hump'; }
    }
    for (let i = 0; i < strips.length; i++) {
      const s = strips[i];
      if (Math.abs(fLat - s[0]) > degMargin || Math.abs(fLon - s[1]) > degMargin) continue;
      const d = distMeters(fLat, fLon, s[0], s[1]);
      if (d <= bestD) { bestD = d; bestType = 'speed_strip'; }
    }
    if (bestType) {
      return { ...ev, lat: fLat, lon: fLon, infra: bestType, infra_dist_m: Math.round(bestD) };
    }
    return { ...ev, lat: fLat, lon: fLon, infra: 'unmapped_bump', infra_dist_m: null };
  });
}

/**
 * Driver Style proxy (separates driving inputs from road bumps via horizontal jerk P50/P95).
 */
export function computeDriverStyle(accelRows, gravityRows, opts = {}) {
  if (!accelRows || accelRows.length < 30) {
    return { available: false, label: 'Insufficient data', p50_jerk: 0, p95_jerk: 0 };
  }
  const span = accelRows[accelRows.length - 1].t - accelRows[0].t;
  const fs = span > 0 ? Math.max(10, Math.min(200, (accelRows.length - 1) / span)) : 60;
  const lpx = Biquad.lowpass(3.0, fs);
  const lpy = Biquad.lowpass(3.0, fs);
  const lpz = Biquad.lowpass(3.0, fs);
  const hasG = Array.isArray(gravityRows) && gravityRows.length > 0;
  let gi = 0;
  const hs = new Float32Array(accelRows.length);
  for (let i = 0; i < accelRows.length; i++) {
    const a = accelRows[i];
    let gx = null, gy = null, gz = null;
    if (hasG) {
      while (gi + 1 < gravityRows.length && Math.abs(gravityRows[gi + 1].t - a.t) <= Math.abs(gravityRows[gi].t - a.t)) gi++;
      gx = gravityRows[gi].x;
      gy = gravityRows[gi].y;
      gz = gravityRows[gi].z;
    }
    const [hx, hy, hz] = horizontalAccelVec(a.x, a.y, a.z, gx, gy, gz);
    const fx = lpx.step(hx);
    const fy = lpy.step(hy);
    const fz = lpz.step(hz);
    hs[i] = Math.sqrt(fx * fx + fy * fy + fz * fz);
  }
  const jerksBuf = new Float32Array(accelRows.length - 1);
  let m = 0;
  for (let i = 1; i < accelRows.length; i++) {
    const dt = accelRows[i].t - accelRows[i - 1].t;
    if (dt < 0.004 || dt > 0.25) continue;
    jerksBuf[m++] = Math.abs((hs[i] - hs[i - 1]) / dt);
  }
  if (m < 10) {
    return { available: false, label: 'Insufficient data', p50_jerk: 0, p95_jerk: 0 };
  }
  const jerks = jerksBuf.subarray(0, m);
  jerks.sort();
  const p50 = jerks[Math.floor(m * 0.5)];
  const p95 = jerks[Math.floor(m * 0.95)];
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
    let qi = 0;
    visited.add(startKey);
    const cellCoords = [];
    const tripIds = new Set();
    let minLat = Infinity, maxLat = -Infinity, minLon = Infinity, maxLon = -Infinity;
    while (qi < queue.length) {
      const cur = queue[qi++];
      for (const tid of cellMap.get(cur)) tripIds.add(tid);
      const comma = cur.indexOf(',');
      const cy = Number(cur.slice(0, comma));
      const cx = Number(cur.slice(comma + 1));
      const lat = (cy + 0.5) * cellDeg;
      const lon = (cx + 0.5) * cellDeg;
      cellCoords.push([lat, lon]);
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
      if (lon < minLon) minLon = lon;
      if (lon > maxLon) maxLon = lon;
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
    const approxLengthM = Math.round(cellCoords.length * 60);
    if (approxLengthM < 120) continue;
    const nTrips = tripIds.size;
    segments.push({
      id: `SEG-${String(segments.length + 1).padStart(2, '0')}`,
      trip_ids: Array.from(tripIds),
      n_trips: nTrips,
      approx_length_m: approxLengthM,
      cells: cellCoords.length,
      cell_coords: cellCoords,
      bounds: [minLat, maxLat, minLon, maxLon],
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
  const gravFlags = [];
  const gyroFlags = [];

  if (gravityRows && gravityRows.length > 20) {
    // Reference gravity unit vector from middle 60% of ride
    const i0 = Math.floor(gravityRows.length * 0.2);
    const i1 = Math.max(i0 + 1, Math.floor(gravityRows.length * 0.8));
    let rx = 0, ry = 0, rz = 0;
    for (let i = i0; i < i1; i++) {
      const g = gravityRows[i];
      rx += g.x; ry += g.y; rz += g.z;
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
          if (dot < cosThresh) gravFlags.push(g.t);
        }
      }
    }
  }

  if (gyroRows && gyroRows.length > 10) {
    for (let i = 0; i < gyroRows.length; i += 2) {
      const w = gyroRows[i];
      const mag = Math.sqrt(w.x * w.x + w.y * w.y + w.z * w.z);
      if (mag > gyroThresh) gyroFlags.push(w.t);
    }
  }

  // Linear O(N) merge of two already-sorted timestamp lists
  const totalFlags = gravFlags.length + gyroFlags.length;
  if (!totalFlags) return [];
  const flaggedTimes = new Float64Array(totalFlags);
  let gi = 0, wi = 0, fi = 0;
  while (gi < gravFlags.length && wi < gyroFlags.length) {
    flaggedTimes[fi++] = gravFlags[gi] <= gyroFlags[wi] ? gravFlags[gi++] : gyroFlags[wi++];
  }
  while (gi < gravFlags.length) flaggedTimes[fi++] = gravFlags[gi++];
  while (wi < gyroFlags.length) flaggedTimes[fi++] = gyroFlags[wi++];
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
export function countManoeuvres(ticks, allowedGap = 0.5, minSamples = 3) {
  let count = 0, length = 0, prev;
  for (const tick of ticks) {
    if (!prev || tick.sign !== prev.sign || tick.t - prev.t > allowedGap + 0.10001) length = 0;
    if (++length === minSamples) count++;
    prev = tick;
  }
  return count;
}

export function primaryRideTrait(ratio) {
  if (!Number.isFinite(ratio) || ratio < 0) return null;
  if (ratio >= 1.15) return 'Soft body-float bias';
  if (ratio <= 0.98) return 'Firm primary ride';
  return null;
}

export function computeCarFingerprint(accelRows, gravityRows, gyroRows, locRows, opts = {}) {
  locRows = filterAccurateGps(locRows);
  const forcedFs = opts.targetFs ?? null;
  const placement = opts.mountPlacement || 'console_rigid';
  if (!accelRows || accelRows.length < 256) {
    return { available: false, reason: 'Need at least ~15 s of IMU data for a car fingerprint.' };
  }

  const samp = opts.precomputed?.sampling || auditSampling(accelRows);
  const quant = detectQuantizationStep(accelRows);
  const split = opts.precomputed?.vert && opts.precomputed?.horiz
    ? opts.precomputed
    : splitVertHoriz(accelRows, gravityRows);
  const vert = split.vert;
  const horiz = split.horiz;
  const steadyEnabled = opts.steadyCruise !== false;
  const infraHumps = opts.infra?.layers?.RoadHump || [];
  const infraStrips = opts.infra?.layers?.SpeedRegulatingStrip || [];
  const hasInfra = infraHumps.length > 0 || infraStrips.length > 0;
  const humpDegMargin = (35 / 111000) * 1.3;

  const isNearMappedHump = (tSec) => {
    if (!hasInfra || !locRows || !locRows.length) return false;
    const fix = gpsAtTime(locRows, tSec, 4.0);
    if (!fix) return false;
    const fLat = fix.lat, fLon = fix.lon;
    for (let i = 0; i < infraHumps.length; i++) {
      const h = infraHumps[i];
      if (Math.abs(fLat - h[0]) <= humpDegMargin && Math.abs(fLon - h[1]) <= humpDegMargin && distMeters(fLat, fLon, h[0], h[1]) <= 35) return true;
    }
    for (let i = 0; i < infraStrips.length; i++) {
      const s = infraStrips[i];
      if (Math.abs(fLat - s[0]) <= humpDegMargin && Math.abs(fLon - s[1]) <= humpDegMargin && distMeters(fLat, fLon, s[0], s[1]) <= 35) return true;
    }
    return false;
  };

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
  const wfW2 = new Float32Array(nBins);
  for (let k = 1; k < nBins; k++) {
    const f = k * binHz;
    if (f >= 0.05 && f < 2.0) {
      const g = iso2631WfGain(f);
      wfW2[k] = g * g;
    }
  }
  const hasLoc = locRows && locRows.length >= 5;

  const buckets = { stopped: new Float64Array(nBins), urban: new Float64Array(nBins), highway: new Float64Array(nBins), all: new Float64Array(nBins) };
  const counts = { stopped: 0, urban: 0, highway: 0, all: 0 };
  const steadyBuckets = { urban: new Float64Array(nBins), highway: new Float64Array(nBins) };
  const steadyCounts = { urban: 0, highway: 0 };
  const steadyWinRms = {
    urban: { rwf: [], r0108: [], r12: [], r24: [], r48: [], r1020: [], broad: [] },
    highway: { rwf: [], r0108: [], r12: [], r24: [], r48: [], r1020: [], broad: [] }
  };
  let steadyTotalMoving = 0;
  let steadyKeptMoving = 0;
  let humpsExcluded = 0;
  let buzzExcluded = 0;
  const buzzWindows = opts.buzzWindows ?? (opts.excludeBuzz !== false
    ? detectBuzzWindows(accelRows, gravityRows, gyroRows, locRows, { precomputed: { vert, horiz } })
    : []);
  const re = new Float64Array(fftSize);
  const im = new Float64Array(fftSize);

  // Half-open [fLo, fHi) bin ranges so adjacent bands (0.1-0.8, 1-2, 2-4, 4-8 Hz) never double-count boundary bins
  const bandBins = (fLo, fHi) => [
    Math.max(1, Math.ceil(fLo / binHz)),
    Math.min(nBins - 1, Math.ceil(fHi / binHz) - 1)
  ];
  const [k0108_0, k0108_1] = bandBins(0.1, 0.8);
  const [k12_0, k12_1] = bandBins(1.0, 2.0);
  const [k24_0, k24_1] = bandBins(2.0, 4.0);
  const [k48_0, k48_1] = bandBins(4.0, 8.0);
  const upper = Math.min(20, effectiveFs * 0.48, samp.mean_hz * 0.48);
  const [k1020_0, k1020_1] = bandBins(10, upper);

  let ahCursor = 0;
  const nAccel = accelRows.length;

  for (let s = 0; s + fftSize <= uav.length; s += hop) {
    const tWinStart = uts[s];
    const tWinEnd = uts[s + fftSize - 1];
    if (buzzWindows.length && buzzWindows.some((w) => w.start_s <= tWinEnd && w.end_s >= tWinStart)) {
      buzzExcluded++;
      continue;
    }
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
      else if (kmh >= 20 && kmh < 60) b = 'urban';
      else if (kmh >= 65) b = 'highway';
    }

    // Layer 1 steady-cruise & mapped-hump gate for moving buckets (isolates chassis from overtaking pulls & humps)
    let isSteady = false;
    if (steadyEnabled && (b === 'urban' || b === 'highway')) {
      steadyTotalMoving++;
      while (ahCursor < nAccel && accelRows[ahCursor].t < tWinStart) ahCursor++;
      let ahSum = 0, ahCnt = 0;
      for (let i = ahCursor; i < nAccel && accelRows[i].t <= tWinEnd; i += 8) {
        ahSum += horiz[i];
        ahCnt++;
      }
      const meanAh = ahCnt > 0 ? ahSum / ahCnt : 0;
      const spStart = hasLoc ? lookupSpeedMs(locRows, tWinStart, 4.0) : null;
      const spEnd = hasLoc ? lookupSpeedMs(locRows, tWinEnd, 4.0) : null;
      const dKmh = (spStart != null && spEnd != null) ? Math.abs(spEnd - spStart) * 3.6 : 0;
      const nearHump = isNearMappedHump(centerT) || isNearMappedHump(tWinStart + 2) || isNearMappedHump(tWinEnd - 2);
      if (nearHump) humpsExcluded++;
      if (!nearHump && meanAh <= 1.0 && dKmh <= 10.0) {
        isSteady = true;
        steadyKeptMoving++;
      }
    }

    counts.all++;
    const allArr = buckets.all;
    const bArr = b ? buckets[b] : null;
    const sbArr = isSteady ? steadyBuckets[b] : null;
    if (b) counts[b]++;
    if (isSteady) steadyCounts[b]++;

    let broadband = 0, swf = 0, s0108 = 0, s12 = 0, s24 = 0, s48 = 0, s1020 = 0;
    for (let k = 0; k < nBins; k++) {
      const p = (re[k] * re[k] + im[k] * im[k]) * norm;
      allArr[k] += p;
      if (bArr) bArr[k] += p;
      if (sbArr) {
        sbArr[k] += p;
        if (k >= k24_0 && k <= k1020_1) broadband += p;
        if (wfW2[k] > 0) swf += p * wfW2[k];
        if (k >= k0108_0 && k <= k0108_1) s0108 += p;
        if (k >= k12_0 && k <= k12_1) s12 += p;
        if (k >= k24_0 && k <= k24_1) s24 += p;
        if (k >= k48_0 && k <= k48_1) s48 += p;
        if (k >= k1020_0 && k <= k1020_1) s1020 += p;
      }
    }
    if (isSteady) {
      steadyWinRms[b].broad.push(Math.sqrt(broadband));
      steadyWinRms[b].rwf.push(Math.sqrt(Math.max(0, swf)));
      steadyWinRms[b].r0108.push(Math.sqrt(Math.max(0, s0108)));
      steadyWinRms[b].r12.push(Math.sqrt(Math.max(0, s12)));
      steadyWinRms[b].r24.push(Math.sqrt(Math.max(0, s24)));
      steadyWinRms[b].r48.push(Math.sqrt(Math.max(0, s48)));
      steadyWinRms[b].r1020.push(Math.sqrt(Math.max(0, s1020)));
    }
  }

  const usedSteadyUrban = steadyEnabled && steadyCounts.urban >= 2;
  const usedSteadyHwy = steadyEnabled && steadyCounts.highway >= 2;

  function summarizeBucket(name) {
    const useSteady = (name === 'urban' && usedSteadyUrban) || (name === 'highway' && usedSteadyHwy);
    const cnt = useSteady ? steadyCounts[name] : counts[name];
    if (!cnt) return null;
    const arr = useSteady ? steadyBuckets[name] : buckets[name];
    const ms = new Float64Array(nBins);
    for (let k = 0; k < nBins; k++) ms[k] = arr[k] / cnt;

    function bandStats(fLo, fHi) {
      const [k0, k1] = bandBins(fLo, fHi);
      if (k1 < k0) return { pk: null, rms: null };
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
    const b0108 = bandStats(0.1, 0.8);
    const b12 = bandStats(1.0, 2.0);
    const b24 = bandStats(2.0, 4.0);
    const b48 = bandStats(4.0, 8.0);
    const b1020 = bandStats(10, upper);
    let wfSum = 0;
    for (let k = 1; k < nBins; k++) {
      if (wfW2[k] > 0) wfSum += ms[k] * wfW2[k];
    }
    const wfMeanRms = Number(Math.sqrt(Math.max(0, wfSum)).toFixed(4));
    // Prefer median across steady-cruise windows so a single pothole/joint doesn't skew the car score
    const rwf = useSteady && steadyWinRms[name].rwf.length >= 2 ? Number(medianOf(steadyWinRms[name].rwf).toFixed(4)) : wfMeanRms;
    const r0108 = useSteady && steadyWinRms[name].r0108.length >= 2 ? Number(medianOf(steadyWinRms[name].r0108).toFixed(4)) : b0108.rms;
    const r12 = useSteady && steadyWinRms[name].r12.length >= 2 ? Number(medianOf(steadyWinRms[name].r12).toFixed(4)) : b12.rms;
    const r24 = useSteady && steadyWinRms[name].r24.length >= 2 ? Number(medianOf(steadyWinRms[name].r24).toFixed(4)) : b24.rms;
    const r48 = useSteady && steadyWinRms[name].r48.length >= 2 ? Number(medianOf(steadyWinRms[name].r48).toFixed(4)) : b48.rms;
    const r1020 = useSteady && steadyWinRms[name].r1020.length >= 2 ? Number(medianOf(steadyWinRms[name].r1020).toFixed(4)) : b1020.rms;
    const r220 = upper < 19.2 ? null : useSteady
      ? Number(medianOf(steadyWinRms[name].broad).toFixed(4))
      : bandStats(2, upper).rms;
    return {
      windows: cnt,
      steady_gated: useSteady,
      sprung_peak_hz: sp.pk,
      wheel_hop_peak_hz: wh.pk,
      rms_wf: rwf,
      rms_01_08: r0108,
      rms_1_2: r12,
      rms_2_4: r24,
      rms_4_8: r48,
      rms_10_20: r1020,
      rms_2_20: r220,
      upper_hz: upper,
      ratio_wf_to_2_20: rwf != null && r220 > 1e-6 ? Number((rwf / r220).toFixed(3)) : null,
      ratio_1_2_to_2_4: r12 != null && r24 > 1e-6 ? Number((r12 / r24).toFixed(2)) : null,
      ratio_4_8_to_10_20: r48 != null && r1020 > 1e-6 ? Number((r48 / r1020).toFixed(2)) : null
    };
  }

  const psd = {
    stopped: summarizeBucket('stopped'),
    urban: summarizeBucket('urban'),
    highway: summarizeBucket('highway'),
    all: summarizeBucket('all')
  };

  // Mount-orientation-agnostic roll & pitch compliance: |omega_tilt| / |a_h|
  // Split across Stop-Start (2-20 km/h), Urban (20-60 km/h), and Expressway (65+ km/h) plus overall (>=15 km/h)
  const bendTicks = [];
  let cornerRoll = null;
  let straightPitch = null;
  let cornerN = 0;
  let straightN = 0;
  let creepTilt = null;
  let creepRoll = null;
  let creepPitch = null;
  let creepN = 0;
  let urbanRoll = null;
  let urbanN = 0;
  if (gyroRows && gyroRows.length >= 50 && gravityRows && gravityRows.length >= 50) {
    const tStart = Math.max(gyroRows[0].t, gravityRows[0].t, accelRows[0].t);
    const tEnd = Math.min(gyroRows[gyroRows.length - 1].t, gravityRows[gravityRows.length - 1].t, accelRows[accelRows.length - 1].t);
    if (tEnd - tStart >= 10) {
      let iw = 0, ig = 0, ia = 0;
      const nw = gyroRows.length, ng = gravityRows.length, na = accelRows.length;
      const cRat = [], sRat = [];
      const crAll = [], crRoll = [], crPitch = [], urbRoll = [];
      for (let t = tStart; t <= tEnd; t += 0.1) {
        let kmh = null;
        if (hasLoc) {
          const sp = lookupSpeedMs(locRows, t, 5.0);
          if (sp == null) continue;
          kmh = sp * 3.6;
          if (kmh < 2) continue;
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
        if (ah < 1.0) continue;

        const w = gyroRows[iw];
        const wyaw = w.x * ux + w.y * uy + w.z * uz;
        const wtilt = Math.sqrt(Math.max(0, (w.x - wyaw * ux) ** 2 + (w.y - wyaw * uy) ** 2 + (w.z - wyaw * uz) ** 2));
        const yawDps = Math.abs((wyaw * 180) / Math.PI);
        const tiltDps = (wtilt * 180) / Math.PI;
        const ratio = tiltDps / ah;

        if (kmh != null && kmh >= 2 && kmh < 20) {
          crAll.push(ratio);
          if (yawDps >= 6) crRoll.push(ratio);
          else if (yawDps <= 2) crPitch.push(ratio);
        }
        if (kmh != null && kmh >= 15 && ah >= 1.2 && Math.max(Math.abs(t-w.t), Math.abs(t-g.t), Math.abs(t-a.t)) <= 0.15) {
          if (yawDps >= 6) {
            bendTicks.push({ t, sign: Math.sign(wyaw) });
            cRat.push(ratio);
            if (kmh != null && kmh >= 20 && kmh < 60) urbRoll.push(ratio);
          } else if (yawDps <= 2) {
            sRat.push(ratio);
          }
        }
      }
      cornerN = cRat.length;
      straightN = sRat.length;
      creepN = crAll.length;
      urbanN = urbRoll.length;
      if (cRat.length >= 10) cornerRoll = Number(medianOf(cRat).toFixed(2));
      if (sRat.length >= 10) straightPitch = Number(medianOf(sRat).toFixed(2));
      if (crAll.length >= 10) creepTilt = Number(medianOf(crAll).toFixed(2));
      if (crRoll.length >= 6) creepRoll = Number(medianOf(crRoll).toFixed(2));
      if (crPitch.length >= 6) creepPitch = Number(medianOf(crPitch).toFixed(2));
      if (urbRoll.length >= 6) urbanRoll = Number(medianOf(urbRoll).toFixed(2));
    }
  }

  // Quality grade & honest caveats
  const mountStability = detectMountStability(gravityRows, locRows);
  const qualityGrade = samp.frame_drop_pct > 25 || samp.mean_hz < 35
    ? 'Fair (frame drops)'
    : (samp.frame_drop_pct > 10 ? 'Good (minor drops)' : 'Clean');
  const aliasingNote = samp.mean_hz < 55
    ? `Effective IMU ${samp.mean_hz} Hz (Nyquist ~${(samp.mean_hz / 2).toFixed(0)} Hz): 4-cyl ICE idle (23–30 Hz) aliases into 15–22 Hz.`
    : null;
  const isSeatCushion = placement === 'front_seat_cushion' || placement === 'rear_seat_cushion';
  const placementNotes = [];
  if (mountStability.likely_handheld && mountStability.note) placementNotes.push(mountStability.note);
  if (isSeatCushion) {
    placementNotes.push('Seat cushioning changes the response. Compare similar mounts.');
  }
  const placementNote = placementNotes.length ? placementNotes.join(' ') : null;

  // Plain-English trait tags
  const traits = [];
  if (mountStability.likely_handheld) {
    traits.push('Likely handheld');
  } else {
    if (cornerRoll != null) traits.push('Cornering · experimental');
    const primary = psd.urban || psd.all;
    const rideTrait = primaryRideTrait(primary?.ratio_1_2_to_2_4);
    if (rideTrait) traits.push(rideTrait);
    if (psd.stopped?.rms_10_20 != null) {
      if (psd.stopped.rms_10_20 <= 0.036) traits.push('Quiet EV-like idle');
      else if (psd.stopped.rms_10_20 >= 0.048) traits.push('Active ICE-like idle');
    }
    if (isSeatCushion) traits.push('Seat-cushioned');
  }

  const modeLabel = `${Math.round(effectiveFs)} Hz ${resampled ? 'resampled' : 'native'}`;

  return {
    available: true,
    metric_version: 2,
    target_fs_hz: Number(effectiveFs.toFixed(1)),
    effective_fs_hz: Number(effectiveFs.toFixed(1)),
    resampled,
    mode_label: modeLabel,
    mount_placement: placement,
    mount_stability: mountStability,
    steady_gate: {
      enabled: steadyEnabled,
      kept: steadyKeptMoving,
      total: steadyTotalMoving,
      humps_excluded: humpsExcluded,
      buzz_excluded: buzzExcluded,
      fallback: steadyEnabled && steadyTotalMoving > 0 && !usedSteadyUrban && !usedSteadyHwy
    },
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
      manoeuvres: countManoeuvres(bendTicks),
      straight_pitch_dps_per_ms2: straightPitch,
      straight_n: straightN,
      creep_tilt_dps_per_ms2: creepTilt,
      creep_roll_dps_per_ms2: creepRoll,
      creep_pitch_dps_per_ms2: creepPitch,
      creep_n: creepN,
      urban_roll_dps_per_ms2: urbanRoll,
      urban_n: urbanN
    },
    traits,
    aliasing_note: aliasingNote,
    placement_note: placementNote
  };
}

export const SCORE_EXPLAINERS = Object.freeze({
  isolation: {
    title: 'Ride Refinement',
    summary: 'Vertical vibration from 2 Hz to the usable upper limit (19.2 Hz on the shared 40 Hz grid). Steady windows use the median of complete broadband RMS values. Fallback windows use pooled power. Lower vibration scores higher.',
    caveat: 'Phone-derived proxy (not ISO 2631-1 seat/floor). Compare only within the same capture tier (Chrome PWA vs native) and rigid console mount.',
    bands: [
      { min: 80, max: 100, range: '80–100', label: 'Flagship Plush', ref: '< 0.12 m/s²', feel: 'Air-suspension / glassy expressway feel' },
      { min: 70, max: 79, range: '70–79', label: 'Plush / Well-Isolated', ref: '0.12–0.20 m/s²', feel: 'Joints & rough tarmac muted cleanly' },
      { min: 60, max: 69, range: '60–69', label: 'Composed', ref: '0.20–0.28 m/s²', feel: 'Controlled everyday comfort' },
      { min: 48, max: 59, range: '48–59', label: 'Firm / Moderate', ref: '0.28–0.41 m/s²', feel: 'Noticeable road chatter & joint thumps' },
      { min: 0, max: 47, range: '< 48', label: 'Busy / Harsh', ref: '> 0.41 m/s²', feel: 'Tiring vertical buzz & sharp impacts' }
    ]
  },
  corner: {
    title: 'Cornering · experimental',
    summary: 'Tilt rate per unit of horizontal acceleration during bends. Higher scores indicate less measured tilt activity. The score still weights longer turns more heavily.',
    caveat: 'Braking, steering speed and gravity estimation can change this reading. It cannot measure lean angle. Candidate manoeuvres require three qualifying samples and split on reversal or a gap above half a second.',
    bands: []
  },
  composure: {
    title: 'Body Composure (Wf 0.1–0.8 Hz + Float)',
    summary: 'Combines vertical Wf heave (75%) and 1–2 Hz motion (25%). These weights are experimental. Higher slow movement can coexist with lower impact vibration.',
    caveat: 'Phone-derived proxy (not ISO 2631-1 seat/floor). Compare matched roads, speeds, capture types and mounts.',
    bands: [
      { min: 80, max: 100, range: '80–100', label: 'Planted', ref: 'Wf < 0.030 m/s²', feel: 'Minimal low-frequency heave; settles cleanly' },
      { min: 70, max: 79, range: '70–79', label: 'Composed', ref: 'Wf 0.030–0.048 m/s²', feel: 'Calm primary ride with low motion-sickness leakage' },
      { min: 55, max: 69, range: '55–69', label: 'Soft Float', ref: 'Wf 0.048–0.078 m/s²', feel: 'Cushy MPV / comfort-tuned float over swells' },
      { min: 0, max: 54, range: '< 55', label: 'Higher heave', ref: 'Wf > 0.078 m/s²', feel: 'Pronounced 0.1–0.8 Hz heave or wallowing' }
    ]
  },
  idle: {
    title: 'Idle Serenity (Stopped 10–20 Hz)',
    summary: 'Measures vertical micro-vibration while stopped (< 1.5 km/h). Captures EV vs ICE idle smoothness and midday A/C compressor / radiator fan buzz.',
    caveat: 'Requires rigid mount; Chrome 0.1 m/s² quantization sets a floor around ~0.025 m/s². Phone vibration notifications are auto-masked, though Do Not Disturb / Driving Focus is still recommended.',
    bands: [
      { min: 80, max: 100, range: '80–100', label: 'Whisper EV Idle', ref: '< 0.028 m/s²', feel: 'Virtually imperceptible cabin vibration' },
      { min: 70, max: 79, range: '70–79', label: 'Calm Idle', ref: '0.028–0.045 m/s²', feel: 'Light A/C fan or ultra-smooth hybrid idle' },
      { min: 55, max: 69, range: '55–69', label: 'Noticeable Hum', ref: '0.045–0.075 m/s²', feel: 'Typical 4-cyl ICE idle or heavy midday A/C' },
      { min: 0, max: 54, range: '< 55', label: 'Busy Idle', ref: '> 0.075 m/s²', feel: 'Strong engine / compressor vibration at lights' }
    ]
  },
  overall: {
    title: 'Overall Chassis Comfort (0–100)',
    summary: 'Weighted average of moving chassis dynamics pooled across rigid-mount steady-cruise rides: 40% Body Composure (Wf + float), 35% Cornering and 25% Ride Refinement (2–19.2 Hz). Missing measures are skipped and the remaining weights are rescaled. These weights reflect passenger comfort priorities and have not been validated against symptoms. Stationary NVH (Idle Serenity & Cabin Quietness) is shown separately so EV silence never masks moving ride behavior.',
    caveat: 'Missing components redistribute weight. A single ride, mixed sources or sparse turning data limit comparison.',
    bands: [
      { min: 80, max: 100, range: '80–100', label: 'Class S · Flagship Plush', ref: '', feel: 'Luxury-grade isolation & composure' },
      { min: 70, max: 79, range: '70–79', label: 'Class A · Composed Tourer', ref: '', feel: 'Refined highway & urban ride' },
      { min: 60, max: 69, range: '60–69', label: 'Class B · Balanced Cruiser', ref: '', feel: 'Solid everyday family comfort' },
      { min: 50, max: 59, range: '50–59', label: 'Class C · Everyday Ride', ref: '', feel: 'Noticeable road feel or body roll' },
      { min: 0, max: 49, range: '< 50', label: 'Class D · Firm / Raw', ref: '', feel: 'Firm, sporty, or rough-riding chassis' }
    ]
  },
  quietness: {
    title: 'Cabin Quietness (Locked)',
    summary: 'Intentionally locked until acoustic calibration is available. Phone microphone dBFS is uncalibrated relative digital level — not regulatory dBA.',
    caveat: 'Android Chrome / Android Auto audio-focus handoffs can also shift mic gain by +20 to +55 dB mid-drive, making cross-car dBFS comparisons misleading.',
    bands: []
  },
  calm: {
    title: 'Calm Time % (Horizontal Smoothness)',
    summary: 'Percentage of the journey spent in the Calm zone (QScore < 30), using a fixed display band independent of the selected profile.',
    caveat: 'Primarily reflects driving smoothness & traffic flow; see Ride Refinement for vertical vibration at the phone.',
    bands: [
      { min: 75, max: 100, range: '75–100%', label: 'Smooth Ride', ref: 'Peak buildup < 35%', feel: 'Easy on motion-sensitive passengers' },
      { min: 55, max: 74, range: '55–74%', label: 'Steady Trip', ref: 'Peak buildup < 60%', feel: 'Mostly calm with occasional brisk stretches' },
      { min: 35, max: 54, range: '35–54%', label: 'Mixed Comfort', ref: 'Stop-start / sway', feel: 'Noticeable jolts or cornering/braking waves' },
      { min: 0, max: 34, range: '< 35%', label: 'Motion-Heavy', ref: 'Sustained rough', feel: 'High chance of queasiness for sensitive riders' }
    ]
  },
  regimes: {
    title: 'Speed-Band Motion-Sickness Profile',
    summary: 'Evaluates your car\'s chassis across 3 real-world speed regimes so you can see whether it stays composed everywhere or trades off urban comfort for expressway float. These proxies do not predict passenger symptoms.',
    caveat: 'Empirical driving buckets (not ISO speed bands) paired with ISO 2631-1 Wf vertical heave (0.1–0.8 Hz) and experimental tilt activity (|ω_tilt| / |a_h|). Phone-derived proxies only.',
    bands: [
      { min: 70, max: 100, range: '70–100', label: 'Composed', ref: 'Wf < 0.048 m/s²', feel: 'Minimal low-frequency heave & tight roll/pitch' },
      { min: 55, max: 69, range: '55–69', label: 'Moderate', ref: 'Wf 0.048–0.080 m/s²', feel: 'Noticeable body float or roll on swells/turns' },
      { min: 0, max: 54, range: '< 55', label: 'Higher heave', ref: 'Wf > 0.080 m/s²', feel: 'Pronounced 0.1–0.8 Hz heave or heavy pitch/roll' }
    ]
  },
  p50q: {
    title: 'Median QScore (P50 Q)',
    summary: 'Your typical (50th-percentile) horizontal smoothness score across the ride. Lower is smoother. Buildup is a model output. Individual nausea thresholds are unknown.',
    caveat: 'Uncalibrated horizontal motion proxy combining fast 2 s jerk and slow 20 s 0.1–0.5 Hz sway.',
    bands: [
      { min: 0, max: 19, range: '0–19 Q', label: 'Glass-Smooth', ref: 'Chauffeur pace', feel: 'Effortless glide, zero buildup' },
      { min: 20, max: 29, range: '20–29 Q', label: 'Calm', ref: 'Gentle commute', feel: 'Comfortable for most passengers' },
      { min: 30, max: 37, range: '30–37 Q', label: 'Noticeable', ref: 'Watch zone', feel: 'Feelable lane changes & braking; below buildup' },
      { min: 38, max: 49, range: '38–49 Q', label: 'Buildup Zone', ref: 'Quadratic ramp', feel: 'Model buildup depends on selected profile' },
      { min: 50, max: 59, range: '50–59 Q', label: 'Brisk / Wavy', ref: 'Fast buildup', feel: 'Repeated surges or sway waves' },
      { min: 60, max: 100, range: '60+ Q', label: 'Rough', ref: 'Steep buildup', feel: 'Hard braking, sharp turns, or carpark spirals' }
    ]
  }
});

/**
 * Pool rigid-mount Car Fingerprints for a vehicle into a Gran Turismo–style
 * Comfort & Chassis Stat Card (0–100 proxy scales; Cabin Quietness locked until calibrated).
 */
// Only compare complete, steady readings in the selected band. Bends describe the whole journey.
export function pressureGroup(entries, placement, band) {
  const rides = [];
  const fingerprints = [];
  for (const { journey, fp } of entries) {
    const sample = fp?.psd?.[band];
    if (!fp?.available || fp.metric_version !== 2 || fp.target_fs_hz !== 40 ||
        fp.mount_placement !== placement || fp.mount_stability?.likely_handheld ||
        !sample?.steady_gated || ![sample.rms_wf, sample.rms_1_2, sample.rms_2_20].every(Number.isFinite)) continue;
    rides.push(journey);
    fingerprints.push({ ...fp, psd: { [band]: sample },
      body_compliance: fp.body_compliance?.manoeuvres > 0 ? fp.body_compliance : null });
  }
  return { rides, card: computeVehicleStatCard(fingerprints) };
}

export function computeVehicleStatCard(fingerprints, { newestFirst = false } = {}) {
  const valid = [];
  let excludedLoose = 0;
  for (const fp of (fingerprints || [])) {
    if (!fp || !fp.available || fp.metric_version !== 2) continue;
    if (fp.mount_stability?.likely_handheld || fp.mount_placement === 'handheld') {
      excludedLoose++;
      continue;
    }
    valid.push(fp);
  }

  // Count qualifying samples separately from distinct manoeuvres.
  let urbanWin = 0, hwyWin = 0, cornerN = 0, stoppedWin = 0, creepN = 0;
  for (const fp of valid) {
    if (fp.psd?.urban?.steady_gated) urbanWin += fp.psd.urban.windows;
    if (fp.psd?.highway?.steady_gated) hwyWin += fp.psd.highway.windows;
    stoppedWin += fp.psd?.stopped?.windows || 0;
    cornerN += fp.body_compliance?.manoeuvres || 0;
    creepN += fp.body_compliance?.creep_n || 0;
  }
  const n = valid.length;
  const cornerRides = valid.filter(fp => fp.body_compliance?.manoeuvres > 0).length;
  const readiness = { cornerRides, bands: [
    { id: 'urban', label: 'Urban', actual: urbanWin, unit: 'windows' },
    { id: 'highway', label: 'Highway', actual: hwyWin, unit: 'windows' },
    { id: 'corners', label: 'Bends', actual: cornerN, unit: 'candidates' },
    { id: 'stopped', label: 'Idle', actual: stoppedWin, unit: 'windows' }
  ] };
  const conf = { tier: 'none', label: 'No eligible rides' };

  if (n === 0) {
    return {
      available: false,
      n_rigid: 0,
      n_excluded_loose: excludedLoose,
      confidence: conf,
      readiness,
      overall: null,
      car_class: 'Unrated',
      archetype: 'No Rigid Rides',
      regimes: [],
      stats: []
    };
  }

  const isoScores = [];
  const isoRmsList = [];
  const rollList = [];
  const floatList = [];
  const wfList = [];
  const idleList = [];
  const creepTiltList = [];
  const urbanWfList = [];
  const urbanIsoList = [];
  const urbanRollList = [];
  const hwyWfList = [];
  const hwyIsoList = [];

  for (const fp of valid) {
    const iso = computeRideIsolation(fp);
    if (iso.available) {
      isoScores.push(iso.score);
      isoRmsList.push(iso.rms_2_20);
    }
    const r = fp.body_compliance?.corner_roll_dps_per_ms2;
    if (r != null && Number.isFinite(r)) rollList.push(r);
    const cr = fp.body_compliance?.creep_tilt_dps_per_ms2;
    if (cr != null && Number.isFinite(cr)) creepTiltList.push(cr);
    const ur = fp.body_compliance?.urban_roll_dps_per_ms2;
    if (ur != null && Number.isFinite(ur)) urbanRollList.push(ur);
    const prim = fp.psd?.urban || fp.psd?.highway;
    if (prim?.rms_1_2 != null && Number.isFinite(prim.rms_1_2)) floatList.push(prim.rms_1_2);
    if (prim?.rms_wf != null && Number.isFinite(prim.rms_wf)) wfList.push(prim.rms_wf);
    if (fp.psd?.stopped?.rms_10_20 != null && Number.isFinite(fp.psd.stopped.rms_10_20)) idleList.push(fp.psd.stopped.rms_10_20);

    const ub = fp.psd?.urban;
    if (ub?.steady_gated) {
      if (ub.rms_wf != null && Number.isFinite(ub.rms_wf)) urbanWfList.push(ub.rms_wf);
      const u220 = ub.rms_2_20;
      if (u220 != null && Number.isFinite(u220)) urbanIsoList.push(u220);
    }
    const hb = fp.psd?.highway;
    if (hb?.steady_gated) {
      if (hb.rms_wf != null && Number.isFinite(hb.rms_wf)) hwyWfList.push(hb.rms_wf);
      const h220 = hb.rms_2_20;
      if (h220 != null && Number.isFinite(h220)) hwyIsoList.push(h220);
    }
  }

  const clampScore = (v, lo = 20, hi = 98) => Math.max(lo, Math.min(hi, Math.round(v)));
  const medIso = isoScores.length ? Math.round(medianOf(isoScores)) : null;
  const medIsoRms = isoRmsList.length ? Number(medianOf(isoRmsList).toFixed(3)) : null;
  const medRoll = rollList.length ? Number(medianOf(rollList).toFixed(2)) : null;
  const cornerScore = medRoll != null ? clampScore(100 - (medRoll - 0.8) * 38) : null;
  const medFloat = floatList.length ? Number(medianOf(floatList).toFixed(3)) : null;
  const medWf = wfList.length ? Number(medianOf(wfList).toFixed(4)) : null;
  const floatSubScore = medFloat != null ? clampScore(100 * Math.exp(-2.6 * medFloat)) : null;
  const wfSubScore = medWf != null ? clampScore(100 * Math.exp(-7.5 * medWf)) : null;
  // Weight ISO 2631-1 Wf (0.1-0.8 Hz) at 75% and primary float (1-2 Hz) at 25% so plush suspensions aren't unfairly penalized
  const composureScore = wfSubScore != null && floatSubScore != null
    ? Math.round(0.75 * wfSubScore + 0.25 * floatSubScore)
    : (wfSubScore ?? floatSubScore);
  const composureDetail = medWf != null && medFloat != null
    ? `Wf ${medWf.toFixed(3)} · 1–2 Hz ${medFloat} m/s²`
    : (medWf != null ? `Wf ${medWf.toFixed(3)} m/s²` : (medFloat != null ? `1–2 Hz ${medFloat} m/s²` : 'Need moving data'));
  const medIdle = idleList.length ? Number(medianOf(idleList).toFixed(3)) : null;
  const idleScore = medIdle != null ? clampScore(100 * Math.exp(-8.0 * medIdle), 35, 98) : null;

  // Default moving-chassis Overall score: 40% Body Composure + 35% Cornering + 25% Ride Refinement
  // (Idle Serenity & Cabin Quietness remain standalone NVH stats so EV idle silence never inflates moving scores)
  const movingWeighted = [
    [composureScore, 40],
    [cornerScore, 35],
    [medIso, 25]
  ].filter(([v]) => v != null);
  const overall = movingWeighted.length
    ? Math.round(
      movingWeighted.reduce((acc, [v, w]) => acc + v * w, 0)
      / movingWeighted.reduce((acc, [, w]) => acc + w, 0)
    )
    : null;

  let carClass = 'Class C · Everyday Ride';
  if (overall != null) {
    if (overall >= 80) carClass = 'Class S · Flagship Plush';
    else if (overall >= 70) carClass = 'Class A · Composed Tourer';
    else if (overall >= 60) carClass = 'Class B · Balanced Cruiser';
    else if (overall >= 50) carClass = 'Class C · Everyday Ride';
    else carClass = 'Class D · Firm / Raw';
  }

  const toneFor = (v) => (v == null ? 'muted' : (v >= 70 ? 'calm' : (v >= 55 ? 'watch' : 'rough')));
  const components = movingWeighted.length;
  const buckets = new Set(valid.map(fp => {
    const iso = computeRideIsolation(fp);
    return iso.available ? iso.bucket + (iso.steady ? ' steady' : ' fallback') : 'incomplete';
  }));
  // Evidence counts describe repeatability. Keep the standard all-ride medians above.
  const groups = new Map();
  for (const fp of valid) {
    const mount = fp.mount_placement;
    if (!['console_rigid', 'dash_vent'].includes(mount)) continue;
    if (!groups.has(mount)) groups.set(mount, {
      corner: 0, urban: { composure: 0, isolation: 0 }, highway: { composure: 0, isolation: 0 }
    });
    const group = groups.get(mount);
    const bends = fp.body_compliance;
    if (bends?.manoeuvres > 0 && Number.isFinite(bends.corner_roll_dps_per_ms2)) group.corner++;
    const band = fp.psd?.urban ? 'urban' : 'highway';
    const primary = fp.psd?.[band];
    if (!primary?.steady_gated) continue;
    if (Number.isFinite(primary.rms_wf) && Number.isFinite(primary.rms_1_2)) group[band].composure++;
    if (Number.isFinite(primary.rms_2_20)) group[band].isolation++;
  }
  const coverage = [...groups.values()].flatMap(g => [g.urban, g.highway].map(b => ({ ...b, corner: g.corner })));
  const repeated = count => count >= 2;
  const limited = components < 3 || !coverage.some(group => Object.values(group).every(repeated));
  if (limited) carClass = components < 3 ? 'Provisional' : 'Limited evidence';
  conf.tier = limited ? 'provisional' : 'pooled';
  conf.label = components + '/3 metrics · ' + n + (n === 1 ? ' ride' : ' rides');
  readiness.sources = [...buckets];
  if (rollList.length >= 2) {
    const omitted = rollList.map((_, i) =>
      clampScore(100 - (Number(medianOf(rollList.filter((_, j) => i !== j)).toFixed(2)) - 0.8) * 38));
    readiness.cornerRange = [Math.min(...omitted), Math.max(...omitted)];
  }
  const regimeStatus = (v, ready, early = false) => {
    if (!ready || v == null) return 'Needs data';
    const base = v >= 70 ? 'Composed' : (v >= 55 ? 'Moderate' : 'Floaty');
    return early ? `${base} · Early` : base;
  };

  // 3-Regime Speed-Band Motion-Sickness Profile (Stop-Start 2-20, Urban 20-60, Expressway 65+)
  // Unlock display at >=5 steady windows (tagged Early until >=10) so single 10-12 min test drives still surface Wf
  const medCreepTilt = creepTiltList.length ? Number(medianOf(creepTiltList).toFixed(2)) : null;
  const creepReady = creepN >= 15 && medCreepTilt != null;
  const creepScore = medCreepTilt != null ? clampScore(100 - (medCreepTilt - 1.0) * 16) : null;

  const medUrbanWf = urbanWfList.length ? Number(medianOf(urbanWfList).toFixed(4)) : null;
  const medUrbanIsoRms = urbanIsoList.length ? Number(medianOf(urbanIsoList).toFixed(3)) : null;
  const medUrbanRoll = urbanRollList.length ? Number(medianOf(urbanRollList).toFixed(2)) : medRoll;
  const urbanReady = urbanWin >= 5 && medUrbanWf != null;
  const urbanEarly = urbanReady && urbanWin < 10;
  const urbanWfScore = medUrbanWf != null ? clampScore(100 * Math.exp(-7.5 * medUrbanWf)) : null;
  const urbanRollScore = medUrbanRoll != null ? clampScore(100 - (medUrbanRoll - 0.8) * 38) : null;
  const urbanScore = urbanWfScore != null && urbanRollScore != null
    ? Math.round(0.6 * urbanWfScore + 0.4 * urbanRollScore)
    : (urbanWfScore ?? urbanRollScore);
  const urbanIsoScore = medUrbanIsoRms != null ? clampScore(100 * Math.exp(-1.8 * medUrbanIsoRms), 0, 100) : null;

  const medHwyWf = hwyWfList.length ? Number(medianOf(hwyWfList).toFixed(4)) : null;
  const medHwyIsoRms = hwyIsoList.length ? Number(medianOf(hwyIsoList).toFixed(3)) : null;
  const hwyReady = hwyWin >= 5 && medHwyWf != null;
  const hwyEarly = hwyReady && hwyWin < 10;
  const hwyScore = medHwyWf != null ? clampScore(100 * Math.exp(-7.5 * medHwyWf)) : null;
  const hwyIsoScore = medHwyIsoRms != null ? clampScore(100 * Math.exp(-1.8 * medHwyIsoRms), 0, 100) : null;

  const regimes = [
    {
      id: 'creep',
      label: 'Stop-Start',
      speed_band: '2–20 km/h',
      ready: creepReady,
      early: false,
      actual: creepN,
      target: 15,
      unit: 'samples',
      score: creepReady ? creepScore : null,
      iso_score: null,
      wf_rms: null,
      tilt_ratio: medCreepTilt,
      tone: creepReady ? toneFor(creepScore) : 'muted',
      status: regimeStatus(creepScore, creepReady, false),
      detail: creepReady ? `Tilt ${medCreepTilt} °/s/m/s²` : `${creepN}/15 low-speed samples`
    },
    {
      id: 'urban',
      label: 'Urban',
      speed_band: '20–60 km/h',
      ready: urbanReady,
      early: urbanEarly,
      actual: urbanWin,
      target: 5,
      unit: 'clips',
      score: urbanReady ? urbanScore : null,
      iso_score: urbanReady ? urbanIsoScore : null,
      wf_rms: medUrbanWf,
      tilt_ratio: medUrbanRoll,
      tone: urbanReady ? toneFor(urbanScore) : 'muted',
      status: regimeStatus(urbanScore, urbanReady, urbanEarly),
      detail: urbanReady ? `Wf ${medUrbanWf.toFixed(3)} · Iso ${urbanIsoScore ?? '--'}` : `${urbanWin}/5 steady clips`
    },
    {
      id: 'highway',
      label: 'Expressway',
      speed_band: '65+ km/h',
      ready: hwyReady,
      early: hwyEarly,
      actual: hwyWin,
      target: 5,
      unit: 'clips',
      score: hwyReady ? hwyScore : null,
      iso_score: hwyReady ? hwyIsoScore : null,
      wf_rms: medHwyWf,
      tilt_ratio: null,
      tone: hwyReady ? toneFor(hwyScore) : 'muted',
      status: regimeStatus(hwyScore, hwyReady, hwyEarly),
      detail: hwyReady ? `Wf ${medHwyWf.toFixed(3)} · Iso ${hwyIsoScore ?? '--'}` : `${hwyWin}/5 steady clips`
    }
  ];

  const readyRegimes = regimes.filter((rg) => rg.ready && rg.score != null);
  let archetype = 'Building Speed Profile';
  if (readyRegimes.length >= 2) {
    if (readyRegimes.every((rg) => rg.score >= 68)) {
      archetype = 'All-Round Composed';
    } else if (urbanReady && hwyReady && urbanScore >= 65 && hwyScore < 62) {
      archetype = 'Urban Composed · Hwy Floaty';
    } else if (urbanReady && hwyReady && hwyScore >= 65 && urbanScore < 62) {
      archetype = 'Hwy Planted · Urban Busy';
    } else if (readyRegimes.every((rg) => rg.score < 60)) {
      archetype = 'Soft & Motion-Prone';
    } else {
      archetype = 'Balanced Across Speeds';
    }
  }

  const stats = [
    { id: 'composure', label: 'Body Composure', score: composureScore, detail: composureDetail, tone: toneFor(composureScore) },
    { id: 'corner', label: 'Cornering', score: cornerScore, detail: `Experimental · ${cornerN} bends · ${cornerRides} rides`, tone: toneFor(cornerScore) },
    { id: 'isolation', label: 'Ride Refinement', score: medIso, detail: medIsoRms != null ? `2–19.2 Hz ${medIsoRms} m/s²` : 'Need moving data', tone: toneFor(medIso) },
    { id: 'idle', label: 'Idle Serenity', score: idleScore, detail: medIdle != null ? `Stopped ${medIdle} m/s²` : 'Need stopped windows', tone: toneFor(idleScore) },
    { id: 'quietness', label: 'Cabin Quietness', score: null, locked: true, detail: 'Locked · uncalibrated dBFS ≠ dBA', tone: 'muted' }
  ];

  for (const stat of stats.slice(0, 3)) {
    const count = Math.max(0, ...coverage.map(group => group[stat.id]));
    stat.evidence = { count, label: stat.score == null ? 'Missing' : repeated(count) ? 'Repeated' : 'Limited' };
  }
  // A sensitivity check on this pool only. Earlier saved cards may have used other rides.
  if (newestFirst && n > 1 && overall != null) {
    const rest = computeVehicleStatCard(valid.slice(1));
    const changes = stats.slice(0, 3).map((st, i) => ({
      label: st.label, without: rest.stats[i].score, withRide: st.score
    }));
    if (rest.available) readiness.newestRide = {
      sameMetrics: changes.every(row => (row.without == null) === (row.withRide == null)),
      without: rest.overall, withRide: overall,
      changes: changes.filter(row => row.without !== row.withRide)
    };
  }
  return {
    available: overall != null,
    n_rigid: n,
    n_excluded_loose: excludedLoose,
    confidence: conf,
    readiness,
    overall,
    car_class: carClass,
    archetype,
    regimes,
    stats
  };
}

/**
/**
 * Shared verdict tier classifier used by both post-ride Review and Journeys list pills.
 */
export function classifyJourneyVerdict(calmPct, peakBuild = 0) {
  const c = Number.isFinite(calmPct) ? calmPct : 0;
  const b = Number.isFinite(peakBuild) ? peakBuild : 0;
  if (c >= 75 && b < 35) return { tone: 'calm', badge: 'Smooth Ride', headline: `Smooth sailing — ${c}% calm` };
  if (c >= 55 && b < 60) return { tone: 'calm', badge: 'Steady Trip', headline: `Steady trip — ${c}% calm overall` };
  if (c >= 35) return { tone: 'watch', badge: 'Mixed Comfort', headline: `Mixed comfort — ${c}% calm` };
  return { tone: 'rough', badge: 'Motion-Heavy', headline: `Motion-heavy drive — ${c}% calm` };
}

/**
 * Generate a clear, validating plain-English verdict card for the post-ride Review screen,
 * including a deterministic key_factor highlighting what drove the verdict.
 */
export function buildJourneyVerdict(journey, timeline, events, fingerprint, driverStyle, buildupSeries) {
  const calmPct = journey?.summary?.calm_pct ?? 0;
  let maxBuild = 0;
  if (buildupSeries) {
    for (let i = 0; i < buildupSeries.length; i++) {
      if (buildupSeries[i] > maxBuild) maxBuild = buildupSeries[i];
    }
  }
  const peakBuild = Math.round(maxBuild);
  const bumps = (events || []).filter((e) => e.type === 'bump').length;
  const surges = (events || []).filter((e) => e.type === 'surge').length;

  const { tone, badge, headline } = classifyJourneyVerdict(calmPct, peakBuild);
  const iso = fingerprint?.available ? computeRideIsolation(fingerprint) : { available: false };

  // Average fast (jerk/driver) vs slow (sway) channels from 1 Hz timeline
  let sumFast = 0, sumSlow = 0, tlCnt = 0;
  if (timeline && timeline.length) {
    for (let i = 0; i < timeline.length; i++) {
      const p = timeline[i];
      if (Number.isFinite(p.fast_score) && Number.isFinite(p.slow_score)) {
        sumFast += p.fast_score;
        sumSlow += p.slow_score;
        tlCnt++;
      }
    }
  }
  const meanFast = tlCnt ? sumFast / tlCnt : 0;
  const meanSlow = tlCnt ? sumSlow / tlCnt : 0;

  // Identify the #1 key contributor driving this verdict and tag its category
  // so supporting bullets never repeat what Key factor already states.
  let keyFactor = null;
  let keyCat = 'other';
  const evPart = (bumps || surges)
    ? `; ${bumps} bump${bumps === 1 ? '' : 's'}, ${surges} surge${surges === 1 ? '' : 's'}`
    : '';
  if (tone === 'watch' || tone === 'rough') {
    const driverHeavy = driverStyle?.available && (driverStyle.label === 'Aggressive' || driverStyle.label === 'Brisk');
    const swayHeavy = peakBuild >= 45 || (tlCnt > 0 && meanSlow > meanFast + 6);
    const roadHeavy = (iso.available && iso.score < 55) || (bumps >= 3 && bumps > surges);
    if (fingerprint?.mount_stability?.likely_handheld) {
      keyCat = 'handheld';
      keyFactor = fingerprint.mount_stability.note || 'Handheld or loose mount wobble — motion scores may be inflated';
    } else if (driverStyle?.available && driverStyle.label === 'Aggressive' && meanFast >= meanSlow - 4) {
      keyCat = 'driver';
      keyFactor = `Aggressive driving inputs (median jerk ${driverStyle.p50_jerk.toFixed(2)} m/s³${evPart})`;
    } else if (swayHeavy && meanSlow > meanFast + 4) {
      keyCat = 'sway';
      keyFactor = `Sustained low-frequency sway & braking waves (peak ${peakBuild}% buildup)`;
    } else if (driverHeavy) {
      keyCat = 'driver';
      keyFactor = `${driverStyle.label} driving inputs (median jerk ${driverStyle.p50_jerk.toFixed(2)} m/s³${evPart})`;
    } else if (swayHeavy) {
      keyCat = 'sway';
      keyFactor = `Sustained sway buildup (peak ${peakBuild}%)`;
    } else if (roadHeavy) {
      keyCat = 'road';
      keyFactor = `Rough road surface & bumps (${bumps} bump${bumps === 1 ? '' : 's'}${iso.available ? `, Ride Refinement ${iso.score}/100` : ''})`;
    } else if (surges >= 2) {
      keyCat = 'surges';
      keyFactor = `Repeated braking & acceleration surges (${surges} surge${surges === 1 ? '' : 's'})`;
    } else {
      keyCat = 'p50';
      keyFactor = `Elevated horizontal motion (P50 Q ${journey?.summary?.p50_score ?? 0})`;
    }
  } else {
    if (driverStyle?.available && (driverStyle.label === 'Gentle' || driverStyle.label === 'Balanced')) {
      keyCat = 'calm_driver';
      keyFactor = `${driverStyle.label} driving inputs (median jerk ${driverStyle.p50_jerk.toFixed(2)} m/s³) & low sway buildup (peak ${peakBuild}%)`;
    } else if (iso.available && iso.score >= 70) {
      keyCat = 'calm_iso';
      keyFactor = `Low recorded vibration (${iso.score}/100) & low sway buildup (peak ${peakBuild}%)`;
    } else {
      keyCat = 'sway';
      keyFactor = `Low sway & gentle horizontal motion (peak ${peakBuild}% buildup)`;
    }
  }

  const bullets = [];
  if (keyCat !== 'sway' && keyCat !== 'calm_driver' && keyCat !== 'calm_iso') {
    if (peakBuild < 25) {
      bullets.push(`Motion buildup stayed low (peak ${peakBuild}%).`);
    } else if (peakBuild < 60) {
      bullets.push(`Moderate motion buildup (peak ${peakBuild}%) — noticeable sway/braking stretches.`);
    } else {
      bullets.push(`High motion buildup (peak ${peakBuild}%) — sustained sway or repeated surges.`);
    }
  }

  if (keyCat !== 'driver' && keyCat !== 'calm_driver' && keyCat !== 'surges') {
    if (driverStyle?.available) {
      bullets.push(`Driving inputs rated ${driverStyle.label} (median jerk ${driverStyle.p50_jerk.toFixed(2)} m/s³; ${bumps} bump${bumps === 1 ? '' : 's'}, ${surges} surge${surges === 1 ? '' : 's'}).`);
    } else if (keyCat !== 'road') {
      bullets.push(`Detected ${bumps} notable bump${bumps === 1 ? '' : 's'} and ${surges} horizontal surge${surges === 1 ? '' : 's'}.`);
    }
  }

  if (fingerprint?.mount_stability?.likely_handheld && fingerprint.mount_stability.note) {
    if (keyCat !== 'handheld') bullets.push(fingerprint.mount_stability.note);
  } else if (fingerprint?.available && keyCat !== 'road' && keyCat !== 'calm_iso') {
    const isoStr = iso.available ? `Ride Refinement ${iso.score}/100 (${iso.label}, 2–${iso.upper_hz.toFixed(1)} Hz ${iso.rms_2_20} m/s²)` : null;
    const rollStr = fingerprint.body_compliance?.corner_roll_dps_per_ms2 != null
      ? `experimental tilt ${fingerprint.body_compliance.corner_roll_dps_per_ms2} °/s per m/s²`
      : null;
    const traitsStr = fingerprint.traits?.length ? fingerprint.traits.slice(0, 2).join(' · ') : null;
    const parts = [isoStr, traitsStr, rollStr].filter(Boolean);
    if (parts.length) {
      bullets.push(`Suspension & chassis (proxy): ${parts.join(' · ')}.`);
    }
  }

  if (keyCat !== 'p50') {
    const p50Desc = describeQScore(journey?.summary?.p50_score ?? 0);
    bullets.push(`Typical driving smoothness: P50 Q ${p50Desc.score} (${p50Desc.label} — ${p50Desc.feel.toLowerCase()}).`);
  }

  return { tone, badge, headline, key_factor: keyFactor, bullets };
}

/**
 * Detect likely handheld or loose-mount wobble by measuring gravity-vector angular
 * deviation while stationary (GPS speed < 1.8 km/h). Works at any rigid mount angle
 * (flat console or angled dash cradle) because it measures deviation from the ride's
 * own stationary median gravity vector rather than absolute tilt from flat.
 */
export function detectMountStability(gravityRows, locRows, opts = {}) {
  const stdThreshDeg = opts.stdThreshDeg ?? 3.0;
  const p90ThreshDeg = opts.p90ThreshDeg ?? 6.0;
  if (!gravityRows || gravityRows.length < 30 || !locRows || locRows.length < 3) {
    return { available: false, likely_handheld: false, stopped_samples: 0, stopped_tilt_std_deg: null, stopped_tilt_p90_deg: null, note: null };
  }

  const stride = Math.max(1, Math.floor(gravityRows.length / 3000));
  const stoppedUnit = [];
  let li = 0;
  const nLoc = locRows.length;
  for (let i = 0; i < gravityRows.length; i += stride) {
    const g = gravityRows[i];
    while (li + 1 < nLoc && Math.abs(locRows[li + 1].t - g.t) <= Math.abs(locRows[li].t - g.t)) li++;
    const l = locRows[li];
    if (!l || Math.abs(l.t - g.t) > 5.0 || l.speed == null || !Number.isFinite(l.speed) || l.speed >= 0.5) continue;
    const gn = mag3(g.x, g.y, g.z);
    if (gn < 1.0) continue;
    stoppedUnit.push([g.x / gn, g.y / gn, g.z / gn]);
  }

  if (stoppedUnit.length < 15) {
    return { available: false, likely_handheld: false, stopped_samples: stoppedUnit.length, stopped_tilt_std_deg: null, stopped_tilt_p90_deg: null, note: null };
  }

  const medX = medianOf(stoppedUnit.map((u) => u[0]));
  const medY = medianOf(stoppedUnit.map((u) => u[1]));
  const medZ = medianOf(stoppedUnit.map((u) => u[2]));
  const mn = mag3(medX, medY, medZ);
  if (mn < 1e-6) {
    return { available: false, likely_handheld: false, stopped_samples: stoppedUnit.length, stopped_tilt_std_deg: null, stopped_tilt_p90_deg: null, note: null };
  }
  const rx = medX / mn, ry = medY / mn, rz = medZ / mn;

  const devs = stoppedUnit.map(([ux, uy, uz]) => {
    const dot = Math.max(-1, Math.min(1, ux * rx + uy * ry + uz * rz));
    return (Math.acos(dot) * 180) / Math.PI;
  });
  const mean = devs.reduce((a, b) => a + b, 0) / devs.length;
  const variance = devs.reduce((a, b) => a + (b - mean) ** 2, 0) / devs.length;
  const stdDeg = Math.sqrt(variance);
  const sorted = devs.slice().sort((a, b) => a - b);
  const p90Deg = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.9))];
  const likelyHandheld = stdDeg > stdThreshDeg || p90Deg > p90ThreshDeg;

  return {
    available: true,
    likely_handheld: likelyHandheld,
    stopped_samples: stoppedUnit.length,
    stopped_tilt_std_deg: Number(stdDeg.toFixed(2)),
    stopped_tilt_p90_deg: Number(p90Deg.toFixed(2)),
    note: likelyHandheld
      ? `Likely handheld or loose mount (stopped tilt wobble ±${stdDeg.toFixed(1)}°, P90 ${p90Deg.toFixed(1)}°) — car fingerprint & roll unreliable.`
      : null
  };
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
    const arr = secBuckets.get(s);
    arr.sort((a, b) => a - b);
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

/**
 * Detect brief phone vibration notifications (haptic buzzes) and stationary screen/console taps.
 * Phone LRAs (~150–250 Hz) alias into 10–30 Hz at 60 Hz PWA rates and create sharp sample-to-sample
 * chatter without real chassis body heave (1–2 Hz) or gyro pitch/roll.
 * Returns merged [{ start_s, end_s, kind: 'buzz', reason }].
 */
export function detectBuzzWindows(accelRows, gravityRows, gyroRows, locRows, opts = {}) {
  const n = accelRows ? accelRows.length : 0;
  if (n < 30) return [];
  const { vert, horiz } = opts.precomputed || splitVertHoriz(accelRows, gravityRows);
  const cleanLoc = locRows && locRows.length >= 3 ? filterAccurateGps(locRows) : [];
  const hasLoc = cleanLoc.length >= 3;
  const hasGyro = gyroRows && gyroRows.length >= 10;
  const tStart = accelRows[0].t;
  const tEnd = accelRows[n - 1].t;
  if (tEnd - tStart < 1.0) return [];

  const rawWins = [];
  let ia = 0, ig = 0, il = 0;
  const ng = hasGyro ? gyroRows.length : 0;
  const nl = cleanLoc.length;

  for (let t0 = tStart; t0 + 0.5 <= tEnd; t0 += 0.5) {
    const t1 = t0 + 1.0;
    while (ia < n && accelRows[ia].t < t0) ia++;
    let j = ia;
    let cnt = 0;
    let sumDv2 = 0, sumDh2 = 0, maxDa2 = 0, maxAv = 0;
    const bSum = [0, 0, 0, 0];
    const bCnt = [0, 0, 0, 0];
    let prevV = null, prevH = null;

    while (j < n && accelRows[j].t <= t1) {
      const av = vert[j];
      const ah = horiz[j];
      const absV = av < 0 ? -av : av;
      if (absV > maxAv) maxAv = absV;
      if (prevV != null) {
        const dv = av - prevV;
        const dh = ah - prevH;
        const da2 = dv * dv + dh * dh;
        if (da2 > maxDa2) maxDa2 = da2;
        sumDv2 += dv * dv;
        sumDh2 += dh * dh;
      }
      prevV = av;
      prevH = ah;
      const bi = Math.min(3, Math.max(0, ((accelRows[j].t - t0) * 4) | 0));
      bSum[bi] += av;
      bCnt[bi]++;
      cnt++;
      j++;
    }
    if (cnt < 8) continue;

    let maxOmega2 = 0;
    if (hasGyro) {
      while (ig < ng && gyroRows[ig].t < t0) ig++;
      for (let k = ig; k < ng && gyroRows[k].t <= t1; k++) {
        const w = gyroRows[k];
        const w2 = w.x * w.x + w.y * w.y + w.z * w.z;
        if (w2 > maxOmega2) maxOmega2 = w2;
      }
    }

    let isStopped = false;
    if (hasLoc) {
      const tMid = t0 + 0.5;
      while (il + 1 < nl && Math.abs(cleanLoc[il + 1].t - tMid) <= Math.abs(cleanLoc[il].t - tMid)) il++;
      const lr = cleanLoc[il];
      if (Math.abs(lr.t - tMid) <= 4.0 && lr.speed != null && Number.isFinite(lr.speed) && lr.speed * 3.6 < 1.5) {
        isStopped = true;
      }
    }
    const maxDa = Math.sqrt(maxDa2);
    const maxOmega = Math.sqrt(maxOmega2);
    const hfRms = Math.sqrt((sumDv2 + sumDh2) / Math.max(1, cnt - 1)) / Math.SQRT2;

    let lfSum2 = 0, lfN = 0;
    for (let b = 0; b < 4; b++) {
      if (bCnt[b] > 0) {
        const m = bSum[b] / bCnt[b];
        lfSum2 += m * m;
        lfN++;
      }
    }
    const lfRms = lfN > 0 ? Math.sqrt(lfSum2 / lfN) : 0;

    if (isStopped && maxOmega < 0.8 && (maxDa >= 0.8 || maxAv >= 1.2 || hfRms >= 0.25)) {
      rawWins.push({ start_s: Math.max(tStart, t0 - 0.5), end_s: Math.min(tEnd, t1 + 0.5), kind: 'buzz', reason: 'buzz_stopped' });
    } else if (!isStopped && maxOmega < 0.20 && hfRms >= 0.90 && maxDa >= 1.4 && (hfRms / Math.max(lfRms, 0.05)) >= 6.0) {
      rawWins.push({ start_s: Math.max(tStart, t0 - 0.5), end_s: Math.min(tEnd, t1 + 0.5), kind: 'buzz', reason: 'buzz_moving' });
    }
  }

  if (!rawWins.length) return [];
  const merged = [rawWins[0]];
  for (let i = 1; i < rawWins.length; i++) {
    const cur = rawWins[i];
    const last = merged[merged.length - 1];
    if (cur.start_s <= last.end_s + 1.5 && cur.reason === last.reason) {
      last.end_s = Math.max(last.end_s, cur.end_s);
    } else {
      merged.push({ ...cur });
    }
  }
  return merged.filter((w) => w.reason === 'buzz_stopped' || (w.end_s - w.start_s) <= 8.5);
}

export function motionDistribution(timeline) {
  const scores = timeline.map(p => p.nausea_proxy).filter(Number.isFinite);
  const counts = Array(10).fill(0);
  for (const q of scores) counts[Math.max(0, Math.min(9, Math.floor(q / 10)))]++;
  return {scores, counts};
}
