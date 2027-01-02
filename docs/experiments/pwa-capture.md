# PWA Live-Capture Experiments & Field Audits

Audited directly from local-first PWA ZIP exports (`pwa/`, `queaseometer_*.zip`) captured on `SM-S938B` Android Chrome and external tester devices. Raw GPS coordinates, audio, and personal identifiers are intentionally omitted.

For native Sensor Logger (`~100 Hz`) dump audits and tyre-pressure A/B baselines, see [sensor-logger.md](sensor-logger.md).

## PWA Live-Capture Validation & Stationary Noise-Floor Audit (`2026-12-29`, `verified`)

Audited two full-length real drives captured directly on `SM-S938B` Android Chrome via `pwa/` (`queaseometer_2026-12-29_15-11-36.zip`, `17:08`, `60,722` rows; `queaseometer_2026-12-29_14-46-26.zip`, `25:06`, `75,838` rows; both `59.9 Hz` Generic Sensor):

- **Stationary traffic-light diagnosis (`speed < 1.5 km/h` for `≥ 12 s` straight):**
  - `fast_score` drops cleanly to `0.5–0.9` (P50), but `slow_score` (`45 s` EMA) remains `26.9–29.8` (P50) from the braking wave preceding the stop, holding stationary QScore at `13.1–14.3` (native Dec 19 comparison: `slow_score 19.8`, `QScore 10.2`).
  - **Chrome Generic Sensor quantization (`0.1000 m/s²` step):** Android Chrome rounds `LinearAccelerationSensor` to `0.1 m/s²` (`70.7–80.3%` exact consecutive duplicate rows vs. `0.0001 m/s²` and `0.0%` duplicates on native Sensor Logger). This elevates deep-stop `|a|` P95 (`0.33–0.45 m/s²` vs. `0.23 m/s²` native) and inflates overall `Rough %`.
- **Mitigation:** Added an 8-second Stationary Sensor Calibration panel in `pwa/` to measure per-device/browser quantization step, stationary `|a_h|` P50/P90 floor, idle mic `dBFS`, and optional `noise_deadband_ms2` subtraction.

## Cross-Car Fingerprint Validation — BYD M6 vs. Mercedes W177 A200 (`2026-12-29`, `verified`)

Compared `18` native + `4` PWA BYD M6 dumps against the first external tester PWA dump (`Mercedes W177 A200`, 1.33L turbo 4-cyl + 7G-DCT, `26.0 min`, `0` handling events, `0.1 m/s²` Chrome quantization) using `queaseometer fingerprint` on a uniform `40 Hz` resampled grid:

- **Multi-phone frame-drop bug caught & fixed:** External phone reported `59.9 Hz` median `dt` but dropped `32.5%` of frames (`45.3 Hz` effective mean), which stretched raw-index FFT frequencies by `+32%`. Added automatic uniform-time resampling to `src/queaseometer/vibration.py` and `src/queaseometer/fingerprint.py`.
- **Verified cross-car separators (uniform `40 Hz` PWA vs. PWA):**
  - **Corner roll compliance (`|ω_tilt| / |a_h|`, mount-agnostic):** BYD M6 median **`1.88`** (`1.61–2.34`) vs. W177 A200 **`1.39`** (`−26%` less roll per lateral g).
  - **Highway sprung peak (`≥70 km/h`):** BYD M6 **`1.24 Hz`** (`1.11–1.33`) vs. W177 A200 **`1.71–1.73 Hz`** (firmer primary ride).
  - **Highway `10–20 Hz` RMS:** BYD M6 **`0.251–0.280`** vs. W177 A200 **`0.155 m/s²`** (`−42%` calmer expressway isolation; mount damping caveat applies).
  - **Stopped idle `10–20 Hz` RMS:** BYD M6 EV **`0.026–0.030`** vs. W177 A200 ICE **`0.054–0.057 m/s²`** (`+80%` higher), with a `15.4 Hz` peak matching 4-cyl ~900 RPM firing (`30.0 Hz`) aliased against the `45.3 Hz` effective rate (`45.3 − 30.0 = 15.3 Hz`).
- **PWA quantization caveat:** Chrome `0.1 m/s²` step inflates `4–20 Hz` RMS by `+58–66%` vs. native Sensor Logger on the same car; compare high-frequency RMS only within the same capture tier.

## Multi-Drive PWA Field Audit — 8 Drives, ~105 km (`2026-12-31`, `verified`)

Audited `8` consecutive `SM-S938B` BYD M6 PWA drives from Dec 29–30 (`4` Dec 29 re-exports + `4` Dec 30 drives; `~2.5 h`, `~105 km`). Stream stability was clean across all `8/8` trips (`0` handling events, `0` non-monotonic timestamps, steady `58.5–59.5 Hz` Q1→Q4, flat tilt `2.3–2.9°`, `|g| = 9.80–9.81 m/s²`).

- **Android Auto voice assistant causes mid-drive `+40 to +58 dB` mic gain flip (`verified`):** Even with `echoCancellation/noiseSuppression/autoGainControl: false`, Android Chrome / Samsung's audio HAL initially noise-gates steady cabin rumble down to `-89 dBFS` (`700–2,043` `>20 dB` jumps/trip and negative noise-vs-speed slopes of `-1.1` to `-11.6 dB / 10 km/h`). On 3 trips (`12-29_11-02`, `12-30_11-56`, `12-30_16-45`), an identical **`0.3 s` (`4-row`) audio-focus handoff** from Google Voice Assistant via Android Auto reset the HAL into an un-gated raw gain stage locked around `-20 to -24 dBFS` for the rest of the drive (with positive noise-vs-speed slope `+0.42–0.51 dB/10 km/h`). An incoming phone call on `12-29_14-46` produced `7` null mic rows + `paused_background` at trip end (`15:07:55 SGT`, plus a `40.7 s` mic-null block earlier at `14:58:09–14:58:49 SGT`).
  - **Mitigation (`v62`):** Added `detectMicRouteShift()` in `pwa/analysis.js` to flag persistent `≥18 dB` mid-drive floor shifts in Review and Lab as `"Mic route changed mid-drive — dBFS not comparable"`.
- **Underground tunnel cell-tower teleports mask `6–8 min` GPS blackouts (`verified`):** On all 4 long expressway drives (`KPE`/`MCE` tunnel corridor), Chrome `watchPosition` kept emitting coarse cell-tower fallback fixes every `~10 s` with `horizontalAccuracy = 200–1,812 m` and blank `speed`, jumping `749–2,698 m` per fix (`680–1,018 km/h` implied). Raw `Location.csv` row gaps looked like `12–17 s`, masking `358–489 s` true GPS blackouts.
  - **Mitigation (`v62`):** Added `filterAccurateGps()` (`MAX_GPS_PLOT_ACCURACY_M = 100 m`) in `pwa/analysis.js` and `pwa/app.js` to exclude coarse fixes from live map trails, review maps, infra bump attribution, and segment discovery while preserving raw rows in ZIP exports.
- **Road-matched Dec 29 vs. Dec 30 softening (`verified`, cause `unconfirmed`):** Across `69` matched `~110 m` cells (`|Δspeed| ≤ 10 km/h`, avg `73.3` vs. `72.5 km/h`), median vertical RMS dropped `0.5483 → 0.4578 m/s²` (**`−16.5%`**, lower in `60/69` = `87.0%` of cells), with highway `10–20 Hz` down `12–23%`. Likely mount damping/pad, load, or pressure variance; track physical setup changes explicitly in Loadout Epochs.
- **Spiral carpark ramp drove `64%` Puke Load outlier (`verified`):** `12-29_11-02-10` hit `Qmax = 90.5` and `64.0%` Puke Load (vs. `0–25%` on all other drives) during `50 s` of continuous `-19.9` to `-24.1 deg/s` yaw (`-880°` = `~2.45` full revolutions) right after losing GPS.
- **Single-trip roll variance & midday EV idle floor (`verified`):** Same-car `corner_roll` swung `1.61–1.63` (`Balanced roll`) to `2.32–2.34` (`Tall-body roll`) across same-day trips (pool `N ≥ 3–5` trips before locking vehicle traits). Stopped `10–20 Hz` idle floor sat tightly at `0.026 m/s²` in morning/late afternoon (`0.009` on `09:56`) but nearly doubled to `0.042–0.046 m/s²` during midday heat (`11:56`, `14:46`), consistent with heavy A/C compressor / radiator fan load.
- **Recurring corridor milestone (`verified`):** `SEG-04` (`11.6 km` shared corridor) reached `N = 8/8` passes (`baseline_locked_mod_delta_unlocked`), and auto-yaw cleanly recovered a `180°` flipped phone placement (`-173.7°`, `r = 0.522`) on `12-29_14-46-26`.

## Direct Road-Matched Cross-Car Test — BYD Sealion 7 vs. BYD M6 (`2026-12-31`, `verified`)

Compared back-to-back `SM-S938B` PWA drives (`22 min` apart, same `console_rigid` placement, Chrome `0.1 m/s²` quantization, `0` handling events, `0` coarse GPS fixes) on the same Singapore circuit: **BYD Sealion 7** (`queaseometer_2026-12-31_11-10-16.zip`, `12.1 min`, `3.75 km`, `58.5 Hz`) vs. **BYD M6** (`queaseometer_2026-12-31_11-32-30.zip`, `8.8 min`, `3.29 km`, `59.6 Hz`).

- **Matched road coverage:** `4` contiguous same-direction stretches (`3.32 km` total); **`N = 44` speed-matched 50 m SVY21 cells** (`~2.20 km`, `V ≥ 15 km/h`, `|ΔV| ≤ 10 km/h`, mean `46.5` vs. `46.1 km/h`).
- **Vertical suspension isolation (Sealion 7 clearly calmer):**
  - Speed-matched cells (`N = 44`): Vertical RMS **`0.4114` vs. `0.4824 m/s²`** (**`−14.7%`** median, calmer in `31/44` = `70.5%`, `p = 0.0067`); Vertical P95 peaks **`0.8264` vs. `0.9813 m/s²`** (**`−15.8%`**, calmer in `34/44` = `77.3%`, `p = 0.0003`).
  - Urban `15–55 km/h` matched cells (`N = 32`, `41.7` vs. `42.4 km/h`): Vertical RMS **`−16.4%`** (`24/32` cells), VDV-rate **`−15.6%`**.
  - Uniform `40 Hz` Welch PSD (`urban_20_55`, `n = 29` vs. `28` windows): **`torso_4_8Hz` `0.1108` vs. `0.1530 m/s²` (`−27.6%`)**, `chassis_2_4Hz` `0.1212` vs. `0.1441` (`−15.9%`), `tyre_10_20Hz` `0.1909` vs. `0.2220` (`−14.0%`), while `body_float_1_2Hz` was **`0.1942` vs. `0.1619` (`+20.0%`)** — classic softer primary ride isolating `2–20 Hz` harshness.
- **Corner roll & horizontal smoothness:**
  - Mount-agnostic gyro roll compliance (`|ω_tilt| / |a_h|`): Sealion 7 **`1.44 °/s per m/s²`** (`corner_n = 13`), **`−23%`** tighter than BYD M6's multi-trip baseline (`1.88`, range `1.61–2.34`; today's M6 run had `corner_n = 1`).
  - Speed-matched horizontal jerk (`fast_score`): Sealion 7 **`32.7` vs. `42.1`** (**`−22.3%`**, lower in `36/44` = `81.8%`, `p < 0.0001`; `P50 jerk` `1.01` vs. `1.36 m/s³`, `−25.7%`).
- **Why matched QScore looked tied (`40.3` vs. `40.8`) — driving-input confound:** On Stretch 3 (`~565 m`), the Sealion 7 test drive accelerated to `90.5 km/h` (vs. M6 `66.1 km/h`, `2×` horizontal RMS), spiking `slow_score` to `83.0` (`Q = 57.4` vs. `32.1`, `+25.3 Q`). On the longest normal-driving Stretch 1 (`~1.45 km`), Sealion 7 scored **`−7.2 Q`** lower (`37.9` vs. `45.1`).
- **Measurement caveats:** Cabin noise (`dBFS`) is **not comparable** because BYD M6 had a `40.8 dB` mid-drive mic floor shift (`−82.9 dBFS` gated vs. Sealion 7 `−27.6 dBFS` un-gated). Console surface stiffness can also slightly affect `10–20 Hz` coupling; all IMU metrics remain phone-derived proxies (not ISO 2631-1 seat/floor compliance).

## Suspension Low-Pass Transposition & $W_f$ Motion-Sickness Audit (`2026-12-31`, `verified` / `working` / `inconclusive`)

Tested across all `30` unique local ZIPs (`18` native BYD M6, `9` PWA BYD M6, `1` PWA BYD Sealion 7, `1` PWA Mercedes W177 A200 resampled to `45 Hz`, `1` excluded `speed-only` loose-mount dump) using exact ISO 2631-1:1997 $W_f$ frequency weighting (`0.1–0.8 Hz` vertical proxy) and half-open `[fLo, fHi)` FFT bins:

- **Matched-road Sealion 7 vs. BYD M6 (`verified`, `N = 63` speed-matched 50 m SVY21 cells, `43.8` vs. `44.8 km/h`, zero-phase 4th-order IIR):** On the exact same Dec 31 circuit, **Sealion 7** (not BYD M6) acted as the lower-cutoff filter — cutting `2–20 Hz` harshness by **`−21.5%`** (`0.2001` vs. `0.2550 m/s²`, `p < 0.0001`) and shifting energy into **`1–2 Hz` comfort float (`+23.9%`, `p = 0.0022`)**, **without** statistically significant leakage into the **`0.1–0.5 Hz` $W_f$ core (`+9.2%`, `p = 0.801`)**.
- **Expressway BYD M6 vs. Mercedes W177 A200 (`working`, PWA vs. PWA, `W = 142` vs. `W = 30`, unmatched route):** BYD M6's lower sprung resonance (`1.27 Hz` vs. A200 `1.75 Hz`) produced **`+30%` higher `0.1–0.5 Hz`** (`0.0956` vs. `0.0733 m/s²`) and **`+34%` higher $W_f$ proxy** (`0.0684` vs. `0.0512 m/s²`) at `≥70 km/h`, while A200 kept more energy in `1.6–2.0 Hz` (`0.212` vs. `0.133–0.147 m/s²`).
- **BYD M6 Solo vs. Family load (`inconclusive`, `n = 1` confirmed urban-only Family drive):** Unmatched and `N = 31` road-matched checks showed no significant downward shift (`p = 0.15`); a ~10% mass increase shifts $f_n = \frac{1}{2\pi}\sqrt{k/m}$ by only ~4–5% (`~0.06 Hz`), requiring paired same-loop expressway runs.
- **DSP bugs caught & fixed (`v77`):** Unfiltered `100 Hz → 40 Hz` linear resampling folded `20–45 Hz` road texture into `8–20 Hz` (`0.2369 → 0.3550 m/s²`), and `buzz_moving` (`hfRms >= 0.45`) false-triggered 50–90 times/drive on normal road texture. Added zero-phase Butterworth anti-aliasing LPF before downsampling (`pwa/analysis.js`, `src/queaseometer/vibration.py`) and tightened `buzz_moving` (`hfRms >= 0.90`, `maxDa >= 1.4`, `hf/lf >= 6.0`, `maxOmega < 0.20`).

## v95 offline preview

**Verified replay, working alternatives.** See [requirements](../research/metrics.md#motion-sickness-requirements). No runtime changes. Of 34 archives, four repeated the same four sensor streams and one was the known speed-only capture. Of 29 unique remaining rides, v95 stopped-tilt screening excluded six native M6, one PWA M6 and the sole A200. A flag does not prove handling. Use the audited car assignments including the Sealion 7 run labelled M6 by the export. No exported passenger ratings or structured feel taps were found. Unlabelled journeys cannot validate nausea thresholds.

Used v95 Garage fingerprinting at 40 Hz with buzz masking, GPS accuracy filtering and no external mapped-hump layer. Recomputed scores may differ from cached cards. All retained primary buckets were steady urban. Instrumentation preserved baseline stat cards on all 29 runs. Native and browser cohorts stay separate.

| Eligible cohort | C isolation v95 → add gap only → per-window broadband | D samples → candidate bends (rides with bends) | Corner score unchanged | E overall v95 → with C |
|---|---|---|---|---|
| M6 PWA, 8 rides | 63 → 62 → 60 | 137 → 14 (5) | 65 | 65 → 64 |
| Sealion 7 PWA, 1 ride | 64 → 63 → 59 | 13 → 2 (1) | 76 | 69 → 67 |
| M6 native, 12 rides | 72 → 70 → 70 | 371 → 37 (9) | 52 | 67 → 66 |

**C.** Gap-only adds median 8–10 Hz RMS in quadrature to v95. The preferred preview integrates [2,19.2) Hz per 512-sample window before taking medians, retaining the upper limit at 40 Hz. PWA M6 median RMS rose from 0.257 to 0.284 m/s². Sealion 7 rose from 0.247 to 0.296 across only seven steady windows. The near tie in the two circuit runs (M6 63 → 59, Sealion 64 → 59) is sensitive to which sections each drive includes.

**Separate road check, exploratory.** For the two circuit drives, pair non-overlapping 3.2 s Hann windows greedily by nearest GPS centre without reuse, within 20 m, heading difference ≤30°, speed ≥15 km/h and difference ≤10 km/h. Exclude buzzes. Across 53 pairs the M6 isolation equivalent changed 67 → 64 and Sealion 73 → 70. Corrected median RMS was 0.248 vs 0.194 m/s², lower in the Sealion on 42 pairs. At 35 m the difference persisted (58 pairs). At 6.4 s and 20 m only seven pairs remained (0.268 vs 0.198, four favoured Sealion). These are correlated sections of one pair of drives, with no independent car-level inference.

**D.** Keep v95 tilt score unchanged. Group qualifying 10 Hz samples with measured speed and sensor timestamps within 150 ms, splitting on yaw reversal or more than 0.5 s missing between ticks. Require three qualifying ticks. Changing allowed gaps to 0.25 or 1 s gave 11 or 15 M6 PWA candidates. Requiring five ticks at 0.5 s gave 10. Sealion varied from one to two. Omitting one M6 PWA journey at a time gave corner scores 59–67, a sensitivity check only. No validated turn target or accuracy percentage.

**E.** Status alone changes no numbers. All three pooled rows have 3/3 components but Sealion has only one journey. Seven of 21 individual retained rides lacked a corner score (three PWA M6 and four native M6). Suppress their class in the proposed display. The circuit M6 alone changes from 64 to 62 with C, provisional at 2/3. Do not rank it against the single Sealion ride.

**Sickness spectra, research.** Full-trip 102.4 s Hann windows at 40 Hz, half overlap, reject acceleration or gravity gaps over 0.25 s. Project using gravity, sum horizontal residual axis powers before square root. Median window RMS in m/s² for [0.1,0.2), [0.2,0.3), [0.3,0.5) Hz respectively. Circuit M6 (8 windows) vertical 0.018 / 0.023 / 0.037 and horizontal 0.104 / 0.049 / 0.052. Sealion (12 windows) vertical 0.016 / 0.013 / 0.033 and horizontal 0.103 / 0.076 / 0.083. Different speeds, stops and manoeuvres confound these whole-trip proxies. No symptoms or individual risk inferred.

## Driver feedback replay — Sealion 7 and M6 circuit

**Reported experience, unconfirmed mechanisms.** The driver recalled at least two intentional accelerations, easier pedal modulation and smoother perceived cornering and hump response in the Sealion. These observations motivated the tests. They are not passenger symptom labels. All paired values below list **Sealion first, M6 second**. One drive each, different traffic and driving inputs. Phone proxies only.

### Acceleration and motion exposure

**Verified replay.** Used synchronized elapsed times, the PWA 40 Hz resampler with anti-aliasing, gravity projection and GPS accuracy ≤100 m. A two-second GPS speed derivative ≥1.5 m/s² with a cluster peak ≥2.5 flagged two Sealion bursts (roughly 58→83 and 27→91 km/h) and one M6 burst (0→57). This identifies acceleration, not intent. For ordinary driving omit flagged intervals plus six seconds each side after filtering. Keep all events for actual exposure.

- Reproduced the previous 102.4 s FFT medians. Dropping overlapping windows left 8 and 7. Horizontal 0.2–0.3 / 0.3–0.5 Hz medians were 0.076 / 0.083 vs 0.036 / 0.038 m/s². Long-window rejection also removes unrelated driving and retains stops.
- Shorter comparison using forward/backward Butterworth filtering of each horizontal residual axis at 0.2–0.5 Hz, then vector RMS around each 1 Hz GPS fix ≥15 km/h. Across moving windows the pooled RMS changed from 0.146 vs 0.120 to 0.114 vs 0.099 m/s². Additionally excluding the Sealion's first departure (165–192 s) gave 0.112 vs 0.099. The bursts explain part of the difference.
- Match nearest same-direction fixes without reuse (≤15 m, ≤30°, speed difference ≤10 km/h), exclude suspected buzz windows and omit pairs near either burst. Across 160 pairs, median one-second RMS was 0.061 vs 0.053 m/s². The direction persisted at 3 and 10 s padding. These are correlated samples. No inference about susceptibility, pedal maps or inherent car effects.

### Stops and control

**Working, inconclusive.** First of at least two consecutive fixes below 0.5 m/s after ≥15 km/h five seconds earlier, excluding suspected buzzes from −6 to +2 s. Five usable stops per drive. Median approach speeds 27.0 vs 26.5 km/h. Horizontal vector jerk from 2 Hz zero-phase low-pass acceleration and a centred 0.1 s difference, measured −1.5 to +1 s about the first near-stop fix. Median RMS 0.495 vs 0.540 m/s³ and median peak 1.028 vs 1.267. At 1 Hz RMS reversed (0.343 vs 0.294), at 3 Hz nearly tied (0.700 vs 0.709). Approach RMS from −5 to −1.5 s was 0.676 vs 0.550. No reliable overall advantage.

Of five possible stop pairs, one had suspected vibration contamination and one differed by 13.8 km/h on approach. For the three remaining within 35 m and 10 km/h, final RMS favoured Sealion once. Median total absolute change in successive GPS decelerations over six seconds was 1.26 vs 1.56 m/s² across the five usable stops per car. Neither had a local dip ≥0.25 m/s² below both neighbours, both had one at 0.10. GPS cannot resolve fine pedal adjustments. No pedal position was recorded.

### Disturbances and turning

**Working, inconclusive.** No LTA hump or strip within 35 m of sampled fixes in the bundled layers. Screened absolute 2–17 Hz vertical peaks ≥0.55 m/s² largest within ±1.5 s at ≥8 km/h. Excluded suspected buzzes. Paired 24 disturbances using interpolated positions within 10 m, ≤30° and ≤10 km/h. A match cannot establish the same wheel input or a hump.

- Median peak 0.760 vs 0.850 m/s². From 0.4–1.4 s later, median 2–17 Hz RMS 0.180 vs 0.220 (lower in Sealion for 21/24) but 0.7–2.3 Hz RMS 0.180 vs 0.131 (lower for 8/24). Direction persisted at 20 m. Initial slow-band RMS within ±0.4 s was already higher (0.231 vs 0.146).
- For ten pairs starting above 0.15 m/s² slow-band RMS in both cars, median time to first 0.4 s below threshold was 0.80 vs 0.65 s (0.1 s steps through 1.6 s, three vs one never crossed). At 0.20 the subset changed to seven and ordering reversed (0.60 vs 0.70 s). No reliable faster settling. Continued road inputs prevent isolating damping.
- Two same-direction U-turn pairs within 4 m. Group |yaw| >4°/s after 1.5 Hz smoothing with up to 0.8 s spacing. Integrated yaw magnitudes 166 vs 163° and 172 vs 171°. Median speeds 15.5 vs 13.9 and 20.5 vs 18.6 km/h. Gravity-projected tilt-rate RMS 8.98 vs 6.46 and 6.16 vs 5.57 °/s. Changing to a fixed pre-turn reference reversed the second comparison. Dynamic gravity errors can project yaw into tilt. Do not infer roll angle. Two nearby ordinary bends differed in speed (10.8 vs 4.8 km/h) or swept angle (77 vs 48°). Neither provides a clean handling comparison.

## v96 release validation

**Verified offline.** Replaying 29 recordings at 40 Hz without mapped-hump data reproduced the preview. The eight eligible M6 PWA rides gave 60 isolation, 65 cornering, 68 composure, 64 overall and 14 candidate bends. The single Sealion 7 gave 59, 76, 70, 67 and two bends with limited evidence. The new GPS-fix matcher found eight candidate sections (64–611 m) on this pair. It uses consecutive same-direction fixes instead of the earlier interpolated preview. All five spectrogram modes returned usable windows for both rides.

**Verified in desktop Chromium using synthetic data.** Tested v95 → v96 service-worker activation, offline reload, passenger interval storage, Lab, Review, matched Compare and score reveal on simulated stop. Mobile viewport emulation does not establish real device performance or passenger prediction accuracy.

### Longitudinal Smoothness replay

**[verified]** Eight mount-screened M6 PWA rides and one Sealion 7 PWA ride. Use non-overlapping two-fix-interval speed slopes (each interval 0.65–1.35 s, at least one endpoint ≥2 m/s), exclude coarse fixes, missing speed, detected buzz, IMU gaps over 250 ms and mean gyro magnitude above 0.07 rad/s. In each half of each ride, estimate a forward direction from covariance of mean phone acceleration with signed speed slope, projected perpendicular to mean gravity. Test on the opposite half. Across 18 held-out halves Pearson r ranged from −0.21 to 0.40 with linear acceleration alone and 0.86 to 1.00 after adding the recorded gravity vector back (rounded). Half-to-half direction disagreement reached 14.79° with the sum. DeviceMotion derives gravity by subtraction. Check stream provenance before generalizing this reconstruction. Agreement with speed change does not validate jerk or remove pitch and grade.

**[verified]** Circuit comparison using the opposite-half direction and summed signal. Require two consecutive speed fixes ≤0.5 m/s, adjacent moving fix above that threshold and ≥4.17 m/s five fixes into motion, with ~1 s cadence (±0.35 s). Gate mean gyro over ±2 s and gaps/buzz over ±4 s. Resample components to 40 Hz, low-pass forward and backward, then take 100 ms centered differences. Median RMS jerk (m/s³) over ±1.5 s around the boundary low-speed fix, with cutoffs 1 / 2 / 3 Hz, rounded approximately.

| Event | M6 | Sealion 7 |
|---|---|---|
| Stop | 6 events · 0.65 / 0.77 / 0.86 | 5 events · 0.61 / 0.73 / 0.86 |
| Launch | 4 events · 0.65 / 0.73 / 0.81 | 4 events · 0.66 / 1.09 / 1.22 |

**[working]** At 2 Hz, moving the stop window 0.5 s earlier gave about 0.79 vs 0.77 and 0.5 s later gave 0.68 vs 0.66. The small gap shrinks and effectively vanishes at 3 Hz. These are unmatched events with different eligibility from the prior horizontal replay. Acceleration tests may affect launch comparisons. **[unconfirmed]** Pedal controllability, passenger preference and symptom prediction.

**[verified] v97 scoring replay.** Standard → experimental gave M6 64 → 65 (eight eligible rides) and Sealion 7 67 → 69 (one). An offline browser upgrade from v96 initially reused the prior Garage card. Including the scoring variant in the signature restored the expected standard → preview → standard sequence on a synthetic fixture (90 → 93 → 90), including reloads.

**[verified] v98 upgrade.** The same synthetic Garage fixture scored 93 across off → on → off after the offline v97 upgrade. Ride Refinement stayed visible in all three cases.

**[verified] v99 local browser trial.** With a synthetic release server, checked current status, manual download and reload, offline activation of a waiting worker, and disabled updates during a simulated ride. The modal fit a 320 px viewport. Escape returned focus to the version button.


### v100-dev25 motion replay

**Verified offline on two local circuit exports.** The replay preparation path produced one continuous segment per recording (724.35 s and 529.8 s), finite six-channel arrays and an estimated forward axis in each. This checks data handling only. **Unconfirmed** physical orientation, seat response, suspension damping and passenger symptoms. Display gain and mixer settings do not change vehicle scores.


## P16 journey discovery replay

**Verified locally · v100-dev33 versus ed5082c.** Replayed 15 distinct PWA ZIP exports with metadata, deduplicated by accelerometer contents. Used the PWA ZIP parser, the recorded meter configuration over defaults, raw timeline reconstruction, handling and buzz detection, driver motion measures, native-rate fingerprint with local infrastructure data and both summary renderers. Motion focus on, Casual. No exported labels or raw traces are needed in this report. One test drive had a stale vehicle label. Its identity follows the previously identified Sealion 7 comparison, not a new metadata inference. This audit describes replayed readings, not the exact phone session, passenger reaction or a vehicle ranking.

| Example | Before | After | Evidence and counterexample |
|---|---|---|---|
| M6 · 18m 49s | Mixed motion, 51% calm. Largest horizontal change at 11m 12s. | About 86 seconds continuously in Watch or Rough, starting near 35s. | 1,070 usable readings. An individual jerk maximum did not describe that sustained interval. |
| M6 · 22m 17s | Motion-heavy, 22% calm. | About 180 seconds in Watch or Rough from 11m 24s. | 1,261 usable readings. The motion bands do not establish sway or driver intent. |
| Sealion 7 · 12m 04s | Mostly calm, 56% calm and 6% Rough. | Nine runs reached Rough among 648 usable readings. Three highest start near 1m 50s, 3m 37s and 8m 26s. | Three of four shortlisted horizontal events overlapped handling flags. Gaps may split runs. These are not nine confirmed manoeuvres. The driver described acceleration tests, but no interval labels establish which peaks they were. |
| M6 · 6m 28s | Mostly calm. | 74% calm among 384 usable readings. Opens the distribution. | No need to single out the largest jerk on a relatively quiet trip. |
| M6 · 19m 38s | Motion-heavy, 7% calm in this reconstruction, prominent jerk near 4s. | Limited motion evidence. | 57 handling or buzz windows. Too little eligible coverage for a specific whole-trip judgement. Handling flags may also mask real motion. |

Six sustained findings, two distributions, two Rough-run findings and five limited-evidence results (two loose mounts, three insufficient coverage). One of the Rough-run cases was a 31-second sample. Before and after use the same underlying score calculation. Differences from earlier screenshots may reflect replay configuration or processing. The thresholds are **working** presentation choices. The pilot, driver-context tests and longitudinal validation remain open. Synthetic comparisons cover temporal contrasts and timed passenger reports, which this corpus cannot validate.
### v101-dev1 · Local calculation migration

**Verified locally.** Replaying the same 37 local archives with v100 and v101-dev1 defaults produced 38,037 timeline readings per version. The unweighted mean of recording-level mean Q fell from 31.98 to 27.33. All 37 recording means fell. Mean per-recording peak fast score fell from 93.45 to 85.98. All 37 generated v100 timelines passed the migration calculation with their original raw streams. This is a mixed local archive comparison, with no assumption of independent rides or known manoeuvres.

**Working.** Synthetic 18 Hz chatter and timed motion tests check rejection and live/replay agreement. Isolated Chrome tests cover v100 migration, archived and incomplete records, and offline reload. **Unconfirmed.** How much of the reduction reflects chatter versus real manoeuvres requires labelled braking and acceleration intervals. Physical phone upgrades remain open.

### Sealion 7 card replay · v101

**Verified locally.** Replaying the 12m 04s comparison recording at 40 Hz with console placement and no mapped infrastructure gave 70 Body Composure, 76 Cornering from two candidate bends, 59 Ride Refinement and 69 overall. The earlier preview recorded the same components and 67 overall. **Unconfirmed.** One archived test drive with a previously documented stale label cannot establish the current phone’s pooled history or explain a later decline.

### M6 cold tyre pressure change

**Verified metadata.** The 13m 25s M6 export records 270 kPa, console placement and no rigid-mount confirmation. **Owner report.** This ride starts a 270 kPa cold baseline, previously 250 kPa. Keep these periods separate when comparing the M6. **Unconfirmed.** The pressure change alone cannot explain this journey’s motion. The export does not independently establish temperature or actual mounting.
