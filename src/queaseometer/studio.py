"""Generate the unified, Android-styled Quease-o-meter Studio HTML prototype.

Supports:
  - Tablet / Desktop Mode (default >720px): persistent left Navigation Rail + Journeys sidebar
  - Mobile Mode (Dev toggle or real <=720px viewport): pinned Bottom Navigation Bar + compact top Journey strip
  - Multi-mode Journeys: Car, Bus, and Train (mode filter, per-journey switcher persisted in localStorage, mode-aware labels)
  - Journey Inner Tabs: Overview, Path & Map (comfort-colored live-synced OneMap path), Timeline (touch scrub + zoom + Landscape Expand), Compare
  - Dark / Light themes (syncs OneMap Night / Default tiles automatically)

NEVER commit the generated HTML under reports/ (gitignored — contains local trip coords).
"""

from __future__ import annotations

import json
from collections import defaultdict
from pathlib import Path
from typing import Dict, List, Optional, Tuple

from .geodata import GEO_CACHE_DIR, wgs84_to_svy21
from .map_view import _load_infra_in_bbox, _load_trip_wgs84, svy21_to_wgs84
from .segments import cluster_shared_cells, load_road_name_cache, resolve_corridor_name, unlock_tier

VALID_MODES = ("car", "bus", "train")

STATIC_DIR = Path(__file__).parent / "static"


def _load_template() -> str:
    html = (STATIC_DIR / "studio.html").read_text(encoding="utf-8")
    css = (STATIC_DIR / "studio.css").read_text(encoding="utf-8")
    js = (STATIC_DIR / "studio.js").read_text(encoding="utf-8")
    return html.replace("__STUDIO_CSS__", css).replace("__STUDIO_JS__", js)


def _load_opt(path: Optional[Path]) -> Optional[Dict[str, object]]:
    if path and Path(path).exists():
        return json.loads(Path(path).read_text(encoding="utf-8"))
    return None


def _build_map_payload(
    zip_trips: List[Tuple[str, str, str, Path]],
    cell_m: float = 60.0,
    min_trips: int = 2,
    min_length_m: int = 180,
    geo_dir: Path = GEO_CACHE_DIR,
) -> Dict[str, object]:
    trip_entries = []
    all_lats: List[float] = []
    all_lons: List[float] = []
    cell_trips: Dict[Tuple[int, int], set] = defaultdict(set)

    for tid, label, color, zp in zip_trips:
        _name, pts = _load_trip_wgs84(Path(zp))
        trip_entries.append({"id": tid, "label": label, "color": color, "pts": pts})
        for idx_p, (lat, lon, _sp, t) in enumerate(pts):
            all_lats.append(lat)
            all_lons.append(lon)
            prev_gap = idx_p > 0 and (t - pts[idx_p - 1][3]) > 5.0
            next_gap = idx_p + 1 < len(pts) and (pts[idx_p + 1][3] - t) > 5.0
            if prev_gap or next_gap:
                continue
            e, n = wgs84_to_svy21(lat, lon)
            cell_trips[(int(e // cell_m), int(n // cell_m))].add(tid)

    road_cache = load_road_name_cache()
    clustered = cluster_shared_cells(cell_trips, cell_m=cell_m, min_trips=min_trips, min_length_m=min_length_m)
    segments = []
    for rank, item in enumerate(clustered, start=1):
        comp = item["comp"]
        t_in = item["trip_ids"]
        approx_len_m = int(item["approx_length_m"])
        cell_latlons = []
        for cx, cy in comp:
            lat, lon = svy21_to_wgs84((cx + 0.5) * cell_m, (cy + 0.5) * cell_m)
            cell_latlons.append([round(lat, 6), round(lon, 6)])
        slats = [p[0] for p in cell_latlons]
        slons = [p[1] for p in cell_latlons]
        name_info = resolve_corridor_name(comp, approx_len_m, rank, road_cache)
        segments.append(
            {
                "id": item["segment_id"],
                "display_name": name_info["display_name"],
                "road_names": name_info["road_names"],
                "name_source": name_info["name_source"],
                "trip_ids": t_in,
                "n_trips": len(t_in),
                "approx_length_m": approx_len_m,
                "tier": unlock_tier(len(t_in))["tier"],
                "cells": cell_latlons,
                "center": [round(sum(slats) / len(slats), 6), round(sum(slons) / len(slons), 6)],
                "bounds": [min(slats) - 0.001, max(slats) + 0.001, min(slons) - 0.001, max(slons) + 0.001],
            }
        )
    if all_lats and all_lons:
        e_lo, n_lo = wgs84_to_svy21(min(all_lats) - 0.005, min(all_lons) - 0.005)
        e_hi, n_hi = wgs84_to_svy21(max(all_lats) + 0.005, max(all_lons) + 0.005)
        infra = _load_infra_in_bbox(geo_dir, min(e_lo, e_hi), max(e_lo, e_hi), min(n_lo, n_hi), max(n_lo, n_hi))
        bounds = {"lat_min": min(all_lats), "lat_max": max(all_lats), "lon_min": min(all_lons), "lon_max": max(all_lons)}
    else:
        infra = {"RoadHump": [], "SpeedRegulatingStrip": [], "TrafficLight": []}
        bounds = {"lat_min": 1.30, "lat_max": 1.40, "lon_min": 103.75, "lon_max": 103.90}
    return {
        "bounds": bounds,
        "trips": trip_entries,
        "segments": segments,
        "infra": infra,
    }


def build_studio_html(
    trips: List[Tuple[str, str, Path, Path]],
    out_path: Path | str,
    extras: Optional[Dict[str, Dict[str, object]]] = None,
    segments_path: Optional[Path] = None,
    zip_trips: Optional[List[Tuple[str, str, str, Path]]] = None,
) -> Path:
    """Build Android-styled Tablet/Mobile Quease-o-meter Studio HTML with Journeys & Car/Bus/Train modes."""
    extras = extras or {}
    data: Dict[str, object] = {}
    for key, label, rpath, apath in trips:
        r = json.loads(Path(rpath).read_text(encoding="utf-8"))
        a = json.loads(Path(apath).read_text(encoding="utf-8"))
        ex = extras.get(key, {})
        drv = _load_opt(ex.get("driver")) if isinstance(ex.get("driver"), (str, Path)) else None
        vib = _load_opt(ex.get("vib")) if isinstance(ex.get("vib"), (str, Path)) else None
        inf = _load_opt(ex.get("infra")) if isinstance(ex.get("infra"), (str, Path)) else None
        hnd_raw = ex.get("handling")
        hnd = hnd_raw if isinstance(hnd_raw, dict) else (_load_opt(hnd_raw) if isinstance(hnd_raw, (str, Path)) else None)
        raw_mode = str(ex.get("mode", "car")).lower()
        mode = raw_mode if raw_mode in VALID_MODES else "car"

        amap = {int(x["t"]): x for x in a["timeline"]}
        rows = []
        for pt in r["timeline"]:
            sec = int(round(float(pt["t"])))
            au = amap.get(sec)
            dba = au["dbfs_a"] if au else None
            low = au["low_db"] if au else None
            sp = 1 if (au and au["label"] == "speech_or_sound") else 0
            rows.append([sec, pt["kmh"], pt["nausea_proxy"], pt["fast_score"], pt["slow_score"], dba, low, sp, pt.get("puke_load_pct", 0.0)])

        n_tot = max(1, len(a["timeline"]))
        n_sp = int(a["class_counts_s"].get("speech_or_sound", 0))
        vib_urban = (vib.get("buckets", {}).get("urban_20_55", {}).get("median_rms_ms2", {}) if vib else {})
        data[key] = {
            "label": label,
            "mode": mode,
            "file": r["file"],
            "duration_s": len(rows),
            "summary": r["summary"],
            "idle_floor": a.get("idle_floor_dbfs_a"),
            "speech_pct": round(100.0 * n_sp / n_tot, 1),
            "speech_s": n_sp,
            "bins": a["speed_bins"],
            "top_moments": r["top_moments"][:6],
            "driver_style": drv.get("driver_style") if drv else None,
            "alignment": drv.get("alignment") if drv else None,
            "liftoff_decel": drv.get("liftoff_decel") if drv else None,
            "vib_urban": vib_urban,
            "infra": inf,
            "handling": hnd,
            "rows": rows,
        }

    map_payload = _build_map_payload(zip_trips) if zip_trips else {
        "bounds": {"lat_min": 1.30, "lat_max": 1.40, "lon_min": 103.75, "lon_max": 103.90},
        "trips": [],
        "segments": [],
        "infra": {"RoadHump": [], "SpeedRegulatingStrip": [], "TrafficLight": []},
    }
    html = (
        _load_template()
        .replace("__STUDIO_DATA__", json.dumps(data, separators=(",", ":")))
        .replace("__MAP_DATA__", json.dumps(map_payload, separators=(",", ":")))
    )
    out = Path(out_path)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(html, encoding="utf-8")
    return out
