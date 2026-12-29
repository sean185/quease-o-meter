"""Recurring auto-segment discovery, N-gated unlock ladder & Epoch change-point detection.

Discovers shared Singapore road corridors visited across multiple Sensor Logger
trips in SVY21 meters (privacy-safe: reports anonymized segment IDs, lengths,
and trip counts — never raw coordinates).
"""

from __future__ import annotations

import json
import math
import os
import statistics
import urllib.parse
import urllib.request
from collections import defaultdict
from pathlib import Path
from typing import Dict, List, Optional, Set, Tuple

from .geodata import _load_trip_svy21

ROAD_NAMES_CACHE_PATH = Path("reports/cache/geo/road_names_cache.json")


def _load_env_key(name: str, env_path: Path = Path(".env")) -> Optional[str]:
    val = os.environ.get(name)
    if val:
        return val.strip()
    if not env_path.exists():
        return None
    for line in env_path.read_text(encoding="utf-8", errors="ignore").splitlines():
        line = line.strip()
        if line.startswith(f"{name}="):
            return line.split("=", 1)[1].strip().strip('"').strip("'")
    return None


def fetch_onemap_road_name(lat: float, lon: float, token: str, timeout_s: float = 5.0) -> Optional[str]:
    """Lookup road name ONLY via OneMap revgeocode (drops block/postal/building info)."""
    params = urllib.parse.urlencode({"location": f"{lat:.5f},{lon:.5f}", "buffer": 30, "addressType": "All"})
    url = f"https://www.onemap.gov.sg/api/public/revgeocode?{params}"
    req = urllib.request.Request(url, headers={"Authorization": token})
    try:
        with urllib.request.urlopen(req, timeout=timeout_s) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
        info = payload.get("GeocodeInfo") or []
        if info and isinstance(info, list):
            road = str(info[0].get("ROAD") or "").strip()
            if road and road.upper() != "NIL":
                return road.title()
    except Exception:
        return None
    return None


def cache_onemap_road_names(
    cell_latlons: List[Tuple[int, int, float, float]],
    cache_path: Path = ROAD_NAMES_CACHE_PATH,
) -> Dict[str, str]:
    """Resolve and locally cache road names for coarse SVY21 cells using ONEMAP_API_TOKEN.

    Returns the updated cache dict. If no ONEMAP_API_TOKEN is configured, returns
    the existing local cache without making any network requests.
    """
    cache = load_road_name_cache(cache_path)
    token = _load_env_key("ONEMAP_API_TOKEN")
    if not token:
        return cache
    changed = False
    for cx, cy, lat, lon in cell_latlons:
        key = f"{cx},{cy}"
        if key in cache:
            continue
        road = fetch_onemap_road_name(lat, lon, token)
        if road:
            cache[key] = road
            changed = True
    if changed:
        cache_path.parent.mkdir(parents=True, exist_ok=True)
        cache_path.write_text(json.dumps(cache, indent=2, sort_keys=True), encoding="utf-8")
    return cache


def load_road_name_cache(cache_path: Path = ROAD_NAMES_CACHE_PATH) -> Dict[str, str]:
    """Load optional local road-name cache keyed by coarse 'cx,cy' SVY21 cell."""
    if not cache_path.exists():
        return {}
    try:
        raw = json.loads(cache_path.read_text(encoding="utf-8"))
        return {str(k): str(v) for k, v in raw.items() if v} if isinstance(raw, dict) else {}
    except Exception:
        return {}


def resolve_corridor_name(
    cells: List[Tuple[int, int]],
    approx_length_m: int,
    seg_rank: int,
    road_cache: Optional[Dict[str, str]] = None,
) -> Dict[str, object]:
    """Resolve a human-readable road/corridor name from coarse SVY21 cells (privacy-safe).

    Uses only cached road names (no house numbers, postal codes, or coordinates).
    Falls back cleanly to an offline corridor label when no local road-name lookup exists.
    """
    cache = road_cache if road_cache is not None else load_road_name_cache()
    found: List[str] = []
    for cx, cy in cells:
        name = cache.get(f"{cx},{cy}")
        if name and name not in found:
            found.append(name)
            if len(found) >= 2:
                break
    if found:
        return {
            "display_name": " → ".join(found),
            "road_names": found,
            "name_source": "cache",
        }
    dist_txt = f"{approx_length_m / 1000.0:.1f} km" if approx_length_m >= 1000 else f"{approx_length_m} m"
    return {
        "display_name": f"Corridor {seg_rank} ({dist_txt})",
        "road_names": [],
        "name_source": "fallback",
    }


def cluster_shared_cells(
    cell_trips: Dict[Tuple[int, int], Set[str]],
    cell_m: float = 60.0,
    min_trips: int = 2,
    min_length_m: int = 180,
) -> List[Dict[str, object]]:
    """Group connected SVY21 cells visited by >= min_trips into recurring corridors."""
    shared_cells = {c: ts for c, ts in cell_trips.items() if len(ts) >= min_trips}
    visited: Set[Tuple[int, int]] = set()
    components: List[Dict[str, object]] = []
    seg_idx = 1
    for cell in sorted(shared_cells.keys()):
        if cell in visited:
            continue
        stack = [cell]
        comp: List[Tuple[int, int]] = []
        while stack:
            cur = stack.pop()
            if cur in visited or cur not in shared_cells:
                continue
            visited.add(cur)
            comp.append(cur)
            cx, cy = cur
            for dx in (-1, 0, 1):
                for dy in (-1, 0, 1):
                    if dx == 0 and dy == 0:
                        continue
                    nb = (cx + dx, cy + dy)
                    if nb in shared_cells and nb not in visited:
                        stack.append(nb)
        t_in = sorted({tid for c in comp for tid in shared_cells[c]})
        approx_len_m = int(round(len(comp) * cell_m))
        if approx_len_m < min_length_m:
            continue
        components.append(
            {
                "segment_id": f"SEG-{seg_idx:02d}",
                "comp": comp,
                "trip_ids": t_in,
                "n_trips": len(t_in),
                "approx_length_m": approx_len_m,
            }
        )
        seg_idx += 1
    components.sort(key=lambda s: (int(s["n_trips"]), int(s["approx_length_m"])), reverse=True)
    return components

UNLOCK_TIERS: List[Tuple[int, str]] = [
    (10, "high_confidence_leaderboard_and_degradation"),
    (5, "baseline_locked_mod_delta_unlocked"),
    (3, "route_detected_early_trend"),
    (1, "first_pass_live_meter_only"),
]


def unlock_tier(n_passes: int) -> Dict[str, object]:
    for threshold, name in UNLOCK_TIERS:
        if n_passes >= threshold:
            next_t = next((t for t, _ in reversed(UNLOCK_TIERS) if t > n_passes), None)
            return {
                "n_passes": n_passes,
                "tier": name,
                "next_unlock_at_n": next_t,
                "passes_to_next": (next_t - n_passes) if next_t else 0,
            }
    return {"n_passes": 0, "tier": "locked", "next_unlock_at_n": 1, "passes_to_next": 1}


def detect_epoch_shift(
    values: List[float],
    min_per_side: int = 3,
    z_threshold: float = 2.0,
) -> Dict[str, object]:
    """Deterministic change-point detector (rolling two-sample z-shift) for Loadout Epoch prompts.

    Ready for N >= 6 passes on the same segment to flag hardware mods, tyre wear,
    or major driving-style shifts.
    """
    n = len(values)
    if n < 2 * min_per_side:
        return {"detected": False, "reason": f"need >= {2 * min_per_side} passes (have {n})"}

    best_z = 0.0
    best_idx = -1
    best_delta = 0.0
    for split in range(min_per_side, n - min_per_side + 1):
        a = values[:split]
        b = values[split:]
        ma, mb = statistics.mean(a), statistics.mean(b)
        va = statistics.variance(a) if len(a) > 1 else 0.0
        vb = statistics.variance(b) if len(b) > 1 else 0.0
        se = math.sqrt((va / len(a)) + (vb / len(b)))
        if se < 1e-9:
            continue
        z = abs(mb - ma) / se
        if z > best_z:
            best_z = z
            best_idx = split
            best_delta = mb - ma

    detected = best_z >= z_threshold and best_idx > 0
    return {
        "detected": detected,
        "split_index": best_idx if detected else None,
        "z_score": round(best_z, 2),
        "delta": round(best_delta, 4) if best_idx > 0 else 0.0,
        "prompt": "Significant shift detected — start or back-date a new Loadout Epoch?" if detected else None,
    }


def discover_recurring_segments(
    zip_paths: List[Path | str],
    cell_m: float = 60.0,
    min_trips: int = 2,
    min_length_m: int = 180,
) -> Dict[str, object]:
    """Find spatial corridor cells visited by >= min_trips drives (privacy-safe summary).

    Excludes GPS tunnel-gap endpoints (>5s gap) and drops short intersection dots (< min_length_m).
    """
    trip_cells: Dict[str, Dict[Tuple[int, int], List[Tuple[float, float]]]] = {}
    for zp in zip_paths:
        p = Path(zp)
        gps = _load_trip_svy21(p)
        cmap: Dict[Tuple[int, int], List[Tuple[float, float]]] = defaultdict(list)
        for idx_p, (t, e, n, sp) in enumerate(gps):
            prev_gap = idx_p > 0 and (t - gps[idx_p - 1][0]) > 5.0
            next_gap = idx_p + 1 < len(gps) and (gps[idx_p + 1][0] - t) > 5.0
            if prev_gap or next_gap:
                continue
            cmap[(int(e // cell_m), int(n // cell_m))].append((t, sp))
        trip_cells[p.name] = cmap

    # Count which trips hit each cell
    cell_trips: Dict[Tuple[int, int], Set[str]] = defaultdict(set)
    for tname, cmap in trip_cells.items():
        for cell in cmap:
            cell_trips[cell].add(tname)

    road_cache = load_road_name_cache()
    clustered = cluster_shared_cells(cell_trips, cell_m=cell_m, min_trips=min_trips, min_length_m=min_length_m)
    segments = []
    for rank, item in enumerate(clustered, start=1):
        comp = item["comp"]
        trips_in_comp = item["trip_ids"]
        approx_len_m = int(item["approx_length_m"])
        # Per-trip pass summary inside this recurring segment
        pass_stats = []
        for tname in trips_in_comp:
            rows = []
            for c in comp:
                rows.extend(trip_cells[tname].get(c, []))
            if not rows:
                continue
            rows.sort(key=lambda r: r[0])
            speeds = [r[1] for r in rows]
            pass_stats.append(
                {
                    "trip": tname,
                    "t_start_s": round(rows[0][0], 1),
                    "t_end_s": round(rows[-1][0], 1),
                    "median_kmh": round(statistics.median(speeds), 1),
                    "samples": len(rows),
                }
            )
        n_passes = len(pass_stats)
        name_info = resolve_corridor_name(comp, approx_len_m, rank, road_cache)
        segments.append(
            {
                "segment_id": item["segment_id"],
                "display_name": name_info["display_name"],
                "road_names": name_info["road_names"],
                "name_source": name_info["name_source"],
                "cells": len(comp),
                "approx_length_m": approx_len_m,
                "n_trips": n_passes,
                "unlock": unlock_tier(n_passes),
                "passes": pass_stats,
            }
        )

    return {
        "trips_analyzed": len(zip_paths),
        "cell_size_m": cell_m,
        "shared_segment_count": len(segments),
        "segments": segments[:15],
        "note": "Privacy-safe spatial clustering in SVY21 meters — raw coordinates omitted. Road names load from local cache when available.",
    }
