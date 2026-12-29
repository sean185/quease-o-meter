"""Automatic yaw alignment (GPS dv/dt vs. IMU) and Driver Style Profile.

Solves the phone's horizontal orientation relative to vehicle forward direction
using straight-line accelerating/braking intervals — no manual phone-forward
assumption required (though flat + screen-up still reduces rattle and cold start).
"""

from __future__ import annotations

import math
import statistics
from pathlib import Path
from typing import Dict, List, Optional, Tuple

from .events import Biquad
from .handling import detect_handling
from .loader import Recording, load_recording, percentile


def _dot(a: Tuple[float, float, float], b: Tuple[float, float, float]) -> float:
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def _cross(a: Tuple[float, float, float], b: Tuple[float, float, float]) -> Tuple[float, float, float]:
    return (
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    )


def _norm(v: Tuple[float, float, float]) -> Tuple[float, float, float]:
    m = math.sqrt(_dot(v, v))
    if m < 1e-9:
        return (0.0, 0.0, 1.0)
    return (v[0] / m, v[1] / m, v[2] / m)


def _angle_diff_deg(a: float, b: float) -> float:
    d = (b - a + 180.0) % 360.0 - 180.0
    return abs(d)


def _pearson(xs: List[float], ys: List[float]) -> Optional[float]:
    if len(xs) < 5:
        return None
    mx = statistics.mean(xs)
    my = statistics.mean(ys)
    num = sum((x - mx) * (y - my) for x, y in zip(xs, ys))
    dx = math.sqrt(sum((x - mx) ** 2 for x in xs))
    dy = math.sqrt(sum((y - my) ** 2 for y in ys))
    if dx < 1e-9 or dy < 1e-9:
        return None
    return num / (dx * dy)


def _clamp100(x: float) -> float:
    return max(0.0, min(100.0, x))


def _detect_liftoff_events(
    lon_10: List[float],
    ts_10: List[float],
    min_decel: float = 0.18,
    max_decel: float = 0.70,
    min_step_da: float = 0.25,
) -> Dict[str, object]:
    """Detect mild-decel / coasting-onset transitions on 10 Hz yaw-aligned longitudinal accel.

    Proxy only: phone IMU without OBD/CAN pedal data cannot separate pure EV regen
    lift-off from light foot braking or uphill road grade.
    """
    n = len(lon_10)
    if n < 25:
        return {"count": 0, "plateau_p50_ms2": None, "step_da_p50_ms2": None, "onset_jerk_p50_ms3": None, "events": []}
    events: List[Dict[str, float]] = []
    i = 8
    last_ev_t = -999.0
    while i < n - 13:
        t_cur = ts_10[i]
        if t_cur - last_ev_t < 4.0:
            i += 1
            continue
        pre = lon_10[i - 8 : i]
        post = lon_10[i + 3 : i + 13]
        pre_med = sorted(pre)[len(pre) // 2]
        post_med = sorted(post)[len(post) // 2]
        if pre_med >= -0.05 and -max_decel <= post_med <= -min_decel:
            step_da = pre_med - post_med
            if step_da >= min_step_da:
                win = lon_10[max(0, i - 1) : i + 5]
                tw = ts_10[max(0, i - 1) : i + 5]
                max_neg_jerk = 0.0
                for k in range(1, len(win)):
                    dt = tw[k] - tw[k - 1]
                    if 0.05 <= dt <= 0.3:
                        j = -(win[k] - win[k - 1]) / dt
                        if j > max_neg_jerk:
                            max_neg_jerk = j
                events.append(
                    {
                        "t_s": round(t_cur, 1),
                        "plateau_ms2": round(-post_med, 3),
                        "step_da_ms2": round(step_da, 3),
                        "onset_jerk_ms3": round(max_neg_jerk, 3),
                    }
                )
                last_ev_t = t_cur
                i += 15
                continue
        i += 1
    if not events:
        return {"count": 0, "plateau_p50_ms2": None, "step_da_p50_ms2": None, "onset_jerk_p50_ms3": None, "events": []}
    plat_p50 = percentile([e["plateau_ms2"] for e in events], 50)
    da_p50 = percentile([e["step_da_ms2"] for e in events], 50)
    jk_p50 = percentile([e["onset_jerk_ms3"] for e in events], 50)
    return {
        "count": len(events),
        "plateau_p50_ms2": round(plat_p50, 3) if plat_p50 is not None else None,
        "step_da_p50_ms2": round(da_p50, 3) if da_p50 is not None else None,
        "onset_jerk_p50_ms3": round(jk_p50, 3) if jk_p50 is not None else None,
        "events": events[:40],
        "note": "Phone IMU proxy — without OBD/CAN pedal data, cannot separate pure EV regen lift-off from light foot braking or uphill grade.",
    }


def analyze_driver_profile(
    zip_path: Path | str,
    exclude_windows: Optional[List[Tuple[float, float]]] = None,
) -> Dict[str, object]:
    """Auto-align phone horizontal axes to vehicle forward/right and score driving style."""
    rec = load_recording(zip_path)
    if exclude_windows is None:
        hnd = detect_handling(zip_path)
        excl_ranges: List[Tuple[float, float]] = [
            (float(w["start_s"]), float(w["end_s"])) for w in hnd.get("handling_windows", [])
        ]
    else:
        excl_ranges = list(exclude_windows)
    n = len(rec.accel_t)
    ng = len(rec.grav_t)
    nl = len(rec.loc_t)
    if n < 200 or ng < 20 or nl < 10:
        return {"error": "insufficient data for auto yaw alignment"}

    # Median gravity vector defines the trip's reference vertical axis
    step_g = max(1, ng // 500)
    g_hat = _norm((
        statistics.median(rec.grav_x[::step_g]),
        statistics.median(rec.grav_y[::step_g]),
        statistics.median(rec.grav_z[::step_g]),
    ))
    tilt_from_flat_deg = math.degrees(math.acos(max(-1.0, min(1.0, abs(g_hat[2])))))

    # Orthonormal 2D horizontal basis (u, v) in phone frame
    ref = (1.0, 0.0, 0.0) if abs(g_hat[0]) < 0.8 else (0.0, 1.0, 0.0)
    u = _norm(_cross(g_hat, ref))
    v = _norm(_cross(g_hat, u))

    # Downsample accel onto ~10 Hz (hu, hv) in the horizontal plane
    fs = rec.streams["Accelerometer"].hz or 100.0
    lp_u = Biquad.lowpass(5.0, fs)
    lp_v = Biquad.lowpass(5.0, fs)

    ts10: List[float] = []
    hu10: List[float] = []
    hv10: List[float] = []
    next_t = rec.accel_t[0]
    for i in range(n):
        t = rec.accel_t[i]
        a = (rec.accel_x[i], rec.accel_y[i], rec.accel_z[i])
        su = lp_u.step(_dot(a, u))
        sv = lp_v.step(_dot(a, v))
        if t >= next_t:
            next_t = t + 0.1
            ts10.append(t)
            hu10.append(su)
            hv10.append(sv)

    # Collect straight-line GPS accel/decel intervals to solve yaw
    def mean_h_between(t0: float, t1: float) -> Optional[Tuple[float, float]]:
        lo, hi = 0, len(ts10)
        while lo < hi:
            mid = (lo + hi) // 2
            if ts10[mid] < t0:
                lo = mid + 1
            else:
                hi = mid
        us: List[float] = []
        vs: List[float] = []
        k = lo
        while k < len(ts10) and ts10[k] <= t1:
            us.append(hu10[k])
            vs.append(hv10[k])
            k += 1
        if not us:
            return None
        return (statistics.mean(us), statistics.mean(vs))

    # Search small GPS-to-IMU clock/smoothing lag (-2.0s to +2.0s) for sharpest alignment
    best_lag_s = 0.0
    best_r = -1.0
    best_fu = 0.0
    best_fv = 1.0
    best_n = 0
    for lag_step in range(-10, 11):
        lag_s = lag_step * 0.2
        l_cu = 0.0
        l_cv = 0.0
        l_gps: List[float] = []
        l_imu: List[Tuple[float, float]] = []
        for i in range(1, nl):
            t0, t1 = rec.loc_t[i - 1], rec.loc_t[i]
            dt = t1 - t0
            if dt < 0.5 or dt > 3.0:
                continue
            sp0, sp1 = rec.loc_speed_ms[i - 1], rec.loc_speed_ms[i]
            if max(sp0, sp1) * 3.6 < 10.0:
                continue
            b0, b1 = rec.loc_bearing[i - 1], rec.loc_bearing[i]
            if b0 is not None and b1 is not None and _angle_diff_deg(b0, b1) > 8.0:
                continue
            a_gps = (sp1 - sp0) / dt
            if abs(a_gps) < 0.4 or abs(a_gps) > 5.0:
                continue
            mh = mean_h_between(t0 + lag_s, t1 + lag_s)
            if mh is None:
                continue
            l_cu += a_gps * mh[0]
            l_cv += a_gps * mh[1]
            l_gps.append(a_gps)
            l_imu.append(mh)
        l_cm = math.sqrt(l_cu * l_cu + l_cv * l_cv)
        if l_cm < 1e-6 or len(l_gps) < 8:
            continue
        tfu, tfv = l_cu / l_cm, l_cv / l_cm
        proj = [tfu * hu + tfv * hv for hu, hv in l_imu]
        rc = _pearson(l_gps, proj)
        if rc is None:
            continue
        if rc < 0:
            tfu, tfv = -tfu, -tfv
            rc = -rc
        if rc > best_r:
            best_r = rc
            best_lag_s = lag_s
            best_fu, best_fv = tfu, tfv
            best_n = len(l_gps)

    if best_n < 8 or best_r < 0:
        return {
            "file": rec.path.name,
            "alignment": {
                "status": "insufficient_straight_gps_intervals",
                "straight_intervals": best_n,
                "tilt_from_flat_deg": round(tilt_from_flat_deg, 1),
            },
        }

    fu, fv = best_fu, best_fv
    corr = best_r
    gps_dvdt_n = best_n

    # Angle of forward vector in phone (X, Y) plane if roughly flat
    f_phone = (fu * u[0] + fv * v[0], fu * u[1] + fv * v[1], fu * u[2] + fv * v[2])
    yaw_offset_deg = math.degrees(math.atan2(f_phone[0], f_phone[1]))  # 0 deg = phone +Y points forward

    # Orthogonal right vector in (u, v) plane
    ru, rv = fv, -fu

    # Sign convention check: confirm forward axis sign against GPS acceleration
    lon_10: List[float] = []
    lon_ts_10: List[float] = []
    lat_10: List[float] = []
    jlon_10: List[float] = []
    jlat_10: List[float] = []

    # 0.1–0.5 Hz signed sway/surge filters at 10 Hz
    lon_hp = Biquad.highpass(0.1, 10.0)
    lon_lp = Biquad.lowpass(0.5, 10.0)
    lat_hp = Biquad.highpass(0.1, 10.0)
    lat_lp = Biquad.lowpass(0.5, 10.0)
    lon_sway_vals: List[float] = []
    lat_sway_vals: List[float] = []

    for i in range(len(ts10)):
        if any(w0 <= ts10[i] <= w1 for w0, w1 in excl_ranges):
            continue
        a_lon = fu * hu10[i] + fv * hv10[i]
        a_lat = ru * hu10[i] + rv * hv10[i]
        lon_10.append(a_lon)
        lon_ts_10.append(ts10[i])
        lat_10.append(a_lat)
        lon_sway_vals.append(lon_lp.step(lon_hp.step(a_lon)))
        lat_sway_vals.append(lat_lp.step(lat_hp.step(a_lat)))
        if len(lon_10) > 1 and i > 0:
            dt = ts10[i] - ts10[i - 1]
            if 0.05 <= dt <= 0.3:
                jlon_10.append(abs((lon_10[-1] - lon_10[-2]) / dt))
                jlat_10.append(abs((lat_10[-1] - lat_10[-2]) / dt))

    brakes = [abs(x) for x in lon_10 if x < -0.1]
    accels = [x for x in lon_10 if x > 0.1]
    lats_abs = [abs(x) for x in lat_10]

    p95_brake = percentile(brakes, 95) or 0.0
    p95_accel = percentile(accels, 95) or 0.0
    p95_lat = percentile(lats_abs, 95) or 0.0
    p95_jlon = percentile(jlon_10, 95) or 0.0
    p95_jlat = percentile(jlat_10, 95) or 0.0
    lon_sway_rms = math.sqrt(sum(x * x for x in lon_sway_vals) / max(1, len(lon_sway_vals)))
    lat_sway_rms = math.sqrt(sum(x * x for x in lat_sway_vals) / max(1, len(lat_sway_vals)))

    # Driver Style Score (0 = ultra gentle, 100 = aggressive; exploratory linear scales)
    s_brake = _clamp100((p95_brake / 2.2) * 100.0)
    s_accel = _clamp100((p95_accel / 2.0) * 100.0)
    s_corner = _clamp100((p95_lat / 2.0) * 100.0)
    s_jerk = _clamp100(((0.6 * p95_jlon + 0.4 * p95_jlat) / 3.5) * 100.0)
    style_score = round(0.30 * s_brake + 0.20 * s_accel + 0.25 * s_corner + 0.25 * s_jerk, 1)
    style_label = "Gentle" if style_score < 35 else ("Moderate" if style_score < 65 else "Aggressive")

    status = "auto_aligned" if (corr is not None and corr >= 0.45 and gps_dvdt_n >= 12) else "low_confidence"
    liftoff = _detect_liftoff_events(lon_10, lon_ts_10)

    return {
        "file": rec.path.name,
        "liftoff_decel": liftoff,
        "alignment": {
            "status": status,
            "straight_intervals": gps_dvdt_n,
            "gps_lag_s": round(best_lag_s, 1),
            "gps_imu_correlation_r": round(corr, 3) if corr is not None else None,
            "yaw_offset_from_phone_top_deg": round(yaw_offset_deg, 1),
            "tilt_from_flat_deg": round(tilt_from_flat_deg, 1),
            "note": "0 deg = phone top (+Y) pointed forward. Confidence >= 0.45 means longitudinal vs. lateral split is usable regardless of yaw.",
        },
        "metrics": {
            "p95_brake_ms2": round(p95_brake, 3),
            "p95_accel_ms2": round(p95_accel, 3),
            "p95_corner_lat_ms2": round(p95_lat, 3),
            "p95_lon_jerk_ms3": round(p95_jlon, 3),
            "p95_lat_jerk_ms3": round(p95_jlat, 3),
            "signed_lon_sway_01_05hz_rms_ms2": round(lon_sway_rms, 4),
            "signed_lat_sway_01_05hz_rms_ms2": round(lat_sway_rms, 4),
        },
        "driver_style": {
            "score_0_100": style_score,
            "label": style_label,
            "subscores": {
                "braking": round(s_brake, 1),
                "acceleration": round(s_accel, 1),
                "cornering": round(s_corner, 1),
                "jerk": round(s_jerk, 1),
            },
        },
    }
