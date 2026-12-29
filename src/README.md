# Quease-o-meter Analysis CLI

Zero-dependency Python CLI for querying Sensor Logger ZIP exports locally without loading raw CSVs into an AI context window. Raw coordinates (`lat`/`lon`) and `device id` are never printed.

## Run

From the repo root (`PYTHONPATH=src` or via PowerShell `$env:PYTHONPATH="src"`):

```powershell
# 1. Overview (stream coverage, gaps, regimes, IMU, noise slope, MP4 audio probe)
$env:PYTHONPATH="src"; python -m queaseometer summary dumps/2026-12-18_08-05-10.zip

# 2. Driving regimes (stopped, creep, urban, arterial, highway, gps_gap)
$env:PYTHONPATH="src"; python -m queaseometer regimes dumps/2026-12-18_08-05-10.zip

# 3. Interesting events (jam-brakes, hard accels, vertical bumps, jerk, 0.1–0.5 Hz sway)
$env:PYTHONPATH="src"; python -m queaseometer events dumps/2026-12-18_08-05-10.zip --top 8

# 4. Speed-normalized cabin noise baseline from CSV (dBFS only, gaps strictly masked)
$env:PYTHONPATH="src"; python -m queaseometer noise-baseline dumps/2026-12-18_08-05-10.zip

# 5. MP4 audio-band analysis: IEC 61672 dBFS(A) + speech-masked steady cabin noise
$env:PYTHONPATH="src"; python -m queaseometer audio-bands dumps/2026-12-18_08-05-10.zip --out reports/audio_dec18.json

# 6. Live nausea-o-meter replay (streaming IIR + dual-EMA proxy, calibratable)
$env:PYTHONPATH="src"; python -m queaseometer replay dumps/2026-12-18_08-05-10.zip --out reports/replay_dec18.json

# 7. Offline Welch FFT vertical vibration band-RMS (1–45 Hz)
$env:PYTHONPATH="src"; python -m queaseometer vib-bands dumps/2026-12-18_08-05-10.zip --out reports/vib_dec18.json

# 8. Automatic GPS-lagged yaw alignment + longitudinal/lateral split + Driver Style Profile
$env:PYTHONPATH="src"; python -m queaseometer driver-profile dumps/2026-12-19_10-22-36.zip --out reports/driver_dec19.json

# 9. Sync LTA DataMall context layers into reports/cache/ (reads LTA_DATAMALL_API_KEY from .env)
$env:PYTHONPATH="src"; python -m queaseometer datamall-sync --geo RoadHump,SpeedRegulatingStrip,RoadSectionLine,TrafficLight

# 10. Privacy-safe match against cached LTA DataMall layers (no raw trip coords output)
$env:PYTHONPATH="src"; python -m queaseometer datamall-match dumps/2026-12-19_10-22-36.zip

# 11. Tag vertical bumps & stops against LTA RoadHump / SpeedRegulatingStrip / TrafficLight (SVY21)
$env:PYTHONPATH="src"; python -m queaseometer infra-match dumps/2026-12-19_10-22-36.zip --out reports/infra_dec19.json

# 12. Auto-discover recurring shared road corridors & N-unlock progression across dumps
$env:PYTHONPATH="src"; python -m queaseometer segments dumps/2026-11-19_02-50-18.zip dumps/2026-12-18_08-05-10.zip dumps/2026-12-19_10-22-36.zip --out reports/segments_all.json

# 13. Side-by-side comparison across two drives
$env:PYTHONPATH="src"; python -m queaseometer compare dumps/2026-11-19_02-50-18.zip dumps/2026-12-18_08-05-10.zip

# Run unit tests
$env:PYTHONPATH="src"; python -m unittest discover -s tests -v
```

Add `--json` for structured output, or `--out reports/<name>.json` to save derived reports (gitignored under `reports/`).

## Notes

- `Microphone.csv` `dBFS` is uncalibrated relative digital level, never `dBA`.
- Vertical vs. horizontal decomposition uses `Gravity.csv` (mount-agnostic for vertical vs. horizontal; longitudinal vs. lateral separation still requires mount confirmation).
- `ffprobe` (optional, from FFmpeg) probes `Microphone.mp4` container duration/codec without extracting raw audio.
