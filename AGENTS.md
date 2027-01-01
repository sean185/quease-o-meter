# AGENTS.md

Orientation for AI agents working in `quease-o-meter` (`Quease-o-meter`, Python package `src/queaseometer`, planned Android ID `com.sean.queaseometer`).

## Purpose

Quease-o-meter is a local-first ride comfort and vehicle comparison app. The BYD M6 in Singapore is a reference vehicle. Motion sickness remains a dedicated research focus with optional passenger participation. Read the [product spec](docs/product.md) for the intended experience and what has actually shipped.
- **Vehicle card:** Prioritise [queasiness questions](docs/product.md#foundation) and interpretable motion evidence. Keep game cues subtle in the [vehicle card](docs/product.md#vehicle-stat-card) through aligned attributes.
- **Standardization:** **OneMap** Strava-style road segments (using velocity-based polyline snapping) enriched with **LTA DataMall** context layers.

## Hard Rules

1. **Never commit raw data or identifiers.** Keep `dumps/`, `drop-off/`, `archive/`, `reports/`, `*.zip`, `*.mp4`, credentials, device IDs, and raw GPS coordinates out of Git and out of docs.
2. **Be honest about measurement limits.**
   - For 3D replay, map known DeviceMotion alpha/beta/gamma to Z/X/Y, preserve Generic Sensor XYZ and label legacy rotations as illustrative. Never infer passenger head motion or seat differences from the marker.
   - Require a finite, nonnegative 1–2 Hz / 2–4 Hz RMS ratio before assigning a primary ride trait. Missing ratios cannot imply firmness.
   - Count only finite Q readings in motion distributions. Missing scores never count as calm. Break Review and shared Q traces at missing samples and gaps instead of drawing zeroes.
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
   - Require a fresh manual mount confirmation for new car recordings. Keep the Test Car placeholder outside pooling until explicitly assigned. Never inherit a vehicle on unnamed imports or pool ambiguous names, samples, simulators or interrupted rides as vehicle evidence.
   - Keep bus service and MRT line separate from vehicle model, generation and fleet number. Derive editable defaults separately by mode, never copying fleet numbers. Keep optional transit details local and exclude public transport from pooled car ratings.
   - Keep motion bands (Calm, Watch, Rough) out of passenger ratings. Treat unsupported feedback as unknown on seed and read, including old cached samples.
3. **Separate verified evidence from exploratory research.** Label claims accurately (`verified`, `working`, `research`, `unconfirmed`). Do not silently invent outside specs or vendor quotes.
4. **PWA UX & visual invariants (`pwa/`).**
   - **Live testers:** Pushes to main publish via GitHub Pages. Gate trials behind Settings → Experimental mode (local, default off). Keep standard behavior until explicitly promoted. The 40/35/25 weights and Ride Refinement label are standard. Reserve Experimental mode for Longitudinal Smoothness. Include the scoring variant in cache signatures and test off → on → off across reloads.
   - **Subjective HUD feel tags only:** Reserve Live HUD quick-feel buttons for subjective passenger sensations (`Queasy`, `Dizzy`, `Uncomfy`) — never duplicate auto-detected motion events (`Harsh Jolt`, `Brake Lurch`). Keep the raw XYZ sensor feed visible and untruncated.
   - **Typography & theming:** Use system UI sans-serif for all headings, labels, status words, pills, and buttons; reserve `.mono` (`tabular-nums`) strictly for numeric readouts, timestamps, XYZ vectors, and metrics. Default theme to `Auto (System)` (`prefers-color-scheme`), verify WCAG AA contrast in both Dark and Light modes, keep touch targets ≥44px, and enforce uniform vertical spacing across mobile and desktop.
   - **Unified toggle controls (P15):** Use the Record tab's pill-switch toggle UI (`.toggle-row` / `.placement-check` + `.tile-switch`) for every binary on/off option in Settings and Record — never raw browser checkboxes.
   - **Timestamps & durations:** Default journey timestamps to decreasing significance (`YYYY/MM/DD HH:mm:ss`, 24-hour) and durations to explicit minute/second units without hours (`19m 05s` / `17s`), configurable in Settings.
   - **Rides and guidance (P11)** — Rides browses the collection. Record configures capture. Keep optional tips separate from detail level and preserve safety, privacy, missing evidence and score caveats when tips are off. Keep methodology reachable in Lab.
   - **Single navigation surface & SW versioning:** Keep one unified 5-tab nav (`Rides`, `Record`, `Journeys`, `Lab`, `Settings` in local v100 per P09; default to Rides unless the user opts into last-tab restoration or opens a deep link. Keep the Record vehicle picker and old Segments links, with Segments and Disclosure inside Lab). Bump `APP_VERSION` in `pwa/sw.js` on every PWA edit so clients refresh cached assets cleanly.

## Product knowledge maintenance

1. **Start with [the index](docs/INDEX.md) and [current product spec](docs/product.md).** Follow the relevant decision links. For UI work, check the intended experience and rationale as well as screenshots or code. If context is missing, search historical labels, code comments and Git history before concluding a choice was never made.
2. **Use the right source.** The product spec owns current intent. [Decisions](docs/decisions.md) preserve why it changed. [Metrics](docs/research/metrics.md) and [limits](docs/methodology-and-caveats.md) own measurement requirements. Check code, tests and release history for shipped behaviour. [PWA](docs/experiments/pwa-capture.md) and [native](docs/experiments/sensor-logger.md) logs own trial evidence. [Comfort branches](docs/comfort-branches.md) are possibilities.
3. **Record a durable choice in the same change**, including owner corrections and design goals discussed without implementation. Update the current spec in place and append the next stable P-number to the log for a new product decision. Capture the choice, rationale, constraints, source, acceptance check and links. Use a release or commit when known. Record precise design intent even when the feature name stays the same. Keep routine fixes and trial details out of the product register.
4. **Separate acceptance, delivery and evidence.** Only explicit choices become accepted. Keep assistant suggestions proposed. Label partial delivery and verify before marking shipped. Keep scientific status separate. A feature can ship while its predictive validity remains unconfirmed.
5. **Retire stale guidance.** For a reversal, add a new decision pointing back and mark the prior entry superseded with a link forward. Preserve historical rationale and results. Replace conflicting current instructions, remove resolved open questions and update relevant README, index, requirements and agent guidance. Avoid duplicate specs or chat handoff files.
6. **Before finishing**, search for old names, weights and conflicting defaults. Verify relative links, section anchors and the affected implementation. Report what changed, what remains proposed and any unresolved contradictions. Do not change the live app solely to reconcile documents.

## v100 coordination

Check the [roadmap](docs/implementation/roadmap.md), [package ownership](docs/implementation/work-packages.md) and [acceptance cases](docs/implementation/acceptance-tests.md) before beta work. Use develop for integration. Keep main deployable. P07 approves gates A–E for local review only. Keep the anonymous vehicle projection separate from raw exports. Verify both browser scripts in tests/ when changing the beta. The coordinator updates package status and integrates shared files. Keep all v100 development, commits and testing local until the owner explicitly approves publishing. Do not push any branch, open a remote PR, merge into main or trigger Pages before that decision.

## Verification Gate & Blind Spots

- Enforce privacy & sprawl guards via `.git/hooks/pre-commit` and run Python tests with `PYTHONPATH=src` (`$env:PYTHONPATH='src'; python -m unittest discover -s tests -v` on Windows PowerShell) when code changes or before committing.
- **Blind spots (automation cannot prove):** Unit tests cannot prove mount orientation, acoustic calibration (`dBFS` != `dBA`), speech masking, or real-world motion-sickness correlation. Label phone-derived metrics as proxies and validate against physical ride replays.

## Session-End Latch

1. Run `.git/hooks/pre-commit` (and tests when code changed) and confirm green.
2. Apply the product knowledge checks above. Record new trial findings only in the matching PWA or native log with evidence status (`verified | working | research | unconfirmed`).
3. Promote any discovered parsing, axis, or measurement bug into both a test under `tests/` and a 1-line Hard Rule above.
