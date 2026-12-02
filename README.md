# PHINIX test viewer

A 3D P&ID-style view of the PHINIX R290 twin-circuit air-source heat pump on the Ahuora lab
test rig, with its heat rejected to Lab Cooler 2. Built with three.js; it runs as a static site on GitHub Pages.

- **Test points**: the left panel lists stable 15-minute windows. Each one plays back at 1–60× with
  scrubbing, or you can switch to **Window mean** to show the 15-minute averages everywhere.
- **Live**: shows the rolling last 15 minutes straight from InfluxDB, refreshed every 10 s. The stability
  table then tells you if the current point would pass as a steady window.
- **Both refrigerant circuits** are drawn. Each has a compressor (vibrates with Hz), a condenser BPHE
  (the two run in parallel on the water side), an EEV, and its half of the air coil
  (a serpentine coloured from evaporating to suction temperature). The fan spins at the logged rpm, and the air particles
  are coloured from ambient to coil temperature.
- **Compressor cards** sit next to each compressor. They show the inverter Hz, input current, supply and DC-link voltage,
  estimated power (√3·V·I·PF, using the Hioki PF) and superheat.
- **Hioki logger** (power/meter1) shows total power, P1–P3, current, voltage, supply frequency and PF.
- **Right panel**: KPIs (Q, P, COP, EWT/LWT, ΔT, flow, pump speed, ambient), a circuit-by-circuit table,
  a stability table (mean ± sd, drift), trend charts (click to seek) and a CSV download of the window.

- **Labels ▾** (top right) lets you tick which tags and cards appear in the overview, grouped by system, with
  Key tags / Tick all / Clear shortcuts. Close-up views always show every tag of that system. The choice is saved per browser.

Keys: `1–6` views, `space` play/pause, `L` cycles labels Selected / All / Off, `F` fullscreen.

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

**Run the exporter on `develop` only, then merge to `main`.** Each export writes new random `data/*.enc` names and a new
`data/index.enc`. If you export on both branches, the merge conflicts or leaves orphan files.

1. On `develop`: add the window to `tests.json` (UTC times; NZDT = UTC+13). This file is git-ignored on purpose, so the titles stay private.
2. Export and encrypt:
   ```
   uv run --with cryptography tools/export_tests.py           # keeps the current share token
   uv run --with cryptography tools/export_tests.py --new-token
   ```
3. Check it locally, then commit `data/` on `develop`. It reaches the public site at the next release (see below).

The exporter and the live mode run the same three Flux queries, averaged over 10 s windows. Channel scaling lives in
one place, `channels.json`.

## Release workflow

| Branch | Role | Who sees it |
|---|---|---|
| `main` | What GitHub Pages serves, from the repo root. Releases only. | Temperzone and anyone with the link |
| `develop` | Day-to-day work. | Only you, locally |

1. Work on `develop`: `git switch develop`, edit, commit, `git push` (pushes to `develop` are fine at any time).
2. Test locally: `uv run python -m http.server 8765`, then open `http://localhost:8765/#k=<token>`.
3. Bump `RELEASE` (and `VERSION` if you want) in `js/version.js`, commit. This sets the "Draft · last updated" stamp in the header.
4. Merge into `main` and push it:
   ```
   git switch main
   git pull
   git merge --ff-only develop      # or: git merge --no-ff develop   (adds a merge commit that marks the release)
   git push
   git switch develop
   ```
5. Pages redeploys in about 1 minute. Viewers reload the page (a hard reload, Ctrl+F5, if the browser cached the old files).

**Roll back** a bad release: on `main`, `git revert <commit>` (for a merge commit: `git revert -m 1 <merge>`), then `git push`.
Revert makes a new commit, so no history is lost and nothing needs a force push. Then merge `main` back into `develop` (or
revert on `develop` too), so the next release does not bring the bad change back.

## Where each number comes from

Every value carries a source chip, and every 3D tag a marker shape:

| Chip | Marker | Meaning | Examples |
|---|---|---|---|
| **S** green | ● sphere (PHINIX Modbus) / ■ cube (PLC) | A sensor or a value we record from the PHINIX | water temps and flow, exhaust, suction, LP, coil, antifreeze, ambient, fin TC, compressor Hz, EEV steps, inverter A/V, Hioki |
| **C** amber | ◆ diamond, "Calculated" tag | Calculated, not measured | PHINIX evap temperature d0_2111/2113 (saturation at LP); in the viewer: Q, COP, ΔT, superheat, power estimate, CoolProp Tsat, R290 flow, Δh |
| **O** grey | ▬ flat disc, "Control" tag | A command we send, not a measurement | pump speed %, CW-GV21 %, set point |

Water out (reg 2024) is a sensor: the PHINIX runs on outlet control, so it is the controlled value. Its tag and the panel
show the set point (reg 2013, **O**) beside it, with the deviation. SO-TT31 is also a sensor: the PLC modulates CW-GV21
to hold it (about 30 °C). That set point is not logged, so its tag and the panel show the valve output instead.

The class is set in one place: the `src` field in `channels.json` (no field = sensor, `calc`, `ctrl`). Values calculated in the viewer
(`DERIVED_META` in `js/data.js`) are always C.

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

## R290 mass flow (CoolProp)

`r290.json` holds R290 property tables generated with CoolProp (`uv run --python 3.12 --with CoolProp tools/make_r290_table.py`).
`js/r290.js` interpolates them, to within 0.15 kJ/kg of CoolProp. Per circuit:

- h_dis = h(exhaust T, P_cond), h_liq = h_sat,liq(antifreeze T), h_suc = h(suction T, LP + 1.013 bar).
- P_cond = Psat(T_cond), with **T_cond = PHINIX water out + 2 K**. It is an estimate, because there is no high-pressure transducer.
  The condenser Δh changes only about 0.3 %/K with this guess, so the flow is insensitive to it.
- The water-side Q is split between the circuits in proportion to the inverter power (√3·V·I·PF). This is needed because the two
  plate HXs share one pair of water sensors.
- **ṁ = Q_circuit ÷ (h_dis − h_liq)** (condenser energy balance).
- Check: ṁ·(h_dis − h_suc) ÷ P_el gives the share of input power that reaches the refrigerant. It is about 85–89 % at 110 Hz;
  the rest is inverter, motor and shell loss.
- Also shown: Tsat at LP from CoolProp, as a check on the PHINIX's own evaporating value.

Superheat = suction temperature (d0_2043/2044, compressor inlet) − evaporating temperature (d0_2111/2113, which the PHINIX
calculates from LP). The PHINIX superheat registers 2112/2114 read 0, so they are not used.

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
