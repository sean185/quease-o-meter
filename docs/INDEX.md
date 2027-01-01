# Quease-o-meter Knowledge Index

Central map of the `quease-o-meter` knowledge base. Plain Markdown, relative links, designed to be easy for both humans and agents to navigate.

## Project Status

- **Stage:** Local-first PWA (`pwa/`) + offline Python replay & analysis suite (`src/queaseometer/`)
- **Product direction:** Ride comfort and vehicle comparison, with optional [motion sickness investigation](research/metrics.md#motion-sickness-requirements). Start with the [current product spec](product.md). Follow its decision links for the rationale.
- **Standardization:** OneMap Strava-style road segments + public LTA DataMall road context

## Core Documents

| Document | Status | Contents |
|---|---|---|
| [v100 implementation](implementation/roadmap.md) | Local beta review | Screen decisions, [delegation register](implementation/work-packages.md) and [acceptance cases](implementation/acceptance-tests.md) |
| [product.md](product.md) | Current | Accepted direction, vehicle card design, shipped scope and open choices |
| [decisions.md](decisions.md) | History | Decision rationale and supersession links. Earlier entries may describe retired behaviour. |
| [methodology-and-caveats.md](methodology-and-caveats.md) | Working | Honest limits (`dBFS(A)` vs `dBA`, speech masking, GPS glitches, dropped checks) for users & agents |
| [comfort-branches.md](comfort-branches.md) | Working | Condensed branches of possibilities for car comfort & motion-sickness improvement |
| [research/metrics.md](research/metrics.md) | Working | Frequency bands, streaming IIR vs. FFT split, calibratable windows, ISO 2631 / VDV / MSDV / dBFS caveats |
| [experiments/sensor-logger.md](experiments/sensor-logger.md) | Verified dump audit + plan | Native Sensor Logger (`~100 Hz`) dump inventory, features, OneMap + LTA DataMall plan & tyre-pressure A/B |
| [experiments/pwa-capture.md](experiments/pwa-capture.md) | Verified PWA audit | Local-first PWA (`pwa/`) capture audits, Chrome quantization, cross-car fingerprints & field quirks |

## External Standards & References

- [ISO 2631-1](https://www.iso.org/standard/7612.html)
- [NVH Lab](https://nvhlab.com/how-it-works)
