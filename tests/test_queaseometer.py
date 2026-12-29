"""Zero-dependency unit tests for Quease-o-meter deterministic analytics."""

from __future__ import annotations

import json
import math
import tempfile
import unittest
from pathlib import Path

from queaseometer.audio import a_weight_power
from queaseometer.events import Biquad
from queaseometer.geodata import SpatialGrid, wgs84_to_svy21
from queaseometer.handling import detect_handling_windows_from_series
from queaseometer.segments import detect_epoch_shift, unlock_tier
from queaseometer.studio import build_studio_html


class TestQueaseOMeterMath(unittest.TestCase):
    def test_svy21_origin_exact(self) -> None:
        e, n = wgs84_to_svy21(1.366666666666667, 103.83333333333333)
        self.assertAlmostEqual(e, 28001.642, places=2)
        self.assertAlmostEqual(n, 38744.572, places=2)

    def test_a_weighting_curve(self) -> None:
        g_1k = a_weight_power(1000.0)
        g_100 = a_weight_power(100.0)
        g_31 = a_weight_power(31.5)
        self.assertAlmostEqual(g_1k, 1.0, places=3)
        self.assertLess(10 * math.log10(g_100), -18.0)  # IEC 61672: ~ -19.1 dB at 100 Hz
        self.assertLess(10 * math.log10(g_31), -38.0)   # IEC 61672: ~ -39.4 dB at 31.5 Hz

    def test_sway_bandpass_selectivity(self) -> None:
        fs = 100.0

        def rms_out(freq_hz: float) -> float:
            hp = Biquad.highpass(0.1, fs)
            lp = Biquad.lowpass(0.5, fs)
            vals = []
            for i in range(int(fs * 30)):
                x = math.sin(2.0 * math.pi * freq_hz * (i / fs))
                y = lp.step(hp.step(x))
                if i >= int(fs * 10):  # skip startup transient
                    vals.append(y)
            return math.sqrt(sum(v * v for v in vals) / len(vals))

        r_02 = rms_out(0.2)
        r_50 = rms_out(5.0)
        self.assertGreater(r_02, 0.5)
        self.assertLess(r_50, 0.02)

    def test_spatial_grid_nearest(self) -> None:
        grid = SpatialGrid([(100.0, 200.0), (500.0, 500.0)], cell_m=100.0)
        d = grid.nearest_dist_m(103.0, 204.0, max_dist_m=20.0)
        self.assertIsNotNone(d)
        self.assertAlmostEqual(d, 5.0, places=5)
        self.assertIsNone(grid.nearest_dist_m(300.0, 300.0, max_dist_m=20.0))

    def test_unlock_tiers(self) -> None:
        self.assertEqual(unlock_tier(0)["tier"], "locked")
        self.assertEqual(unlock_tier(1)["tier"], "first_pass_live_meter_only")
        self.assertEqual(unlock_tier(3)["tier"], "route_detected_early_trend")
        self.assertEqual(unlock_tier(5)["tier"], "baseline_locked_mod_delta_unlocked")
        self.assertEqual(unlock_tier(10)["tier"], "high_confidence_leaderboard_and_degradation")
        self.assertEqual(unlock_tier(4)["passes_to_next"], 1)

    def test_detect_epoch_shift(self) -> None:
        flat = [0.134, 0.136, 0.135, 0.134, 0.137, 0.135, 0.134, 0.136]
        self.assertFalse(detect_epoch_shift(flat)["detected"])
        shifted = [0.134, 0.136, 0.135, 0.134, 0.105, 0.107, 0.104, 0.106]
        res = detect_epoch_shift(shifted)
        self.assertTrue(res["detected"])
        self.assertEqual(res["split_index"], 4)
        self.assertLess(res["delta"], -0.025)

    def test_detect_handling_windows(self) -> None:
        # Clean driving below 0.45 rad/s -> zero trims
        clean = {s: 0.25 for s in range(120)}
        res_clean = detect_handling_windows_from_series(clean, duration_s=120.0)
        self.assertFalse(res_clean["has_handling"])
        self.assertEqual(res_clean["trim_start_s"], 0.0)
        self.assertEqual(res_clean["trim_end_s"], 120.0)

        # Mid-ride handling + trailing pickup -> mid flagged, tail trimmed
        dirty = {s: 0.2 for s in range(200)}
        for s in range(80, 86):
            dirty[s] = 2.4
        for s in range(180, 200):
            dirty[s] = 5.1
        res_dirty = detect_handling_windows_from_series(dirty, duration_s=200.0)
        self.assertTrue(res_dirty["has_handling"])
        self.assertEqual(res_dirty["trim_start_s"], 0.0)
        self.assertLessEqual(res_dirty["trim_end_s"], 180.0)
        kinds = [w["kind"] for w in res_dirty["handling_windows"]]
        self.assertIn("mid_ride_handling", kinds)
        self.assertIn("end_trim", kinds)

    def test_studio_html_journeys_modes_and_mobile_nav(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            replay_path = root / "replay.json"
            audio_path = root / "audio.json"
            out_html = root / "studio.html"
            replay_path.write_text(
                json.dumps(
                    {
                        "file": "sample.zip",
                        "summary": {
                            "band_pct": {"calm": 80.0, "watch": 15.0, "rough": 5.0},
                            "p50_score": 18.0,
                            "p95_score": 52.0,
                            "peak_puke_load_pct": 64.0,
                        },
                        "top_moments": [{"t": 2, "mmss": "00:02", "nausea_proxy": 55.0}],
                        "timeline": [
                            {"t": 0, "kmh": 0.0, "nausea_proxy": 5.0, "fast_score": 4.0, "slow_score": 3.0, "puke_load_pct": 2.0},
                            {"t": 2, "kmh": 42.0, "nausea_proxy": 55.0, "fast_score": 48.0, "slow_score": 30.0, "puke_load_pct": 64.0},
                        ],
                    }
                ),
                encoding="utf-8",
            )
            audio_path.write_text(
                json.dumps(
                    {
                        "idle_floor_dbfs_a": -48.0,
                        "class_counts_s": {"speech_or_sound": 1, "road": 1},
                        "speed_bins": [{"bin": "40-60 km/h", "dbfs_a_med_road": -36.5}],
                        "timeline": [
                            {"t": 0, "dbfs_a": -48.0, "low_db": -39.0, "label": "road"},
                            {"t": 2, "dbfs_a": -34.0, "low_db": -31.0, "label": "speech_or_sound"},
                        ],
                    }
                ),
                encoding="utf-8",
            )
            res = build_studio_html(
                [("bus1", "Morning Commute (Bus 123)", replay_path, audio_path)],
                out_html,
                extras={"bus1": {"mode": "bus"}},
            )
            html = res.read_text(encoding="utf-8")
            self.assertIn('"mode":"bus"', html)
            self.assertIn("Journeys", html)
            self.assertIn('data-subtab="cockpit"', html)
            self.assertIn('id="pathCanvas"', html)
            self.assertIn('id="tlCanvas"', html)
            self.assertIn('data-subtab="compare"', html)
            self.assertIn('id="fsModal"', html)
            self.assertIn('id="menuBtn"', html)
            self.assertIn('id="navDrawer"', html)
            self.assertIn('id="pathsPopBtn"', html)
            self.assertIn('id="layersPopBtn"', html)
            self.assertIn('MAP_PROVIDER_META', html)
            self.assertIn('class="view-goal"', html)
            self.assertIn('data-mode="car"', html)
            self.assertIn('data-mode="bus"', html)
            self.assertIn('data-mode="train"', html)
            # Confirm slide-over drawer sits outside the scrollable <main id="mainScroll">
            main_start = html.index('<main class="main"')
            drawer_pos = html.index('id="navDrawer"')
            self.assertLess(drawer_pos, main_start)


if __name__ == "__main__":
    unittest.main()
