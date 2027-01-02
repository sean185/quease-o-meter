# Decision Log

Historical decisions and rationale. Start with the [current product spec](product.md) for active requirements. Earlier release instructions describe their own versions. The [product register](#product-register) records durable choices and supersession links.

## 19 December 2026 — Consolidation & Live Nausea-o-Meter Direction

| Decision | Rationale |
|---|---|
| [Superseded as product priority by P01](#p01). **Primary goal is a live nausea-o-meter**, validated first by replaying Sensor Logger ZIP dumps as a simulated live stream. | Proves the scoring behavior and UX offline before investing in native mobile sensor capture. |
| **Use streaming time-domain IIR filters (not raw FFTs) for the live meter**, reserving FFT/PSD for offline post-segment diagnostics. | Resolving 0.2 Hz (5 s period) in an FFT needs 10–25 s windows, adding lag and edge artifacts; IIR weighting filters + EMAs run sample-by-sample at 100 Hz. |
| **Make gauge windows, decay half-lives, and axis/jerk weights calibratable.** | While frequency bands (`0.1–0.5 Hz`, `1–2 Hz`, `4–8 Hz`) are established, individual sensitivity, short-horizon nausea feel, and multi-axis blending are not fixed laws. |
| **Plan OneMap Strava-style road segments with velocity-based polyline snapping.** | Standardizes testing across repeated runs for gamification, setup comparisons (tyres, regen, coilovers, soundproofing), and future cross-vehicle comparisons. Velocity-based interpolation bridges 10–14 s GPS gaps cleanly. |
| **Fold in LTA DataMall datasets as road-context layers** (humps, speed-regulating strips, approved roadworks, incidents/congestion, signal fixtures). | Helps distinguish road/infrastructure events from driving inputs. Match roadworks by road + date and corroborate location; note signal fixtures cannot indicate light color during a pass. |
| **Keep raw dumps and derived reports out of Git.** | Added `dumps/`, `drop-off/`, `archive/`, `reports/`, `*.zip`, `*.mp4` to `.gitignore`. |

## 18–19 November 2026 — Original Prototype Decisions

| Decision | Rationale |
|---|---|
| **Keep Sensor Logger for capture and process locally.** Preserve original ZIPs and version derived reports. | Reanalysis can rerun the same raw input when calculations evolve. |
| **Lead UI with findings and recording quality; keep technical timeline collapsed.** | Helps users review evidence without treating every spike as an incident. |
| **Require fixed, screen-up, top-forward mount confirmation** before interpreting vehicle axes. | Total rotation alone cannot establish body roll. |
| **Flag phone-impact candidates and microphone gaps; compare noise over repeatable segments.** | Phone can move independently of vehicle; missing sound readings cannot count as silence. |
| **Use a Singapore BYD M6 reference profile** (`225/55 R17`, cold pressure tracked per epoch). | Provides wheel-speed estimates and vehicle context; verify actual variant/load/conditions per trip. |
| **Keep recordings, reports, and credentials out of Git.** | Default map tiles reveal map area—local analysis does not imply zero network traffic. |
| **Longer-term cross-vehicle benchmark remains exploratory.** | Only after repeatability and passenger correlation are proven. |

## Prototype questions revisited

- OneMap is the default tile provider in v99. Offline maps are selectable. Routing and address lookup remain separate design questions.
- Live parameter defaults are defined in [DEFAULT_METER_CONFIG](../pwa/dsp.js). Validation against passenger reports remains [open research](research/metrics.md#motion-sickness-requirements).

## 20 December 2026 — Long-Term App Plan & Product Decisions

| Decision | Rationale |
|---|---|
| **Build v1 for personal use (BYD M6, Android `SM-S938B`) with future-proof app architecture.** | Avoid over-engineering accounts/cloud before proving real-world utility, while keeping data models (`VehicleProfile`, `LoadoutEpoch`, `Segment`) multi-user ready. |
| **Target a native Android app; Sensor Logger is the offline proving ground.** | Native app reads IMU/GPS/mic directly for live HUD + background segment detection. Require a **flat, rigid, unmoving surface** (flag wobbly vent/arm mounts automatically via `Gravity` + `Orientation` stability checks). |
| **OneMap Strava-style shared segments for competition & standardization.** | Auto-detect recurring daily routes (e.g., home carpark corridor) and snap to OneMap polylines for apples-to-apples comparisons and long-term road-degradation tracking. |
| **Progressive `N`-gated unlocks + Loadout Epochs + change-point prompting.** | Gamifies statistical rigor (`N=1` live meter → `N=3` route detected → `N=5` baseline locked & mod delta unlocked → `N=10+` high-confidence). Prompt user to start (or back-date) a new **Loadout Epoch** when rolling variance/mean shifts significantly (hardware mod, tyre wear, or driving-pattern shift). |
| **Add Driver Style Profile (`Gentle → Aggressive`).** | Rates driving inputs separately from road/car response (validated by Dec 19 family trip `P50 jerk 0.47 m/s³` vs. solo `0.91–0.92 m/s³`). |
| **Lightweight post-drive passenger feedback loop.** | Start with generic thresholds; let user quickly rate each drive (`fine / queasy / puked`) to progressively calibrate personal `Puke Load %` thresholds. |
| **100% deterministic, on-device analytics (no AI agent in the loop).** | DSP filters, Welch FFT, speech masking, IMU-GPS gating, change-point detection (CUSUM / rolling z-score), and threshold calibration all run fast and deterministically on-device. LLMs are strictly optional for human-friendly coaching text later. |
| **App display name: `Quease-o-meter`** · Repo slug: `quease-o-meter` · Python: `queaseometer` · Android ID: `com.sean.queaseometer`. | Clear search/GitHub slate (avoided `EasyQueasy` due to existing open-source Android motion-sickness app `Kalabasa/EasyQueasy`, and avoided `Merlion` due to STB trademark rules). Playful, unmistakable live-gauge name. Keep `Steady Pom Pi Pi` as the top calm-drive badge and `Giddy or not?` for post-drive passenger feedback. |

## 21 December 2026 — Multi-Mode Journeys & Mobile UX Overhaul

| Decision | Rationale |
|---|---|
| **Rename `Drives` → `Journeys` with distinct `Car`, `Bus`, and `Train` modes.** | Generalizes the app beyond personal driving to public transit commutes. Mode controls labels and context (e.g. `Driver Style` + auto-yaw + road humps in Car; `Ride Smoothness` + stops in Bus; `Rail Smoothness` + expected underground GPS gaps in Train). |
| **Put the journey's visual path inside Journey inner tabs (`Overview`, `Path & Map`, `Timeline`, `Compare`).** | Keeps the top-level nav focused (`Journey`, `Segments`, `Lab`, `Garage`) while letting users inspect a single journey's comfort-colored OneMap path with a live-synced playhead right alongside its gauge and timeline. |
| **Pin Mobile Bottom Navigation outside the scroll container and add Landscape Timeline Expand.** | Fixes inconsistent disappearing bottom nav on both Dev Mobile preview and real phone viewports (`<=720px`). Adds pointer/touch drag scrubbing, `1×–8×` zoom, `−10s/+10s` nudges, and a rotated fullscreen landscape scrubber for comfortable portrait-phone scrubbing. |

## 25 December 2026 — Level 2.5 Instrumentation Target

| Decision | Rationale |
|---|---|
| **Target Level 2.5 on the ride-comfort rigor scale for v1** (phone-first + optional low-cost fixed BLE IMU for A/B checks). | Phone dumps already deliver ~100 Hz IMU (`2.4–5.2%` cross-trip band spread). External IMUs (e.g., WitMotion `WT901BLECL` / `WT9011DCL`, ~US\$30–45) are only warranted for decoupling from the phone HUD or running temporary floor-vs.-headrest transfer calibrations (on an *unoccupied* seat). Avoid Level 4/5 hardware costs. |
| **Defer cabin cameras / rPPG; keep biometrics opt-in and secondary to kinematics.** | Research shows ~1–3 min early ANS lead time (HRV/EDA/skin temp) and ~70–80% multimodal accuracy, but high false positives from cabin temp/lighting/individual variance — exposure time and kinematics still carry heavier weight. |

## 29 December 2026 — Local-First PWA Route (`pwa/`)

| Decision | Rationale |
|---|---|
| **Ship a standalone, zero-dependency local-first PWA (`pwa/`) before investing in native Android (`com.sean.queaseometer`).** | Validates live HUD readability, Wake Lock, IIR/EMA tuning, and passenger feedback ~3–5× faster on `SM-S938B` via USB `adb reverse` (`localhost:8000`) with zero backend and IndexedDB persistence (`queaseometer_db` v2). Native Android remains the future path only when background/screen-off capture or true 100 Hz `20–45 Hz` buzz FFTs are needed. |
| **Bundle only permanent surface features (`RoadHump` + `SpeedRegulatingStrip`) into `pwa/sg-infra.json` (85.5 KB) via `export_pwa_infra.py`.** | Skips live DataMall CORS/API-key issues and skips large `TrafficLight` (45k aspects, cannot tell light color) and temporary `road_works`. Zero personal data; 100% offline bump attribution (`road_hump` / `speed_strip` / `unmapped_bump`). |
| **Default PWA map to keyless public OneMap tiles (`Default` / `Night`) with offline vector fallback, pinch-to-zoom, and smooth Web Mercator camera panning.** | Public SLA OneMap map tiles require no API key (only routing/search REST APIs do). `Offline`, `OSM`, and `Carto` remain selectable anytime. |
| **Add Stationary Noise-Floor Calibration panel and lead Settings with Passenger Sensitivity presets (`Standard` / `Sensitive` / `Toddler`).** | Real `SM-S938B` Chrome drives showed `0.1 m/s²` Generic Sensor quantization (`71–80%` duplicate rows) inflating stationary/gentle scores. Calibratable noise-floor deadband keeps measurements honest across browsers/phones while tucking low-level DSP params into collapsed Advanced DSP. |
| **Keep PWA responsive across Mobile (`<=720px` bottom nav + slide-over drawer) and Tablet/Desktop (`>=721px` left Navigation Rail).** | Aligns mobile PWA, tablet, and desktop UX consistently with Android Back-button (`popstate`) support, 2-tap destructive guards, and swipe-left trash reveal. |

## 30 December 2026 — PWA UX Consolidation, Navigation & Device Diagnostics (`v49`)

| Decision | Rationale |
|---|---|
| **Unify mobile & desktop navigation to one 5-tab surface (`Record`, `Journeys`, `Segments`, `Lab`, `Settings`); remove the slide-over drawer.** | Eliminates split top+bottom navigation and duplicate menus. Moves low-frequency `Garage` into `Settings` as a canonical sub-page while adding a 1-tap `Vehicle & Setup` shortcut on `Record` (with clean Back return). Keeps Disclosure strictly inside `Lab`. |
| **Reserve Live HUD quick-feel buttons strictly for subjective passenger sensations (`Queasy`, `Dizzy`, `Uncomfy`) + `Mark`; keep compact full-XYZ raw sensor feed visible.** | Harsh jolts and brake lurches are already auto-detected by `analysis.js`; manual buttons should only capture subjective feel that sensors cannot infer. Compact untruncated XYZ rows maintain user confidence without crowding thumb controls. |
| **Consolidate CSS design tokens with `Auto (System)` theme default, WCAG AA Light/Dark contrast, proportional UI sans-serif, and ≥44px touch targets.** | Fixes light-mode contrast failures (`#ffffff` on `#0369a1`), eliminates monospace overuse on prose/labels (`.mono` + `tabular-nums` strictly for numeric readouts, timestamps, and XYZ vectors), and enforces uniform 12px spacing + `<details>` accordions across Review and Lab. |
| **Default journey timestamps to decreasing significance (`YYYY/MM/DD HH:mm:ss`, 24h) and durations to explicit minute/second units without hours (`19m 05s` / `17s`), configurable in Settings, plus swipe/pager navigation between journeys.** | Eliminates ambiguous `00:19` clock-like durations and US AM/PM dates while allowing rapid swipe/keyboard stepping across saved journeys in Review. |
| **Expand Calibration into `Device & Calibration` with instant API/runtime specs, 8 s dropped-frame (`drop_pct` / `max_gap_ms`) detection, and `PWA vN` + last-cached timestamp (`__pwa_meta.json`).** | Replaces raw API jargon (`Generic Sensor`, `Cached · local`) on primary tiles with clean 2-line whole-tile toggles and a dedicated diagnostics view. |
| **[working] Use Electric Current by default and save colour separately from Auto, Light or Dark appearance.** | Keep one midnight-blue Splash Road icon with a lime splash across palettes. Petrol & Citrus, Battery Mint and Arctic Blue change interface accents while comfort colours stay consistent across palettes. |
| **[verified] Offer Black (High Contrast) independently of the four palettes and tint light surfaces by palette.** | Keeps Auto as the default. Local Edge checks covered the 12 appearance and palette combinations and offline restoration of Black with Arctic Blue. |
| **[verified] v54 supersedes v53 by making Black a fifth colour palette.** | Appearance remains Auto, Light or Dark. Edge verified system switching and offline migration from the old Black appearance to Dark with the Black palette. |
| **[verified] Add Carbon as a softer neutral palette alongside Black.** | Charcoal and silver surfaces keep comfort colours distinct. Light and dark token checks passed in Edge, and Carbon persisted through an offline reload. |

## 31 December 2026 — Adaptive Car Fingerprint, First-Install Sample & Live HUD Redesign (`v56–v61`)

| Decision | Rationale |
|---|---|
| **[verified] Compact dual-theme Live HUD (`Splash-Road` logo dial with speed-proportional road dashes + `G-Bubble` spirit level), centered QScore-over-sparkline chart, `0–100` linear-gauge `Jolts/Sway/Buildup` tiles, and true `20 s` RMS Sway decay (`v61`).** | Reclaims ~95px vertically so Live GPS Map + controls fit cleanly without scrolling; fixes the `sqrt(EMA(sw²))` 90 s decay bug by halving the squared EMA tau (`slow_ema_s / 2`) with `slow_ema_s = 20 s` default, and replaces cryptic SI units on primary HUD bars with consistent `0–100` human scales while keeping raw XYZ visible below. |
| **[verified] Discover Car Fingerprint FFT resampling per recording instead of always forcing 40 Hz (`v60`).** | Clean 60 Hz / 100 Hz recordings (`<=5%` drops, `rate_ratio <= 1.05`) now run natively without downsampling roll-off or unfiltered 20–30 Hz aliasing. Frame-dropping streams (`>5%` drops) auto-resample uniformly at their effective mean Hz; forced shared-rate downsampling is reserved for cross-car comparisons. |
| **[verified] Redesign Live HUD (`v59`): full-width Stop & Save button, Cancel/Discard action, live GPS map, consolidated XYZ-only telemetry, and Auto-Dim scrim setting.** | Matches Start button size for consistent stop ergonomics, lets users abort test/accidental rides cleanly without saving, shows live route trail on OneMap/OSM/Carto/Offline, eliminates duplicate counters/readouts while preserving untruncated XYZ feed, and cuts night glare with a tap-to-wake dark overlay. |
| **[verified] Remove mobile `min-height: 100dvh` scroll gaps on Record and Live HUD (`v58`).** | Verified over ADB on `SM-S938B` (`411 × 807`): eliminated `+56px` dead scroll on Record and `+83px` scroll + `154px` void on Live HUD (`overflowY: 0px` on both). |
| **[verified] Seed a sanitized 60-second highlight sample journey on first install (`v57`).** | Real 60 s EV IMU clip on a synthetic public Nicoll Highway track (zero personal GPS/timestamps/notes) gives first-time users an immediately browsable Review with events, spectrum, and verdict; seeds once via `sample_seeded_v1` and stays deleted once removed. |
| **[verified] Filter coarse tunnel GPS fixes (`>100 m` accuracy), detect mid-drive mic route/gain flips (`≥18 dB`), and split PWA capture logs into `docs/experiments/pwa-capture.md` (`v62`).** | Dec 29–30 field drives revealed 200–1,812 m cell-tower teleports inside KPE/MCE tunnels and `+40–58 dB` permanent mic gain flips triggered by `0.3 s` Android Auto Google Assistant handoffs; filtering coarse fixes keeps live/review maps and segments clean while preserving raw `Location.csv`, flagging mic route shifts prevents misleading negative noise-vs-speed slopes, and separating `pwa-capture.md` keeps native Sensor Logger vs. browser-PWA evidence cleanly decoupled. |
| **[verified] Add QScore human-feel anchor ladder & delta translator, `0–100` Suspension Ride Isolation proxy (`2–20 Hz` vertical), and Personal Comfort Curve calibration in Lab (`v63`).** | Real-world user feedback showed `±X Q` deltas lacked intuitive meaning, and the Dec 31 BYD Sealion 7 vs. BYD M6 test proved horizontal QScore misses `15–28%` vertical suspension isolation gains when driving inputs differ. Adding plain-English `ΔQ` buildup/tier translation in Compare/Review, pairing live `Queasy`/`Dizzy`/`Uncomfy` taps (`q_30s`/`q_120s` snapshots) and post-ride ratings into an empirical Personal Comfort Curve in Lab, and separating vertical `2–20 Hz` Ride Isolation on a shared `40 Hz` grid in Compare makes both driving smoothness and car suspension comfort legible. |
| [Design rationale restored in P02](#p02). **[verified] Upgrade Garage to multi-car roster with per-car Loadouts, screenshot-ready Comfort & Chassis Stat Card (with local avatar photo upload), per-ride Vehicle tagging, and Layer 1 steady-cruise/hump gating (`v65`).** | Renames "Loadout Epochs" to plain-English **Loadouts** per car, adds per-ride `Vehicle` editing in Review (with autocomplete, Journeys/Compare tags, and 1-tap Garage discovery) so cross-car test drives don't overwrite the primary vehicle, gates `computeCarFingerprint` to steady-cruise non-hump windows (`|a_h| ≤ 1.0 m/s²`, `|Δspeed| ≤ 10 km/h`, mapped LTA humps excluded, median window RMS) so overtaking pulls don't distort chassis comfort scores, and pools rigid-mount rides into a share-worthy `0–100` Comfort Stat Card (`Ride Isolation`, `Corner Flatness`, `Body Composure`, `Idle Serenity`, `Cabin Quietness 🔒`) with local 480×360 JPEG avatar storage in IndexedDB. |
| **[verified] Deep PWA performance, storage, offline, and signal-processing optimization pass (`v66`).** | Offloads heavy Review/Compare/ZIP work to `pwa/worker.js`, adds native DEFLATE ZIP export (`CompressionStream`), packs XYZ IndexedDB chunks into `Float64Array`/`Float32Array` (~5× smaller storage, backwards-compatible), splits `sw.js` into atomic core precache + persistent static cache + 300-tile offline CORS map cache + non-intrusive update banner, adds 30 s mid-drive crash-recovery checkpoints + orphan chunk cleanup, two-phase instant Review loading, offscreen static timeline canvas caching, 30 Hz Gravity/Gyroscope (60 Hz LinearAccel), Journeys mode/vehicle filter chips + pagination, per-ride "Archive Raw IMU", fixes Live HUD Map `qScoreColor` crash, `rAF` playback speed, `detectEvents` per-type quotas, `LiveMeter.reconfigureRate` in-place Biquad updates, and half-open `[fLo, fHi)` FFT band bins. |
| **[verified] Add 3-Regime Speed-Band Motion-Sickness Profile (`Stop-Start 2–20`, `Urban 20–60`, `Expressway 65+`), exact ISO 2631-1 $W_f$ proxy, anti-aliased `40 Hz` resampling, and tightened `buzz_moving` (`v77`).** | Cross-car PSD audits proved that suspension behavior diverges by speed regime (Sealion 7 isolated urban `2–20 Hz` without leaking into `0.1–0.5 Hz` $W_f$, whereas BYD M6 leaked `+34%` more expressway $W_f$ than W177 A200), and slow stop-start/carpark motion (`2–20 km/h`) requires time-domain tilt compliance (`|ω_tilt| / |a_h|`) rather than 20 s FFTs. Adding per-regime readiness gates and plain-English archetypes to the Garage Stat Card and Compare lets users compare cars objectively across speed bands; adding a zero-phase Butterworth LPF before downsampling prevents `20–45 Hz` aliasing into `8–20 Hz`, and tightening `buzz_moving` stops normal rough asphalt from false-masking moving windows. |
| **[verified] Anchor `Body Composure` to ISO 2631-1 $W_f$ (`75% Wf + 25% Float`) and decouple `Overall Chassis Comfort` (`40% Isolation · 30% Corner · 30% Composure`) from stationary NVH (`v89–v95`).** | Equal-weighting `Idle Serenity` (`88–94` on EVs) at 25% inflated moving-car scores by `+6 pts` purely for being quiet at red lights, and raw `1–2 Hz` penalized well-damped plush suspensions (Sealion 7). Focusing `Overall` on moving chassis kinematics and `Body Composure` on `W_f` keeps EV idle and uncalibrated cabin noise as separate NVH stats while separating BYD M6 (`65`, Class B) cleanly from Sealion 7 (`69–70`, Class A). |
| **[working] Prioritize passenger motion sickness validation after v95.** | Keep moving chassis comfort as a separate diagnostic. Establish replay parity and passenger outcome coverage before retuning Q or interpreting class differences as sickness benefits. See [requirements and proposed tests](research/metrics.md#motion-sickness-requirements). |
| **[working] Local passenger insights and C/D/E preview.** | Require useful offline feedback before adding questions. Prefer optional post-ride timeline recall. Keep v95 weights, separate coverage from stability and retire sample-based turn percentages in the proposed design. [Offline findings](experiments/pwa-capture.md#v95-offline-preview) precede any app changes. |
| **[working] Separate intentional acceleration sensitivity checks from full exposure.** | Retain all real motion for exposure. For ordinary driving comparisons show symmetric filtering and sensitivity to event boundaries. The [paired experiment](experiments/pwa-capture.md#driver-feedback-replay--sealion-7-and-m6-circuit) does not justify a pedal-control, damping or body-roll score. |
| **[working] Proposed score correction release after v95.** | Prioritize contiguous Ride Isolation, honest manoeuvre counts and provisional comparisons. Keep tilt exploratory and freeze live nausea settings pending passenger evidence. See [scope and release checks](research/metrics.md#v96-release). |
| **[verified] v96 combines the score corrections, local passenger recall and on-demand spectra.** | Use versioned broadband fingerprints and show manoeuvre coverage rather than a readiness percentage. Retain v95 live parameters. Keep 50% replay crossings descriptive. An offline upgrade test exposed a stale worker, so core assets now activate as a versioned set. [Release requirements](research/metrics.md#v96-release). |
| **v97 opt-in passenger scoring.** [Superseded by v98](#p03). | Keep standard v96 scoring on upgrade. Settings → Experimental mode opts this browser into 40% Body Composure, 35% Cornering and 25% Ride Refinement (renamed Ride Isolation). Keep the Live meter and stored measurements unchanged. Key Garage results by scoring variant. Keep Longitudinal Smoothness in the [offline pilot](research/metrics.md#longitudinal-smoothness-pilot-working). |
| **[verified] v98 supersedes the v97 opt-in scoring decision.** | The 40/35/25 weights and Ride Refinement name apply to everyone. Reserve Experimental mode for Longitudinal Smoothness, currently in offline research. Keep it outside the overall score. |
| **[verified] v99 version dialog.** | The top-right version button opens the installed version, cache timestamp and update action. An arrow marks a waiting update. Remove the separate banner and Storage update controls. Allow cached updates offline and block updates during recording. |

## Product register

### P01

**Ride comfort first · Accepted.** The owner broadened the product during closed-group pilot planning. This supersedes the December 2026 live-meter-first priority. Families, buyers and owners comparing modifications should get value from ordinary journeys even when nobody reports symptoms. Retain the live meter and voluntary passenger research.

**Check** — A user can understand a journey and their vehicle without disclosing symptoms. The [product spec](product.md#product-direction) distinguishes this target from the current interface. Specific persona selectors and navigation changes remain proposals.

### P02

**Vehicle selection through measured attributes · Partly shipped.** [P05](#p05) supersedes the visual emphasis. The owner reaffirmed the original car-game design during the social card review. The v65 change (`63f9c08`) described a “Gran Turismo–style” card in the comment above [computeVehicleStatCard](../pwa/analysis.js). The earlier log recorded the photo and stats but omitted why they belong together.

The card should make choosing between cars feel tangible. Price, dimensions and specifications are widely available. The distinctive information is how these vehicles behaved on recorded rides. Preserve aligned attributes, a strong vehicle identity and visible uncertainty through visual revisions. The reference describes the interaction and does not prescribe another game's artwork.

**Check** — Use the [two-card comparison test](product.md#vehicle-stat-card). The screenshot-ready Garage card and the single-journey PNG are different features. The proposed vehicle sharing treatment still needs design and implementation.

### P03

**One standard score · Shipped in v98.** The owner corrected the v97 opt-in experiment. Commit `e536bd7` made [passenger-focused scoring](research/metrics.md#standard-scoring-and-experimental-mode-v98) standard. The same car should show comparable scores regardless of who has enabled research previews.

**Check** — Verify the same Garage result and labels across off → on → off and offline reloads. See the [PWA upgrade trial](experiments/pwa-capture.md). Longitudinal Smoothness stays outside the overall score.

### P04

**Staged family beta · Accepted for planning.** Following the owner's request for smaller delegable tasks, split v100 into bounded packages with a single integration owner. Review the vehicle selection and trip review experiences before implementing them. This protects live testers from partially integrated releases and keeps ambiguous measurement decisions with a reviewer.

**Check** — Every [work package](implementation/work-packages.md) has dependencies, a scope boundary and acceptance cases. The [roadmap](implementation/roadmap.md) identifies pending product choices separately. No screen approval or release is implied by this planning decision.

### P05

**Queasiness questions first · Accepted.** Reviewing the v100 mockup, the owner clarified that helping people investigate queasiness is foundational. This narrows [P02](#p02) to subtle vehicle-selection cues. Keep the accessible comfort entry point in [P01](#p01). Passenger reporting remains optional. No changes to the score formula.

**Check** — A tester can find motion before reported discomfort, recognise uncertainty and distinguish a journey from a pooled vehicle profile. An unrated ride remains useful. See the [product foundation](product.md#foundation). Separate brand and model inputs are under consideration.

### P06

**Local v100 development · Accepted.** The owner wants to evaluate the major update before deciding whether to push. Keep development, commits and review on local branches. Do not push any branch, merge into main, open remote PRs or run a deployment until explicitly approved. This supersedes earlier push requests for previous releases.

**Check** — Serve only the PWA directory on loopback with `python -m http.server 8100 --bind 127.0.0.1 --directory pwa`. Use a separate test profile for upgrade fixtures. Review the [acceptance results](implementation/acceptance-tests.md) and outstanding physical-device limitations before the release decision.

### P07

**Family beta screens · Accepted locally.** The owner approved A–E for a local trial so a first-time family tester can review ride comfort without disclosing symptoms. Start clean installs in Casual with motion focus off. Preserve Advanced and motion focus for returning users. Optional five-point comfort and symptom timing are independent. Keep Experimental separate. Add Garage to the five tabs and move Segments into Lab. [P08](#p08) supersedes the initial tab order and landing page. Keep old routes usable.

Offer optional Brand and Model alongside a display name. Preserve legacy labels and stable local links. Show the preceding stretch when a passenger supplies timing. Keep the pooled card distinct, with restrained bars and a reviewed, anonymous image. The owner approved a private preview. Omitting all optional identity from this first export is an implementation choice.

**Check** — Follow [T01–T09](implementation/acceptance-tests.md). No scoring formula change. [P06](#p06) still controls publication. See the [current product](product.md#local-family-beta).

### P08

**Garage first · Accepted locally.** [P09](#p09) supersedes the tab name and adds public transport. The owner found vehicle selection confusing and agreed to begin with Garage. Start with the car, then Record, Journeys, Lab and Settings. Show first-time brand/model entry, a skip action and what will be measured. Keep the recording button and recent journeys prominent on return. Put setup details inside Edit. The Record picker changes vehicles without opening profile management.

**Check** — Respect explicit routes. Restore Garage on a normal launch unless the user opts into last-tab restoration. Remember the selected vehicle, use the [P10](#p10) Test Car placeholder for a skipped recording and preserve the recording car when viewing another car from Review. See [browser coverage](implementation/acceptance-tests.md#local-results). Publication remains subject to [P06](#p06).

### P09

**Rides · Accepted locally.** The owner chose Rides because journeys include buses and MRT. A bus service may be operated with different models and generations. Keep Journeys for chronological history. Preserve the existing garage route and train storage key.

**Local implementation** — Offer optional service, brand, model, generation and fleet number on bus journeys. Offer optional line, model and generation for MRT. Allow correction in Review. Never infer a vehicle from its route or pool public transport as car evidence. Leave optional transit fields out of exports.

**Check** — Distinguish two bus generations on the same service. Recording without details remains possible. [P10](#p10) supersedes blank defaults. See [product spec](product.md#local-family-beta).

### P10

**Remember transit details and default to Test Car · Accepted locally.** The owner wants less typing for repeat bus and MRT journeys and a clear fallback for an unnamed car. Derive suggestions from completed local journeys, separately by mode. Prefill the latest ride, allow another previous entry or a blank start, and leave individual fleet numbers blank. Never infer the model from the service. Exclude samples, imports, simulators and interrupted rides. Do not keep a second permanent history.

**Check** — Previous model choices survive reload. Empty latest details remain empty. Test Car is a one-ride placeholder with no saved car ID, loadout or pooled score even if an actual saved vehicle shares its name. Review can link the journey to a saved car. See [local checks](implementation/acceptance-tests.md#local-results).

### P11

**Rides collection and optional guidance · Local trial.** The owner found Rides too similar to Record and the introductory lesson out of place. Use illustrated saved vehicles and transit collections with journey counts. Put the car profile before the recording shortcut. Keep model groups in transit history distinct from measured car profiles. The local prototype uses a generic illustration unless the owner supplies a photo.

**Guidance** — Collapse the first-run explanation and offer an independent Show tips and explanations preference. The prototype defaults to on. Keep safety instructions, privacy boundaries, missing evidence and measurement caveats visible. Leave deeper concepts available in Lab and link directly from the score explanations.

**Check** — Browse the lineup without changing the transport recording mode until starting setup. Verify that hiding tips survives reload, still allows access to Lab, and keeps measured motion separate from reported symptoms. See [local checks](implementation/acceptance-tests.md#local-results).

### P12

[P13](#p13) supersedes the screen layout below. Chart and measurement guidance remains current.

**Lab flow and chart legibility · Local trial.** Fixed-size canvas labels shrank on phones, and the reference curve looked like a result for the selected journey. Show the journey first, followed by comparisons and methodology. Use right arrows for navigation and chevrons for expanding sections. Keep the detailed vibration heatmap inside the Advanced vibration section.

**Evidence** — Use native text for values and controls. Count finite Q samples only and let readers inspect the denominator. Watch is a motion band from 30 up to 60 Q, excluding 60. Keep passenger reports separate. Draw the Wf reference from the analysis function so it stays consistent with the phone proxy. No scoring changes.

**Check** — Inspect a bin by touch or keyboard, expand vibration in place and navigate to road segments. Verify the guide works independently of journey selection.

### P13

**Lab reveals cross-journey insights · Local trial (`v100-dev21`).** Selecting the same journey again in Lab duplicates Journey Review and interrupts investigation. Keep a single journey’s analysis in Review. Use Lab to compare journeys and explore patterns across them. Rides owns the pooled vehicle profile.

**Scope** — Keep Lab as the tab name with compact cross-journey rows (`Compare two journeys →`, `Compare road segments →`), inline `Passenger history` (motion-only), and `How it works` methodology (with a contextual `← Back to journey` bar when opened from Review). In Journey Review, unify the top summary into a flat, zero-duplication verdict hero banner (measured motion headline + `% calm`, non-repeating band/sample badge, concise single-line takeaway without box-in-box nesting, driver blame, or inferred symptoms, plain event summary, and `Replay from …` jump only when discomfort timing is logged), 3-tile KPI strip (`Duration`, `Calm`, `Median Q`), and aligned 0–100 trip attribute bars; show all single-journey measurement accordions in both Casual (collapsed) and Advanced (key charts open, spectrogram nested inside vibration per [P12](#p12)).

**Check** — Follow the [migration checklist](implementation/acceptance-tests.md#journey-review-and-lab-migration) and review locally in the browser before publication ([P06](#p06)).

### P14

**Isolated Demo Mode · Local trial (`v100-dev21`).** Previewing multiple journeys, vehicles, and comparisons should never pollute or overwrite a user's real recordings. Enter Demo Mode from Settings → On-Device Storage (or `?demo=1`), opening a separate session-scoped IndexedDB (`queaseometer_demo_db`) preloaded with synthetic demo cars and journeys, with a persistent top **`Demo mode · Exit Demo`** banner.

**Check** — Entering Demo Mode leaves `queaseometer_db` untouched; clicking **Exit Demo** deletes `queaseometer_demo_db`, clears the session flag, and returns to the user's real data. Normal visits never activate Demo Mode.

### P15

**Unified toggle controls · Accepted & local trial (`v100-dev23`).** All binary on/off options in Settings must use the same pill-switch toggle UI (`.toggle-row` + `.tile-switch`) established on the Record tab rather than raw browser checkboxes, keeping a consistent design language, ≥44 px touch targets, and keyboard focus rings across the app.

**Check** — Inspect Settings (`Show tips`, `Reopen last tab`, `Investigate motion sickness`, `Experimental mode`, `Driver Style`) in Dark and Light modes at mobile and desktop widths; verify each toggles its underlying checkbox state cleanly via tap and keyboard.

### P16

**Make Journey Review rewarding · Accepted direction, design proposed.** The owner wants a verdict people can remember, including how a deliberate manoeuvre felt to passengers. Preserve the dev23 emphasis on an immediate takeaway. The [next iteration](product.md#next-iteration--what-stood-out-on-this-ride) proposes one specific finding that the user can inspect. Separate measured motion, passenger feedback and driver-supplied intent. Test the copy against real examples before changing the app.

**Delivery** — The owner dropped the separate hosted beta or preview channel. Continue local work under [P06](#p06). Demo Mode remains an in-app feature. A local checkpoint does not authorise publication.

**Check** — Use [journey discovery cases](implementation/acceptance-tests.md#journey-discovery). Keep scoring stable and record unsupported interpretations as gaps.

### P17

**3D motion replay · Accepted for local integration, v100-dev25.** Keep the user in the selected journey. The timeline, route, event jumps and wireframe use one playback clock. Load recorded motion only on demand, with a legible explanation for missing streams. Use the fading two-second trail and a translucent marker to show a simplified inertial response. Default to behind the driver with the driver on the right for Singapore. Allow seat and driver-side changes. These are illustrative positions and cannot establish real seat-specific movement.

**Interpretation** — The car displays scaled acceleration and rotation rates. Its angle does not measure body roll. Project against gravity, check forward direction across journey halves and fall back to phone-relative axes when alignment is insufficient. Label older rotation data without sensor type. Use the recorded sensor API to interpret gyro ordering on new rides and retain it with IMU exports. The optional grid uses valid GPS speed and estimated rotation. Start with grid motion off when reduced motion is requested.

**Scope** — Keep vertical frequency controls in a single Z channel. The matched-road settling experiment stays in the local prototype pending stronger evidence. Leave comfort scores unchanged. See [replay verification](implementation/acceptance-tests.md#motion-replay).


### P18

**Journey Review navigation · Local trial, v100-dev26.** Supersedes the accordion layout in P13 and the replay placement in P17. Keep the verdict above three mutually exclusive views. Start on Timeline with chronological event buttons under the plot, adapted from Studio’s nearest-event bar. Keep the same time in 3D replay. Analysis groups the measurements and leaves the heavier spectrum optional. This avoids showing the same events twice and keeps replay discoverable. Expand on phone rotation only when the timeline is in view. Restore the inline chart on return to portrait if rotation opened it. Keep manual expansion independent.

### P19

**Shared timeline and journey actions · Local trial, v100-dev27.** Revises P18. Keep one timeline above the selected view on phones and alongside it on wide screens. Default to Route, with 3D replay and Analysis using the same playback clock. Only time-resolved measurements follow the cursor. Distribution and ride totals remain journey-wide. Restore Studio’s dotted event links in both sizes. Keep horizontal swipe and keyboard navigation without the visible scrollbar. Put sharing, export and storage actions together in the journey header so they stay separate from interpretation.

### P20

**Journey Review hierarchy · Local trial, v100-dev28.** Supersedes P19’s placement of Analysis. Keep editable ride identity above a compact verdict. Event counts come from a capped shortlist and cannot establish cause or dominance. Keep counts in Timeline. A qualifying sharp-motion headline can seek to the highest recorded smoothed horizontal jerk sample. Keep measurement limits with the relevant charts and audit. Preserve warnings for suspected phone movement.

Rate this ride opens comfort and optional symptom feedback, with an initial blind prompt after recording. Group Route and 3D replay with Timeline. Place whole-ride measurements below playback and link Calm to its distribution. The optional spectrum still follows playback. Fullscreen moves into Options. Scoring stays unchanged.

**P20 display refinement · v100-dev29 local trial.** Keep event cards to two lines. Omit unmatched map labels and show nearby infrastructure inline with its distance when available. Stack live values beneath labels and use a rotating chevron on the vibration explorer.

**Journey menu · v100-dev30 local trial.** Group ZIP contents and download in one fieldset to show which action the choices affect. Card sharing, archiving and deletion stay outside it.

### P21

**Journey character and section icons · Local trial, v100-dev31.** Describe the balance of Calm, Watch and Rough readings. Show the peak model reference percentage only with motion focus and a peak at or above 100%. Buildup alone cannot identify sway. Use the same finding across experience levels, with numerical evidence in Advanced.

For eligible fixed-mount car trips with at least two urban windows, surface the existing 1–2 Hz to 2–4 Hz vertical RMS ratio as a ride-specific trait. At or above 1.15 use Soft body-float bias, at or below 0.98 use Firm primary ride. Suppress missing ratios. Label fallback windows tentative. These are exploratory descriptions of measured movement. They cannot establish suspension design or passenger symptoms. Keep text labels alongside decorative line icons on major headings.

**Corner styling · v100-dev32 local trial.** Use native CSS squircles on rectangular surfaces and controls where supported. Preserve the existing border radii for fallback browsers and keep pills, circular indicators and plotted data unchanged.


### P22

**P16 discovery · Local trial v100-dev33.** WP15–20 are ready for review. The [offline audit](experiments/pwa-capture.md#p16-journey-discovery-replay) showed why an arbitrary jerk maximum often makes a weak lead. Use one supported pattern. Keep overall percentages and eligible highlight coverage distinct. Never equate Rough runs with separate manoeuvres, model buildup with measured sway, or high jerk with driver intent. Keep the existing score formulas.

Working defaults for approximately 1 Hz data use finite readings outside handling, buzz and pause marks (half-second margin). A gap over 1.6 s breaks a run. Reject unstable or interrupted recordings. Require five usable samples and at least 80% of expected readings for a whole-ride finding. With a timed report use up to two minutes preceding its earliest bound, requiring at least ten seconds, 90% local coverage and no interruptions. Compare the last 30 seconds with earlier readings only when sufficient. Reported discomfort never proves a cause.

Below 55% eligible calm share, prioritise a continuous Watch-or-higher stretch of 30 or more samples. Otherwise inspect Rough runs, rank within Q and offer the three highest in time order. For journeys of 90 s or longer, a 25-point difference in calm share between well-covered outer thirds can identify a change of pace. Fall back to a qualifying horizontal change or distribution. Highlight the interval on the shared timeline with three seconds of lead-in where possible. Keep share findings independent of passenger timing. Preserve exclusions in new archives and disclose missing handling history in older archives.

### P23

**Ride photo framing · Local trial v100-dev33.** Keep the full original photo as a local blob on the selected vehicle. Store focal point and zoom plus independent card and tile previews. Reopen by tapping the image. Cancel discards edits. Deleting a photo clears all four fields. Previously cropped images need their original reselected to recover missing edges. The original may contain metadata and consumes device storage. Keep all photo fields out of shared images and journey exports. Preserve the recording icon across first and subsequent journeys.

### P24

**Official v100 publication approved.** The owner explicitly authorised promotion of the committed dev33 build to main for GitHub Pages, superseding the P06 local-only hold for this release. The owner also approved separate ZIP downloads per selected journey. Browsers may require multiple-download permission. Physical phone verification, the comprehension pilot and validation of symptom relationships remain open. Future releases require their own approval.

### P25

**Automatic calculation corrections · accepted locally.** The owner approved automatic delivery of calculation fixes so people need no per-journey repair action. Keep experimental changes opt-in. Apply each correction once per eligible journey outside recording. Preserve calibration, sensitivity, raw data, annotations and feedback. Replace derived results atomically, keep earlier results when raw data is archived or incomplete, and retry failures on a later launch. Verify an upgrade and offline reload with eligible and archived rides. See [After v100](product.md#after-v100).

### P26

**Setup calibration and v101 publication approved.** The owner authorised publishing v101 for test drives. Let users compensate for stationary phone and mount noise from Record. Apply the saved deadband to future recordings for that car and placement while keeping the filter and standard vehicle scoring consistent. Verify vehicle and placement changes, reload, and prior ride preservation. Physical testing remains open. See [After v100](product.md#after-v100).

### P27

**Comparable evidence per metric · accepted locally.** The owner asked for useful repeat evidence to survive additional unmatched rides. Keep scores and 40/35/25 weights unchanged. The local implementation uses two qualifying rides per metric on the same mount, with one common steady speed band for complete Body Composure and Ride Refinement readings. Cornering requires candidate bends and a finite estimate on each counted ride. Show individual counts, keep incomplete cards provisional and test mixed mounts, bands, fallback windows and missing measurements. The newest-ride comparison is a local diagnostic of the current pool. It cannot reconstruct a historical card. See [After v100](product.md#after-v100).

### P28

**Post-ride mount correction · accepted locally.** The owner requested a way to fix a missed mount setting after recording. Each placement change clears confirmation. Require explicit recollection of a secured rigid mount before pooling and keep all existing eligibility checks. Distinguish post-ride confirmation from confirmation at recording. Archived fingerprints retain their original placement. Test reload, withdrawal and isolation from Garage defaults and other rides. See [After v100](product.md#after-v100).

### P29

**Vehicles, Compare Setups and v102 publication approved.** The owner chose Vehicles to distinguish pooled profiles from Journeys and authorised v102 publication including [P27](#p27) and [P28](#p28). This supersedes the Rides tab name in P09 and P11. Keep routes and recording selection stable. Compare two recorded pressures locally from Lab or the selected car. Group by confirmed placement and steady speed band. Show uncertainty, changes and contributing journeys. A Record override applies once. Verify missing pressures, sparse groups, different vehicles, mount corrections, offline operation and the existing 40/35/25 weights. See [v102 scope and follow-up](product.md#after-v100).
