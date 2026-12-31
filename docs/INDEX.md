# Quease-o-meter Knowledge Index

Central map of the `quease-o-meter` knowledge base. Plain Markdown, relative links, designed to be easy for both humans and agents to navigate.

## Project Status

- **Stage:** Local-first PWA (`pwa/`) + offline Python replay & analysis suite (`src/queaseometer/`)
- **Primary goal:** A live nausea-o-meter tested by sensor replay and independent passenger reports. Start with the [motion sickness requirements and acceptance tests](research/metrics.md#motion-sickness-requirements).
- **Standardization:** OneMap Strava-style road segments + public LTA DataMall road context

## Core Documents

| Document | Status | Contents |
|---|---|---|
| [decisions.md](decisions.md) | Working | Chronological log of prototype, methodology, and architecture decisions |
| [methodology-and-caveats.md](methodology-and-caveats.md) | Working | Honest limits (`dBFS(A)` vs `dBA`, speech masking, GPS glitches, dropped checks) for users & agents |
| [comfort-branches.md](comfort-branches.md) | Working | Condensed branches of possibilities for car comfort & motion-sickness improvement |
| [research/metrics.md](research/metrics.md) | Working | Frequency bands, streaming IIR vs. FFT split, calibratable windows, ISO 2631 / VDV / MSDV / dBFS caveats |
| [experiments/sensor-logger.md](experiments/sensor-logger.md) | Verified dump audit + plan | Native Sensor Logger (`~100 Hz`) dump inventory, features, OneMap + LTA DataMall plan & tyre-pressure A/B |
| [experiments/pwa-capture.md](experiments/pwa-capture.md) | Verified PWA audit | Local-first PWA (`pwa/`) capture audits, Chrome quantization, cross-car fingerprints & field quirks |

## External Standards & References

- [ISO 2631-1](https://www.iso.org/standard/7612.html)
- [NVH Lab](https://nvhlab.com/how-it-works)
