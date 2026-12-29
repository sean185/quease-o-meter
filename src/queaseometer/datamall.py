"""Zero-dependency LTA DataMall & OneMap context-layer client (privacy-safe).

Reads LTA_DATAMALL_API_KEY from environment or local .env (never logged/printed).
Caches API responses under reports/cache/ (gitignored).
Matches Sensor Logger GPS paths in memory without outputting raw trip coordinates.
"""

from __future__ import annotations

import csv
import io
import json
import math
import os
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from pathlib import Path
from typing import Dict, List, Optional, Tuple

DATAMALL_BASE = "https://datamall2.mytransport.sg/ltaodataservice"
DEFAULT_CACHE_DIR = Path("reports/cache")


def load_env_key(key_name: str = "LTA_DATAMALL_API_KEY", env_path: Path = Path(".env")) -> Optional[str]:
    val = os.environ.get(key_name)
    if val:
        return val.strip()
    if not env_path.exists():
        return None
    for line in env_path.read_text(encoding="utf-8", errors="replace").splitlines():
        s = line.strip()
        if not s or s.startswith("#") or "=" not in s:
            continue
        k, v = s.split("=", 1)
        if k.strip() == key_name:
            return v.strip().strip('"').strip("'")
    return None


def _get_json(url: str, headers: Optional[Dict[str, str]] = None, timeout: int = 20) -> Dict[str, object]:
    req = urllib.request.Request(url, headers=headers or {"Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8", errors="replace"))


def fetch_datamall_paged(endpoint: str, api_key: str, max_pages: int = 10) -> List[Dict[str, object]]:
    """Fetch all pages of a standard LTA DataMall OData endpoint (500 rows/page)."""
    headers = {"AccountKey": api_key, "Accept": "application/json"}
    rows: List[Dict[str, object]] = []
    for page in range(max_pages):
        skip = page * 500
        sep = "&" if "?" in endpoint else "?"
        url = f"{DATAMALL_BASE}/{endpoint}{sep}$skip={skip}"
        data = _get_json(url, headers=headers)
        batch = data.get("value", [])
        if not isinstance(batch, list) or not batch:
            break
        rows.extend(batch)
        if len(batch) < 500:
            break
    return rows


def fetch_geospatial_layer(layer_id: str, api_key: str, cache_dir: Path = DEFAULT_CACHE_DIR) -> Dict[str, object]:
    """Query LTA GeospatialWholeIsland download link for a given layer ID."""
    headers = {"AccountKey": api_key, "Accept": "application/json"}
    url = f"{DATAMALL_BASE}/GeospatialWholeIsland?ID={urllib.parse.quote(layer_id)}"
    try:
        data = _get_json(url, headers=headers)
        vals = data.get("value", [])
        link = vals[0].get("Link") if vals else None
        out = {"layer_id": layer_id, "available": bool(link), "row_count": len(vals)}
        if link:
            cache_dir.mkdir(parents=True, exist_ok=True)
            (cache_dir / f"geo_{layer_id}_meta.json").write_text(
                json.dumps({"layer_id": layer_id, "link_present": True}, indent=2), encoding="utf-8"
            )
            out["link"] = link
        return out
    except urllib.error.HTTPError as e:
        return {"layer_id": layer_id, "available": False, "http_status": e.code}
    except Exception as e:
        return {"layer_id": layer_id, "available": False, "error": str(e)}


def sync_datamall_context(
    cache_dir: Path = DEFAULT_CACHE_DIR,
    geo_ids: Optional[List[str]] = None,
) -> Dict[str, object]:
    """Fetch RoadWorks + TrafficIncidents (plus optional GeospatialWholeIsland IDs) into cache."""
    api_key = load_env_key()
    if not api_key:
        raise RuntimeError("LTA_DATAMALL_API_KEY not found in environment or .env")

    cache_dir.mkdir(parents=True, exist_ok=True)
    summary: Dict[str, object] = {"cache_dir": str(cache_dir)}

    for name, ep in [("road_works", "RoadWorks"), ("traffic_incidents", "TrafficIncidents")]:
        try:
            rows = fetch_datamall_paged(ep, api_key)
            (cache_dir / f"{name}.json").write_text(json.dumps(rows, indent=2), encoding="utf-8")
            summary[name] = {"status": "ok", "count": len(rows)}
        except urllib.error.HTTPError as e:
            summary[name] = {"status": "http_error", "code": e.code}
        except Exception as e:
            summary[name] = {"status": "error", "error": str(e)}

    if geo_ids:
        geo_results = {}
        for gid in geo_ids:
            info = fetch_geospatial_layer(gid, api_key, cache_dir=cache_dir)
            # Don't store signed S3/presigned URL in summary stdout
            geo_results[gid] = {k: v for k, v in info.items() if k != "link"}
        summary["geospatial"] = geo_results

    return summary


def _haversine_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2.0 * r * math.asin(math.sqrt(min(1.0, a)))


def _load_trip_gps(zip_path: Path | str) -> Tuple[str, List[Tuple[float, float, float, float]]]:
    """Load (t_elapsed, lat, lon, speed_kmh) strictly in memory — never print lat/lon."""
    path = Path(zip_path)
    pts: List[Tuple[float, float, float, float]] = []
    with zipfile.ZipFile(path) as zf:
        with zf.open("Location.csv") as f:
            reader = csv.reader(io.TextIOWrapper(f, encoding="utf-8", errors="replace"))
            header = next(reader, [])
            if not header:
                return path.name, pts
            it = header.index("seconds_elapsed")
            ila = header.index("latitude")
            ilo = header.index("longitude")
            isp = header.index("speed")
            for row in reader:
                try:
                    t = float(row[it])
                    lat = float(row[ila])
                    lon = float(row[ilo])
                    sp = max(0.0, float(row[isp])) * 3.6
                    pts.append((t, lat, lon, sp))
                except (ValueError, IndexError):
                    continue
    return path.name, pts


def _bbox(pts: List[Tuple[float, float, float, float]], pad_deg: float = 0.002) -> Tuple[float, float, float, float]:
    lats = [p[1] for p in pts]
    lons = [p[2] for p in pts]
    return (min(lats) - pad_deg, max(lats) + pad_deg, min(lons) - pad_deg, max(lons) + pad_deg)


def match_trip_to_datamall(
    zip_path: Path | str,
    cache_dir: Path = DEFAULT_CACHE_DIR,
    radius_m: float = 80.0,
) -> Dict[str, object]:
    """Match a Sensor Logger trip against cached LTA RoadWorks/Incidents (no raw trip coords output)."""
    fname, pts = _load_trip_gps(zip_path)
    if not pts:
        return {"file": fname, "error": "no GPS rows"}

    lat_lo, lat_hi, lon_lo, lon_hi = _bbox(pts)
    result: Dict[str, object] = {
        "file": fname,
        "gps_points": len(pts),
        "radius_m": radius_m,
        "note": "Raw trip coordinates remain in memory only. RoadWorks/Incidents reflect snapshot cache date — corroborate event dates before attributing bumps.",
    }

    # RoadWorks (note: LTA RoadWorks API provides StartDate, EndDate, SvcDept, RoadName, Other — no lat/lon!)
    rw_path = cache_dir / "road_works.json"
    if rw_path.exists():
        rw = json.loads(rw_path.read_text(encoding="utf-8"))
        result["road_works_cached"] = len(rw)
        result["road_works_sample_fields"] = list(rw[0].keys()) if rw else []
    else:
        result["road_works_cached"] = 0

    # TrafficIncidents (has Latitude, Longitude, Type, Message!)
    inc_path = cache_dir / "traffic_incidents.json"
    if inc_path.exists():
        incs = json.loads(inc_path.read_text(encoding="utf-8"))
        matched_inc = []
        for inc in incs:
            try:
                ilat = float(inc["Latitude"])
                ilon = float(inc["Longitude"])
            except (KeyError, TypeError, ValueError):
                continue
            if not (lat_lo <= ilat <= lat_hi and lon_lo <= ilon <= lon_hi):
                continue
            best_d = 1e9
            best_t = 0.0
            for t, lat, lon, _ in pts:
                d = _haversine_m(lat, lon, ilat, ilon)
                if d < best_d:
                    best_d = d
                    best_t = t
            if best_d <= radius_m:
                matched_inc.append(
                    {
                        "type": inc.get("Type"),
                        "message": inc.get("Message"),
                        "min_dist_m": round(best_d, 1),
                        "nearest_t_s": round(best_t, 1),
                    }
                )
        result["incidents_cached"] = len(incs)
        result["incidents_matched"] = matched_inc
    else:
        result["incidents_cached"] = 0

    return result
