"""Signal processing, driving-regime classification, and event detection."""

from __future__ import annotations

import math
import statistics
from dataclasses import dataclass
from typing import Dict, List, Optional, Tuple

from .loader import Recording, interpolate_series, percentile


class Biquad:
    """Direct Form I biquad filter (Butterworth 2nd-order LPF / HPF)."""

    def __init__(self, b0: float, b1: float, b2: float, a1: float, a2: float) -> None:
        self.b0 = b0
        self.b1 = b1
        self.b2 = b2
        self.a1 = a1
        self.a2 = a2
        self.x1 = self.x2 = 0.0
        self.y1 = self.y2 = 0.0

    @classmethod
    def lowpass(cls, fc: float, fs: float, q: float = 0.7071067811865476) -> "Biquad":
        w0 = 2.0 * math.pi * fc / fs
        cw = math.cos(w0)
        sw = math.sin(w0)
        alpha = sw / (2.0 * q)
        a0 = 1.0 + alpha
        return cls(
            b0=((1.0 - cw) / 2.0) / a0,
            b1=(1.0 - cw) / a0,
            b2=((1.0 - cw) / 2.0) / a0,
            a1=(-2.0 * cw) / a0,
            a2=(1.0 - alpha) / a0,
        )

    @classmethod
    def highpass(cls, fc: float, fs: float, q: float = 0.7071067811865476) -> "Biquad":
        w0 = 2.0 * math.pi * fc / fs
        cw = math.cos(w0)
        sw = math.sin(w0)
        alpha = sw / (2.0 * q)
        a0 = 1.0 + alpha
        return cls(
            b0=((1.0 + cw) / 2.0) / a0,
            b1=(-(1.0 + cw)) / a0,
            b2=((1.0 + cw) / 2.0) / a0,
            a1=(-2.0 * cw) / a0,
            a2=(1.0 - alpha) / a0,
        )

    def step(self, x: float) -> float:
        y = self.b0 * x + self.b1 * self.x1 + self.b2 * self.x2 - self.a1 * self.y1 - self.a2 * self.y2
        self.x2, self.x1 = self.x1, x
        self.y2, self.y1 = self.y1, y
        return y


@dataclass
class AnalysisConfig:
    stop_kmh: float = 1.5
    creep_kmh: float = 15.0
    urban_kmh: float = 55.0
    arterial_kmh: float = 75.0
    gps_gap_s: float = 5.0
    min_regime_s: float = 5.0
    jam_brake_ms2: float = 2.2
    hard_accel_ms2: float = 2.0
    jerk_lpf_hz: float = 5.0
    sway_low_hz: float = 0.1
    sway_high_hz: float = 0.5
    fast_ema_s: float = 2.0
    slow_ema_s: float = 45.0
    bump_vert_ms2: float = 2.5
    min_horiz_event_ms2: float = 2.2
    event_merge_s: float = 3.0


def classify_speed_regime(speed_kmh: Optional[float], cfg: AnalysisConfig) -> str:
    if speed_kmh is None:
        return "gps_gap"
    if speed_kmh < cfg.stop_kmh:
        return "stopped"
    if speed_kmh < cfg.creep_kmh:
        return "creep"
    if speed_kmh < cfg.urban_kmh:
        return "urban"
    if speed_kmh < cfg.arterial_kmh:
        return "arterial"
    return "highway"


def extract_regimes(rec: Recording, cfg: Optional[AnalysisConfig] = None) -> Dict[str, object]:
    """Build contiguous driving-state segments from Location.csv speed."""
    cfg = cfg or AnalysisConfig()
    if len(rec.loc_t) < 2:
        return {"totals_s": {}, "segments": [], "stops": [], "starts": []}

    segments: List[Dict[str, object]] = []
    totals: Dict[str, float] = {}

    cur_label = classify_speed_regime(rec.loc_speed_ms[0] * 3.6, cfg)
    seg_start = rec.loc_t[0]
    seg_speeds: List[float] = [rec.loc_speed_ms[0] * 3.6]

    def flush(end_t: float) -> None:
        dur = max(0.0, end_t - seg_start)
        totals[cur_label] = totals.get(cur_label, 0.0) + dur
        if dur >= cfg.min_regime_s or cur_label in ("gps_gap", "stopped", "highway"):
            segments.append(
                {
                    "regime": cur_label,
                    "start_s": round(seg_start, 2),
                    "end_s": round(end_t, 2),
                    "duration_s": round(dur, 2),
                    "median_kmh": round(statistics.median(seg_speeds), 1) if seg_speeds else None,
                    "max_kmh": round(max(seg_speeds), 1) if seg_speeds else None,
                }
            )

    for i in range(1, len(rec.loc_t)):
        t_prev = rec.loc_t[i - 1]
        t_cur = rec.loc_t[i]
        dt = t_cur - t_prev
        if dt > cfg.gps_gap_s:
            flush(t_prev)
            cur_label = "gps_gap"
            seg_start = t_prev
            seg_speeds = []
            flush(t_cur)
            cur_label = classify_speed_regime(rec.loc_speed_ms[i] * 3.6, cfg)
            seg_start = t_cur
            seg_speeds = [rec.loc_speed_ms[i] * 3.6]
            continue
        sp_kmh = rec.loc_speed_ms[i] * 3.6
        label = classify_speed_regime(sp_kmh, cfg)
        if label != cur_label:
            flush(t_cur)
            cur_label = label
            seg_start = t_cur
            seg_speeds = [sp_kmh]
        else:
            seg_speeds.append(sp_kmh)
    flush(rec.loc_t[-1])

    # Identify stop/start transitions using filtered segments
    stop_events = []
    start_events = []
    for i in range(len(segments)):
        seg = segments[i]
        if seg["regime"] == "stopped" and seg["duration_s"] >= 2.0:
            if i > 0 and segments[i - 1]["regime"] != "gps_gap":
                stop_events.append(
                    {
                        "t_s": seg["start_s"],
                        "stopped_duration_s": seg["duration_s"],
                        "from_regime": segments[i - 1]["regime"],
                    }
                )
            if i + 1 < len(segments) and segments[i + 1]["regime"] != "gps_gap":
                start_events.append(
                    {
                        "t_s": seg["end_s"],
                        "after_stop_s": seg["duration_s"],
                        "to_regime": segments[i + 1]["regime"],
                    }
                )

    return {
        "totals_s": {k: round(v, 1) for k, v in sorted(totals.items())},
        "segment_count": len(segments),
        "segments": segments,
        "stop_count": len(stop_events),
        "start_count": len(start_events),
        "stops": stop_events,
        "starts": start_events,
    }


def _merge_peaks(
    samples: List[Tuple[float, float, Optional[float]]],
    threshold: float,
    merge_s: float,
    top_n: int = 10,
) -> List[Dict[str, object]]:
    """Group above-threshold (t, value, speed_kmh) points into events and return top_n by peak."""
    events: List[Dict[str, object]] = []
    cur: Optional[Dict[str, object]] = None
    for t, val, sp in samples:
        if val < threshold:
            continue
        if cur is None or (t - float(cur["end_s"])) > merge_s:
            if cur is not None:
                events.append(cur)
            cur = {
                "start_s": t,
                "end_s": t,
                "peak_t_s": t,
                "peak": val,
                "speed_kmh": sp,
            }
        else:
            cur["end_s"] = t
            if val > float(cur["peak"]):
                cur["peak"] = val
                cur["peak_t_s"] = t
                cur["speed_kmh"] = sp
    if cur is not None:
        events.append(cur)
    events.sort(key=lambda e: float(e["peak"]), reverse=True)
    out = []
    for e in events[:top_n]:
        out.append(
            {
                "start_s": round(float(e["start_s"]), 2),
                "end_s": round(float(e["end_s"]), 2),
                "duration_s": round(float(e["end_s"]) - float(e["start_s"]), 2),
                "peak_t_s": round(float(e["peak_t_s"]), 2),
                "peak": round(float(e["peak"]), 3),
                "speed_kmh": round(float(e["speed_kmh"]), 1) if e["speed_kmh"] is not None else None,
            }
        )
    return out


def analyze_imu_and_events(
    rec: Recording,
    cfg: Optional[AnalysisConfig] = None,
    top_n: int = 10,
) -> Dict[str, object]:
    """Decompose Accelerometer via Gravity, run streaming IIR sway filter, detect notable events."""
    cfg = cfg or AnalysisConfig()
    n = len(rec.accel_t)
    if n < 10:
        return {"error": "insufficient Accelerometer samples"}

    fs = rec.streams["Accelerometer"].hz or 100.0
    # Smooth linear accel before differentiating for jerk
    lp_v = Biquad.lowpass(cfg.jerk_lpf_hz, fs)
    lp_h = Biquad.lowpass(cfg.jerk_lpf_hz, fs)
    # 0.1 - 0.5 Hz band-pass for slow sway (ISO Wf-inspired exploratory proxy)
    sway_hp = Biquad.highpass(cfg.sway_low_hz, fs)
    sway_lp = Biquad.lowpass(cfg.sway_high_hz, fs)

    # Interpolate GPS speed onto 1 Hz-ish or nearest accel? Fast O(N) pointer over loc_t and grav_t.
    ng = len(rec.grav_t)
    nl = len(rec.loc_t)
    gi = 0
    li = 0

    horiz_vals: List[float] = []
    horiz_times: List[float] = []
    vert_abs_vals: List[float] = []
    jerk_h_vals: List[float] = []
    jerk_v_vals: List[float] = []
    sway_rms_slow_vals: List[float] = []
    fast_score_vals: List[float] = []
    slow_score_vals: List[float] = []

    horiz_events_src: List[Tuple[float, float, Optional[float]]] = []
    bump_events_src: List[Tuple[float, float, Optional[float]]] = []
    jerk_events_src: List[Tuple[float, float, Optional[float]]] = []
    sway_windows: List[Tuple[float, float, Optional[float]]] = []

    # Dual EMA states
    fast_ema = 0.0
    slow_ema = 0.0
    sway_sq_ema = 0.0

    prev_t = rec.accel_t[0]
    prev_vs = 0.0
    prev_hs = 0.0

    # Downsample summary collection to ~10 Hz to stay fast and memory-light
    next_emit_t = rec.accel_t[0]
    win_start_t = rec.accel_t[0]
    win_sway_sq = 0.0
    win_count = 0
    win_speed_sum = 0.0
    win_speed_n = 0

    for i in range(n):
        t = rec.accel_t[i]
        ax = rec.accel_x[i]
        ay = rec.accel_y[i]
        az = rec.accel_z[i]

        # Nearest gravity sample
        if ng > 0:
            while gi + 1 < ng and abs(rec.grav_t[gi + 1] - t) <= abs(rec.grav_t[gi] - t):
                gi += 1
            gx, gy, gz = rec.grav_x[gi], rec.grav_y[gi], rec.grav_z[gi]
            gn = math.sqrt(gx * gx + gy * gy + gz * gz)
            if gn > 1e-6:
                gux, guy, guz = gx / gn, gy / gn, gz / gn
                av = ax * gux + ay * guy + az * guz
                hx = ax - av * gux
                hy = ay - av * guy
                hz = az - av * guz
                ah = math.sqrt(hx * hx + hy * hy + hz * hz)
            else:
                av = 0.0
                ah = math.sqrt(ax * ax + ay * ay + az * az)
        else:
            av = 0.0
            ah = math.sqrt(ax * ax + ay * ay + az * az)

        # Interpolate GPS speed with gap masking
        sp_kmh: Optional[float] = None
        if nl > 1:
            while li + 1 < nl and rec.loc_t[li + 1] < t:
                li += 1
            if rec.loc_t[0] <= t <= rec.loc_t[-1] and li + 1 < nl:
                t0, t1 = rec.loc_t[li], rec.loc_t[li + 1]
                if (t1 - t0) <= cfg.gps_gap_s and t1 > t0:
                    alpha_l = (t - t0) / (t1 - t0)
                    sp_ms = rec.loc_speed_ms[li] + alpha_l * (rec.loc_speed_ms[li + 1] - rec.loc_speed_ms[li])
                    sp_kmh = sp_ms * 3.6

        vs = lp_v.step(av)
        hs = lp_h.step(ah)
        sw = sway_lp.step(sway_hp.step(ah))

        dt = t - prev_t
        if 0.001 <= dt <= 0.25:
            jv = abs((vs - prev_vs) / dt)
            jh = abs((hs - prev_hs) / dt)
            a_fast = 1.0 - math.exp(-dt / cfg.fast_ema_s)
            a_slow = 1.0 - math.exp(-dt / cfg.slow_ema_s)
            fast_ema += a_fast * (jh - fast_ema)
            sway_sq_ema += a_slow * (sw * sw - sway_sq_ema)
            slow_ema = math.sqrt(max(0.0, sway_sq_ema))
        else:
            jv = 0.0
            jh = 0.0

        prev_t = t
        prev_vs = vs
        prev_hs = hs

        win_sway_sq += sw * sw
        win_count += 1
        if sp_kmh is not None:
            win_speed_sum += sp_kmh
            win_speed_n += 1

        if t >= next_emit_t:
            next_emit_t = t + 0.1
            horiz_times.append(t)
            horiz_vals.append(hs)
            vert_abs_vals.append(abs(vs))
            jerk_h_vals.append(jh)
            jerk_v_vals.append(jv)
            sway_rms_slow_vals.append(slow_ema)
            fast_score_vals.append(fast_ema)
            slow_score_vals.append(slow_ema)

            if hs >= cfg.min_horiz_event_ms2:
                horiz_events_src.append((t, hs, sp_kmh))
            if abs(vs) >= cfg.bump_vert_ms2:
                bump_events_src.append((t, abs(vs), sp_kmh))
            if jh >= 3.0:
                jerk_events_src.append((t, jh, sp_kmh))

        if (t - win_start_t) >= 10.0 and win_count > 0:
            rms_10s = math.sqrt(win_sway_sq / win_count)
            mean_sp = (win_speed_sum / win_speed_n) if win_speed_n > 0 else None
            sway_windows.append((win_start_t, rms_10s, mean_sp))
            win_start_t = t
            win_sway_sq = 0.0
            win_count = 0
            win_speed_sum = 0.0
            win_speed_n = 0

    # Helper: max smoothed horizontal IMU acceleration within +/- 1.0 s of GPS timestamp
    def imu_peak_near(t_query: float, half_win_s: float = 1.0) -> Optional[float]:
        # horiz_times is ~10 Hz sorted
        lo = 0
        hi = len(horiz_times)
        while lo < hi:
            mid = (lo + hi) // 2
            if horiz_times[mid] < t_query - half_win_s:
                lo = mid + 1
            else:
                hi = mid
        peaks = []
        k = lo
        while k < len(horiz_times) and horiz_times[k] <= t_query + half_win_s:
            peaks.append(horiz_vals[k])
            k += 1
        return max(peaks) if peaks else None

    # GPS-derived longitudinal accel/decel events, cross-checked against IMU
    jam_brakes = []
    hard_accels = []
    rejected_gps_glitches = []
    for i in range(1, nl):
        dt = rec.loc_t[i] - rec.loc_t[i - 1]
        if dt <= 0.2 or dt > cfg.gps_gap_s:
            continue
        dv = rec.loc_speed_ms[i] - rec.loc_speed_ms[i - 1]
        a_lon = dv / dt
        if abs(a_lon) < min(cfg.jam_brake_ms2, cfg.hard_accel_ms2):
            continue
        sp_kmh = rec.loc_speed_ms[i] * 3.6
        imu_pk = imu_peak_near(rec.loc_t[i], 1.0)
        is_glitch = (imu_pk is not None and imu_pk < 0.45 * abs(a_lon)) or abs(a_lon) > 12.0
        entry = {
            "t_s": round(rec.loc_t[i], 2),
            "a_lon_ms2": round(a_lon, 2),
            "a_lon_g": round(a_lon / 9.80665, 2),
            "imu_peak_horiz_ms2": round(imu_pk, 2) if imu_pk is not None else None,
            "speed_from_kmh": round(rec.loc_speed_ms[i - 1] * 3.6, 1),
            "speed_to_kmh": round(sp_kmh, 1),
        }
        if is_glitch:
            rejected_gps_glitches.append(entry)
        elif a_lon <= -cfg.jam_brake_ms2:
            entry["decel_ms2"] = entry.pop("a_lon_ms2")
            entry["decel_g"] = entry.pop("a_lon_g")
            jam_brakes.append(entry)
        elif a_lon >= cfg.hard_accel_ms2:
            entry["accel_ms2"] = entry.pop("a_lon_ms2")
            entry["accel_g"] = entry.pop("a_lon_g")
            hard_accels.append(entry)
    jam_brakes.sort(key=lambda e: e["decel_ms2"])
    hard_accels.sort(key=lambda e: e["accel_ms2"], reverse=True)
    rejected_gps_glitches.sort(key=lambda e: abs(e["a_lon_ms2"]), reverse=True)

    sway_windows.sort(key=lambda x: x[1], reverse=True)
    top_sway = [
        {
            "start_s": round(t, 1),
            "end_s": round(t + 10.0, 1),
            "sway_01_05hz_rms_ms2": round(rms, 4),
            "mean_kmh": round(sp, 1) if sp is not None else None,
        }
        for t, rms, sp in sway_windows[:top_n]
    ]

    return {
        "mount_assumption": "gravity_aligned_vertical_vs_horizontal (yaw mount unconfirmed)",
        "config": {
            "jerk_lpf_hz": cfg.jerk_lpf_hz,
            "sway_band_hz": [cfg.sway_low_hz, cfg.sway_high_hz],
            "fast_ema_s": cfg.fast_ema_s,
            "slow_ema_s": cfg.slow_ema_s,
        },
        "summary": {
            "horiz_accel_p50_ms2": round(percentile(horiz_vals, 50) or 0.0, 3),
            "horiz_accel_p95_ms2": round(percentile(horiz_vals, 95) or 0.0, 3),
            "vert_abs_p50_ms2": round(percentile(vert_abs_vals, 50) or 0.0, 3),
            "vert_abs_p95_ms2": round(percentile(vert_abs_vals, 95) or 0.0, 3),
            "horiz_jerk_p50_ms3": round(percentile(jerk_h_vals, 50) or 0.0, 3),
            "horiz_jerk_p95_ms3": round(percentile(jerk_h_vals, 95) or 0.0, 3),
            "vert_jerk_p95_ms3": round(percentile(jerk_v_vals, 95) or 0.0, 3),
            "sway_01_05hz_p95_ms2": round(percentile(sway_rms_slow_vals, 95) or 0.0, 4),
            "fast_ema_jerk_p95_ms3": round(percentile(fast_score_vals, 95) or 0.0, 3),
            "slow_ema_sway_p95_ms2": round(percentile(slow_score_vals, 95) or 0.0, 4),
        },
        "gps_jam_brakes": jam_brakes[:top_n],
        "gps_hard_accels": hard_accels[:top_n],
        "rejected_gps_glitches": rejected_gps_glitches[:top_n],
        "rejected_gps_glitch_count": len(rejected_gps_glitches),
        "top_horiz_events": _merge_peaks(horiz_events_src, cfg.min_horiz_event_ms2, cfg.event_merge_s, top_n),
        "top_vertical_bumps": _merge_peaks(bump_events_src, cfg.bump_vert_ms2, cfg.event_merge_s, top_n),
        "top_horiz_jerk_events": _merge_peaks(jerk_events_src, 3.0, cfg.event_merge_s, top_n),
        "top_sway_windows_10s": top_sway,
    }
