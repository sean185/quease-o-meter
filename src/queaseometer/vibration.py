"""Offline Welch PSD / FFT vibration band-RMS analysis on vertical acceleration.

Targets ride-comfort, suspension, and tyre-specific frequency bands using
1024-sample (~10.24 s at 100 Hz) 50%-overlapping Hann windows.

Automatically resamples irregular-dt streams (e.g. browser PWA captures with
dropped frames) onto a uniform time grid before FFT so dropped frames never
stretch frequencies upward.
"""

from __future__ import annotations

import math
import statistics
from pathlib import Path
from typing import Dict, List, Optional, Tuple

from .audio import _fft_radix2
from .events import Biquad
from .loader import interpolate_series, load_recording

VIB_BANDS: List[Tuple[str, float, float]] = [
    ("heave_0.5_1Hz", 0.5, 1.0),
    ("body_float_1_2Hz", 1.0, 2.0),
    ("chassis_2_4Hz", 2.0, 4.0),
    ("torso_res_4_8Hz", 4.0, 8.0),
    ("tyre_harsh_10_20Hz", 10.0, 20.0),
    ("texture_20_45Hz", 20.0, 45.0),
]


def audit_sampling(ts: List[float]) -> Dict[str, float]:
    """Compare median dt rate vs effective mean rate to detect browser frame drops."""
    n = len(ts)
    if n < 2:
        return {"mean_hz": 0.0, "median_hz": 0.0, "frame_drop_pct": 0.0, "rate_ratio": 1.0}
    span = max(ts[-1] - ts[0], 1e-6)
    mean_hz = (n - 1) / span
    dts = [ts[i + 1] - ts[i] for i in range(n - 1) if ts[i + 1] > ts[i]]
    if not dts:
        return {"mean_hz": mean_hz, "median_hz": 0.0, "frame_drop_pct": 0.0, "rate_ratio": 1.0}
    med_dt = statistics.median(dts)
    med_hz = (1.0 / med_dt) if med_dt > 0 else mean_hz
    drop_pct = 100.0 * sum(1 for d in dts if d > 1.5 * med_dt) / len(dts)
    ratio = (med_hz / mean_hz) if mean_hz > 1e-6 else 1.0
    return {
        "mean_hz": round(mean_hz, 2),
        "median_hz": round(med_hz, 2),
        "frame_drop_pct": round(drop_pct, 1),
        "rate_ratio": round(ratio, 3),
    }


def resample_uniform(
    ts: List[float],
    vs: List[float],
    target_fs: float,
    max_gap_s: float = 0.25,
) -> Tuple[List[float], List[float]]:
    """Linearly resample a sorted time series onto a uniform grid at target_fs Hz.

    Applies a zero-phase Butterworth anti-aliasing low-pass filter at 0.45 * target_fs
    when downsampling (src_fs > 1.1 * target_fs) to prevent 20-45 Hz road texture
    from aliasing into 8-20 Hz.
    """
    n_src = len(ts)
    if n_src < 2 or target_fs <= 0:
        return list(ts), list(vs)
    t0, t1 = ts[0], ts[-1]
    span = max(t1 - t0, 1e-6)
    src_fs = (n_src - 1) / span
    src_v = vs
    if src_fs > target_fs * 1.1 and n_src >= 16:
        fc = max(1.0, min(target_fs * 0.45, src_fs * 0.45))
        fwd = Biquad.lowpass(fc, src_fs)
        tmp = [fwd.step(v) for v in vs]
        bwd = Biquad.lowpass(fc, src_fs)
        rev = [bwd.step(v) for v in reversed(tmp)]
        rev.reverse()
        src_v = rev
    dt = 1.0 / target_fs
    n = int((t1 - t0) / dt) + 1
    grid_t = [t0 + i * dt for i in range(n)]
    interp = interpolate_series(ts, src_v, grid_t, max_gap_s=max_gap_s)
    clean_v = [v if v is not None else 0.0 for v in interp]
    return grid_t, clean_v


def _vertical_accel(rec) -> Tuple[List[float], List[float], float]:
    n = len(rec.accel_t)
    ng = len(rec.grav_t)
    gi = 0
    ts: List[float] = []
    av: List[float] = []
    for i in range(n):
        t = rec.accel_t[i]
        ax, ay, az = rec.accel_x[i], rec.accel_y[i], rec.accel_z[i]
        if ng > 0:
            while gi + 1 < ng and abs(rec.grav_t[gi + 1] - t) <= abs(rec.grav_t[gi] - t):
                gi += 1
            gx, gy, gz = rec.grav_x[gi], rec.grav_y[gi], rec.grav_z[gi]
            gn = math.sqrt(gx * gx + gy * gy + gz * gz)
            if gn > 1e-6:
                val = (ax * gx + ay * gy + az * gz) / gn
            else:
                val = 0.0
        else:
            val = az
        ts.append(t)
        av.append(val)
    fs = rec.streams["Accelerometer"].hz or 100.0
    return ts, av, fs


def analyze_vibration_bands(
    zip_path: Path | str,
    fft_size: int = 1024,
    gps_gap_s: float = 5.0,
    uniform_resample: bool = True,
    target_fs: Optional[float] = None,
) -> Dict[str, object]:
    """Compute Welch-style vertical acceleration band RMS overall and by speed regime."""
    rec = load_recording(zip_path)
    ts, av, fs = _vertical_accel(rec)
    samp = audit_sampling(ts)

    resampled = False
    if uniform_resample and len(ts) >= 2:
        irregular = abs(samp["rate_ratio"] - 1.0) > 0.02 or samp["frame_drop_pct"] > 5.0
        if target_fs is not None:
            fs = float(target_fs)
            ts, av = resample_uniform(ts, av, fs)
            resampled = True
        elif irregular:
            # Resample to a clean uniform rate <= effective mean_hz so dropped frames never stretch frequencies
            fs = float(max(20.0, min(samp["median_hz"], math.floor(samp["mean_hz"]))))
            ts, av = resample_uniform(ts, av, fs)
            resampled = True
            if fs < 65.0 and fft_size > 512:
                fft_size = 512

    if len(av) < fft_size:
        return {"error": f"need at least {fft_size} samples"}

    hop = fft_size // 2
    hann = [0.5 * (1.0 - math.cos(2.0 * math.pi * i / (fft_size - 1))) for i in range(fft_size)]
    win_pow = sum(w * w for w in hann)
    # One-sided power scaling so sum(magsq[k]) == mean square in that band (Parseval)
    norm = 2.0 / (fft_size * win_pow)
    bin_hz = fs / fft_size
    nyquist = fs / 2.0

    def band_range(f_lo: float, f_hi: float) -> Optional[Tuple[int, int]]:
        if f_hi > nyquist * 1.01:
            return None
        lo = max(1, int(math.floor(f_lo / bin_hz)))
        hi = min(fft_size // 2, int(math.ceil(f_hi / bin_hz)))
        return lo, max(lo + 1, hi)

    ranges = {name: band_range(lo, hi) for name, lo, hi in VIB_BANDS}

    # Accumulators by bucket: 'all', 'stopped', 'urban_20_55', 'highway_70p'
    buckets = ("all", "stopped", "urban_20_55", "highway_70p")
    band_powers: Dict[str, Dict[str, List[float]]] = {
        b: {name: [] for name, _, _ in VIB_BANDS if ranges[name] is not None} for b in buckets
    }
    win_counts: Dict[str, int] = {b: 0 for b in buckets}

    # Precompute center timestamps for speed lookup
    starts = list(range(0, len(av) - fft_size + 1, hop))
    centers = [ts[s + fft_size // 2] for s in starts]
    speeds_ms = interpolate_series(rec.loc_t, rec.loc_speed_ms, centers, max_gap_s=gps_gap_s)

    for idx_w, s in enumerate(starts):
        seg = av[s : s + fft_size]
        mean_seg = sum(seg) / fft_size
        buf = [complex((seg[k] - mean_seg) * hann[k], 0.0) for k in range(fft_size)]
        spec = _fft_radix2(buf)
        magsq = [
            (spec[k].real * spec[k].real + spec[k].imag * spec[k].imag) * norm
            for k in range(fft_size // 2 + 1)
        ]

        sp_ms = speeds_ms[idx_w]
        sp_kmh: Optional[float] = (sp_ms * 3.6) if sp_ms is not None else None
        target_buckets = ["all"]
        if sp_kmh is not None:
            if sp_kmh < 2.0:
                target_buckets.append("stopped")
            elif 20.0 <= sp_kmh < 55.0:
                target_buckets.append("urban_20_55")
            elif sp_kmh >= 70.0:
                target_buckets.append("highway_70p")

        for b in target_buckets:
            win_counts[b] += 1
        for name, rng in ranges.items():
            if rng is None:
                continue
            lo, hi = rng
            pw = sum(magsq[lo:hi])
            for b in target_buckets:
                band_powers[b][name].append(pw)

    summary_by_bucket: Dict[str, Dict[str, object]] = {}
    for b in buckets:
        if win_counts[b] == 0:
            continue
        rms_map: Dict[str, Optional[float]] = {}
        med_rms_map: Dict[str, Optional[float]] = {}
        tot_p = 0.0
        for name, _, _ in VIB_BANDS:
            if ranges[name] is None:
                rms_map[name] = None
                med_rms_map[name] = None
                continue
            plist = band_powers[b][name]
            mean_p = statistics.mean(plist)
            med_p = statistics.median(plist)
            tot_p += mean_p
            rms_map[name] = round(math.sqrt(max(0.0, mean_p)), 4)
            med_rms_map[name] = round(math.sqrt(max(0.0, med_p)), 4)
        share_pct: Dict[str, Optional[float]] = {}
        for name, _, _ in VIB_BANDS:
            if ranges[name] is None:
                share_pct[name] = None
            else:
                share_pct[name] = round(100.0 * statistics.mean(band_powers[b][name]) / max(tot_p, 1e-12), 1)
        summary_by_bucket[b] = {
            "windows": win_counts[b],
            "mean_rms_ms2": rms_map,
            "median_rms_ms2": med_rms_map,
            "energy_share_pct": share_pct,
        }

    return {
        "file": rec.path.name,
        "fs_hz": round(fs, 2),
        "nyquist_hz": round(nyquist, 2),
        "resampled": resampled,
        "sampling_audit": samp,
        "fft_size": fft_size,
        "window_s": round(fft_size / fs, 2),
        "bin_hz": round(bin_hz, 3),
        "note": "Gravity-aligned vertical acceleration PSD (proxy only — phone mount placement affects 10–45 Hz transmission). Use matched speed & rigid mount for tyre/suspension A/B comparisons.",
        "buckets": summary_by_bucket,
    }
