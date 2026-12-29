"""CLI entrypoint for querying Sensor Logger ZIP dumps without loading raw CSVs into context."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any, Dict, List

from .audio import analyze_audio_bands
from .datamall import match_trip_to_datamall, sync_datamall_context
from .events import AnalysisConfig, analyze_imu_and_events, extract_regimes
from .fingerprint import analyze_vehicle_fingerprint
from .geodata import annotate_trip_infra
from .heading import analyze_driver_profile
from .loader import format_mmss, load_recording
from .noise import analyze_noise_baseline
from .replay import MeterConfig, run_replay
from .segments import discover_recurring_segments
from .vibration import analyze_vibration_bands


def _emit(data: Dict[str, Any], as_json: bool, out_path: str | None) -> None:
    if out_path:
        p = Path(out_path)
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(json.dumps(data, indent=2), encoding="utf-8")
        print(f"Wrote report to {p}")
    if as_json:
        print(json.dumps(data, indent=2))
        return
    _pretty_print(data)


def _pretty_print(data: Dict[str, Any]) -> None:
    print(json.dumps(data, indent=2))


def cmd_summary(args: argparse.Namespace) -> None:
    rec = load_recording(args.zip)
    reg = extract_regimes(rec)
    imu = analyze_imu_and_events(rec, top_n=5)
    noise = analyze_noise_baseline(rec, top_n=5, probe_mp4=not args.no_mp4)
    payload = {
        "recording": {
            "file": rec.path.name,
            "recording_time": rec.recording_time,
            "timezone": rec.timezone,
            "app_version": rec.app_version,
            "device_model": rec.device_model,
            "has_compass": rec.has_compass,
            "has_mp4": rec.has_mp4,
            "mp4_bytes": rec.mp4_bytes,
        },
        "streams": {
            k: {
                "rows": v.rows,
                "span_s": round(v.span_s, 2),
                "hz": round(v.hz, 1),
                "max_gap_s": round(v.max_gap_s, 3),
                "gaps_over_1s": v.gaps_over_1s,
                "gaps_over_5s": v.gaps_over_5s,
            }
            for k, v in rec.streams.items()
        },
        "regimes_total_s": reg.get("totals_s", {}),
        "stops_detected": reg.get("stop_count"),
        "imu_summary": imu["summary"],
        "noise_baseline_fit": noise["baseline_fit"],
        "noise_mp4": noise["mp4"],
    }
    if not args.json and not args.out:
        print(f"=== {rec.path.name} ({rec.device_model}, v{rec.app_version}) ===")
        for k, v in payload["streams"].items():
            print(f"  {k:14s}: {v['rows']:>7,} rows | {v['hz']:>5.1f} Hz | max gap {v['max_gap_s']:>8.3f} s")
        print("  Regimes (s):  ", payload["regimes_total_s"])
        print("  Stops:        ", payload["stops_detected"])
        print("  IMU summary:  ", payload["imu_summary"])
        print("  Noise slope:  ", payload["noise_baseline_fit"].get("slope_db_per_10kmh"), "dB per 10 km/h (dBFS)")
        if payload["noise_mp4"].get("available"):
            m = payload["noise_mp4"]
            print(f"  MP4 audio:     {m.get('codec')} | {m.get('sample_rate_hz')} Hz | {m.get('duration_s')} s")
        return
    _emit(payload, args.json, args.out)


def cmd_regimes(args: argparse.Namespace) -> None:
    rec = load_recording(args.zip)
    cfg = AnalysisConfig(min_regime_s=args.min_s)
    res = extract_regimes(rec, cfg)
    if not args.json and not args.out:
        print(f"=== Regimes: {rec.path.name} ===")
        print("Totals (s):", res["totals_s"])
        print(f"Stops: {res['stop_count']} | Starts: {res['start_count']}")
        for seg in res["segments"][: args.limit]:
            t0 = format_mmss(seg["start_s"])
            t1 = format_mmss(seg["end_s"])
            print(f"  {t0}–{t1} ({seg['duration_s']:>6.1f}s) | {seg['regime']:8s} | med {seg['median_kmh']} km/h | max {seg['max_kmh']} km/h")
        return
    _emit(res, args.json, args.out)


def cmd_events(args: argparse.Namespace) -> None:
    rec = load_recording(args.zip)
    cfg = AnalysisConfig(
        jam_brake_ms2=args.jam_brake,
        hard_accel_ms2=args.hard_accel,
        min_horiz_event_ms2=args.min_horiz,
        bump_vert_ms2=args.min_vert,
    )
    res = analyze_imu_and_events(rec, cfg, top_n=args.top)
    if not args.json and not args.out:
        print(f"=== Events: {rec.path.name} ===")
        print("Mount note:", res["mount_assumption"])
        print("Summary:", res["summary"])
        print(f"\nGPS jam-brake candidates (IMU-checked, <= -{cfg.jam_brake_ms2} m/s²):")
        for e in res["gps_jam_brakes"]:
            print(f"  {format_mmss(e['t_s'])} | {e['decel_ms2']:>5.2f} m/s² ({e['decel_g']:>5.2f} g) | IMU {e['imu_peak_horiz_ms2']} m/s² | {e['speed_from_kmh']} → {e['speed_to_kmh']} km/h")
        print(f"\nGPS hard-accel candidates (IMU-checked, >= +{cfg.hard_accel_ms2} m/s²):")
        for e in res["gps_hard_accels"]:
            print(f"  {format_mmss(e['t_s'])} | +{e['accel_ms2']:>4.2f} m/s² (+{e['accel_g']:>4.2f} g) | IMU {e['imu_peak_horiz_ms2']} m/s² | {e['speed_from_kmh']} → {e['speed_to_kmh']} km/h")
        if res["rejected_gps_glitch_count"]:
            print(f"\nRejected GPS dropout/jump glitches ({res['rejected_gps_glitch_count']} total, IMU disagreed):")
            for e in res["rejected_gps_glitches"]:
                print(f"  {format_mmss(e['t_s'])} | GPS {e['a_lon_ms2']:+.2f} m/s² vs IMU {e['imu_peak_horiz_ms2']} m/s² | {e['speed_from_kmh']} → {e['speed_to_kmh']} km/h")
        print(f"\nTop horizontal accel events (>= {cfg.min_horiz_event_ms2} m/s²):")
        for e in res["top_horiz_events"]:
            print(f"  {format_mmss(e['start_s'])}–{format_mmss(e['end_s'])} | peak {e['peak']:.2f} m/s² | {e['speed_kmh']} km/h")
        print(f"\nTop vertical bump events (>= {cfg.bump_vert_ms2} m/s²):")
        for e in res["top_vertical_bumps"]:
            print(f"  {format_mmss(e['start_s'])}–{format_mmss(e['end_s'])} | peak {e['peak']:.2f} m/s² | {e['speed_kmh']} km/h")
        print("\nTop 10s low-freq sway windows (0.1–0.5 Hz proxy):")
        for w in res["top_sway_windows_10s"]:
            print(f"  {format_mmss(w['start_s'])}–{format_mmss(w['end_s'])} | RMS {w['sway_01_05hz_rms_ms2']:.4f} m/s² | {w['mean_kmh']} km/h")
        return
    _emit(res, args.json, args.out)


def cmd_noise(args: argparse.Namespace) -> None:
    rec = load_recording(args.zip)
    res = analyze_noise_baseline(rec, top_n=args.top, probe_mp4=not args.no_mp4)
    if not args.json and not args.out:
        print(f"=== Noise Baseline: {rec.path.name} ===")
        print("NOTE:", res["unit_warning"])
        print(f"Mic rows: {res['mic_rows_total']:,} | max gap: {res['mic_max_gap_s']} s | speed-paired: {res['valid_speed_paired_samples']:,} (dropped GPS gap: {res['dropped_gps_gap_samples']})")
        fit = res["baseline_fit"]
        print(f"Linear fit (moving bins): {fit['slope_db_per_10kmh']} dB per 10 km/h (intercept {fit['intercept_dbfs']} dBFS)")
        print("\nSpeed bins:")
        for b in res["speed_bins"]:
            print(f"  {b['bin']:24s} | n={b['samples']:>5,} | med {b['median_dbfs']:>6.2f} dBFS | P10–P90: {b['p10_dbfs']:.2f} to {b['p90_dbfs']:.2f} (spread {b['spread_p90_p10_db']:.2f} dB)")
        print("\nLoud-for-speed 5s windows (>= +3 dB above baseline):")
        for w in res["loud_for_speed_windows"]:
            print(f"  {format_mmss(w['start_s'])}–{format_mmss(w['end_s'])} | {w['median_kmh']:>4.1f} km/h | {w['median_dbfs']:.2f} vs exp {w['expected_dbfs']:.2f} (+{w['excess_db']:.2f} dB)")
        if res["mp4"].get("available"):
            m = res["mp4"]
            print(f"\nMP4 audio: {m.get('codec')} | {m.get('sample_rate_hz')} Hz | {m.get('channels')} ch | {m.get('duration_s')} s | {m.get('size_bytes'):,} bytes")
        return
    _emit(res, args.json, args.out)


def cmd_compare(args: argparse.Namespace) -> None:
    rec_a = load_recording(args.zip_a)
    rec_b = load_recording(args.zip_b)
    imu_a = analyze_imu_and_events(rec_a, top_n=5)["summary"]
    imu_b = analyze_imu_and_events(rec_b, top_n=5)["summary"]
    n_a = analyze_noise_baseline(rec_a, top_n=3, probe_mp4=False)
    n_b = analyze_noise_baseline(rec_b, top_n=3, probe_mp4=False)
    bins_a = {b["bin"]: b for b in n_a.get("speed_bins", [])}
    bins_b = {b["bin"]: b for b in n_b.get("speed_bins", [])}
    noise_deltas = []
    for label in sorted(set(bins_a) & set(bins_b)):
        ba, bb = bins_a[label], bins_b[label]
        if ba["samples"] >= 50 and bb["samples"] >= 50 and ba["median_dbfs"] is not None and bb["median_dbfs"] is not None:
            noise_deltas.append(
                {
                    "bin": label,
                    "a_samples": ba["samples"],
                    "b_samples": bb["samples"],
                    "a_median_dbfs": ba["median_dbfs"],
                    "b_median_dbfs": bb["median_dbfs"],
                    "delta_b_minus_a_db": round(bb["median_dbfs"] - ba["median_dbfs"], 2),
                }
            )
    payload = {
        "a": rec_a.path.name,
        "b": rec_b.path.name,
        "imu_a": imu_a,
        "imu_b": imu_b,
        "noise_speed_matched_deltas": noise_deltas,
        "note": "Compare dBFS deltas only when same phone, fixed mount, and valid mic coverage (>=50 samples/bin).",
    }
    if not args.json and not args.out:
        print(f"=== Compare: A={rec_a.path.name} vs B={rec_b.path.name} ===")
        for k in sorted(imu_a):
            print(f"  {k:24s}: A={imu_a[k]} | B={imu_b[k]}")
        print("\nSpeed-matched dBFS deltas (B - A, >=50 samples each):")
        for d in noise_deltas:
            print(f"  {d['bin']:24s}: A={d['a_median_dbfs']:.2f} (n={d['a_samples']}) | B={d['b_median_dbfs']:.2f} (n={d['b_samples']}) | Δ={d['delta_b_minus_a_db']:+.2f} dB")
        return
    _emit(payload, args.json, args.out)


def cmd_audio_bands(args: argparse.Namespace) -> None:
    res = analyze_audio_bands(args.zip, cal_offset_db=args.cal_offset)
    if args.out:
        p = Path(args.out)
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(json.dumps(res, indent=2), encoding="utf-8")
        print(f"Wrote audio-band report to {p}")
    if args.json:
        compact = {k: v for k, v in res.items() if k != "timeline"}
        compact["timeline_rows"] = len(res["timeline"])
        print(json.dumps(compact, indent=2))
        return
    print(f"=== Audio Spectral Analysis: {res['file']} ({res['duration_s']} s) ===")
    print("NOTE:", res["note"])
    print("Idle floor sanity check (dBFS(A)):", res["idle_floor_dbfs_a"])
    print("Class counts (s):", res["class_counts_s"])
    print("\nSpeed bins (speech-masked steady cabin noise):")
    for b in res["speed_bins"]:
        dba_str = f" | ~{b['approx_dba_med_road']} dBA" if "approx_dba_med_road" in b else ""
        print(
            f"  {b['bin']:10s} | all={b['n_all']:>3}s (road={b['n_road']:>3}s, speech={b['n_speech']:>3}s) "
            f"| steady dBFS(A) {b['dbfs_a_med_road']}{dba_str} | low {b['low_med_road']} dBFS"
        )
    print("\nSample timestamps to spot-check by ear:")
    for group in ("quiet_stopped", "highway_road", "speech_or_sound"):
        rows = res["samples"].get(group, [])
        if not rows:
            continue
        print(f"  [{group}]")
        for r in rows:
            print(
                f"    {r['mmss']} | {str(r['kmh']):>5s} km/h | dBFS(A) {r['dbfs_a']:>6.1f} | low {r['low_db']:>6.1f} "
                f"| sp {r['speech_db']:>6.1f} (Δ={r['speech_minus_low_db']:>+5.1f}) | mod {r['speech_mod_db']:.1f} dB"
            )


def cmd_replay(args: argparse.Namespace) -> None:
    cfg = MeterConfig(
        fast_ema_s=args.fast_ema,
        slow_ema_s=args.slow_ema,
        jerk_scale_ms3=args.jerk_scale,
        sway_scale_ms2=args.sway_scale,
        w_fast=args.w_fast,
        w_slow=args.w_slow,
    )
    res = run_replay(args.zip, cfg, emit_hz=args.emit_hz)
    if args.out:
        p = Path(args.out)
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(json.dumps(res, indent=2), encoding="utf-8")
        print(f"Wrote replay report to {p}")
    if args.json:
        compact = {k: v for k, v in res.items() if k != "timeline"}
        compact["timeline_rows"] = len(res["timeline"])
        print(json.dumps(compact, indent=2))
        return
    print(f"=== Nausea-o-Meter Replay: {res['file']} ===")
    print("NOTE:", res["disclaimer"])
    print("Config:", res["config"])
    print("Summary:", res["summary"])
    print("\nTop moments (spaced >= 20 s apart):")
    for m in res["top_moments"]:
        print(f"  {m['mmss']} | score {m['nausea_proxy']:>4.1f} [{m['band']:5s}] | fast {m['fast_score']:>4.1f} | slow {m['slow_score']:>4.1f} | {m['kmh']} km/h")


def cmd_vib_bands(args: argparse.Namespace) -> None:
    res = analyze_vibration_bands(args.zip, fft_size=args.fft_size)
    if args.out:
        p = Path(args.out)
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(json.dumps(res, indent=2), encoding="utf-8")
        print(f"Wrote vibration report to {p}")
    if args.json:
        print(json.dumps(res, indent=2))
        return
    print(f"=== Vibration FFT Band-RMS: {res['file']} ({res['fs_hz']} Hz, {res['window_s']} s windows) ===")
    print("NOTE:", res["note"])
    for bname, bdata in res["buckets"].items():
        print(f"\n[{bname}] ({bdata['windows']} windows)")
        for band, rms in bdata["median_rms_ms2"].items():
            mean_r = bdata["mean_rms_ms2"][band]
            sh = bdata["energy_share_pct"][band]
            print(f"  {band:20s} | med {rms:.4f} m/s² | mean {mean_r:.4f} m/s² | share {sh:>4.1f}%")


def cmd_driver_profile(args: argparse.Namespace) -> None:
    res = analyze_driver_profile(args.zip)
    if args.out:
        p = Path(args.out)
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(json.dumps(res, indent=2), encoding="utf-8")
        print(f"Wrote driver profile report to {p}")
    if args.json:
        print(json.dumps(res, indent=2))
        return
    al = res.get("alignment", {})
    print(f"=== Driver Profile (Auto Yaw Aligned): {res.get('file', args.zip)} ===")
    print(f"Alignment: {al.get('status')} | r={al.get('gps_imu_correlation_r')} | n={al.get('straight_intervals')} | yaw={al.get('yaw_offset_from_phone_top_deg')}° | tilt={al.get('tilt_from_flat_deg')}°")
    if "driver_style" not in res:
        return
    ds = res["driver_style"]
    m = res["metrics"]
    print(f"Driver Style: {ds['score_0_100']}/100 [{ds['label']}] | subscores={ds['subscores']}")
    print(f"  Longitudinal: brake P95 {m['p95_brake_ms2']} m/s² | accel P95 {m['p95_accel_ms2']} m/s² | lon jerk P95 {m['p95_lon_jerk_ms3']} m/s³ | sway {m['signed_lon_sway_01_05hz_rms_ms2']} m/s²")
    print(f"  Lateral:      corner P95 {m['p95_corner_lat_ms2']} m/s² | lat jerk P95 {m['p95_lat_jerk_ms3']} m/s³ | sway {m['signed_lat_sway_01_05hz_rms_ms2']} m/s²")


def cmd_datamall_sync(args: argparse.Namespace) -> None:
    geo_ids = [x.strip() for x in args.geo.split(",") if x.strip()] if args.geo else None
    res = sync_datamall_context(geo_ids=geo_ids)
    print(json.dumps(res, indent=2))


def cmd_datamall_match(args: argparse.Namespace) -> None:
    res = match_trip_to_datamall(args.zip, radius_m=args.radius_m)
    if args.out:
        p = Path(args.out)
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(json.dumps(res, indent=2), encoding="utf-8")
        print(f"Wrote DataMall match report to {p}")
    print(json.dumps(res, indent=2))


def cmd_infra_match(args: argparse.Namespace) -> None:
    res = annotate_trip_infra(args.zip, hump_radius_m=args.hump_radius, light_radius_m=args.light_radius)
    if args.out:
        p = Path(args.out)
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(json.dumps(res, indent=2), encoding="utf-8")
        print(f"Wrote infra report to {p}")
    if args.json:
        print(json.dumps(res, indent=2))
        return
    print(f"=== LTA Infrastructure Match: {res['file']} ===")
    print("Corridor approx counts:", res["infra_corridor_approx_counts"])
    print("Vertical bump tags:", res["bump_tagging_counts"])
    for b in res["tagged_bumps"][:10]:
        print(f"  {b['mmss']} | {b['peak_vert_ms2']:.2f} m/s² @ {b['speed_kmh']} km/h -> {b['infra_tag']} (d={b['dist_m']} m)")
    print("Stop tags:", res["stop_tagging_counts"])
    for s in res["tagged_stops"][:10]:
        print(f"  {s['mmss']} | stopped {s['stopped_s']}s -> {s['infra_tag']} (d={s['dist_m']} m)")


def cmd_segments(args: argparse.Namespace) -> None:
    res = discover_recurring_segments(args.zips, cell_m=args.cell_m, min_trips=args.min_trips)
    if args.out:
        p = Path(args.out)
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(json.dumps(res, indent=2), encoding="utf-8")
        print(f"Wrote segments report to {p}")
    if args.json:
        print(json.dumps(res, indent=2))
        return
    print(f"=== Recurring Segments ({res['trips_analyzed']} trips, {res['shared_segment_count']} found) ===")
    for s in res["segments"][:10]:
        u = s["unlock"]
        print(f"  {s['segment_id']} | ~{s['approx_length_m']:>4} m | N={s['n_trips']} | {u['tier']}")


def cmd_fingerprint(args: argparse.Namespace) -> None:
    results = [analyze_vehicle_fingerprint(z, target_fs=args.target_fs) for z in args.zips]
    payload: Dict[str, Any] = {"count": len(results), "target_fs_hz": args.target_fs, "recordings": results}
    if args.out:
        p = Path(args.out)
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(json.dumps(payload, indent=2), encoding="utf-8")
        print(f"Wrote fingerprint report to {p}")
    if args.json:
        print(json.dumps(payload, indent=2))
        return
    print(f"=== Vehicle Fingerprint (uniform {args.target_fs:.0f} Hz grid, proxies only) ===")
    hdr = (
        f"{'File':36s} {'Src':6s} {'Hz':5s} {'Drop%':5s} {'Step':5s} "
        f"{'Roll':5s} {'Urb12/24':8s} {'HwyPk':6s} {'Hwy10-20':8s} {'Idle10-20':9s}"
    )
    print(hdr)
    print("-" * len(hdr))
    for r in results:
        q = r["quality"]
        u = r["psd_uniform"].get("urban_20_55", {})
        h = r["psd_uniform"].get("highway_70p", {})
        s = r["psd_uniform"].get("stopped", {})
        c = r["body_compliance"]
        roll = f"{c['corner_roll_dps_per_ms2']:.2f}" if c.get("corner_roll_dps_per_ms2") is not None else "n/a"
        r1224 = f"{u['ratio_1_2_to_2_4']:.3f}" if u.get("ratio_1_2_to_2_4") is not None else "n/a"
        hwypk = f"{h['sprung_peak_hz']:.2f}" if h.get("sprung_peak_hz") is not None else "n/a"
        hwy10 = f"{h['rms_10_20']:.4f}" if h.get("rms_10_20") is not None else "n/a"
        idl10 = f"{s['rms_10_20']:.4f}" if s.get("rms_10_20") is not None else "n/a"
        step = f"{q['quantization_step_ms2']:.2f}" if q.get("quantization_step_ms2") is not None else "n/a"
        print(
            f"{r['file'][:36]:36s} {q['source']:6s} {q['mean_hz']:5.1f} {q['frame_drop_pct']:5.1f} {step:5s} "
            f"{roll:>5s} {r1224:>8s} {hwypk:>6s} {hwy10:>8s} {idl10:>9s}"
        )
        if r.get("aliasing_note"):
            print(f"  Note ({r['file']}): {r['aliasing_note']}")


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="queaseometer", description="Query Sensor Logger ZIP dumps locally.")
    sub = p.add_subparsers(dest="cmd", required=True)

    ps = sub.add_parser("summary", help="Coverage, regimes, IMU & noise overview")
    ps.add_argument("zip")
    ps.add_argument("--no-mp4", action="store_true")
    ps.add_argument("--json", action="store_true")
    ps.add_argument("--out")
    ps.set_defaults(func=cmd_summary)

    pr = sub.add_parser("regimes", help="Contiguous stopped/creep/urban/arterial/highway timeline")
    pr.add_argument("zip")
    pr.add_argument("--min-s", type=float, default=5.0)
    pr.add_argument("--limit", type=int, default=40)
    pr.add_argument("--json", action="store_true")
    pr.add_argument("--out")
    pr.set_defaults(func=cmd_regimes)

    pe = sub.add_parser("events", help="Jam-brakes, hard accels, vertical bumps, jerk, and sway windows")
    pe.add_argument("zip")
    pe.add_argument("--top", type=int, default=10)
    pe.add_argument("--jam-brake", type=float, default=2.2)
    pe.add_argument("--hard-accel", type=float, default=2.0)
    pe.add_argument("--min-horiz", type=float, default=2.2)
    pe.add_argument("--min-vert", type=float, default=2.5)
    pe.add_argument("--json", action="store_true")
    pe.add_argument("--out")
    pe.set_defaults(func=cmd_events)

    pn = sub.add_parser("noise-baseline", help="Speed-normalized dBFS baseline & loud-for-speed windows")
    pn.add_argument("zip")
    pn.add_argument("--top", type=int, default=10)
    pn.add_argument("--no-mp4", action="store_true")
    pn.add_argument("--json", action="store_true")
    pn.add_argument("--out")
    pn.set_defaults(func=cmd_noise)

    pc = sub.add_parser("compare", help="Compare two dumps side-by-side (speed-matched dBFS & IMU)")
    pc.add_argument("zip_a")
    pc.add_argument("zip_b")
    pc.add_argument("--json", action="store_true")
    pc.add_argument("--out")
    pc.set_defaults(func=cmd_compare)

    pa = sub.add_parser("audio-bands", help="Decode Microphone.mp4 into dBFS(A) & speech-masked steady cabin noise")
    pa.add_argument("zip")
    pa.add_argument("--cal-offset", type=float, default=None, help="Optional SPL meter offset K (approx dBA = dBFS(A) + K)")
    pa.add_argument("--json", action="store_true")
    pa.add_argument("--out")
    pa.set_defaults(func=cmd_audio_bands)

    prp = sub.add_parser("replay", help="Replay recording through the calibratable live nausea-o-meter proxy")
    prp.add_argument("zip")
    prp.add_argument("--fast-ema", type=float, default=2.0)
    prp.add_argument("--slow-ema", type=float, default=45.0)
    prp.add_argument("--jerk-scale", type=float, default=4.0)
    prp.add_argument("--sway-scale", type=float, default=0.30)
    prp.add_argument("--w-fast", type=float, default=0.55)
    prp.add_argument("--w-slow", type=float, default=0.45)
    prp.add_argument("--emit-hz", type=float, default=1.0)
    prp.add_argument("--json", action="store_true")
    prp.add_argument("--out")
    prp.set_defaults(func=cmd_replay)

    pv = sub.add_parser("vib-bands", help="Offline Welch FFT vertical vibration band-RMS (1–45 Hz)")
    pv.add_argument("zip")
    pv.add_argument("--fft-size", type=int, default=1024)
    pv.add_argument("--json", action="store_true")
    pv.add_argument("--out")
    pv.set_defaults(func=cmd_vib_bands)

    pd = sub.add_parser("driver-profile", help="Auto yaw alignment + longitudinal/lateral split + driver style score")
    pd.add_argument("zip")
    pd.add_argument("--json", action="store_true")
    pd.add_argument("--out")
    pd.set_defaults(func=cmd_driver_profile)

    pds = sub.add_parser("datamall-sync", help="Fetch LTA DataMall context layers into reports/cache/")
    pds.add_argument("--geo", default=None, help="Comma-separated GeospatialWholeIsland IDs to probe")
    pds.set_defaults(func=cmd_datamall_sync)

    pdm = sub.add_parser("datamall-match", help="Match a trip against cached LTA DataMall layers (privacy-safe)")
    pdm.add_argument("zip")
    pdm.add_argument("--radius-m", type=float, default=80.0)
    pdm.add_argument("--out")
    pdm.set_defaults(func=cmd_datamall_match)

    pin = sub.add_parser("infra-match", help="Tag vertical bumps & stops against LTA RoadHump/Strip/TrafficLight")
    pin.add_argument("zip")
    pin.add_argument("--hump-radius", type=float, default=35.0)
    pin.add_argument("--light-radius", type=float, default=45.0)
    pin.add_argument("--json", action="store_true")
    pin.add_argument("--out")
    pin.set_defaults(func=cmd_infra_match)

    pseg = sub.add_parser("segments", help="Auto-discover recurring shared road corridors across multiple dumps")
    pseg.add_argument("zips", nargs="+")
    pseg.add_argument("--cell-m", type=float, default=60.0)
    pseg.add_argument("--min-trips", type=int, default=2)
    pseg.add_argument("--json", action="store_true")
    pseg.add_argument("--out")
    pseg.set_defaults(func=cmd_segments)

    pfp = sub.add_parser("fingerprint", help="Vehicle-characteristic suspension, roll compliance & idle fingerprint")
    pfp.add_argument("zips", nargs="+")
    pfp.add_argument("--target-fs", type=float, default=40.0, help="Uniform resampling grid Hz (default 40)")
    pfp.add_argument("--json", action="store_true")
    pfp.add_argument("--out")
    pfp.set_defaults(func=cmd_fingerprint)

    return p


def main(argv: List[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    args.func(args)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
