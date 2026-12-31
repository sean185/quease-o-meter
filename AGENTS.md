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
   - Never treat missing microphone readings (gaps) as silence, and flag persistent mid-drive `≥18 dB` mic floor shifts (e.g., Android Auto voice assistant / call audio-focus handoffs) as non-comparable rather than trusting negative noise-vs-speed slopes.
   - Filter coarse GPS fixes (`horizontalAccuracy > 100 m`, e.g. tunnel cell-tower fallbacks) from live/review map trails, bump attribution, and segment discovery while keeping raw `Location.csv` intact.
   - Discover IMU resampling need per recording: keep clean streams (`<=5%` dropped frames, `rate_ratio <= 1.05`) at their native rate to avoid unnecessary downsampling roll-off/aliasing, resample irregular-`dt`/frame-dropping streams onto a uniform grid at their effective mean Hz before FFT (dropped browser frames stretch raw-index frequencies by `median_hz / mean_hz`), and apply a zero-phase Butterworth anti-aliasing LPF (`0.45 * target_fs`) whenever downsampling (`src_fs > 1.1 * target_fs`) for cross-car comparisons so `20–45 Hz` road texture never folds into `8–20 Hz`.
   - Never use `Gravity.csv` tilt as body roll. Treat gravity-projected gyro tilt rate divided by horizontal acceleration as exploratory. Yaw can leak into tilt during turns. Check reference sensitivity before comparing cars and never infer roll angle or driver independence from this ratio.
   - Preserve genuine motion, including strong acceleration, in passenger exposure. Apply manoeuvre exclusions only in separately labelled comparisons, symmetrically across vehicles, and report how exclusions affect the result.
   - Keep passenger insights functional offline without requiring uploads or interaction during motion. Missing reports are unknown. Driver impressions and chassis scores cannot validate passenger nausea predictions.
   - Rank detected events per type (`bump`/`surge`/`qpeak` quotas) rather than sorting incompatible units (`Q` vs `m/s²`), use half-open `[fLo, fHi)` FFT band bins to prevent boundary double-counting, and update `Biquad` coefficients in-place on sustained rate shifts rather than zeroing delay lines on jitter.
   - For broadband Ride Refinement include 8–10 Hz within each window before aggregation. Keep qualifying samples, distinct manoeuvres and contributing journeys separate. Never label ticks as turns or stops, or coverage as accuracy.
   - Auto-mask brief phone haptic vibration notifications (`detectBuzzWindows`: stopped high-freq spikes or moving high-freq chatter with `hfRms >= 0.90`, `maxDa >= 1.4`, `hf/lf >= 6.0`, and `maxOmega < 0.20` so normal rough road texture never false-triggers) so aliased 150–250 Hz LRA buzzes are excluded from `Ride Refinement`, `Idle Serenity`, and `Bump` events.
3. **Separate verified evidence from exploratory research.** Label claims accurately (`verified`, `working`, `research`, `unconfirmed`). Do not silently invent outside specs or vendor quotes.
4. **PWA UX & visual invariants (`pwa/`).**
   - **Live testers:** Pushes to main publish via GitHub Pages. Gate trials behind Settings → Experimental mode (local, default off). Keep standard behavior until explicitly promoted. The 40/35/25 weights and Ride Refinement label are standard. Reserve Experimental mode for Longitudinal Smoothness. Include the scoring variant in cache signatures and test off → on → off across reloads.
   - **Subjective HUD feel tags only:** Reserve Live HUD quick-feel buttons for subjective passenger sensations (`Queasy`, `Dizzy`, `Uncomfy`) — never duplicate auto-detected motion events (`Harsh Jolt`, `Brake Lurch`). Keep the raw XYZ sensor feed visible and untruncated.
   - **Typography & theming:** Use system UI sans-serif for all headings, labels, status words, pills, and buttons; reserve `.mono` (`tabular-nums`) strictly for numeric readouts, timestamps, XYZ vectors, and metrics. Default theme to `Auto (System)` (`prefers-color-scheme`), verify WCAG AA contrast in both Dark and Light modes, keep touch targets ≥44px, and enforce uniform vertical spacing across mobile and desktop.
   - **Timestamps & durations:** Default journey timestamps to decreasing significance (`YYYY/MM/DD HH:mm:ss`, 24-hour) and durations to explicit minute/second units without hours (`19m 05s` / `17s`), configurable in Settings.
   - **Single navigation surface & SW versioning:** Keep one unified 5-tab nav (`Record`, `Journeys`, `Segments`, `Lab`, `Settings`; Garage inside Settings + Record shortcut; Disclosure inside Lab). Bump `APP_VERSION` in `pwa/sw.js` on every PWA edit so clients refresh cached assets cleanly.

## Source-of-Truth Hierarchy

For measurement changes, first check the [motion sickness requirements](docs/research/metrics.md#motion-sickness-requirements) and [methodology limits](docs/methodology-and-caveats.md). Distinguish proposals from shipped behaviour.

1. [docs/INDEX.md](docs/INDEX.md) — Entry point & document status table.
2. [docs/decisions.md](docs/decisions.md) — Architectural and methodology decisions with rationale.
3. [docs/comfort-branches.md](docs/comfort-branches.md) — Condensed branches of possibilities for car comfort improvement.
4. [docs/experiments/sensor-logger.md](docs/experiments/sensor-logger.md) — Audited native Sensor Logger dump facts & validation results.
5. [docs/experiments/pwa-capture.md](docs/experiments/pwa-capture.md) — Audited local-first PWA (`pwa/`) capture findings & cross-car fingerprints.

## Verification Gate & Blind Spots

- Enforce privacy & sprawl guards via `.git/hooks/pre-commit` and run Python tests with `PYTHONPATH=src` (`$env:PYTHONPATH='src'; python -m unittest discover -s tests -v` on Windows PowerShell) when code changes or before committing.
- **Blind spots (automation cannot prove):** Unit tests cannot prove mount orientation, acoustic calibration (`dBFS` != `dBA`), speech masking, or real-world motion-sickness correlation. Label phone-derived metrics as proxies and validate against physical ride replays.

## Session-End Latch

1. Run `.git/hooks/pre-commit` (and tests when code changed) and confirm green.
2. Append new decisions to [docs/decisions.md](docs/decisions.md) and dump/trial findings to [docs/experiments/sensor-logger.md](docs/experiments/sensor-logger.md) with epistemic status (`verified | working | research | unconfirmed`).
3. Promote any discovered parsing, axis, or measurement bug into both a test under `tests/` and a 1-line Hard Rule above.
