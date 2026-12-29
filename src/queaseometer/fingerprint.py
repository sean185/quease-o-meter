"""Vehicle-characteristic ride & dynamics fingerprint for cross-car comparisons.

Computes mount-orientation-agnostic and uniform-time-resampled proxies from
Sensor Logger or Quease-o-meter PWA ZIP dumps:
  - Data quality badge (source, mean/median Hz, frame-drop %, quantization step, handling)
  - Suspension natural frequency & spectral shape (uniform 40 Hz common grid)
  - Post-bump ring-down (bounce frequency, rebound ratio, settle time)
  - Mount-agnostic body roll & pitch compliance via Gyroscope + Gravity + Linear Accel
  - Stopped idle vibration floor (EV vs. ICE indicator, with Nyquist aliasing honesty)

All IMU metrics are uncalibrated phone-derived proxies (NOT seat/floor ISO 2631-1).
"""

from __future__ import annotations

import csv
import io
import json
import math
import statistics
import zipfile
from pathlib import Path
from typing import Dict, List, Optional, Tuple

from .audio import _fft_radix2
from .handling import detect_handling
from .loader import interpolate_series, load_recording, percentile
from .vibration import audit_sampling, resample_uniform


def detect_quantization(values: List[float]) -> Dict[str, Optional[float]]:
    """Estimate sensor quantization step and exact consecutive duplicate %."""
    if len(values) < 10:
        return {"exact_dup_pct": None, "min_nonzero_step_ms2": None, "p10_nonzero_step_ms2": None}
    diffs = [abs(values[i + 1] - values[i]) for i in range(len(values) - 1)]
    exact_dups = 100.0 * sum(1 for d in diffs if d == 0.0) / len(diffs)
    nz = [d for d in diffs if d > 1e-9]
    if not nz:
        return {"exact_dup_pct": round(exact_dups, 1), "min_nonzero_step_ms2": 0.0, "p10_nonzero_step_ms2": 0.0}
    p10 = percentile(nz, 10)
    return {
        "exact_dup_pct": round(exact_dups, 1),
        "min_nonzero_step_ms2": round(min(nz), 5),
        "p10_nonzero_step_ms2": round(p10, 5) if p10 is not None else None,
    }


def _read_gyro(zip_path: Path) -> Tuple[List[float], List[float], List[float], List[float]]:
    ts, xs, ys, zs = [], [], [], []
    with zipfile.ZipFile(zip_path) as zf:
        if "Gyroscope.csv" not in zf.namelist():
            return ts, xs, ys, zs
        with zf.open("Gyroscope.csv") as raw:
            reader = csv.reader(io.TextIOWrapper(raw, encoding="utf-8", errors="replace", newline=""))
            header = next(reader, [])
            if not header or "seconds_elapsed" not in header:
                return ts, xs, ys, zs
            it = header.index("seconds_elapsed")
            ix = header.index("x")
            iy = header.index("y")
            iz = header.index("z")
            for row in reader:
                try:
                    t = float(row[it])
                    x = float(row[ix])
                    y = float(row[iy])
                    z = float(row[iz])
                except (ValueError, IndexError):
                    continue
                if any(math.isnan(v) or math.isinf(v) for v in (t, x, y, z)):
                    continue
                ts.append(t)
                xs.append(x)
                ys.append(y)
                zs.append(z)
    return ts, xs, ys, zs


def _detect_source(zip_path: Path) -> str:
    with zipfile.ZipFile(zip_path) as zf:
        names = set(zf.namelist())
        if "Metadata.json" in names:
            try:
                meta = json.loads(zf.read("Metadata.json").decode("utf-8", errors="replace"))
                if "pwa" in str(meta.get("source", "")).lower():
                    return "pwa"
            except Exception:
                pass
            return "pwa"
    return "native"


def _decompose_accel(rec) -> Tuple[List[float], List[float], List[float]]:
    n = len(rec.accel_t)
    ng = len(rec.grav_t)
    gi = 0
    ts, av, ah = [], [], []
    for i in range(n):
        t = rec.accel_t[i]
        ax, ay, az = rec.accel_x[i], rec.accel_y[i], rec.accel_z[i]
        if ng > 0:
            while gi + 1 < ng and abs(rec.grav_t[gi + 1] - t) <= abs(rec.grav_t[gi] - t):
                gi += 1
            gx, gy, gz = rec.grav_x[gi], rec.grav_y[gi], rec.grav_z[gi]
            gn = math.sqrt(gx * gx + gy * gy + gz * gz)
            if gn > 1e-6:
                ux, uy, uz = gx / gn, gy / gn, gz / gn
                v = ax * ux + ay * uy + az * uz
                h = math.sqrt(max(0.0, (ax - v * ux) ** 2 + (ay - v * uy) ** 2 + (az - v * uz) ** 2))
            else:
                v, h = 0.0, 0.0
        else:
            v = az
            h = math.sqrt(ax * ax + ay * ay)
        ts.append(t)
        av.append(v)
        ah.append(h)
    return ts, av, ah


def _uniform_psd_summary(
    ts: List[float],
    av: List[float],
    loc_t: List[float],
    loc_speed_ms: List[float],
    target_fs: float = 40.0,
    fft_size: int = 512,
) -> Dict[str, object]:
    """Compute Welch PSD on a uniform 40 Hz grid (512-pt = 12.8 s, 0.078 Hz bin)."""
    uts, uav = resample_uniform(ts, av, target_fs=target_fs)
    if len(uav) < fft_size:
        return {"target_fs_hz": target_fs, "error": "recording too short"}

    hop = fft_size // 2
    hann = [0.5 * (1.0 - math.cos(2.0 * math.pi * i / (fft_size - 1))) for i in range(fft_size)]
    win_pow = sum(w * w for w in hann)
    norm = 2.0 / (fft_size * win_pow)
    bin_hz = target_fs / fft_size
    n_bins = fft_size // 2 + 1

    starts = list(range(0, len(uav) - fft_size + 1, hop))
    centers = [uts[s + fft_size // 2] for s in starts]
    speeds_ms = interpolate_series(loc_t, loc_speed_ms, centers, max_gap_s=5.0)

    buckets = ("stopped", "urban_20_55", "highway_70p")
    acc = {b: [0.0] * n_bins for b in buckets}
    cnt = {b: 0 for b in buckets}

    for idx_w, s in enumerate(starts):
        sp = speeds_ms[idx_w]
        if sp is None:
            continue
        kmh = sp * 3.6
        if kmh < 1.5:
            b = "stopped"
        elif 20.0 <= kmh < 55.0:
            b = "urban_20_55"
        elif kmh >= 70.0:
            b = "highway_70p"
        else:
            continue
        seg = uav[s : s + fft_size]
        m = sum(seg) / fft_size
        buf = [complex((seg[k] - m) * hann[k], 0.0) for k in range(fft_size)]
        spec = _fft_radix2(buf)
        cnt[b] += 1
        ab = acc[b]
        for k in range(n_bins):
            ab[k] += (spec[k].real ** 2 + spec[k].imag ** 2) * norm

    out: Dict[str, object] = {"target_fs_hz": target_fs, "bin_hz": round(bin_hz, 4)}
    for b in buckets:
        if cnt[b] == 0:
            continue
        ms = [v / cnt[b] for v in acc[b]]

        def band_stats(f_lo: float, f_hi: float) -> Tuple[float, float, float]:
            k0 = max(1, int(math.floor(f_lo / bin_hz)))
            k1 = min(n_bins - 1, int(math.ceil(f_hi / bin_hz)))
            if k1 <= k0:
                return 0.0, 0.0, 0.0
            bk = max(range(k0, k1 + 1), key=lambda k: ms[k])
            rms = math.sqrt(max(0.0, sum(ms[k0 : k1 + 1])))
            pk_f = bk * bin_hz
            if k0 < bk < k1:
                y0, y1, y2 = ms[bk - 1], ms[bk], ms[bk + 1]
                denom = y0 - 2 * y1 + y2
                if abs(denom) > 1e-12:
                    delta = 0.5 * (y0 - y2) / denom
                    if -0.5 <= delta <= 0.5:
                        pk_f = (bk + delta) * bin_hz
            med = statistics.median(ms[k0 : k1 + 1])
            sharp = ms[bk] / max(med, 1e-12)
            return round(pk_f, 3), round(rms, 4), round(sharp, 2)

        sprung_pk, _, sprung_sh = band_stats(0.7, 2.5)
        whop_pk, _, whop_sh = band_stats(9.0, 18.0)
        _, rms_1_2, _ = band_stats(1.0, 2.0)
        _, rms_2_4, _ = band_stats(2.0, 4.0)
        _, rms_4_8, _ = band_stats(4.0, 8.0)
        pk_10_20, rms_10_20, sh_10_20 = band_stats(10.0, 19.5)

        out[b] = {
            "windows": cnt[b],
            "sprung_peak_hz": sprung_pk,
            "sprung_sharpness": sprung_sh,
            "wheel_hop_peak_hz": whop_pk,
            "wheel_hop_sharpness": whop_sh,
            "rms_1_2": rms_1_2,
            "rms_2_4": rms_2_4,
            "rms_4_8": rms_4_8,
            "rms_10_20": rms_10_20,
            "ratio_1_2_to_2_4": round(rms_1_2 / max(rms_2_4, 1e-6), 3),
            "ratio_4_8_to_10_20": round(rms_4_8 / max(rms_10_20, 1e-6), 3),
            "peak_10_20_hz": pk_10_20,
            "peak_10_20_sharpness": sh_10_20,
        }
    return out


def _bump_ringdown(
    ts: List[float],
    av: List[float],
    loc_t: List[float],
    loc_speed_ms: List[float],
    target_fs: float = 40.0,
) -> Dict[str, object]:
    """Measure post-bump body bounce frequency, rebound ratio, and settle time on uniform 40 Hz grid."""
    uts, uav = resample_uniform(ts, av, target_fs=target_fs)
    n = len(uav)
    if n < int(target_fs * 10):
        return {"count": 0, "median_bounce_hz": None, "median_rebound_ratio": None, "median_settle_s": None}

    win = max(3, int(round(target_fs * 0.16)))
    half = win // 2
    csum = [0.0] * (n + 1)
    for i in range(n):
        csum[i + 1] = csum[i] + uav[i]
    av_lp = [
        (csum[min(n, i + half + 1)] - csum[max(0, i - half)])
        / (min(n, i + half + 1) - max(0, i - half))
        for i in range(n)
    ]

    peaks: List[int] = []
    min_sep = int(target_fs * 4.0)
    last_pk = -min_sep
    for i in range(int(target_fs * 2), n - int(target_fs * 3)):
        if abs(uav[i]) >= 2.5 and (i - last_pk) >= min_sep:
            j_end = min(n - int(target_fs * 2.5), i + int(target_fs * 0.5))
            pk_i = max(range(i, j_end), key=lambda k: abs(uav[k]))
            peaks.append(pk_i)
            last_pk = pk_i

    if not peaks:
        return {"count": 0, "median_bounce_hz": None, "median_rebound_ratio": None, "median_settle_s": None}

    pk_speeds = interpolate_series(loc_t, loc_speed_ms, [uts[i] for i in peaks], max_gap_s=5.0)
    bounce_freqs, rebound_ratios, settle_times = [], [], []
    n_post = int(target_fs * 2.5)

    for pk_i, sp in zip(peaks, pk_speeds):
        if sp is None or not (15.0 <= sp * 3.6 <= 55.0):
            continue
        seg = av_lp[pk_i : pk_i + n_post]
        if len(seg) < int(target_fs * 2.0):
            continue
        peak_lp = max(abs(x) for x in seg[: int(target_fs * 0.4)])
        if peak_lp < 0.8:
            continue

        zcs = []
        for k in range(int(target_fs * 0.08), min(len(seg) - 1, int(target_fs * 2.0))):
            if seg[k] * seg[k + 1] <= 0 and (seg[k] != 0 or seg[k + 1] != 0):
                zcs.append(k / target_fs)
        if len(zcs) >= 3:
            period = zcs[2] - zcs[0]
            if 0.35 <= period <= 1.5:
                bounce_freqs.append(1.0 / period)

        init_idx = max(range(int(target_fs * 0.35)), key=lambda k: abs(seg[k]))
        init_val = seg[init_idx]
        opp_seg = seg[int(target_fs * 0.25) : int(target_fs * 1.0)]
        opp_pk = (-min(opp_seg)) if init_val > 0 else max(opp_seg)
        if opp_pk > 0:
            rebound_ratios.append(opp_pk / abs(init_val))

        st = 0.0
        for k, val in enumerate(seg):
            if abs(val) > 0.35:
                st = k / target_fs
        settle_times.append(st)

    return {
        "count": len(settle_times),
        "median_bounce_hz": round(statistics.median(bounce_freqs), 3) if bounce_freqs else None,
        "median_rebound_ratio": round(statistics.median(rebound_ratios), 3) if rebound_ratios else None,
        "median_settle_s": round(statistics.median(settle_times), 3) if settle_times else None,
    }


def compute_tilt_compliance(
    gt_w: List[float],
    wx: List[float],
    wy: List[float],
    wz: List[float],
    grav_t: List[float],
    gx: List[float],
    gy: List[float],
    gz: List[float],
    accel_t: List[float],
    ax: List[float],
    ay: List[float],
    az: List[float],
    loc_t: List[float],
    loc_speed_ms: List[float],
) -> Dict[str, object]:
    """Mount-orientation-agnostic roll & pitch compliance (|omega_tilt| / |a_horiz|).

    Projects Gyroscope onto Gravity (yaw) and perpendicular to Gravity (roll+pitch tilt rate).
    Avoids using Gravity.csv tilt angle, which tracks apparent gravity (atan(a_lat/g) ~ 45 deg/g)
    rather than true body roll.
    """
    if len(gt_w) < 50 or len(grav_t) < 50 or len(accel_t) < 50:
        return {"available": False}

    t_start = max(gt_w[0], grav_t[0], accel_t[0])
    t_end = min(gt_w[-1], grav_t[-1], accel_t[-1])
    if t_end - t_start < 10.0:
        return {"available": False}

    dt = 0.1
    n_grid = int((t_end - t_start) / dt)
    grid_t = [t_start + i * dt for i in range(n_grid)]
    speeds = interpolate_series(loc_t, loc_speed_ms, grid_t, max_gap_s=5.0)

    iw = ig = ia = 0
    nw, ng, na = len(gt_w), len(grav_t), len(accel_t)
    corner_ratios: List[float] = []
    straight_ratios: List[float] = []

    for idx, t in enumerate(grid_t):
        sp = speeds[idx]
        if sp is None or sp * 3.6 < 15.0:
            continue
        while iw + 1 < nw and abs(gt_w[iw + 1] - t) <= abs(gt_w[iw] - t):
            iw += 1
        while ig + 1 < ng and abs(grav_t[ig + 1] - t) <= abs(grav_t[ig] - t):
            ig += 1
        while ia + 1 < na and abs(accel_t[ia + 1] - t) <= abs(accel_t[ia] - t):
            ia += 1

        gn = math.sqrt(gx[ig] ** 2 + gy[ig] ** 2 + gz[ig] ** 2)
        if gn < 1e-6:
            continue
        ux, uy, uz = gx[ig] / gn, gy[ig] / gn, gz[ig] / gn

        av = ax[ia] * ux + ay[ia] * uy + az[ia] * uz
        ah = math.sqrt(max(0.0, (ax[ia] - av * ux) ** 2 + (ay[ia] - av * uy) ** 2 + (az[ia] - av * uz) ** 2))
        if ah < 1.2:
            continue

        wyaw = wx[iw] * ux + wy[iw] * uy + wz[iw] * uz
        wtilt = math.sqrt(max(0.0, (wx[iw] - wyaw * ux) ** 2 + (wy[iw] - wyaw * uy) ** 2 + (wz[iw] - wyaw * uz) ** 2))
        yaw_dps = abs(math.degrees(wyaw))
        tilt_dps = math.degrees(wtilt)

        if yaw_dps >= 6.0:
            corner_ratios.append(tilt_dps / ah)
        elif yaw_dps <= 2.0:
            straight_ratios.append(tilt_dps / ah)

    return {
        "available": True,
        "corner_n": len(corner_ratios),
        "corner_roll_dps_per_ms2": round(statistics.median(corner_ratios), 3) if len(corner_ratios) >= 10 else None,
        "straight_n": len(straight_ratios),
        "straight_pitch_dps_per_ms2": round(statistics.median(straight_ratios), 3) if len(straight_ratios) >= 10 else None,
    }


def analyze_vehicle_fingerprint(zip_path: Path | str, target_fs: float = 40.0) -> Dict[str, object]:
    """Compute a privacy-safe vehicle-characteristic fingerprint from one ZIP dump."""
    path = Path(zip_path)
    rec = load_recording(path)
    source = _detect_source(path)
    ts, av, ah = _decompose_accel(rec)
    samp = audit_sampling(ts)
    quant = detect_quantization(rec.accel_z)
    handling = detect_handling(path)
    psd = _uniform_psd_summary(ts, av, rec.loc_t, rec.loc_speed_ms, target_fs=target_fs)
    bump = _bump_ringdown(ts, av, rec.loc_t, rec.loc_speed_ms, target_fs=target_fs)
    gt_w, wx, wy, wz = _read_gyro(path)
    compliance = compute_tilt_compliance(
        gt_w, wx, wy, wz,
        rec.grav_t, rec.grav_x, rec.grav_y, rec.grav_z,
        rec.accel_t, rec.accel_x, rec.accel_y, rec.accel_z,
        rec.loc_t, rec.loc_speed_ms,
    )

    aliasing_note = None
    if samp["mean_hz"] < 55.0:
        aliasing_note = (
            f"Effective IMU rate is {samp['mean_hz']} Hz (Nyquist ~{samp['mean_hz']/2:.1f} Hz); "
            "4-cyl ICE idle firing frequencies (23–30 Hz) will alias into 15–22 Hz."
        )

    return {
        "file": path.name,
        "duration_min": round(rec.streams["Accelerometer"].span_s / 60.0, 1),
        "quality": {
            "source": source,
            "mean_hz": samp["mean_hz"],
            "median_hz": samp["median_hz"],
            "frame_drop_pct": samp["frame_drop_pct"],
            "quantization_step_ms2": quant["min_nonzero_step_ms2"],
            "exact_dup_pct": quant["exact_dup_pct"],
            "handling_events": len(handling.get("handling_windows", [])),
        },
        "psd_uniform": psd,
        "bump_ringdown": bump,
        "body_compliance": compliance,
        "aliasing_note": aliasing_note,
        "disclaimer": (
            "Phone-derived IMU proxies only (NOT seat/floor ISO 2631-1). "
            "Compare high-frequency RMS only within the same capture tier (native vs PWA) "
            "and check quantization_step_ms2."
        ),
    }
