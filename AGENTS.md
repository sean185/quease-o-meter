# AGENTS.md

Orientation for AI agents working in `quease-o-meter` (`Quease-o-meter`, Python package `src/queaseometer`, planned Android ID `com.sean.queaseometer`).

## Purpose

Quease-o-meter is a local-first ride comfort & motion-sickness analysis project focused on a **BYD M6** in Singapore:
- **Primary goal:** A **live nausea-o-meter** validated offline by replaying Sensor Logger recordings.
- **Standardization:** **OneMap** Strava-style road segments (using velocity-based polyline snapping) enriched with **LTA DataMall** context layers.

## Hard Rules

1. **Never commit raw data or identifiers.** Keep `dumps/`, `drop-off/`, `archive/`, `reports/`, `*.zip`, `*.mp4`, credentials, device IDs, and raw GPS coordinates out of Git and out of docs.
2. **Be honest about measurement limits.**
   - Phone `dBFS` is uncalibrated relative digital level — never label it `dBA`.
   - Do not claim true ISO 2631-1 seat/floor compliance from phone IMU data; label phone-derived `Wf`/`Wd`/`Wk` metrics as proxies.
   - Separate vertical vs. horizontal via `Gravity.csv` when possible; require fixed-mount confirmation (or validated heading alignment) before interpreting longitudinal/lateral axes or body roll/pitch.
   - Never treat missing microphone readings (gaps) as silence.
   - Always resample irregular-`dt` IMU streams onto a uniform time grid before FFT (dropped browser frames stretch raw-index frequencies by `median_hz / mean_hz`).
   - Never use `Gravity.csv` tilt angle as static car body roll (sensor fusion leans ~45°/g toward apparent gravity); use gravity-projected gyro tilt-rate compliance (`|ω_tilt| / |a_h|`) instead.
3. **Separate verified evidence from exploratory research.** Label claims accurately (`verified`, `working`, `research`, `unconfirmed`). Do not silently invent outside specs or vendor quotes.

## Source-of-Truth Hierarchy

1. [docs/INDEX.md](docs/INDEX.md) — Entry point & document status table.
2. [docs/decisions.md](docs/decisions.md) — Architectural and methodology decisions with rationale.
3. [docs/comfort-branches.md](docs/comfort-branches.md) — Condensed branches of possibilities for car comfort improvement.
4. [docs/experiments/sensor-logger.md](docs/experiments/sensor-logger.md) — Audited Sensor Logger dump facts & validation results.

## Verification Gate & Blind Spots

- Enforce privacy & sprawl guards via `.git/hooks/pre-commit` and run Python tests (`pytest` / `python -m unittest`) when code under `src/` or `tests/` changes.
- **Blind spots (automation cannot prove):** Unit tests cannot prove mount orientation, acoustic calibration (`dBFS` != `dBA`), speech masking, or real-world motion-sickness correlation. Label phone-derived metrics as proxies and validate against physical ride replays.

## Session-End Latch

1. Run `.git/hooks/pre-commit` (and tests when code changed) and confirm green.
2. Append new decisions to [docs/decisions.md](docs/decisions.md) and dump/trial findings to [docs/experiments/sensor-logger.md](docs/experiments/sensor-logger.md) with epistemic status (`verified | working | research | unconfirmed`).
3. Promote any discovered parsing, axis, or measurement bug into both a test under `tests/` and a 1-line Hard Rule above.
