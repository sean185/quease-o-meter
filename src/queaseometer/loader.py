"""Streaming loaders and privacy-safe summaries for Sensor Logger ZIP dumps."""

from __future__ import annotations

import csv
import io
import json
import math
import shutil
import statistics
import subprocess
import zipfile
from dataclasses import dataclass, field
from pathlib import Path
from typing import Dict, List, Optional, Tuple


@dataclass
class StreamStats:
    name: str
    rows: int
    span_s: float
    median_dt_s: float
    hz: float
    max_gap_s: float
    gaps_over_1s: int = 0
    gaps_over_5s: int = 0


@dataclass
class Recording:
    path: Path
    name: str
    recording_time: str
    timezone: str
    app_version: str
    device_model: str
    accel_t: List[float]
    accel_x: List[float]
    accel_y: List[float]
    accel_z: List[float]
    grav_t: List[float]
    grav_x: List[float]
    grav_y: List[float]
    grav_z: List[float]
    loc_t: List[float]
    loc_speed_ms: List[float]
    loc_bearing: List[Optional[float]]
    loc_horiz_acc: List[Optional[float]]
    loc_speed_acc: List[Optional[float]]
    mic_t: List[float]
    mic_dbfs: List[float]
    has_compass: bool
    has_mp4: bool
    mp4_bytes: int
    streams: Dict[str, StreamStats] = field(default_factory=dict)


def _float_or_none(value: str) -> Optional[float]:
    try:
        v = float(value)
    except (ValueError, TypeError):
        return None
    if math.isnan(v) or math.isinf(v):
        return None
    return v


def _compute_stream_stats(name: str, ts: List[float]) -> StreamStats:
    n = len(ts)
    if n < 2:
        return StreamStats(name=name, rows=n, span_s=0.0, median_dt_s=0.0, hz=0.0, max_gap_s=0.0)
    dts = [ts[i + 1] - ts[i] for i in range(n - 1) if ts[i + 1] >= ts[i]]
    span = ts[-1] - ts[0]
    med_dt = statistics.median(dts) if dts else 0.0
    max_gap = max(dts) if dts else 0.0
    hz = (1.0 / med_dt) if med_dt > 0 else 0.0
    g1 = sum(1 for d in dts if d > 1.0)
    g5 = sum(1 for d in dts if d > 5.0)
    return StreamStats(
        name=name,
        rows=n,
        span_s=span,
        median_dt_s=med_dt,
        hz=hz,
        max_gap_s=max_gap,
        gaps_over_1s=g1,
        gaps_over_5s=g5,
    )


def _open_csv(zf: zipfile.ZipFile, member: str) -> Tuple[List[str], csv.reader]:
    raw = zf.open(member)
    text = io.TextIOWrapper(raw, encoding="utf-8", errors="replace", newline="")
    reader = csv.reader(text)
    header = next(reader, [])
    return header, reader


def _read_xyz(zf: zipfile.ZipFile, member: str) -> Tuple[List[float], List[float], List[float], List[float]]:
    ts: List[float] = []
    xs: List[float] = []
    ys: List[float] = []
    zs: List[float] = []
    header, reader = _open_csv(zf, member)
    if not header:
        return ts, xs, ys, zs
    it = header.index("seconds_elapsed")
    ix = header.index("x")
    iy = header.index("y")
    iz = header.index("z")
    for row in reader:
        t = _float_or_none(row[it])
        x = _float_or_none(row[ix])
        y = _float_or_none(row[iy])
        z = _float_or_none(row[iz])
        if t is None or x is None or y is None or z is None:
            continue
        ts.append(t)
        xs.append(x)
        ys.append(y)
        zs.append(z)
    return ts, xs, ys, zs


def load_recording(zip_path: Path | str) -> Recording:
    """Load Sensor Logger CSV streams needed for ride/noise analysis (no raw lat/lon/deviceId)."""
    path = Path(zip_path)
    if not path.exists():
        raise FileNotFoundError(f"ZIP not found: {path}")

    with zipfile.ZipFile(path) as zf:
        members = set(zf.namelist())

        rec_time = path.stem
        tz = "unknown"
        app_ver = "unknown"
        device_model = "unknown"
        if "Metadata.csv" in members:
            header, reader = _open_csv(zf, "Metadata.csv")
            row = next(reader, None)
            if row and header:
                meta = dict(zip(header, row))
                rec_time = meta.get("recording time", rec_time)
                tz = meta.get("recording timezone", tz)
                app_ver = meta.get("appVersion", app_ver)
                device_model = meta.get("device name", device_model)
                # Intentionally omit meta["device id"]

        streams: Dict[str, StreamStats] = {}

        at, ax, ay, az = _read_xyz(zf, "Accelerometer.csv") if "Accelerometer.csv" in members else ([], [], [], [])
        streams["Accelerometer"] = _compute_stream_stats("Accelerometer", at)

        gt, gx, gy, gz = _read_xyz(zf, "Gravity.csv") if "Gravity.csv" in members else ([], [], [], [])
        streams["Gravity"] = _compute_stream_stats("Gravity", gt)

        lt: List[float] = []
        lspeed: List[float] = []
        lbearing: List[Optional[float]] = []
        lhacc: List[Optional[float]] = []
        lsacc: List[Optional[float]] = []
        if "Location.csv" in members:
            header, reader = _open_csv(zf, "Location.csv")
            if header:
                it = header.index("seconds_elapsed")
                isp = header.index("speed")
                ib = header.index("bearing") if "bearing" in header else None
                iha = header.index("horizontalAccuracy") if "horizontalAccuracy" in header else None
                isa = header.index("speedAccuracy") if "speedAccuracy" in header else None
                for row in reader:
                    t = _float_or_none(row[it])
                    sp = _float_or_none(row[isp])
                    if t is None or sp is None:
                        continue
                    lt.append(t)
                    lspeed.append(max(0.0, sp))
                    lbearing.append(_float_or_none(row[ib]) if ib is not None else None)
                    lhacc.append(_float_or_none(row[iha]) if iha is not None else None)
                    lsacc.append(_float_or_none(row[isa]) if isa is not None else None)
        streams["Location"] = _compute_stream_stats("Location", lt)

        mt: List[float] = []
        mdbfs: List[float] = []
        if "Microphone.csv" in members:
            header, reader = _open_csv(zf, "Microphone.csv")
            if header:
                it = header.index("seconds_elapsed")
                idb = header.index("dBFS")
                for row in reader:
                    t = _float_or_none(row[it])
                    db = _float_or_none(row[idb])
                    if t is None or db is None:
                        continue
                    mt.append(t)
                    mdbfs.append(db)
        streams["Microphone"] = _compute_stream_stats("Microphone", mt)

        mp4_info = zf.getinfo("Microphone.mp4") if "Microphone.mp4" in members else None

    return Recording(
        path=path,
        name=path.stem,
        recording_time=rec_time,
        timezone=tz,
        app_version=app_ver,
        device_model=device_model,
        accel_t=at,
        accel_x=ax,
        accel_y=ay,
        accel_z=az,
        grav_t=gt,
        grav_x=gx,
        grav_y=gy,
        grav_z=gz,
        loc_t=lt,
        loc_speed_ms=lspeed,
        loc_bearing=lbearing,
        loc_horiz_acc=lhacc,
        loc_speed_acc=lsacc,
        mic_t=mt,
        mic_dbfs=mdbfs,
        has_compass="Compass.csv" in members,
        has_mp4=mp4_info is not None,
        mp4_bytes=mp4_info.file_size if mp4_info is not None else 0,
        streams=streams,
    )


def probe_mp4_metadata(zip_path: Path | str) -> Dict[str, object]:
    """Probe Microphone.mp4 container metadata via ffprobe without writing raw audio to the repo."""
    ffprobe = shutil.which("ffprobe")
    if not ffprobe:
        return {"available": False, "reason": "ffprobe not found on PATH"}
    path = Path(zip_path)
    with zipfile.ZipFile(path) as zf:
        if "Microphone.mp4" not in zf.namelist():
            return {"available": False, "reason": "Microphone.mp4 not in ZIP"}
        data = zf.read("Microphone.mp4")
    proc = subprocess.run(
        [
            ffprobe,
            "-v",
            "error",
            "-print_format",
            "json",
            "-show_format",
            "-show_streams",
            "pipe:0",
        ],
        input=data,
        capture_output=True,
        check=False,
    )
    if proc.returncode != 0:
        return {
            "available": False,
            "reason": proc.stderr.decode("utf-8", errors="replace").strip() or "ffprobe failed",
        }
    info = json.loads(proc.stdout.decode("utf-8", errors="replace"))
    fmt = info.get("format", {})
    audio_streams = [s for s in info.get("streams", []) if s.get("codec_type") == "audio"]
    a0 = audio_streams[0] if audio_streams else {}
    return {
        "available": True,
        "format_name": fmt.get("format_name"),
        "duration_s": _float_or_none(fmt.get("duration")),
        "size_bytes": len(data),
        "bit_rate": _float_or_none(fmt.get("bit_rate")),
        "codec": a0.get("codec_name"),
        "sample_rate_hz": _float_or_none(a0.get("sample_rate")),
        "channels": a0.get("channels"),
    }


def interpolate_series(ts_src: List[float], vs_src: List[float], ts_q: List[float], max_gap_s: float) -> List[Optional[float]]:
    """Linearly interpolate a sorted time series onto query timestamps, masking gaps > max_gap_s."""
    out: List[Optional[float]] = []
    n = len(ts_src)
    if n == 0:
        return [None] * len(ts_q)
    j = 0
    for t in ts_q:
        while j + 1 < n and ts_src[j + 1] < t:
            j += 1
        if t < ts_src[0] or t > ts_src[-1]:
            out.append(None)
        elif j + 1 >= n:
            out.append(vs_src[-1] if abs(t - ts_src[-1]) <= max_gap_s else None)
        else:
            t0, t1 = ts_src[j], ts_src[j + 1]
            if (t1 - t0) > max_gap_s:
                out.append(None)
            elif t1 == t0:
                out.append(vs_src[j])
            else:
                alpha = (t - t0) / (t1 - t0)
                out.append(vs_src[j] + alpha * (vs_src[j + 1] - vs_src[j]))
    return out


def percentile(values: List[float], p: float) -> Optional[float]:
    if not values:
        return None
    s = sorted(values)
    if len(s) == 1:
        return s[0]
    k = (len(s) - 1) * (p / 100.0)
    f = math.floor(k)
    c = math.ceil(k)
    if f == c:
        return s[int(k)]
    return s[f] + (k - f) * (s[c] - s[f])


def format_mmss(seconds: float) -> str:
    s = max(0, int(round(seconds)))
    m, rem = divmod(s, 60)
    h, m = divmod(m, 60)
    if h:
        return f"{h:02d}:{m:02d}:{rem:02d}"
    return f"{m:02d}:{rem:02d}"
