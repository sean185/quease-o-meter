"""Spectral band analysis of Sensor Logger Microphone.mp4 via ffmpeg (zero Python deps).

Separates broadband low-frequency road/tyre noise from speech-band energy,
syllabic amplitude modulation, and tonal/transient sounds.
"""

from __future__ import annotations

import cmath
import math
import shutil
import statistics
import struct
import subprocess
import tempfile
import zipfile
from pathlib import Path
from typing import Dict, List, Optional, Tuple

from .loader import format_mmss, interpolate_series, load_recording, percentile


def _fft_radix2(x: List[complex]) -> List[complex]:
    n = len(x)
    if n <= 1:
        return x
    # Iterative Cooley-Tukey
    a = list(x)
    j = 0
    for i in range(1, n):
        bit = n >> 1
        while j & bit:
            j ^= bit
            bit >>= 1
        j ^= bit
        if i < j:
            a[i], a[j] = a[j], a[i]
    length = 2
    while length <= n:
        half = length >> 1
        ang = -2.0 * math.pi / length
        wlen = cmath.exp(complex(0.0, ang))
        for start in range(0, n, length):
            w = 1.0 + 0.0j
            for k in range(half):
                u = a[start + k]
                v = a[start + k + half] * w
                a[start + k] = u + v
                a[start + k + half] = u - v
                w *= wlen
        length <<= 1
    return a


def _db_from_power(p: float) -> float:
    return 10.0 * math.log10(max(p, 1e-12))


def a_weight_power(freq_hz: float) -> float:
    """IEC 61672-1 A-weighting power gain (|R_A(f)|^2) normalized to 1.0 at 1 kHz."""
    if freq_hz <= 0.0:
        return 0.0
    f2 = freq_hz * freq_hz
    c1 = 20.6 * 20.6
    c2 = 107.7 * 107.7
    c3 = 737.9 * 737.9
    c4 = 12194.0 * 12194.0
    num = c4 * f2 * f2
    den = (f2 + c1) * math.sqrt((f2 + c2) * (f2 + c3)) * (f2 + c4)
    ra = num / max(den, 1e-30)
    # R_A(1000) = 0.794346395... so +2.0 dB brings 1 kHz to 0 dB gain
    ra_norm = ra / 0.7943463958
    return ra_norm * ra_norm


def decode_mp4_to_pcm(zip_path: Path | str, sample_rate: int = 8000) -> Tuple[List[float], int]:
    """Decode Microphone.mp4 in memory to mono float samples in [-1, 1]."""
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        raise RuntimeError("ffmpeg not found on PATH")
    path = Path(zip_path)
    with zipfile.ZipFile(path) as zf:
        if "Microphone.mp4" not in zf.namelist():
            raise FileNotFoundError("Microphone.mp4 not present in ZIP")
        mp4_bytes = zf.read("Microphone.mp4")

    with tempfile.TemporaryDirectory() as tmpdir:
        tmp_mp4 = Path(tmpdir) / "mic.mp4"
        tmp_mp4.write_bytes(mp4_bytes)
        proc = subprocess.run(
            [
                ffmpeg,
                "-v",
                "error",
                "-i",
                str(tmp_mp4),
                "-vn",
                "-ac",
                "1",
                "-ar",
                str(sample_rate),
                "-f",
                "s16le",
                "pipe:1",
            ],
            capture_output=True,
            check=False,
        )
    if proc.returncode != 0:
        raise RuntimeError(proc.stderr.decode("utf-8", errors="replace").strip() or "ffmpeg decode failed")
    raw = proc.stdout
    n_samples = len(raw) // 2
    ints = struct.unpack(f"<{n_samples}h", raw[: n_samples * 2])
    scale = 1.0 / 32768.0
    return [v * scale for v in ints], sample_rate


def analyze_audio_bands(
    zip_path: Path | str,
    sample_rate: int = 8000,
    fft_size: int = 256,
    frames_per_sec: int = 8,
    gps_gap_s: float = 5.0,
    cal_offset_db: Optional[float] = None,
) -> Dict[str, object]:
    """Compute 1-second spectral features, A-weighted dBFS(A), and speech-masked steady cabin noise."""
    rec = load_recording(zip_path)
    samples, sr = decode_mp4_to_pcm(zip_path, sample_rate=sample_rate)
    duration_s = len(samples) / sr

    # Hann window with exact Parseval power normalization (0 dBFS = full-scale sine)
    hann = [0.5 * (1.0 - math.cos(2.0 * math.pi * i / (fft_size - 1))) for i in range(fft_size)]
    win_pow = sum(w * w for w in hann)
    norm = 2.0 / (fft_size * win_pow)
    bin_hz = sr / fft_size  # 8000/256 = 31.25 Hz
    a_weights = [a_weight_power(k * bin_hz) for k in range(fft_size // 2 + 1)]

    def band_bins(f_lo: float, f_hi: float) -> Tuple[int, int]:
        lo = max(1, int(math.floor(f_lo / bin_hz)))
        hi = min(fft_size // 2, int(math.ceil(f_hi / bin_hz)))
        return lo, max(lo + 1, hi)

    b_rumble = band_bins(30.0, 140.0)     # boom / engine / low road resonance
    b_tyre = band_bins(140.0, 320.0)      # tyre roar / coarse tarmac
    b_speech = band_bins(320.0, 3400.0)   # human voice / conversation band
    b_high = band_bins(3400.0, 3950.0)    # sibilance / hiss / chimes (up to Nyquist 4 kHz)
    b_all = (1, fft_size // 2)

    n_secs = int(duration_s)
    sec_t: List[float] = [i + 0.5 for i in range(n_secs)]
    speeds_ms = interpolate_series(rec.loc_t, rec.loc_speed_ms, sec_t, max_gap_s=gps_gap_s)

    per_sec: List[Dict[str, object]] = []
    for s in range(n_secs):
        # Analyze `frames_per_sec` evenly spaced frames inside this 1 s window
        p_rumble_l: List[float] = []
        p_tyre_l: List[float] = []
        p_speech_l: List[float] = []
        p_high_l: List[float] = []
        p_tot_l: List[float] = []
        p_a_l: List[float] = []

        for f in range(frames_per_sec):
            start = int((s + f / frames_per_sec) * sr)
            if start + fft_size > len(samples):
                break
            buf = [complex(samples[start + k] * hann[k], 0.0) for k in range(fft_size)]
            spec = _fft_radix2(buf)
            magsq = [(spec[k].real * spec[k].real + spec[k].imag * spec[k].imag) * norm for k in range(fft_size // 2 + 1)]

            pr = sum(magsq[b_rumble[0]:b_rumble[1]])
            pt = sum(magsq[b_tyre[0]:b_tyre[1]])
            ps = sum(magsq[b_speech[0]:b_speech[1]])
            ph = sum(magsq[b_high[0]:b_high[1]])
            pa = sum(magsq[b_all[0]:b_all[1]])
            pa_wt = sum(magsq[k] * a_weights[k] for k in range(b_all[0], b_all[1]))

            p_rumble_l.append(pr)
            p_tyre_l.append(pt)
            p_speech_l.append(ps)
            p_high_l.append(ph)
            p_tot_l.append(pa)
            p_a_l.append(pa_wt)

        if not p_tot_l:
            continue

        # Average power per band over the second
        rumble_db = _db_from_power(statistics.mean(p_rumble_l))
        tyre_db = _db_from_power(statistics.mean(p_tyre_l))
        speech_db = _db_from_power(statistics.mean(p_speech_l))
        high_db = _db_from_power(statistics.mean(p_high_l))
        tot_db = _db_from_power(statistics.mean(p_tot_l))
        tot_a_db = _db_from_power(statistics.mean(p_a_l))
        low_db = _db_from_power(statistics.mean(p_rumble_l) + statistics.mean(p_tyre_l))

        # Temporal modulation (std dev of speech-band dB across sub-second frames)
        sp_frame_dbs = [_db_from_power(p) for p in p_speech_l]
        tot_frame_dbs = [_db_from_power(p) for p in p_tot_l]
        speech_mod_db = statistics.pstdev(sp_frame_dbs) if len(sp_frame_dbs) > 1 else 0.0
        tot_mod_db = statistics.pstdev(tot_frame_dbs) if len(tot_frame_dbs) > 1 else 0.0

        speech_minus_low = speech_db - low_db
        sp_kmh = round(speeds_ms[s] * 3.6, 1) if speeds_ms[s] is not None else None

        # Heuristic class label (exploratory — validate by listening!)
        # Steady cabin/road noise: low-frequency dominated and temporally steady.
        # Speech / cabin sounds: bursty sub-second modulation OR strong mid-band dominance.
        if s == 0:
            label = "start_transient"
        elif tot_db <= -100.0:
            label = "mic_dropout"
        elif (speech_minus_low >= 1.5 and speech_mod_db >= 2.0) or (speech_mod_db >= 3.8 and speech_minus_low >= -8.0):
            label = "speech_or_sound"
        elif sp_kmh is not None and sp_kmh < 2.0 and tot_db < -42.0:
            label = "quiet_stopped"
        else:
            label = "road_steady"

        row: Dict[str, object] = {
            "t": s,
            "mmss": format_mmss(s),
            "kmh": sp_kmh,
            "tot_db": round(tot_db, 2),
            "dbfs_a": round(tot_a_db, 2),
            "rumble_db": round(rumble_db, 2),
            "tyre_db": round(tyre_db, 2),
            "low_db": round(low_db, 2),
            "speech_db": round(speech_db, 2),
            "high_db": round(high_db, 2),
            "speech_minus_low_db": round(speech_minus_low, 2),
            "speech_mod_db": round(speech_mod_db, 2),
            "tot_mod_db": round(tot_mod_db, 2),
            "label": label,
        }
        if cal_offset_db is not None:
            row["approx_dba"] = round(tot_a_db + cal_offset_db, 1)
        per_sec.append(row)

    # Speed-binned comparison of road-only vs all frames
    speed_bins = [
        ("0-5 km/h", 0.0, 5.0),
        ("5-20 km/h", 5.0, 20.0),
        ("20-40 km/h", 20.0, 40.0),
        ("40-60 km/h", 40.0, 60.0),
        ("60-80 km/h", 60.0, 80.0),
        ("80+ km/h", 80.0, 250.0),
    ]
    bin_stats = []
    for blabel, lo, hi in speed_bins:
        all_rows = [r for r in per_sec if r["kmh"] is not None and lo <= r["kmh"] < hi]
        road_rows = [r for r in all_rows if r["label"] in ("road_steady", "quiet_stopped")]
        sp_rows = [r for r in all_rows if r["label"] == "speech_or_sound"]
        if not all_rows:
            continue
        bin_entry: Dict[str, object] = {
            "bin": blabel,
            "n_all": len(all_rows),
            "n_road": len(road_rows),
            "n_speech": len(sp_rows),
            "low_med_all": round(statistics.median(r["low_db"] for r in all_rows), 2),
            "speech_med_all": round(statistics.median(r["speech_db"] for r in all_rows), 2),
            "tot_med_road": round(statistics.median(r["tot_db"] for r in road_rows), 2) if road_rows else None,
            "dbfs_a_med_road": round(statistics.median(r["dbfs_a"] for r in road_rows), 2) if road_rows else None,
            "low_med_road": round(statistics.median(r["low_db"] for r in road_rows), 2) if road_rows else None,
            "speech_med_speech": round(statistics.median(r["speech_db"] for r in sp_rows), 2) if sp_rows else None,
            "mod_med_road": round(statistics.median(r["speech_mod_db"] for r in road_rows), 2) if road_rows else None,
            "mod_med_speech": round(statistics.median(r["speech_mod_db"] for r in sp_rows), 2) if sp_rows else None,
        }
        if cal_offset_db is not None and road_rows:
            bin_entry["approx_dba_med_road"] = round(float(bin_entry["dbfs_a_med_road"]) + cal_offset_db, 1)
        bin_stats.append(bin_entry)

    # Class counts
    counts: Dict[str, int] = {}
    for r in per_sec:
        lbl = str(r["label"])
        counts[lbl] = counts.get(lbl, 0) + 1

    # Pick representative sample windows for human spot-checking by ear
    def top_windows(rows: List[Dict[str, object]], key_fn, n: int = 4) -> List[Dict[str, object]]:
        ranked = sorted(rows, key=key_fn, reverse=True)
        chosen: List[Dict[str, object]] = []
        for r in ranked:
            if any(abs(int(r["t"]) - int(c["t"])) < 20 for c in chosen):
                continue
            chosen.append(r)
            if len(chosen) >= n:
                break
        return chosen

    stopped_quiet = [r for r in per_sec if r["kmh"] is not None and r["kmh"] < 2.0 and r["label"] in ("quiet_stopped", "road_steady")]
    highway_road = [r for r in per_sec if r["kmh"] is not None and r["kmh"] >= 70.0 and r["label"] == "road_steady"]
    speech_candidates = [r for r in per_sec if r["label"] == "speech_or_sound"]

    # Idle sanity-check floor (median of quietest stopped seconds)
    idle_floor_dbfs_a = (
        round(statistics.median(float(r["dbfs_a"]) for r in sorted(stopped_quiet, key=lambda x: float(x["dbfs_a"]))[:10]), 2)
        if stopped_quiet
        else None
    )

    return {
        "file": rec.path.name,
        "duration_s": round(duration_s, 2),
        "sample_rate_hz": sr,
        "fft_size": fft_size,
        "cal_offset_db": cal_offset_db,
        "idle_floor_dbfs_a": idle_floor_dbfs_a,
        "note": "Aggregate cabin noise in uncalibrated dBFS(A) (IEC 61672 weighting on 8 kHz mono, NOT true dBA unless calibrated). Speech/sound bursts are masked from steady-road medians.",
        "class_counts_s": counts,
        "speed_bins": bin_stats,
        "samples": {
            "quiet_stopped": top_windows(stopped_quiet, lambda r: -float(r["tot_db"]), 3),
            "highway_road": top_windows(highway_road, lambda r: float(r["kmh"] or 0), 3),
            "speech_or_sound": top_windows(speech_candidates, lambda r: float(r["speech_minus_low_db"]) + float(r["speech_mod_db"]), 5),
        },
        "timeline": per_sec,
    }
