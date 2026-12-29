"""Offline streaming replay of the Quease-o-meter live nausea-o-meter proxy.

Feeds Sensor Logger ZIPs sample-by-sample through calibratable time-domain
IIR filters and dual EMAs (no FFTs in the live path).
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from pathlib import Path
from typing import Dict, List, Optional

from .events import Biquad
from .loader import format_mmss, load_recording, percentile


@dataclass
class MeterConfig:
    jerk_lpf_hz: float = 5.0
    sway_low_hz: float = 0.1
    sway_high_hz: float = 0.5
    fast_ema_s: float = 2.0
    slow_ema_s: float = 45.0
    jerk_scale_ms3: float = 4.0
    sway_scale_ms2: float = 0.30
    w_fast: float = 0.55
    w_slow: float = 0.45
    gps_gap_s: float = 5.0
    puke_threshold: float = 38.0
    puke_rate_per_s: float = 0.35
    puke_recovery_tau_s: float = 900.0


def _clamp100(x: float) -> float:
    if x < 0.0:
        return 0.0
    if x > 100.0:
        return 100.0
    return x


def _band_label(score: float) -> str:
    if score < 30.0:
        return "calm"
    if score < 60.0:
        return "watch"
    return "rough"


def run_replay(zip_path: Path | str, cfg: Optional[MeterConfig] = None, emit_hz: float = 1.0) -> Dict[str, object]:
    """Stream recording sample-by-sample and emit a compact nausea-o-meter replay series."""
    cfg = cfg or MeterConfig()
    rec = load_recording(zip_path)
    n = len(rec.accel_t)
    if n < 10:
        return {"error": "insufficient Accelerometer samples"}

    fs = rec.streams["Accelerometer"].hz or 100.0
    lp_h = Biquad.lowpass(cfg.jerk_lpf_hz, fs)
    sway_hp = Biquad.highpass(cfg.sway_low_hz, fs)
    sway_lp = Biquad.lowpass(cfg.sway_high_hz, fs)

    ng = len(rec.grav_t)
    nl = len(rec.loc_t)
    gi = 0
    li = 0

    prev_t = rec.accel_t[0]
    prev_hs = 0.0
    fast_ema = 0.0
    sway_sq_ema = 0.0

    step_s = 1.0 / max(emit_hz, 0.1)
    next_emit = rec.accel_t[0] + step_s
    timeline: List[Dict[str, object]] = []
    combined_scores: List[float] = []
    puke_loads: List[float] = []
    puke_load = 0.0
    first_100_t: Optional[float] = None
    band_counts = {"calm": 0, "watch": 0, "rough": 0}

    for i in range(n):
        t = rec.accel_t[i]
        ax, ay, az = rec.accel_x[i], rec.accel_y[i], rec.accel_z[i]

        if ng > 0:
            while gi + 1 < ng and abs(rec.grav_t[gi + 1] - t) <= abs(rec.grav_t[gi] - t):
                gi += 1
            gx, gy, gz = rec.grav_x[gi], rec.grav_y[gi], rec.grav_z[gi]
            gn = math.sqrt(gx * gx + gy * gy + gz * gz)
            if gn > 1e-6:
                gux, guy, guz = gx / gn, gy / gn, gz / gn
                av = ax * gux + ay * guy + az * guz
                hx, hy, hz = ax - av * gux, ay - av * guy, az - av * guz
                ah = math.sqrt(hx * hx + hy * hy + hz * hz)
            else:
                ah = math.sqrt(ax * ax + ay * ay + az * az)
        else:
            ah = math.sqrt(ax * ax + ay * ay + az * az)

        hs = lp_h.step(ah)
        sw = sway_lp.step(sway_hp.step(ah))

        dt = t - prev_t
        if 0.001 <= dt <= 0.25:
            jh = abs((hs - prev_hs) / dt)
            a_fast = 1.0 - math.exp(-dt / cfg.fast_ema_s)
            a_slow = 1.0 - math.exp(-dt / cfg.slow_ema_s)
            fast_ema += a_fast * (jh - fast_ema)
            sway_sq_ema += a_slow * (sw * sw - sway_sq_ema)
        prev_t = t
        prev_hs = hs

        if t >= next_emit:
            next_emit += step_s
            sp_kmh: Optional[float] = None
            if nl > 1:
                while li + 1 < nl and rec.loc_t[li + 1] < t:
                    li += 1
                if rec.loc_t[0] <= t <= rec.loc_t[-1] and li + 1 < nl:
                    t0, t1 = rec.loc_t[li], rec.loc_t[li + 1]
                    if (t1 - t0) <= cfg.gps_gap_s and t1 > t0:
                        alpha_l = (t - t0) / (t1 - t0)
                        sp_kmh = round(
                            (rec.loc_speed_ms[li] + alpha_l * (rec.loc_speed_ms[li + 1] - rec.loc_speed_ms[li])) * 3.6,
                            1,
                        )
            slow_rms = math.sqrt(max(0.0, sway_sq_ema))
            fast_score = _clamp100(100.0 * (fast_ema / cfg.jerk_scale_ms3))
            slow_score = _clamp100(100.0 * (slow_rms / cfg.sway_scale_ms2))
            w_sum = max(cfg.w_fast + cfg.w_slow, 1e-6)
            combined = _clamp100((cfg.w_fast * fast_score + cfg.w_slow * slow_score) / w_sum)
            band = _band_label(combined)
            band_counts[band] += 1
            combined_scores.append(combined)
            # Cumulative uncapped Puke Load (%): MSDV-inspired quadratic buildup above threshold,
            # very slow recovery only when truly calm (nausea lingers!).
            if combined > cfg.puke_threshold:
                excess = (combined - cfg.puke_threshold) / 25.0
                puke_load += (excess * excess) * cfg.puke_rate_per_s * step_s
            elif combined < 20.0 and puke_load > 0.0:
                puke_load *= math.exp(-step_s / max(cfg.puke_recovery_tau_s, 1.0))
            if first_100_t is None and puke_load >= 100.0:
                first_100_t = round(t, 1)
            puke_loads.append(puke_load)
            timeline.append(
                {
                    "t": round(t, 1),
                    "mmss": format_mmss(t),
                    "kmh": sp_kmh,
                    "fast_score": round(fast_score, 1),
                    "slow_score": round(slow_score, 1),
                    "nausea_proxy": round(combined, 1),
                    "puke_load_pct": round(puke_load, 1),
                    "band": band,
                }
            )

    # Top spaced peak moments (at least 20s apart)
    ranked = sorted(timeline, key=lambda r: float(r["nausea_proxy"]), reverse=True)
    peaks: List[Dict[str, object]] = []
    for r in ranked:
        if any(abs(float(r["t"]) - float(p["t"])) < 20.0 for p in peaks):
            continue
        peaks.append(r)
        if len(peaks) >= 8:
            break

    total_pts = max(1, len(timeline))
    return {
        "file": rec.path.name,
        "disclaimer": "Exploratory uncalibrated proxy score (0–100) for replay tuning only — NOT validated against passenger nausea ratings.",
        "config": {
            "fast_ema_s": cfg.fast_ema_s,
            "slow_ema_s": cfg.slow_ema_s,
            "sway_band_hz": [cfg.sway_low_hz, cfg.sway_high_hz],
            "jerk_scale_ms3": cfg.jerk_scale_ms3,
            "sway_scale_ms2": cfg.sway_scale_ms2,
            "weights": [cfg.w_fast, cfg.w_slow],
        },
        "summary": {
            "samples_emitted": len(timeline),
            "p50_score": round(percentile(combined_scores, 50) or 0.0, 1),
            "p95_score": round(percentile(combined_scores, 95) or 0.0, 1),
            "max_score": round(max(combined_scores) if combined_scores else 0.0, 1),
            "peak_puke_load_pct": round(max(puke_loads) if puke_loads else 0.0, 1),
            "final_puke_load_pct": round(puke_loads[-1] if puke_loads else 0.0, 1),
            "first_100pct_mmss": format_mmss(first_100_t) if first_100_t is not None else None,
            "band_pct": {k: round(100.0 * v / total_pts, 1) for k, v in band_counts.items()},
        },
        "top_moments": peaks,
        "timeline": timeline,
    }
