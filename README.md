# PHINIX test viewer

A 3D P&ID-style view of the PHINIX R290 twin-circuit air-source heat pump on the Ahuora lab
test rig, with its heat rejected to Lab Cooler 2. Built with three.js; it runs as a static site on GitHub Pages.

- **Test points**: the left panel lists stable 15-minute windows. Each one plays back at 1–60× with
  scrubbing, or you can switch to **Window mean** to show the 15-minute averages everywhere.
- **Live**: shows the rolling last 15 minutes straight from InfluxDB, refreshed every 10 s. The stability
  table then tells you if the current point would pass as a steady window.
- **Both refrigerant circuits** are drawn. Each has a compressor (vibrates with Hz), a condenser BPHE
  (the two run in parallel on the water side), an EEV, and its half of the air coil
  (a serpentine coloured from evaporating to suction temperature). The fans spin at the logged rpm, and the air particles
  are coloured from ambient to coil temperature.
- **Compressor cards** sit next to each compressor. They show the inverter Hz, input current, supply and DC-link voltage,
  estimated power (√3·V·I·PF, using the Hioki PF) and superheat.
- **Hioki logger** (power/meter1) shows total power, P1–P3, current, voltage, supply frequency and PF.
- **Right panel**: KPIs (Q, P, COP, EWT/LWT, ΔT, flow, pump speed, ambient), a circuit-by-circuit table,
  a stability table (mean ± sd, drift), trend charts (click to seek) and a CSV download of the window.

Keys: `1–6` views, `space` play/pause, `L` labels (auto / all / off), `F` fullscreen.

## Access (share token)

The repo is public, but every data file in `data/` is AES-256-GCM encrypted. The page decrypts the data in the
browser with the key from the share link:

```
https://keeganhahuora.github.io/phinix-visualisation/#k=<share token>
```

The `#k=` part never reaches a server. The page saves it in that browser and then removes it from the address bar.
Without it, the page shows a lock screen. The token lives in `.share_token`, which is git-ignored and kept in
the OneDrive folder only.

**Important:** the encrypted index also carries an InfluxDB read token for Live mode, taken from `~/.influx_token_viz` (falls back to `~/.influx_token`). Anyone with the share link can read the `data` bucket with it. InfluxDB OSS cannot scope a token below a bucket, so use a dedicated token you can revoke without breaking other tools.

Rotate the share link with `--new-token`.

## Adding a test point

1. Add the window to `tests.json` (UTC times; NZDT = UTC+13). This file is git-ignored on purpose, so the titles stay private.
2. Export and encrypt:
   ```
   uv run --with cryptography tools/export_tests.py           # keeps the current share token
   uv run --with cryptography tools/export_tests.py --new-token
   ```
3. Commit `data/` and push. Pages redeploys in about a minute.

The exporter and the live mode run the same three Flux queries, averaged over 10 s windows. Channel scaling lives in
one place, `channels.json`.

## Channel map (`channels.json`)

| Source | Channels |
| --- | --- |
| PLC (`PLC/<tag>`, ×0.1) | SO-TT31 (after Lab Cooler 2), SO-TT32 (EWT), SO-TT33 (LWT), SO-VF31 (L/min), SO-VS31 (pump %), CW-TC22/23, CW-GV21 output |
| PHINIX controller (Modbus dev 0, signed ×0.1) | 2013 set point, 2023/2024 water in/out, 2026 ambient, 2027/2031 coil, 2034/2035 EEV steps (likely), 2043/2044 suction, 2047/2048 discharge, 2059/2063 antifreeze/liquid, 2087/2088 LP (bar g), 2111/2113 evaporating, 2126/2134 compressor Hz (×1) |
| Inverters (dev 3 / 4) | 2106 input current (×0.1 A), 2105 supply V, 2108 DC link V |
| Fan driver (dev 5) | 1017 rpm, 1016 W |
| Hioki (`power/meter1/measurements`) | P_Avg, P1–P3, I1/I2, U1/U2, Freq_Avg, PF_Avg |

Derived values: Q = SO-VF31·ρ·cp·(SO-TT33 − SO-TT32), COP = Q / P(Hioki), superheat = suction − evaporating,
air approach = ambient − evaporating, Carnot COP = (LWT+273.15)/(LWT − ambient).

## Assumptions to check

- PHINIX sensor positions follow the agreed sensor-location diagram (circle = Modbus, square = PLC, diamond = calculated). The loop order (PHINIX → SO-TT33 → Lab Cooler 2 → SO-TT31 → pump / SO-VF31 → SO-TT32 → PHINIX) and the
  sensor positions are set in `js/plant.js`. Each sensor is one `this.sensor(...)` call, so moving one takes one line.
- The PHINIX internals (compressor, BPHE, EEV and coil placement) are schematic, not to scale.
- 2034/2035 as EEV steps and 2059/2063 as the liquid / antifreeze sensors are inferred, not confirmed.
- The stability thresholds (sd ≤ 0.3 K for temperatures; ≤ 1.5–2.5 % for flow, Q, P and COP) are only indicative.

## Run locally

```
uv run python -m http.server 8765
```
Then open `http://localhost:8765/#k=<token>`. A secure context (https or localhost) is needed for WebCrypto.
