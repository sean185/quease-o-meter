"""Zero-dependency SVY21 (EPSG:3414) Shapefile reader & LTA infrastructure matcher.

Reads RoadHump, SpeedRegulatingStrip, and TrafficSignalAspect directly from
cached ZIPs under reports/cache/geo/. Converts trip GPS coordinates into SVY21
meters strictly in memory — never prints raw trip lat/lon or SVY21 coordinates.
"""

from __future__ import annotations

import csv
import io
import math
import struct
import zipfile
from collections import defaultdict
from pathlib import Path
from typing import Dict, List, Optional, Tuple

from .events import AnalysisConfig, analyze_imu_and_events, extract_regimes
from .loader import format_mmss, load_recording

GEO_CACHE_DIR = Path("reports/cache/geo")

# Official SVY21 (EPSG:3414) / WGS84 constants (SLA Singapore)
_A = 6378137.0
_F = 1.0 / 298.257223563
_O_LAT = 1.366666666666667  # 1° 22' N
_O_LON = 103.83333333333333  # 103° 50' E
_O_N = 38744.572
_O_E = 28001.642
_K = 1.0
_E2 = 2.0 * _F - _F * _F
_E4 = _E2 * _E2
_E6 = _E4 * _E2
_A0 = 1.0 - _E2 / 4.0 - 3.0 * _E4 / 64.0 - 5.0 * _E6 / 256.0
_A2 = (3.0 / 8.0) * (_E2 + _E4 / 4.0 + 15.0 * _E6 / 128.0)
_A4 = (15.0 / 256.0) * (_E4 + 3.0 * _E6 / 4.0)
_A6 = 35.0 * _E6 / 3072.0


def _meridional_arc(lat_rad: float) -> float:
    return _A * (
        _A0 * lat_rad
        - _A2 * math.sin(2.0 * lat_rad)
        + _A4 * math.sin(4.0 * lat_rad)
        - _A6 * math.sin(6.0 * lat_rad)
    )


def wgs84_to_svy21(lat_deg: float, lon_deg: float) -> Tuple[float, float]:
    """Convert WGS84 (lat, lon) degrees to SVY21 (easting, northing) meters."""
    lat = math.radians(lat_deg)
    lon = math.radians(lon_deg)
    lat0 = math.radians(_O_LAT)
    lon0 = math.radians(_O_LON)

    s = math.sin(lat)
    c = math.cos(lat)
    t = math.tan(lat)
    t2 = t * t
    rho = _A * (1.0 - _E2) / ((1.0 - _E2 * s * s) ** 1.5)
    v = _A / math.sqrt(1.0 - _E2 * s * s)
    psi = v / rho
    dl = lon - lon0
    dl2 = dl * dl
    dl4 = dl2 * dl2

    m = _meridional_arc(lat)
    m0 = _meridional_arc(lat0)

    n_term = (
        dl2 * v * s * c / 2.0
        + dl4 * v * s * (c ** 3) * (4.0 * psi * psi + psi - t2) / 24.0
    )
    e_term = (
        dl * v * c
        + (dl ** 3) * v * (c ** 3) * (psi - t2) / 6.0
        + (dl ** 5) * v * (c ** 5) * (4.0 * (psi ** 3) * (1.0 - 6.0 * t2) + psi * psi * (1.0 + 8.0 * t2) - psi * 2.0 * t2 + t2 * t2) / 120.0
    )
    northing = _O_N + _K * (m - m0 + n_term)
    easting = _O_E + _K * e_term
    return easting, northing


def _read_shapefile_centroids(zip_path: Path) -> Tuple[int, List[Tuple[float, float]]]:
    """Return (shape_type, [(easting, northing), ...]) from first .shp inside ZIP."""
    with zipfile.ZipFile(zip_path) as zf:
        shp_name = next((n for n in zf.namelist() if n.lower().endswith(".shp")), None)
        if not shp_name:
            raise FileNotFoundError(f"No .shp found in {zip_path}")
        data = zf.read(shp_name)

    shape_type = struct.unpack("<i", data[32:36])[0]
    pos = 100
    n_bytes = len(data)
    points: List[Tuple[float, float]] = []

    while pos + 8 <= n_bytes:
        _rec_num, content_len_words = struct.unpack(">2i", data[pos : pos + 8])
        pos += 8
        content_len = content_len_words * 2
        if pos + content_len > n_bytes:
            break
        stype = struct.unpack("<i", data[pos : pos + 4])[0]
        if stype == 1 and content_len >= 20:
            # Point (X, Y)
            x, y = struct.unpack("<2d", data[pos + 4 : pos + 20])
            points.append((x, y))
        elif stype == 3 and content_len >= 44:
            # PolyLine: use bounding-box center (fast, accurate for short humps/strips!)
            xmin, ymin, xmax, ymax = struct.unpack("<4d", data[pos + 4 : pos + 36])
            points.append(((xmin + xmax) * 0.5, (ymin + ymax) * 0.5))
        pos += content_len

    return shape_type, points


class SpatialGrid:
    """Simple 2D grid index in SVY21 meters for fast nearest-neighbor lookups."""

    def __init__(self, points: List[Tuple[float, float]], cell_m: float = 100.0) -> None:
        self.cell_m = cell_m
        self.cells: Dict[Tuple[int, int], List[Tuple[float, float]]] = defaultdict(list)
        for x, y in points:
            self.cells[(int(x // cell_m), int(y // cell_m))].append((x, y))

    def nearest_dist_m(self, x: float, y: float, max_dist_m: float) -> Optional[float]:
        r_cells = int(math.ceil(max_dist_m / self.cell_m))
        cx, cy = int(x // self.cell_m), int(y // self.cell_m)
        best2 = max_dist_m * max_dist_m + 1e-6
        found = False
        for dx in range(-r_cells, r_cells + 1):
            for dy in range(-r_cells, r_cells + 1):
                for px, py in self.cells.get((cx + dx, cy + dy), ()):
                    d2 = (px - x) ** 2 + (py - y) ** 2
                    if d2 <= max_dist_m * max_dist_m and d2 < best2:
                        best2 = d2
                        found = True
        return math.sqrt(best2) if found else None


def load_lta_grids(geo_dir: Path = GEO_CACHE_DIR) -> Dict[str, SpatialGrid]:
    grids: Dict[str, SpatialGrid] = {}
    for layer in ("RoadHump", "SpeedRegulatingStrip", "TrafficLight"):
        zp = geo_dir / f"{layer}.zip"
        if zp.exists():
            _stype, pts = _read_shapefile_centroids(zp)
            grids[layer] = SpatialGrid(pts, cell_m=100.0)
    return grids


def _load_trip_svy21(zip_path: Path | str) -> List[Tuple[float, float, float, float]]:
    """Return [(t_elapsed, easting, northing, speed_kmh), ...] strictly in memory."""
    pts: List[Tuple[float, float, float, float]] = []
    with zipfile.ZipFile(zip_path) as zf:
        with zf.open("Location.csv") as f:
            reader = csv.reader(io.TextIOWrapper(f, encoding="utf-8", errors="replace"))
            header = next(reader, [])
            if not header:
                return pts
            it = header.index("seconds_elapsed")
            ila = header.index("latitude")
            ilo = header.index("longitude")
            isp = header.index("speed")
            for row in reader:
                try:
                    t = float(row[it])
                    e, n = wgs84_to_svy21(float(row[ila]), float(row[ilo]))
                    sp = max(0.0, float(row[isp])) * 3.6
                    pts.append((t, e, n, sp))
                except (ValueError, IndexError):
                    continue
    return pts


def _interp_svy21(
    gps: List[Tuple[float, float, float, float]], t_q: float, max_gap_s: float = 10.0
) -> Optional[Tuple[float, float]]:
    if not gps or t_q < gps[0][0] or t_q > gps[-1][0]:
        return None
    lo, hi = 0, len(gps) - 1
    while lo < hi:
        mid = (lo + hi) // 2
        if gps[mid][0] < t_q:
            lo = mid + 1
        else:
            hi = mid
    if lo == 0:
        return (gps[0][1], gps[0][2])
    t0, e0, n0, _ = gps[lo - 1]
    t1, e1, n1, _ = gps[lo]
    if (t1 - t0) > max_gap_s:
        return None
    alpha = (t_q - t0) / max(t1 - t0, 1e-9)
    return (e0 + alpha * (e1 - e0), n0 + alpha * (n1 - n0))


def annotate_trip_infra(
    zip_path: Path | str,
    geo_dir: Path = GEO_CACHE_DIR,
    hump_radius_m: float = 35.0,
    light_radius_m: float = 45.0,
) -> Dict[str, object]:
    """Correlate vertical bumps, stops, and route passes against LTA humps/strips/lights."""
    grids = load_lta_grids(geo_dir)
    if not grids:
        return {"error": f"No cached LTA geospatial ZIPs found in {geo_dir}"}

    rec = load_recording(zip_path)
    gps = _load_trip_svy21(zip_path)
    cfg = AnalysisConfig()
    reg = extract_regimes(rec, cfg)
    imu = analyze_imu_and_events(rec, cfg, top_n=25)

    # Count distinct mapped infrastructure features passed along the trip
    passed_humps = set()
    passed_strips = set()
    passed_lights = set()
    for _t, e, n, _sp in gps:
        if "RoadHump" in grids:
            d = grids["RoadHump"].nearest_dist_m(e, n, 22.0)
            if d is not None:
                passed_humps.add((int(e // 25), int(n // 25)))
        if "SpeedRegulatingStrip" in grids:
            d = grids["SpeedRegulatingStrip"].nearest_dist_m(e, n, 22.0)
            if d is not None:
                passed_strips.add((int(e // 25), int(n // 25)))
        if "TrafficLight" in grids:
            d = grids["TrafficLight"].nearest_dist_m(e, n, 30.0)
            if d is not None:
                passed_lights.add((int(e // 40), int(n // 40)))

    # Tag vertical bump events
    tagged_bumps = []
    bump_counts = {"road_hump": 0, "speed_strip": 0, "unmapped_bump": 0, "no_gps": 0}
    for b in imu.get("top_vertical_bumps", []):
        pos = _interp_svy21(gps, float(b["peak_t_s"]), max_gap_s=10.0)
        if pos is None:
            tag = "no_gps"
            dist = None
        else:
            dh = grids["RoadHump"].nearest_dist_m(pos[0], pos[1], hump_radius_m) if "RoadHump" in grids else None
            ds = grids["SpeedRegulatingStrip"].nearest_dist_m(pos[0], pos[1], hump_radius_m) if "SpeedRegulatingStrip" in grids else None
            if dh is not None and (ds is None or dh <= ds):
                tag = "road_hump"
                dist = round(dh, 1)
            elif ds is not None:
                tag = "speed_strip"
                dist = round(ds, 1)
            else:
                tag = "unmapped_bump"
                dist = None
        bump_counts[tag] += 1
        tagged_bumps.append(
            {
                "mmss": format_mmss(float(b["peak_t_s"])),
                "t_s": b["peak_t_s"],
                "peak_vert_ms2": b["peak"],
                "speed_kmh": b["speed_kmh"],
                "infra_tag": tag,
                "dist_m": dist,
            }
        )

    # Tag stops against mapped TrafficLight fixtures
    tagged_stops = []
    stop_counts = {"signalised_junction": 0, "other_stop": 0, "no_gps": 0}
    for s in reg.get("stops", []):
        pos = _interp_svy21(gps, float(s["t_s"]), max_gap_s=10.0)
        if pos is None:
            tag = "no_gps"
            dist = None
        else:
            dl = grids["TrafficLight"].nearest_dist_m(pos[0], pos[1], light_radius_m) if "TrafficLight" in grids else None
            if dl is not None:
                tag = "signalised_junction"
                dist = round(dl, 1)
            else:
                tag = "other_stop"
                dist = None
        stop_counts[tag] += 1
        tagged_stops.append(
            {
                "mmss": format_mmss(float(s["t_s"])),
                "t_s": s["t_s"],
                "stopped_s": s["stopped_duration_s"],
                "infra_tag": tag,
                "dist_m": dist,
            }
        )

    return {
        "file": rec.path.name,
        "layers_loaded": sorted(grids.keys()),
        "infra_corridor_approx_counts": {
            "hump_zones_passed": len(passed_humps),
            "strip_zones_passed": len(passed_strips),
            "signal_zones_passed": len(passed_lights),
        },
        "bump_tagging_counts": bump_counts,
        "tagged_bumps": tagged_bumps,
        "stop_tagging_counts": stop_counts,
        "tagged_stops": tagged_stops,
        "note": "TrafficLight fixtures locate signalised junctions only — they cannot establish light color during a pass.",
    }
