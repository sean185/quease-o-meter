"""Speed-normalized cabin noise (dBFS) baseline calibration & anomaly detection."""

from __future__ import annotations

import math
import statistics
from typing import Dict, List, Optional, Tuple

from .loader import Recording, interpolate_series, percentile, probe_mp4_metadata

DEFAULT_SPEED_BINS: List[Tuple[str, float, float]] = [
    ("0-5 km/h (stopped/creep)", 0.0, 5.0),
    ("5-20 km/h", 5.0, 20.0),
    ("20-40 km/h", 20.0, 40.0),
    ("40-60 km/h", 40.0, 60.0),
    ("60-80 km/h", 60.0, 80.0),
    ("80-100+ km/h", 80.0, 250.0),
]


def analyze_noise_baseline(
    rec: Recording,
    gps_gap_s: float = 5.0,
    mic_gap_s: float = 1.0,
    top_n: int = 10,
    probe_mp4: bool = True,
) -> Dict[str, object]:
    """Calibrate dBFS vs. speed baseline, strictly excluding GPS and microphone gaps."""
    mp4_info = probe_mp4_metadata(rec.path) if (probe_mp4 and rec.has_mp4) else {"available": False}
    if len(rec.mic_t) < 2:
        return {
            "unit_warning": "dBFS is uncalibrated relative digital level — NOT dBA",
            "valid_samples": 0,
            "mp4": mp4_info,
        }

    speeds_ms = interpolate_series(rec.loc_t, rec.loc_speed_ms, rec.mic_t, max_gap_s=gps_gap_s)

    paired: List[Tuple[float, float, float]] = []  # (t, speed_kmh, dbfs)
    bins: Dict[str, List[float]] = {label: [] for label, _, _ in DEFAULT_SPEED_BINS}
    bin_speeds: Dict[str, List[float]] = {label: [] for label, _, _ in DEFAULT_SPEED_BINS}
    dropped_gps_gap = 0
    dropped_mic_gap = 0

    for i in range(len(rec.mic_t)):
        if i > 0 and (rec.mic_t[i] - rec.mic_t[i - 1]) > mic_gap_s:
            dropped_mic_gap += 1
        sp_ms = speeds_ms[i]
        if sp_ms is None:
            dropped_gps_gap += 1
            continue
        sp_kmh = sp_ms * 3.6
        db = rec.mic_dbfs[i]
        paired.append((rec.mic_t[i], sp_kmh, db))
        for label, lo, hi in DEFAULT_SPEED_BINS:
            if lo <= sp_kmh < hi:
                bins[label].append(db)
                bin_speeds[label].append(sp_kmh)
                break

    bin_summary = []
    fit_x: List[float] = []
    fit_y: List[float] = []
    for label, lo, hi in DEFAULT_SPEED_BINS:
        vals = bins[label]
        if not vals:
            continue
        med = percentile(vals, 50)
        p10 = percentile(vals, 10)
        p90 = percentile(vals, 90)
        mean_sp = statistics.mean(bin_speeds[label])
        bin_summary.append(
            {
                "bin": label,
                "samples": len(vals),
                "median_dbfs": round(med, 2) if med is not None else None,
                "p10_dbfs": round(p10, 2) if p10 is not None else None,
                "p90_dbfs": round(p90, 2) if p90 is not None else None,
                "spread_p90_p10_db": round(p90 - p10, 2) if (p10 is not None and p90 is not None) else None,
                "mean_kmh": round(mean_sp, 1),
            }
        )
        # Fit slope on bins with meaningful moving coverage (>= 50 samples, >= 5 km/h)
        if len(vals) >= 50 and lo >= 5.0 and med is not None:
            fit_x.append(mean_sp)
            fit_y.append(med)

    # Simple OLS on binned medians (robust against transient speech/horns)
    slope_per_10kmh: Optional[float] = None
    intercept_dbfs: Optional[float] = None
    if len(fit_x) >= 2:
        mx = statistics.mean(fit_x)
        my = statistics.mean(fit_y)
        denom = sum((x - mx) ** 2 for x in fit_x)
        if denom > 1e-9:
            slope = sum((x - mx) * (y - my) for x, y in zip(fit_x, fit_y)) / denom
            intercept_dbfs = my - slope * mx
            slope_per_10kmh = slope * 10.0

    # Detect loud-for-speed 5-second windows against linear baseline (or bin median)
    anomalies = []
    if paired:
        slope_per_kmh = (slope_per_10kmh / 10.0) if slope_per_10kmh is not None else None
        bin_med_lookup = {
            b["bin"]: b["median_dbfs"] for b in bin_summary if b["median_dbfs"] is not None
        }
        win_start = paired[0][0]
        win_rows: List[Tuple[float, float]] = []
        windows = []
        for t, sp, db in paired:
            if (t - win_start) >= 5.0 and win_rows:
                med_sp = statistics.median(r[0] for r in win_rows)
                med_db = statistics.median(r[1] for r in win_rows)
                if slope_per_kmh is not None and intercept_dbfs is not None and med_sp >= 10.0:
                    expected = intercept_dbfs + slope_per_kmh * med_sp
                else:
                    expected = None
                    for label, lo, hi in DEFAULT_SPEED_BINS:
                        if lo <= med_sp < hi:
                            expected = bin_med_lookup.get(label)
                            break
                if expected is not None:
                    windows.append(
                        {
                            "start_s": round(win_start, 1),
                            "end_s": round(t, 1),
                            "median_kmh": round(med_sp, 1),
                            "median_dbfs": round(med_db, 2),
                            "expected_dbfs": round(expected, 2),
                            "excess_db": round(med_db - expected, 2),
                        }
                    )
                win_start = t
                win_rows = []
            win_rows.append((sp, db))
        windows.sort(key=lambda w: w["excess_db"], reverse=True)
        anomalies = [w for w in windows if w["excess_db"] >= 3.0][:top_n]

    return {
        "unit_warning": "dBFS is uncalibrated relative digital level — NOT dBA; compare same phone + fixed mount only",
        "mic_rows_total": len(rec.mic_t),
        "mic_max_gap_s": round(rec.streams["Microphone"].max_gap_s, 3),
        "mic_gaps_over_1s": rec.streams["Microphone"].gaps_over_1s,
        "valid_speed_paired_samples": len(paired),
        "dropped_gps_gap_samples": dropped_gps_gap,
        "mic_gap_jumps_over_1s": dropped_mic_gap,
        "baseline_fit": {
            "method": "OLS on moving speed-bin medians (>=50 samples/bin, >=5 km/h)",
            "slope_db_per_10kmh": round(slope_per_10kmh, 3) if slope_per_10kmh is not None else None,
            "intercept_dbfs": round(intercept_dbfs, 2) if intercept_dbfs is not None else None,
        },
        "speed_bins": bin_summary,
        "loud_for_speed_windows": anomalies,
        "mp4": mp4_info,
    }
