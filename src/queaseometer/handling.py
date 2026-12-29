"""Detect phone pickup, carrying, and mid-ride handling from Gyroscope pitch/roll + Gravity.

Empirically calibrated across 6 local Sensor Logger dumps (~127 min total):
  - Clean flat-mounted driving (5 drives, ~104 min): per-second max pitch/roll <= 0.423 rad/s
    (0 seconds > 0.6 rad/s; normal car turns are mostly yaw around phone Z).
  - Real pickup/carry recording (2026-12-20_02-38-09): pitch/roll spikes to 1.09-12.87 rad/s
    with resting gravity tilt shifting to 104 deg at the end.

Never commit raw dumps or derived JSON reports under reports/.
"""

from __future__ import annotations

import csv
import io
import math
import zipfile
from pathlib import Path
from typing import Dict, List, Optional, Tuple

from .loader import format_mmss


def _median(values: List[float]) -> float:
    if not values:
        return 0.0
    s = sorted(values)
    return s[len(s) // 2]


def detect_handling_windows_from_series(
    sec_max_pr: Dict[int, float],
    duration_s: float,
    pr_threshold_rad_s: float = 0.85,
    merge_gap_s: float = 6.0,
    pad_s: float = 2.0,
    edge_margin_s: float = 30.0,
) -> Dict[str, object]:
    """Pure deterministic cluster detector over per-second max pitch/roll (rad/s)."""
    flagged = sorted(s for s, v in sec_max_pr.items() if v >= pr_threshold_rad_s)
    clusters: List[List[float]] = []
    for s in flagged:
        if clusters and s <= clusters[-1][1] + merge_gap_s:
            clusters[-1][1] = float(s)
        else:
            clusters.append([float(s), float(s)])

    # Check if two trailing/leading clusters are close enough to form a single trim zone
    windows: List[Dict[str, object]] = []
    for a, b in clusters:
        s0 = max(0.0, a - pad_s)
        s1 = min(duration_s, b + 1.0 + pad_s)
        peak = max((sec_max_pr.get(sec, 0.0) for sec in range(int(a), int(b) + 1)), default=0.0)
        if s0 <= edge_margin_s:
            kind = "start_trim"
        elif s1 >= duration_s - edge_margin_s:
            kind = "end_trim"
        else:
            kind = "mid_ride_handling"
        windows.append(
            {
                "start_s": round(s0, 1),
                "end_s": round(s1, 1),
                "duration_s": round(s1 - s0, 1),
                "mmss_start": format_mmss(s0),
                "mmss_end": format_mmss(s1),
                "peak_pr_rad_s": round(peak, 2),
                "kind": kind,
            }
        )

    # Compute suggested trim bounds (start_trim extends trim_start_s; end_trim pulls trim_end_s in)
    trim_start_s = 0.0
    trim_end_s = round(duration_s, 1)
    for w in windows:
        if w["kind"] == "start_trim":
            trim_start_s = max(trim_start_s, float(w["end_s"]))
    # For trailing handling, pull trim_end_s back to the earliest cluster connected to the end
    end_wins = [w for w in windows if w["kind"] == "end_trim"]
    if end_wins:
        trim_end_s = min(trim_end_s, float(end_wins[0]["start_s"]))
        # Also absorb any mid-ride handling cluster sitting within 30s before the end trim
        for w in reversed(windows):
            if w["kind"] == "mid_ride_handling" and float(w["end_s"]) >= trim_end_s - 30.0:
                w["kind"] = "end_trim"
                trim_end_s = float(w["start_s"])

    if trim_end_s < trim_start_s:
        trim_start_s, trim_end_s = 0.0, round(duration_s, 1)

    prs = sorted(sec_max_pr.values()) if sec_max_pr else [0.0]
    p95 = prs[int(len(prs) * 0.95)] if len(prs) > 1 else prs[0]
    return {
        "duration_s": round(duration_s, 1),
        "trim_start_s": round(trim_start_s, 1),
        "trim_end_s": round(trim_end_s, 1),
        "trimmed_duration_s": round(max(0.0, trim_end_s - trim_start_s), 1),
        "trimmed_seconds_total": round(max(0.0, duration_s - (trim_end_s - trim_start_s)), 1),
        "has_handling": len(windows) > 0,
        "gyro_pr_p95_rad_s": round(p95, 3),
        "gyro_pr_max_rad_s": round(prs[-1], 3),
        "pr_threshold_rad_s": pr_threshold_rad_s,
        "handling_windows": windows,
    }


def detect_handling(
    zip_path: Path | str,
    pr_threshold_rad_s: float = 0.85,
    merge_gap_s: float = 6.0,
    pad_s: float = 2.0,
    edge_margin_s: float = 30.0,
    stride: int = 5,
) -> Dict[str, object]:
    """Read Gyroscope.csv & Gravity.csv from a Sensor Logger ZIP and detect handling/trim bounds."""
    path = Path(zip_path)
    sec_max_pr: Dict[int, float] = {}
    duration_s = 0.0
    start_tilt_deg: Optional[float] = None
    end_tilt_deg: Optional[float] = None

    with zipfile.ZipFile(path) as zf:
        names = set(zf.namelist())
        if "Gyroscope.csv" in names:
            with zf.open("Gyroscope.csv") as f:
                r = csv.reader(io.TextIOWrapper(f, encoding="utf-8", errors="replace"))
                h = next(r, [])
                if h:
                    it = h.index("seconds_elapsed")
                    ix, iy = h.index("x"), h.index("y")
                    for i, row in enumerate(r):
                        if stride > 1 and i % stride != 0:
                            continue
                        try:
                            t = float(row[it])
                            x, y = float(row[ix]), float(row[iy])
                            pr = math.sqrt(x * x + y * y)
                            s = int(t)
                            if pr > sec_max_pr.get(s, 0.0):
                                sec_max_pr[s] = pr
                            if t > duration_s:
                                duration_s = t
                        except (ValueError, IndexError):
                            continue

        if "Gravity.csv" in names and duration_s > 0.0:
            gts: List[float] = []
            gxs: List[float] = []
            gys: List[float] = []
            gzs: List[float] = []
            with zf.open("Gravity.csv") as f:
                r = csv.reader(io.TextIOWrapper(f, encoding="utf-8", errors="replace"))
                h = next(r, [])
                if h:
                    it = h.index("seconds_elapsed")
                    ix, iy, iz = h.index("x"), h.index("y"), h.index("z")
                    for i, row in enumerate(r):
                        if i % 20 != 0:
                            continue
                        try:
                            gts.append(float(row[it]))
                            gxs.append(float(row[ix]))
                            gys.append(float(row[iy]))
                            gzs.append(float(row[iz]))
                        except (ValueError, IndexError):
                            continue
            if gts:
                n = len(gts)
                lo, hi = n // 4, max(n // 4 + 1, 3 * n // 4)
                bx, by, bz = _median(gxs[lo:hi]), _median(gys[lo:hi]), _median(gzs[lo:hi])
                bnorm = math.sqrt(bx * bx + by * by + bz * bz)

                def tilt(ax: float, ay: float, az: float) -> float:
                    anorm = math.sqrt(ax * ax + ay * ay + az * az)
                    if anorm < 1e-6 or bnorm < 1e-6:
                        return 0.0
                    c = max(-1.0, min(1.0, (ax * bx + ay * by + az * bz) / (anorm * bnorm)))
                    return round(math.degrees(math.acos(c)), 1)

                sx = [x for t, x in zip(gts, gxs) if t <= 10.0]
                sy = [y for t, y in zip(gts, gys) if t <= 10.0]
                sz = [z for t, z in zip(gts, gzs) if t <= 10.0]
                ex = [x for t, x in zip(gts, gxs) if t >= duration_s - 10.0]
                ey = [y for t, y in zip(gts, gys) if t >= duration_s - 10.0]
                ez = [z for t, z in zip(gts, gzs) if t >= duration_s - 10.0]
                if sx:
                    start_tilt_deg = tilt(_median(sx), _median(sy), _median(sz))
                if ex:
                    end_tilt_deg = tilt(_median(ex), _median(ey), _median(ez))

    res = detect_handling_windows_from_series(
        sec_max_pr=sec_max_pr,
        duration_s=duration_s,
        pr_threshold_rad_s=pr_threshold_rad_s,
        merge_gap_s=merge_gap_s,
        pad_s=pad_s,
        edge_margin_s=edge_margin_s,
    )
    res["file"] = path.name
    res["start_tilt_deg"] = start_tilt_deg
    res["end_tilt_deg"] = end_tilt_deg
    return res
