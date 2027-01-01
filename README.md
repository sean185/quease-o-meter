# Quease-o-meter (`quease-o-meter`)

Local-first ride-comfort, smoothness, and motion-sickness analyzer built in Singapore for **car, bus, and train journeys**.

**Live PWA:** [https://sean185.github.io/quease-o-meter/](https://sean185.github.io/quease-o-meter/) *(all sensor recordings stay 100% on your device in IndexedDB — no backend, no account, no uploads)*.

## Goals

1. **Ride comfort and vehicle comparison.** Understand individual journeys and compare measured vehicle attributes. The [product spec](docs/product.md) covers current decisions, delivery status and open choices.
2. **Motion sickness investigation.** The live meter estimates motion exposure. Optional passenger feedback supports offline investigation of whether it matches real experiences.
3. **Repeatable Road Segments:** Snap journeys onto reusable corridors (with public LTA DataMall road-hump & speed-strip context in Singapore) for standardized before/after setup comparisons (driving style, regen, tyre pressure, tyres, suspension, soundproofing).

## Where to Start

- **Use the PWA:** Open [https://sean185.github.io/quease-o-meter/](https://sean185.github.io/quease-o-meter/) on mobile or desktop (installable to home screen, works offline).
- **Documentation:** [docs/INDEX.md](docs/INDEX.md) — architecture decisions, measurement caveats, comfort improvement branches, and experiment logs.
- **Offline Python CLI:** [src/README.md](src/README.md) — replay studio, Welch FFT vibration bands, speech-masked cabin acoustics, and segment discovery.

## Layout

- `pwa/` — Standalone, zero-dependency local-first Progressive Web App (deployed to GitHub Pages)
- `src/` — Offline Python analysis, replay, and local Studio dashboard (`queaseometer`)
- `docs/` — Architecture decisions, methodology caveats, comfort branches, and experiment notes
- `tests/` — Unit tests (`python -m unittest discover -s tests`)
- `dumps/`, `reports/` — Local recordings & generated reports *(gitignored — never committed)*
