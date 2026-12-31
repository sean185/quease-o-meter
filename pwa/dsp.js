/**
 * Streaming time-domain DSP matching src/queaseometer/events.py (Biquad)
 * and src/queaseometer/replay.py (MeterConfig & run_replay).
 *
 * All scores are exploratory uncalibrated proxies — NOT validated medical
 * or ISO 2631-1 compliance metrics.
 */

export const DEFAULT_METER_CONFIG = Object.freeze({
  jerk_lpf_hz: 5.0,
  sway_low_hz: 0.1,
  sway_high_hz: 0.5,
  fast_ema_s: 2.0,
  slow_ema_s: 20.0,
  jerk_scale_ms3: 4.0,
  sway_scale_ms2: 0.30,
  w_fast: 0.55,
  w_slow: 0.45,
  gps_gap_s: 5.0,
  puke_threshold: 38.0,
  puke_rate_per_s: 0.35,
  puke_recovery_tau_s: 900.0,
  noise_deadband_ms2: 0.0
});

export const SENSITIVITY_PRESETS = Object.freeze({
  standard: { label: 'Standard (Adult)', puke_threshold: 38, puke_rate_per_s: 0.35, puke_recovery_tau_s: 900 },
  sensitive: { label: 'Sensitive', puke_threshold: 28, puke_rate_per_s: 0.50, puke_recovery_tau_s: 1200 },
  toddler: { label: 'Toddler / Extra Gentle', puke_threshold: 20, puke_rate_per_s: 0.70, puke_recovery_tau_s: 1500 }
});

const BUTTERWORTH_Q = Math.SQRT1_2; // 0.7071067811865476

export class Biquad {
  constructor(b0, b1, b2, a1, a2) {
    this.b0 = b0;
    this.b1 = b1;
    this.b2 = b2;
    this.a1 = a1;
    this.a2 = a2;
    this.x1 = 0;
    this.x2 = 0;
    this.y1 = 0;
    this.y2 = 0;
  }

  static lowpass(fc, fs, q = BUTTERWORTH_Q) {
    const safeFs = Math.max(fs, fc * 2.1);
    const w0 = (2.0 * Math.PI * fc) / safeFs;
    const cw = Math.cos(w0);
    const sw = Math.sin(w0);
    const alpha = sw / (2.0 * q);
    const a0 = 1.0 + alpha;
    return new Biquad(
      ((1.0 - cw) / 2.0) / a0,
      (1.0 - cw) / a0,
      ((1.0 - cw) / 2.0) / a0,
      (-2.0 * cw) / a0,
      (1.0 - alpha) / a0
    );
  }

  static highpass(fc, fs, q = BUTTERWORTH_Q) {
    const safeFs = Math.max(fs, fc * 2.1);
    const w0 = (2.0 * Math.PI * fc) / safeFs;
    const cw = Math.cos(w0);
    const sw = Math.sin(w0);
    const alpha = sw / (2.0 * q);
    const a0 = 1.0 + alpha;
    return new Biquad(
      ((1.0 + cw) / 2.0) / a0,
      (-(1.0 + cw)) / a0,
      ((1.0 + cw) / 2.0) / a0,
      (-2.0 * cw) / a0,
      (1.0 - alpha) / a0
    );
  }

  updateCoeffs(other) {
    this.b0 = other.b0;
    this.b1 = other.b1;
    this.b2 = other.b2;
    this.a1 = other.a1;
    this.a2 = other.a2;
  }

  step(x) {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1;
    this.x1 = x;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
  }
}

export function clamp100(x) {
  if (x < 0) return 0;
  if (x > 100) return 100;
  return x;
}

export function bandLabel(score) {
  if (score < 30) return 'calm';
  if (score < 60) return 'watch';
  return 'rough';
}

export function percentile(arr, p) {
  if (!arr || arr.length === 0) return null;
  const s = arr.slice().sort((a, b) => a - b);
  if (s.length === 1) return s[0];
  const idx = (p / 100) * (s.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return s[lo];
  return s[lo] + (s[hi] - s[lo]) * (idx - lo);
}

/**
 * Gravity-aligned horizontal acceleration magnitude.
 * Falls back to total linear magnitude only if gravity vector is missing/zero.
 */
export function horizontalAccelMag(ax, ay, az, gx, gy, gz) {
  if (gx !== null && gy !== null && gz !== null && gx !== undefined) {
    const gn = Math.sqrt(gx * gx + gy * gy + gz * gz);
    if (gn > 1e-6) {
      const gux = gx / gn;
      const guy = gy / gn;
      const guz = gz / gn;
      const av = ax * gux + ay * guy + az * guz;
      const hx = ax - av * gux;
      const hy = ay - av * guy;
      const hz = az - av * guz;
      return Math.sqrt(hx * hx + hy * hy + hz * hz);
    }
  }
  return Math.sqrt(ax * ax + ay * ay + az * az);
}

export class LiveMeter {
  constructor(cfg = DEFAULT_METER_CONFIG, fs = 60.0) {
    this.cfg = { ...DEFAULT_METER_CONFIG, ...cfg };
    this.fs = fs;
    this.lpH = Biquad.lowpass(this.cfg.jerk_lpf_hz, fs);
    this.swayHp = Biquad.highpass(this.cfg.sway_low_hz, fs);
    this.swayLp = Biquad.lowpass(this.cfg.sway_high_hz, fs);
    this.prevT = null;
    this.prevHs = 0;
    this.fastEma = 0;
    this.swaySqEma = 0;
    this.pukeLoad = 0;
    this.lastEmitT = null;
    this._rateTicks = 0;
    this._rateShiftStreak = 0;
  }

  reconfigureRate(newFs) {
    if (!Number.isFinite(newFs) || newFs < 10) return;
    this._rateTicks++;
    const relDiff = Math.abs(newFs - this.fs) / Math.max(this.fs, 1);
    // Allow initial rate lock during first 3s warmup if off by >=4 Hz;
    // afterwards require a sustained >15% shift for 5 consecutive seconds to ignore thermal/GC jitter.
    if (this._rateTicks <= 3) {
      if (Math.abs(newFs - this.fs) < 4) return;
    } else {
      if (relDiff <= 0.15) {
        this._rateShiftStreak = 0;
        return;
      }
      this._rateShiftStreak++;
      if (this._rateShiftStreak < 5) return;
      this._rateShiftStreak = 0;
    }
    this.fs = newFs;
    // Update coefficients in-place to preserve Biquad delay lines (avoids artificial sway dips)
    this.lpH.updateCoeffs(Biquad.lowpass(this.cfg.jerk_lpf_hz, newFs));
    this.swayHp.updateCoeffs(Biquad.highpass(this.cfg.sway_low_hz, newFs));
    this.swayLp.updateCoeffs(Biquad.lowpass(this.cfg.sway_high_hz, newFs));
  }

  pushSample(tSec, ax, ay, az, gx = null, gy = null, gz = null) {
    let ah = horizontalAccelMag(ax, ay, az, gx, gy, gz);
    const db = this.cfg.noise_deadband_ms2 || 0;
    if (db > 0) {
      ah = ah <= db ? 0 : (ah - db);
    }
    const hs = this.lpH.step(ah);
    const sw = this.swayLp.step(this.swayHp.step(ah));

    if (this.prevT !== null) {
      const dt = tSec - this.prevT;
      if (dt >= 0.001 && dt <= 0.25) {
        const jh = Math.abs((hs - this.prevHs) / dt);
        const aFast = 1.0 - Math.exp(-dt / this.cfg.fast_ema_s);
        // Halve tau on squared signal so sqrt(swaySqEma) decays with true RMS time constant slow_ema_s
        const aSlow = 1.0 - Math.exp(-dt / Math.max(this.cfg.slow_ema_s * 0.5, 0.5));
        this.fastEma += aFast * (jh - this.fastEma);
        this.swaySqEma += aSlow * (sw * sw - this.swaySqEma);
      }
    }
    this.prevT = tSec;
    this.prevHs = hs;
  }

  snapshot(tSec, stepS = 1.0) {
    const slowRms = Math.sqrt(Math.max(0, this.swaySqEma));
    const fastScore = clamp100(100 * (this.fastEma / this.cfg.jerk_scale_ms3));
    const slowScore = clamp100(100 * (slowRms / this.cfg.sway_scale_ms2));
    const wSum = Math.max(this.cfg.w_fast + this.cfg.w_slow, 1e-6);
    const combined = clamp100((this.cfg.w_fast * fastScore + this.cfg.w_slow * slowScore) / wSum);
    const band = bandLabel(combined);

    if (combined > this.cfg.puke_threshold) {
      const excess = (combined - this.cfg.puke_threshold) / 25.0;
      this.pukeLoad += excess * excess * this.cfg.puke_rate_per_s * stepS;
    } else if (combined < 20.0 && this.pukeLoad > 0) {
      this.pukeLoad *= Math.exp(-stepS / Math.max(this.cfg.puke_recovery_tau_s, 1.0));
    }

    this.lastEmitT = tSec;
    return {
      t: Number(tSec.toFixed(1)),
      jerk_ema: Number(this.fastEma.toFixed(3)),
      sway_rms: Number(slowRms.toFixed(4)),
      fast_score: Number(fastScore.toFixed(1)),
      slow_score: Number(slowScore.toFixed(1)),
      nausea_proxy: Number(combined.toFixed(1)),
      puke_load_pct: Number(this.pukeLoad.toFixed(1)),
      band
    };
  }
}

export function formatMmss(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

/**
 * Recompute cumulative Motion Buildup % over a 1 Hz timeline using active sensitivity settings.
 */
export function recomputeBuildup(timeline, cfg = DEFAULT_METER_CONFIG) {
  if (!timeline || timeline.length === 0) return [];
  const thr = cfg.puke_threshold ?? DEFAULT_METER_CONFIG.puke_threshold;
  const rate = cfg.puke_rate_per_s ?? DEFAULT_METER_CONFIG.puke_rate_per_s;
  const tau = Math.max(cfg.puke_recovery_tau_s ?? DEFAULT_METER_CONFIG.puke_recovery_tau_s, 1.0);
  let load = 0;
  let prevT = timeline[0].t;
  return timeline.map((p, idx) => {
    const dt = idx === 0 ? 1.0 : Math.max(0.1, Math.min(5.0, p.t - prevT));
    prevT = p.t;
    const q = p.nausea_proxy ?? 0;
    if (q > thr) {
      const ex = (q - thr) / 25.0;
      load += ex * ex * rate * dt;
    } else if (q < 20.0 && load > 0) {
      load *= Math.exp(-dt / tau);
    }
    return Number(load.toFixed(1));
  });
}

/**
 * Fast on-demand in-memory replay of raw accel + gravity chunks with any MeterConfig
 * (e.g. applying a newly calibrated noise_deadband_ms2 retrospectively without mutating stored data).
 */
export function replayTimelineFromRaw(accelRows, gravityRows, origTimeline, cfg = DEFAULT_METER_CONFIG) {
  if (!accelRows || accelRows.length < 10) return null;
  const n = accelRows.length;
  const span = Math.max(accelRows[n - 1].t - accelRows[0].t, 0.001);
  const fs = Math.max(10, Math.min(250, (n - 1) / span));
  const meter = new LiveMeter(cfg, fs);
  const ng = gravityRows ? gravityRows.length : 0;
  const ot = origTimeline || [];
  let gi = 0;
  let oi = 0;
  let nextEmit = accelRows[0].t + 1.0;
  const out = [];

  for (let i = 0; i < n; i++) {
    const a = accelRows[i];
    let gx = null, gy = null, gz = null;
    if (ng > 0) {
      while (gi + 1 < ng && Math.abs(gravityRows[gi + 1].t - a.t) <= Math.abs(gravityRows[gi].t - a.t)) gi++;
      gx = gravityRows[gi].x;
      gy = gravityRows[gi].y;
      gz = gravityRows[gi].z;
    }
    meter.pushSample(a.t, a.x, a.y, a.z, gx, gy, gz);
    if (a.t >= nextEmit) {
      nextEmit += 1.0;
      const snap = meter.snapshot(a.t, 1.0);
      while (oi + 1 < ot.length && Math.abs(ot[oi + 1].t - a.t) <= Math.abs(ot[oi].t - a.t)) oi++;
      const ref = (ot.length > 0 && Math.abs(ot[oi].t - a.t) <= 1.5) ? ot[oi] : null;
      snap.speed_kmh = ref ? (ref.speed_kmh ?? null) : null;
      snap.dbfs = ref ? (ref.dbfs ?? null) : null;
      out.push(snap);
    }
  }
  return out;
}
