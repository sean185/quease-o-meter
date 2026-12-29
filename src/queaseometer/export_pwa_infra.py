"""Export compact public Singapore road-infrastructure snapshot for the offline PWA.

Only exports permanent surface features useful for bump attribution:
  - RoadHump
  - SpeedRegulatingStrip

Intentionally skips TrafficLight (large, cannot indicate light color) and
road_works (temporary). Contains ZERO personal or trip data.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Dict, List

from .geodata import GEO_CACHE_DIR, _read_shapefile_centroids
from .map_view import svy21_to_wgs84


def export_sg_infra(
    geo_dir: Path = GEO_CACHE_DIR,
    out_path: Path = Path("pwa/sg-infra.json"),
    precision: int = 5,
) -> Dict[str, object]:
    """Read cached LTA shapefile ZIPs and write compact WGS84 [lat, lon] JSON."""
    payload: Dict[str, object] = {
        "source": "LTA DataMall static shapefiles (public infrastructure only)",
        "layers": {},
    }
    layers: Dict[str, List[List[float]]] = {}
    for name in ("RoadHump", "SpeedRegulatingStrip"):
        zip_path = geo_dir / f"{name}.zip"
        if not zip_path.exists():
            layers[name] = []
            continue
        _stype, pts = _read_shapefile_centroids(zip_path)
        rounded: List[List[float]] = []
        seen = set()
        for e, n in pts:
            lat, lon = svy21_to_wgs84(e, n)
            key = (round(lat, precision), round(lon, precision))
            if key in seen:
                continue
            seen.add(key)
            rounded.append([key[0], key[1]])
        layers[name] = rounded

    payload["layers"] = layers
    payload["counts"] = {k: len(v) for k, v in layers.items()}
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")
    return payload


if __name__ == "__main__":
    res = export_sg_infra()
    out = Path("pwa/sg-infra.json")
    print(f"Wrote {out} ({out.stat().st_size / 1024:.1f} KB) | counts={res['counts']}")
