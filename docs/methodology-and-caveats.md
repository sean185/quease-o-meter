# Methodology & Honest Caveats

User-facing and engineering guide explaining **what Quease-o-meter measures**, **what it cannot claim**, and **which approaches we deliberately dropped** when real data showed they weren't reliable.

## Reading the v96 scores

**Verified in code.** Overall Chassis Comfort excludes idle vibration and sound. Missing moving components redistribute their weight. Ride Isolation integrates contiguous vertical power including 8–10 Hz before steady-window aggregation. The shared grid uses [2,19.2) Hz. Legacy summaries lack this information. Cornering counts candidate bends separately from 0.1-second samples. Its experimental score still uses qualifying ticks and cannot establish sustained lean angle. Mixed or incomplete evidence limits classification. See the [release requirements](research/metrics.md#v96-release).

**Unconfirmed for passengers.** The live meter combines fast jerk and slower horizontal motion. Its buildup depends on the sensitivity profile. Neither a class change nor a particular Q value establishes when someone will feel sick. See the [passenger validation plan](research/metrics.md#motion-sickness-requirements).

## 1. Cabin Noise (`dBFS(A)` vs. `dBA`)

- **Aggregate label only:** A single phone microphone hears tyre roar, road surface boom, wind rush, A/C fan noise, rain, and speech mixed together. Headline noise is reported as **steady cabin noise** — never isolated "road noise" alone.
- **No fake `dBA`:** Applying IEC 61672 A-weighting to `Microphone.mp4` yields **`dBFS(A)`** (relative digital level shaped to human hearing), **not** true `dBA` (`dB SPL(A)`). True `dBA` requires an external calibration offset (`--cal-offset K`) measured against an SPL meter or a calibrated measurement mic.
- **Pre-drive EV quietness is a sanity check, not a `dBA` anchor:** Stopped EV cabin floor shifts by ~2–3 dB even between two drives in the same car (and 5–15 dB across fan speeds, carparks, or rain). Anchoring to idle would distort highway comparisons.
- **Speech/sound masking is heuristic:** Bursty sounds and speech are excluded from steady-road medians using **band ratio (`320–3400 Hz − 30–320 Hz`) + sub-second modulation (`std dev` across 8 frames/s)**. Continuous music/radio or steady loud A/C can still slip through.
- **Gaps ≠ silence:** Missing `Microphone.csv` rows are never filled with zeros. Both Nov 19 and Dec 18 dumps contain intact full-length `Microphone.mp4` AAC 16 kHz tracks, which our analyzer decodes directly (downsampled to 8 kHz mono, covering up to 4 kHz).
- **Phone mic limits:** Smartphone MEMS mics roll off deep bass (< 60–80 Hz) and may apply AGC/noise suppression. Compare `dBFS(A)` **only** across runs with the same phone, fixed mount, and similar A/C fan speed.

## 2. Motion, Events & Live Nausea-o-Meter Proxy

- **Gravity-aligned, yaw-agnostic:** Using `Gravity.csv`, we separate **vertical** (bumps/humps) from **horizontal** (braking/accel/cornering magnitude) *without* guessing which way the phone faces. With straight-line GPS `dv/dt` (and a small `±2 s` lag search), [heading.py](../src/queaseometer/heading.py) automatically solves the phone's yaw angle to split **longitudinal (braking/accel)** from **lateral (cornering/sway)** — verified across all 3 dumps (`auto_aligned`, `r = 0.45–0.58`, yaw `−2.4°` to `−9.3°`).
- **App "For best results" guidance:** Recommend **flat, screen-up, top pointing forward on a rigid, unmoving surface** (avoid wobbly vent clips or soft cushions). It is *not* brittle — auto-alignment handles slight yaw/tilt offsets — but flat and forward gives a repeatable starting orientation. Verify mount stability, alignment and usable sensor bandwidth separately.
- **GPS `dv/dt` spikes are cross-checked against the IMU:** Pure GPS speed derivatives produce impossible phantom events (e.g., `±8.02 m/s²` / `±0.82 g` at `01:08–01:11` on Dec 18 during dropout/re-acquisition). Any GPS event where horizontal IMU disagrees (`imu_peak < 0.45 × |a_lon|` or `|a_lon| > 12 m/s²`) is rejected and listed separately for audit.
- **Streaming filters, not FFTs, for live nausea:** Resolving `0.2 Hz` (5 s cycle) in an FFT requires 10–25 s windows. The live replay uses **2nd-order Butterworth IIR filters + dual EMAs** (`τ₁ = 2 s` fast jerk/lurch; `τ₂ = 45 s` slow `0.1–0.5 Hz` sway).
- **Nausea score is an uncalibrated proxy:** The `0–100` replay score is for relative tuning and self-comparison — **not** a medically validated nausea prediction. `Annotation.csv` is still empty; timestamped passenger ratings are needed to calibrate weights and thresholds.

## 3. What We Dropped (Didn't Work on Real Data)

| Dropped Feature | Why We Removed It |
|---|---|
| **Spectral-flatness `tonal_candidate` detector** | Car cabin road noise rolls off steeply from 320 Hz to 3.4 kHz (pink/brown spectrum), causing raw flatness to fall to `~0.004–0.05` and falsely flag 89–96% of every drive as "tonal". |
| **Unchecked GPS `dv/dt` jam-brake/hard-accel list** | Flagged impossible `±0.82 g` dropout glitches as real driving events. Replaced with IMU cross-check + separate `rejected_gps_glitches` audit list. |
| **Pre-drive EV idle as a `dBA` anchor** | Stopped floor varies too much with A/C, carpark echo, and external traffic (already shifted ~2–3 dB across just two drives). Kept only as a trip sanity check (`idle_floor_dbfs_a`). |
| **Static `Gravity.csv` tilt angle as car body roll** | Sensor-fusion gravity tracks *apparent* gravity ($\arctan(a_{\text{lat}}/g) \approx 45^\circ/g$) during steady turns rather than true chassis roll. Replaced with gravity-projected gyro tilt-rate compliance (`\|ω_tilt\| / \|a_h\|`). |
| **Unfiltered linear interpolation downsampling (`100 → 40 Hz`)** | Folded `20–45 Hz` road texture (`~0.30 m/s²`) back into `8–20 Hz` (`+50%` artificial inflation). Replaced with zero-phase 4th-order Butterworth anti-aliasing LPF (`0.45 × targetFs`) before decimation. |
| **Loose `buzz_moving` threshold (`hfRms ≥ 0.45`, `hf/lf ≥ 3.5`)** | False-triggered 50–90 times/drive on normal rough asphalt/highway texture, masking ~90% of moving PSD windows. Tightened to `hfRms ≥ 0.90`, `maxDa ≥ 1.4`, `hf/lf ≥ 6.0`, `maxOmega < 0.20`. |
| **Raw `1–2 Hz` amplitude alone as `Body Composure`** | Penalized well-damped soft suspensions (e.g., BYD Sealion 7) whose `1–2 Hz` comfort float isolates `2–20 Hz` harshness without leaking into `0.1–0.5 Hz`. Replaced with `75% W_f (0.1–0.8 Hz) + 25% Float (1–2 Hz)`. |

---

## 4. Gravity projection and tilt activity

**Working interpretation.** A changing gravity estimate can project yaw into tilt. In the [paired U-turn replay](experiments/pwa-capture.md#driver-feedback-replay--sealion-7-and-m6-circuit), changing the reference reversed one ordering. Treat reference-sensitive differences as inconclusive. Require fixed mounting and validated alignment for axis-specific claims.

Keep measured outcomes separate from inferred causes. Phone jerk describes motion at the mount. Pedal effort requires input evidence. Separate sharp post-impact vibration from slower movement. Continued road input prevents attributing either directly to damping. Confirm a hump independently before labelling a detected peak.

The v96 computation uses the following quantities.

1. **Vertical / Horizontal Decomposition:** At each linear-acceleration sample $\mathbf{a}(t)$ paired with nearest-neighbor gravity vector $\mathbf{g}(t)$ ($\hat{\mathbf{u}} = \mathbf{g}/\|\mathbf{g}\|$):
   $$a_v(t) = \mathbf{a}(t) \cdot \hat{\mathbf{u}}, \qquad a_h(t) = \left\|\mathbf{a}(t) - a_v(t)\hat{\mathbf{u}}\right\|$$
2. **Gyroscope Yaw vs. Tilt-Rate Projection:** At $0.1\text{ s}$ intervals, angular velocity $\boldsymbol{\omega}(t)$ is decomposed into yaw rate about gravity and the remaining angular-rate magnitude:
   $$\omega_{\text{yaw}}(t) = \boldsymbol{\omega}(t) \cdot \hat{\mathbf{u}}, \qquad \omega_{\text{tilt}}(t) = \left\|\boldsymbol{\omega}(t) - \omega_{\text{yaw}}(t)\hat{\mathbf{u}}\right\|$$
3. **Tilt activity per horizontal acceleration:** Dividing body tilt rate (in $^\circ/\text{s}$) by horizontal acceleration $a_h$ (in $\text{m/s}^2$) scales the observation by motion intensity. Steering rate, braking and speed can still affect the result.
   $$C_{\text{tilt}} = \operatorname{median}\!\left(\frac{\omega_{\text{tilt, deg/s}}}{a_h}\right)$$
   - **Cornering tilt (`Corner Flatness` in v95):** Evaluated at speed $\ge 15\text{ km/h}$, $a_h \ge 1.2\text{ m/s}^2$, $|\omega_{\text{yaw}}| \ge 6^\circ/\text{s}$ ($N \ge 10$ ticks).
   - **Low-yaw tilt:** Evaluated at speed $\ge 15\text{ km/h}$, $a_h \ge 1.2\text{ m/s}^2$, $|\omega_{\text{yaw}}| \le 2^\circ/\text{s}$.
   - **Stop-Start Tilt (`2–20 km/h`):** Evaluated at $2 \le v < 20\text{ km/h}$, $a_h \ge 1.0\text{ m/s}^2$ ($N \ge 15$ ticks) to summarize low-speed tilt activity. Each qualifying tick spans 0.1 s.

## 5. Sampling Integrity, Anti-Aliasing & Quantization Tiering

- **Per-recording sampling audit (`auditSampling`):** Compares median inter-sample rate $f_{\text{med}} = 1 / \operatorname{median}(\Delta t)$ against effective mean rate $f_{\text{mean}} = (N - 1)/(t_{N-1} - t_0)$ and frame-drop fraction ($\Delta t > 1.5\,\Delta t_{\text{med}}$).
  - Clean streams ($\le 5\%$ drops, $f_{\text{med}}/f_{\text{mean}} \le 1.05$) run at their **native rate** for single-ride Review.
  - Irregular / frame-dropping streams (e.g., external Chrome phones dropping `32.5%` of frames) are linearly resampled onto a uniform grid at $\lfloor f_{\text{mean}} \rfloor$ so dropped frames never stretch FFT frequencies upward by $f_{\text{med}}/f_{\text{mean}}$.
- **Zero-phase anti-aliasing LPF before downsampling:** Whenever downsampling (`srcFs > 1.1 × targetFs`, e.g., cross-car `40 Hz` alignment in Garage/Compare), `resampleUniform` applies a forward-backward 2nd-order Butterworth LPF (effectively 4th-order zero-phase) at $f_c = 0.45 \times f_{\text{target}}$ ($18\text{ Hz}$ for $40\text{ Hz}$) prior to linear interpolation. Verified by regression tests in both JS (`tests/test_pwa_modules.mjs`) and Python (`tests/test_queaseometer.py`).
- **Capture-tier quantization honesty:** Android Chrome `LinearAccelerationSensor` quantizes to `0.1 m/s²` (`71–94%` exact consecutive duplicates) vs. native Sensor Logger `≤0.0001 m/s²`. Quantization noise inflates `4–20 Hz` RMS by `+35–66%` on the same vehicle, but leaves `0.1–0.8 Hz` $W_f$ and gyro tilt compliance (`|ω_tilt| / |a_h|`) virtually unaffected. High-frequency `2–20 Hz` comparisons must therefore stay within the same capture tier.

## 6. Spectral Estimation & Exact ISO 2631-1:1997 $W_f$ Weighting

- **Welch PSD (`computeCarFingerprint`):** 50%-overlapping Hann-windowed radix-2 FFT (`N = 1024` for $f_s \ge 80\text{ Hz}$, `N = 512` for $f_s < 80\text{ Hz}$, giving $12.8\text{ s}$ windows and $\Delta f = 0.078\text{ Hz}$ at $40\text{ Hz}$). Each window is mean-removed prior to windowing and normalized to one-sided Parseval power ($2 / (N \sum w_i^2)$).
- **Half-open `[fLo, fHi)` frequency bins:** Adjacent bands (`0.1–0.8`, `1–2`, `2–4`, `4–8`, `10–19.5 Hz`) use strictly half-open bin intervals so boundary bins are never double-counted.
- **Exact ISO 2631-1:1997 Annex A $W_f$ frequency weighting (`iso2631WfGain`):** Computed in the frequency domain over `[0.05, 2.0) Hz` as $a_{W_f} = \sqrt{\sum_k S_{aa}(f_k)\,|W_f(j 2\pi f_k)|^2}$, where:
  $$W_f(s) = H_h(s)\,H_l(s)\,H_t(s)\,H_s(s)$$
  with band-limiting $f_1 = 0.08\text{ Hz}$, $f_2 = 0.63\text{ Hz}$ ($Q = 1/\sqrt{2}$); acceleration-velocity transition $f_3 = \infty$, $f_4 = 0.25\text{ Hz}$, $Q_4 = 0.86$; and upward step $f_5 = 0.0625\text{ Hz}$, $f_6 = 0.10\text{ Hz}$, $Q_5 = Q_6 = 0.80$. Verified against ISO 2631-1 Table 4 (`|Wf(0.16 Hz)| = 1.006`, `|Wf(0.25 Hz)| = 0.854`, `|Wf(0.50 Hz)| = 0.224`, `|Wf(1.0 Hz)| = 0.024`).

## 7. Artifact Gating, 3-Regime Stratification & Composite Indices

- **Artifact exclusion:** Coarse GPS fixes (`horizontalAccuracy > 100 m`, e.g., KPE/MCE tunnel cell-tower teleports) are excluded from speed interpolation, maps, and spatial matching. Phone pickup/handling windows (`>12°` gravity shift or `>1.2 rad/s` gyro) and haptic LRA buzz windows (`detectBuzzWindows`) are masked from FFT windows.
- **Layer 1 Steady-Cruise & Hump Gate:** Moving FFT windows are gated to steady cruise (`mean |a_h| ≤ 1.0 m/s²`, `|Δspeed| ≤ 10 km/h`, and `>35 m` from mapped LTA `RoadHump`/`SpeedRegulatingStrip` locations) and aggregated via **per-window median RMS** so overtaking bursts or isolated potholes do not skew chassis scores.
- **3 Empirical Speed Regimes (not ISO speed bands):** Because road-wavelength excitation scales with speed ($f = v/\lambda$), vehicle chassis behavior is stratified into:
  1. **Stop-Start (`2–20 km/h`):** Time-domain tilt compliance $S_{\text{creep}} = \operatorname{clamp}(100 - (C_{\text{creep}} - 1.0)\times 16)$, unlocked at $N \ge 15$ qualifying samples.
  2. **Urban (`20–60 km/h`):** $0.6\,S_{W_f} + 0.4\,S_{\text{roll}}$ alongside Urban `2–20 Hz` Ride Isolation; displayed at $\ge 5$ steady windows (`Early` for `5–9`w, full at $\ge 10$w).
  3. **Expressway (`≥65 km/h`):** $S_{W_f} = \operatorname{clamp}(100\,e^{-7.5\,a_{W_f}})$ alongside Expressway `2–20 Hz` Ride Isolation; displayed at $\ge 5$ steady windows (`Early` for `5–9`w, full at $\ge 10$w).
- **Garage Stat Card (`0–100` proxy scales, pooled median across rigid-mount rides):**
  - **Experimental mode (off by default)** uses 40% Body Composure, 35% Cornering and 25% Ride Refinement (the same Ride Isolation metric). Rescale over available measures. These preferences have no symptom calibration.
  - `Overall Chassis Comfort` (standard): Moving-only weighted average (`40% Ride Isolation + 30% experimental Cornering + 30% Body Composure`, renormalized over available moving metrics). Stationary NVH (`Idle Serenity`, `Cabin Quietness`) is displayed separately so EV idle quietness never inflates moving ride scores.
  - `Ride Isolation`: $100\,e^{-1.8\,\text{RMS}_{2\text{–}19.2}}$
  - `Cornering`: $\operatorname{clamp}(100 - (C_{\text{corner}} - 0.8)\times 38)$
  - `Body Composure`: $0.75\,S_{W_f} + 0.25\,\operatorname{clamp}(100\,e^{-2.6\,\text{RMS}_{1\text{–}2}})$
  - `Idle Serenity`: $\operatorname{clamp}(100\,e^{-8.0\,\text{RMS}_{\text{stopped, 10–20}}})$
  - `Cabin Quietness`: Intentionally locked until calibrated against a reference SPL meter.

## 8. Paired Same-Road Spatial Matching Protocol

For gold-standard cross-car and before/after suspension comparisons (eliminating road-surface confounders):
1. Project clean GPS fixes (`horizontalAccuracy ≤ 100 m`, $v \ge 15\text{ km/h}$) into Singapore SVY21 (`EPSG:3414`) meters in memory (raw coordinates never written to Git or docs).
2. Bin into `50 m × 50 m` spatial cells partitioned by `45°` heading sectors, retaining only paired cells with speed difference $|\Delta v| \le 10\text{ km/h}$.
3. Apply zero-phase 4th-order IIR bandpass filters (`0.1–0.5`, `0.5–1.0`, `1.0–2.0`, `2.0–20 Hz`) to the continuous gravity-aligned vertical stream *prior* to cell slicing (avoiding short-window FFT bias on ~4 s cells), then evaluate cell-by-cell median percentage delta, win fraction, and exact two-sided binomial sign-test $p$-value.

## 9. Known Threats to Validity (Peer-Review Checklist)

- **Phone-derived proxy ≠ ISO 2631-1 compliance:** ISO 2631-1 specifies triaxial seat-pad and floor accelerometers on an occupied seat. Console-mounted phone IMUs are affected by local console panel stiffness above `~10 Hz`.
- **Sample-size bounds:** Single-drive (`n = 1`) external benchmarks (Sealion 7, Mercedes W177 A200, Family load) cannot separate vehicle traits from route/ambient/tyre-pressure variance unless paired on the same road. Pool $N \ge 3\text{–}5$ rigid drives across urban and expressway regimes before locking vehicle baselines.
- **Subjective nausea validation gap:** Kinematic proxies ($Q$, $W_f$, roll compliance) require paired passenger feedback (`Queasy`/`Dizzy`/`Uncomfy` live taps + post-ride ratings) to establish empirical dose-response curves per individual.
