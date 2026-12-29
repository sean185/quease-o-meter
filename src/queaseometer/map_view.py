"""Generate a local, gitignored OneMap HTML map showing trips, recurring segments & LTA infra.

Uses a zero-dependency pure-JS slippy-tile canvas pointed at OneMap's public Singapore
tiles (Default / Night) so no external JS/CSS CDNs are required.
NEVER commit the generated HTML file (write under gitignored reports/).
"""

from __future__ import annotations

import csv
import io
import json
import math
import zipfile
from collections import defaultdict
from pathlib import Path
from typing import Dict, List, Optional, Tuple

from .geodata import GEO_CACHE_DIR, _read_shapefile_centroids, wgs84_to_svy21
from .loader import format_mmss
from .segments import unlock_tier

# Inverse SVY21 constants (approx Newton-Raphson around wgs84_to_svy21 for exact <1cm roundtrip)
def svy21_to_wgs84(easting: float, northing: float) -> Tuple[float, float]:
    lat = 1.35
    lon = 103.82
    for _ in range(5):
        e0, n0 = wgs84_to_svy21(lat, lon)
        # Finite-difference Jacobian (tiny, super clean, exact to <1mm in SG)
        de_dlat = (wgs84_to_svy21(lat + 1e-5, lon)[0] - e0) / 1e-5
        dn_dlat = (wgs84_to_svy21(lat + 1e-5, lon)[1] - n0) / 1e-5
        de_dlon = (wgs84_to_svy21(lat, lon + 1e-5)[0] - e0) / 1e-5
        dn_dlon = (wgs84_to_svy21(lat, lon + 1e-5)[1] - n0) / 1e-5
        det = de_dlat * dn_dlon - de_dlon * dn_dlat
        if abs(det) < 1e-9:
            break
        err_e = easting - e0
        err_n = northing - n0
        lat += (dn_dlon * err_e - de_dlon * err_n) / det
        lon += (-dn_dlat * err_e + de_dlat * err_n) / det
    return lat, lon


def _load_trip_wgs84(zip_path: Path, max_points: int = 1000) -> Tuple[str, List[List[float]]]:
    pts: List[List[float]] = []
    with zipfile.ZipFile(zip_path) as zf:
        with zf.open("Location.csv") as f:
            reader = csv.reader(io.TextIOWrapper(f, encoding="utf-8", errors="replace"))
            header = next(reader, [])
            if not header:
                return zip_path.name, pts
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
                    pts.append([round(lat, 6), round(lon, 6), round(sp, 1), round(t, 1)])
                except (ValueError, IndexError):
                    continue
    if len(pts) > max_points:
        step = max(1, len(pts) // max_points)
        pts = pts[::step]
    return zip_path.name, pts


def _load_infra_in_bbox(
    geo_dir: Path,
    e_min: float,
    e_max: float,
    n_min: float,
    n_max: float,
) -> Dict[str, List[List[float]]]:
    out: Dict[str, List[List[float]]] = {}
    for layer in ("RoadHump", "SpeedRegulatingStrip", "TrafficLight"):
        zp = geo_dir / f"{layer}.zip"
        if not zp.exists():
            out[layer] = []
            continue
        _st, pts = _read_shapefile_centroids(zp)
        selected = []
        for e, n in pts:
            if e_min <= e <= e_max and n_min <= n <= n_max:
                lat, lon = svy21_to_wgs84(e, n)
                selected.append([round(lat, 6), round(lon, 6)])
        # Cap TrafficLight points for fast rendering if area is huge
        if layer == "TrafficLight" and len(selected) > 1200:
            selected = selected[:: max(1, len(selected) // 1200)]
        out[layer] = selected
    return out


HTML_MAP_TEMPLATE = """<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Quease-o-meter Segment Map (Local Only — Gitignored)</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: #0f172a; color: #f1f5f9; height: 100vh; display: flex; flex-direction: column; }
  .bar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; padding: 10px 14px; background: #1e293b; border-bottom: 1px solid #334155; font-size: 0.82rem; }
  .row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
  button, label.chk { background: #0f172a; color: #f1f5f9; border: 1px solid #334155; border-radius: 8px; padding: 4px 10px; cursor: pointer; display: inline-flex; align-items: center; gap: 5px; font-size: 0.78rem; }
  button.active { background: #2563eb; border-color: #2563eb; }
  .main { flex: 1; display: grid; grid-template-columns: 270px 1fr; min-height: 0; }
  @media (max-width: 780px) { .main { grid-template-columns: 1fr; grid-template-rows: auto 1fr; } }
  .side { background: #1e293b; border-right: 1px solid #334155; overflow-y: auto; padding: 12px; display: flex; flex-direction: column; gap: 10px; font-size: 0.78rem; }
  .seg { padding: 8px 10px; border-radius: 8px; border: 1px solid #334155; background: #0f172a; cursor: pointer; }
  .seg:hover { border-color: #38bdf8; }
  .seg.selected { border-color: #f43f5e; background: #1f1422; }
  .map-wrap { position: relative; overflow: hidden; min-height: 300px; }
  canvas { width: 100%; height: 100%; display: block; cursor: grab; }
  canvas:active { cursor: grabbing; }
  .hud { position: absolute; bottom: 10px; left: 10px; background: rgba(15,23,42,0.85); border: 1px solid #334155; padding: 4px 8px; border-radius: 6px; font-size: 0.7rem; color: #94a3b8; }
  .zoom { position: absolute; top: 10px; right: 10px; display: flex; flex-direction: column; gap: 4px; }
  .zoom button { width: 30px; height: 30px; justify-content: center; font-weight: 700; padding: 0; }
</style>
</head>
<body>
<div class="bar">
  <div class="row">
    <strong>Quease-o-meter Segment Map</strong>
    <span style="color:#94a3b8;font-size:0.75rem;">Local only (gitignored) · OneMap tiles</span>
  </div>
  <div class="row">
    <button id="styleBtn">Tiles: Night</button>
    <label class="chk"><input type="checkbox" id="chkTrips" checked />Trips</label>
    <label class="chk"><input type="checkbox" id="chkSegs" checked />Segments</label>
    <label class="chk"><input type="checkbox" id="chkHumps" checked />Humps</label>
    <label class="chk"><input type="checkbox" id="chkLights" />Lights</label>
    <button id="fitBtn">Fit All</button>
  </div>
</div>
<div class="main">
  <div class="side">
    <div style="color:#94a3b8;font-weight:600;text-transform:uppercase;font-size:0.7rem;letter-spacing:0.05em;">Recurring Segments</div>
    <div id="segList" style="display:flex;flex-direction:column;gap:6px;"></div>
    <div style="color:#94a3b8;font-weight:600;text-transform:uppercase;font-size:0.7rem;letter-spacing:0.05em;margin-top:6px;">Trip Routes</div>
    <div id="tripList" style="display:flex;flex-direction:column;gap:6px;"></div>
  </div>
  <div class="map-wrap">
    <canvas id="map"></canvas>
    <div class="zoom">
      <button id="zIn">+</button>
      <button id="zOut">−</button>
    </div>
    <div class="hud">Drag to pan · Scroll to zoom · Tiles © Singapore Land Authority OneMap · Infra © LTA DataMall</div>
  </div>
</div>

<script>
const MAP_DATA = __MAP_DATA__;
const canvas = document.getElementById('map');
const ctx = canvas.getContext('2d');
const tileCache = new Map();

let tileStyle = 'Night'; // 'Night' or 'Default'
let zoom = 14;
let centerLat = 1.3521, centerLon = 103.8198;
let selectedSeg = null;
const tripVisible = {};
MAP_DATA.trips.forEach(t => tripVisible[t.id] = true);

function latLonToWorld(lat, lon, z) {
  const n = Math.pow(2, z) * 256;
  const x = (lon + 180) / 360 * n;
  const r = lat * Math.PI / 180;
  const y = (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n;
  return [x, y];
}
function worldToLatLon(x, y, z) {
  const n = Math.pow(2, z) * 256;
  const lon = x / n * 360 - 180;
  const m = Math.PI - 2 * Math.PI * y / n;
  const lat = 180 / Math.PI * Math.atan(0.5 * (Math.exp(m) - Math.exp(-m)));
  return [lat, lon];
}

function getTile(z, x, y) {
  const key = `${tileStyle}/${z}/${x}/${y}`;
  if (tileCache.has(key)) return tileCache.get(key);
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.src = `https://www.onemap.gov.sg/maps/tiles/${tileStyle}/${z}/${x}/${y}.png`;
  img.onload = () => draw();
  tileCache.set(key, img);
  return img;
}

function fitBounds(latMin, latMax, lonMin, lonMax) {
  centerLat = (latMin + latMax) / 2;
  centerLon = (lonMin + lonMax) / 2;
  const W = canvas.getBoundingClientRect().width || 800;
  const H = canvas.getBoundingClientRect().height || 600;
  for (let z = 18; z >= 11; z--) {
    const [x0, y0] = latLonToWorld(latMax, lonMin, z);
    const [x1, y1] = latLonToWorld(latMin, lonMax, z);
    if (Math.abs(x1 - x0) < W * 0.82 && Math.abs(y1 - y0) < H * 0.82) {
      zoom = z;
      break;
    }
  }
  draw();
}

function fitAll() {
  const b = MAP_DATA.bounds;
  fitBounds(b.lat_min, b.lat_max, b.lon_min, b.lon_max);
}

function draw() {
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  const W = rect.width, H = rect.height;
  canvas.width = W * dpr; canvas.height = H * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = tileStyle === 'Night' ? '#0f172a' : '#e2e8f0';
  ctx.fillRect(0, 0, W, H);

  const [cx, cy] = latLonToWorld(centerLat, centerLon, zoom);
  const ox = cx - W / 2, oy = cy - H / 2;

  // Draw OneMap tiles
  const tx0 = Math.floor(ox / 256), tx1 = Math.floor((ox + W) / 256);
  const ty0 = Math.floor(oy / 256), ty1 = Math.floor((oy + H) / 256);
  for (let tx = tx0; tx <= tx1; tx++) {
    for (let ty = ty0; ty <= ty1; ty++) {
      const img = getTile(zoom, tx, ty);
      if (img.complete && img.naturalWidth > 0) {
        ctx.drawImage(img, tx * 256 - ox, ty * 256 - oy, 256, 256);
      }
    }
  }

  const toScreen = (lat, lon) => {
    const [wx, wy] = latLonToWorld(lat, lon, zoom);
    return [wx - ox, wy - oy];
  };

  // Draw trip routes (break line on GPS gaps > 5s; draw faint dashed chord for tunnel gap)
  if (document.getElementById('chkTrips').checked) {
    MAP_DATA.trips.forEach(t => {
      if (!tripVisible[t.id]) return;
      const pts = t.pts;
      ctx.strokeStyle = t.color;
      ctx.lineWidth = 2.6;
      ctx.globalAlpha = 0.85;
      ctx.beginPath();
      for (let i = 0; i < pts.length; i++) {
        const [x, y] = toScreen(pts[i][0], pts[i][1]);
        if (i === 0 || (pts[i][3] - pts[i - 1][3]) > 5.0) {
          ctx.moveTo(x, y);
        } else {
          ctx.lineTo(x, y);
        }
      }
      ctx.stroke();
      // Faint dashed gray chord across tunnel / GPS gaps (> 5s)
      ctx.strokeStyle = '#64748b';
      ctx.lineWidth = 1.2;
      ctx.setLineDash([4, 6]);
      ctx.globalAlpha = 0.45;
      ctx.beginPath();
      for (let i = 1; i < pts.length; i++) {
        if ((pts[i][3] - pts[i - 1][3]) > 5.0) {
          const [x0, y0] = toScreen(pts[i - 1][0], pts[i - 1][1]);
          const [x1, y1] = toScreen(pts[i][0], pts[i][1]);
          ctx.moveTo(x0, y0);
          ctx.lineTo(x1, y1);
        }
      }
      ctx.stroke();
      ctx.setLineDash([]);
    });
    ctx.globalAlpha = 1;
  }

  // Draw recurring segments as highlighted corridors
  if (document.getElementById('chkSegs').checked) {
    MAP_DATA.segments.forEach(s => {
      const isSel = selectedSeg === s.id;
      const cellPx = Math.max(8, (60 / (156543.03 * Math.cos(centerLat * Math.PI / 180) / Math.pow(2, zoom))));
      ctx.fillStyle = isSel ? 'rgba(244,63,94,0.65)' : (s.n_trips >= 3 ? 'rgba(244,63,94,0.45)' : 'rgba(251,191,36,0.38)');
      ctx.strokeStyle = isSel ? '#fff' : (s.n_trips >= 3 ? '#f43f5e' : '#fbbf24');
      ctx.lineWidth = isSel ? 2 : 1;
      s.cells.forEach(([lat, lon]) => {
        const [x, y] = toScreen(lat, lon);
        ctx.fillRect(x - cellPx / 2, y - cellPx / 2, cellPx, cellPx);
        if (isSel) ctx.strokeRect(x - cellPx / 2, y - cellPx / 2, cellPx, cellPx);
      });
      // Label
      const [lx, ly] = toScreen(s.center[0], s.center[1]);
      ctx.font = 'bold 11px system-ui, sans-serif';
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(lx - 26, ly - 9, 52, 16);
      ctx.fillStyle = '#fff';
      ctx.textAlign = 'center';
      ctx.fillText(s.id, lx, ly + 3);
    });
  }

  // Draw LTA Humps
  if (document.getElementById('chkHumps').checked) {
    ctx.fillStyle = '#f97316';
    MAP_DATA.infra.RoadHump.forEach(([lat, lon]) => {
      const [x, y] = toScreen(lat, lon);
      if (x < -10 || x > W + 10 || y < -10 || y > H + 10) return;
      ctx.beginPath(); ctx.moveTo(x, y - 5); ctx.lineTo(x - 4.5, y + 4); ctx.lineTo(x + 4.5, y + 4); ctx.closePath(); ctx.fill();
    });
  }

  // Draw LTA Traffic Lights
  if (document.getElementById('chkLights').checked) {
    ctx.fillStyle = 'rgba(34,211,238,0.75)';
    MAP_DATA.infra.TrafficLight.forEach(([lat, lon]) => {
      const [x, y] = toScreen(lat, lon);
      if (x < -5 || x > W + 5 || y < -5 || y > H + 5) return;
      ctx.beginPath(); ctx.arc(x, y, 2.5, 0, Math.PI * 2); ctx.fill();
    });
  }
}

function buildSidebar() {
  const sl = document.getElementById('segList');
  sl.innerHTML = '';
  MAP_DATA.segments.forEach(s => {
    const d = document.createElement('div');
    d.className = 'seg' + (selectedSeg === s.id ? ' selected' : '');
    d.innerHTML = `<strong>${s.id}</strong> · ~${s.approx_length_m} m <span style="float:right;color:${s.n_trips>=3?'#f43f5e':'#fbbf24'}">N=${s.n_trips}</span><div style="color:#94a3b8;font-size:0.7rem;margin-top:2px;">${s.tier}</div>`;
    d.onclick = () => {
      selectedSeg = s.id;
      buildSidebar();
      fitBounds(s.bounds[0], s.bounds[1], s.bounds[2], s.bounds[3]);
    };
    sl.appendChild(d);
  });

  const tl = document.getElementById('tripList');
  tl.innerHTML = '';
  MAP_DATA.trips.forEach(t => {
    const lbl = document.createElement('label');
    lbl.className = 'chk';
    lbl.style.width = '100%';
    lbl.innerHTML = `<input type="checkbox" ${tripVisible[t.id]?'checked':''} /><span style="display:inline-block;width:10px;height:10px;border-radius:50%;background:${t.color}"></span><span>${t.label}</span>`;
    lbl.querySelector('input').onchange = e => { tripVisible[t.id] = e.target.checked; draw(); };
    tl.appendChild(lbl);
  });
}

// Pan & zoom interactions
let dragging = false, lx = 0, ly = 0;
canvas.addEventListener('mousedown', e => { dragging = true; lx = e.clientX; ly = e.clientY; });
window.addEventListener('mouseup', () => dragging = false);
window.addEventListener('mousemove', e => {
  if (!dragging) return;
  const dx = e.clientX - lx, dy = e.clientY - ly;
  lx = e.clientX; ly = e.clientY;
  const [cx, cy] = latLonToWorld(centerLat, centerLon, zoom);
  [centerLat, centerLon] = worldToLatLon(cx - dx, cy - dy, zoom);
  draw();
});
canvas.addEventListener('wheel', e => {
  e.preventDefault();
  zoom = Math.max(11, Math.min(18, zoom + (e.deltaY < 0 ? 1 : -1)));
  draw();
}, { passive: false });

document.getElementById('zIn').onclick = () => { zoom = Math.min(18, zoom + 1); draw(); };
document.getElementById('zOut').onclick = () => { zoom = Math.max(11, Math.min(18, zoom - 1)); draw(); };
document.getElementById('fitBtn').onclick = () => { selectedSeg = null; buildSidebar(); fitAll(); };
document.getElementById('styleBtn').onclick = e => {
  tileStyle = tileStyle === 'Night' ? 'Default' : 'Night';
  e.target.textContent = `Tiles: ${tileStyle}`;
  draw();
};
['chkTrips', 'chkSegs', 'chkHumps', 'chkLights'].forEach(id => {
  document.getElementById(id).onchange = draw;
});
window.addEventListener('resize', draw);

buildSidebar();
fitAll();
</script>
</body>
</html>
"""


def build_local_map_html(
    trips: List[Tuple[str, str, str, Path]],
    out_path: Path | str = Path("reports/queaseometer_map.html"),
    cell_m: float = 60.0,
    min_trips: int = 2,
    min_length_m: int = 180,
    geo_dir: Path = GEO_CACHE_DIR,
) -> Path:
    """Write a local, gitignored OneMap HTML map of trips, recurring segments & LTA infra."""
    trip_entries = []
    all_lats: List[float] = []
    all_lons: List[float] = []
    cell_trips: Dict[Tuple[int, int], set] = defaultdict(set)

    for tid, label, color, zp in trips:
        _name, pts = _load_trip_wgs84(Path(zp))
        trip_entries.append({"id": tid, "label": label, "color": color, "pts": pts})
        for idx_p, (lat, lon, _sp, t) in enumerate(pts):
            all_lats.append(lat)
            all_lons.append(lon)
            # Exclude tunnel re-acquisition endpoints adjacent to >5s GPS gaps
            prev_gap = idx_p > 0 and (t - pts[idx_p - 1][3]) > 5.0
            next_gap = idx_p + 1 < len(pts) and (pts[idx_p + 1][3] - t) > 5.0
            if prev_gap or next_gap:
                continue
            e, n = wgs84_to_svy21(lat, lon)
            cell_trips[(int(e // cell_m), int(n // cell_m))].add(tid)

    shared_cells = {c: ts for c, ts in cell_trips.items() if len(ts) >= min_trips}
    visited = set()
    segments = []
    seg_idx = 1
    for cell in sorted(shared_cells.keys()):
        if cell in visited:
            continue
        stack = [cell]
        comp = []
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
        cell_latlons = []
        for cx, cy in comp:
            lat, lon = svy21_to_wgs84((cx + 0.5) * cell_m, (cy + 0.5) * cell_m)
            cell_latlons.append([round(lat, 6), round(lon, 6)])
        slats = [p[0] for p in cell_latlons]
        slons = [p[1] for p in cell_latlons]
        u = unlock_tier(len(t_in))
        segments.append(
            {
                "id": f"SEG-{seg_idx:02d}",
                "n_trips": len(t_in),
                "approx_length_m": approx_len_m,
                "tier": u["tier"],
                "cells": cell_latlons,
                "center": [round(sum(slats) / len(slats), 6), round(sum(slons) / len(slons), 6)],
                "bounds": [min(slats) - 0.001, max(slats) + 0.001, min(slons) - 0.001, max(slons) + 0.001],
            }
        )
        seg_idx += 1

    segments.sort(key=lambda s: (s["n_trips"], s["approx_length_m"]), reverse=True)

    # Bounding box in SVY21 for local LTA infra filtering
    e_lo, n_lo = wgs84_to_svy21(min(all_lats) - 0.005, min(all_lons) - 0.005)
    e_hi, n_hi = wgs84_to_svy21(max(all_lats) + 0.005, max(all_lons) + 0.005)
    infra = _load_infra_in_bbox(geo_dir, min(e_lo, e_hi), max(e_lo, e_hi), min(n_lo, n_hi), max(n_lo, n_hi))

    payload = {
        "bounds": {
            "lat_min": min(all_lats),
            "lat_max": max(all_lats),
            "lon_min": min(all_lons),
            "lon_max": max(all_lons),
        },
        "trips": trip_entries,
        "segments": segments,
        "infra": infra,
    }
    html = HTML_MAP_TEMPLATE.replace("__MAP_DATA__", json.dumps(payload, separators=(",", ":")))
    out = Path(out_path)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(html, encoding="utf-8")
    return out
