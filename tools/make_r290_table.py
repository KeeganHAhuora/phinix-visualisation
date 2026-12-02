"""Build r290.json: R290 property tables from CoolProp, interpolated in the browser by js/r290.js.

Run:  uv run --python 3.12 --with CoolProp tools/make_r290_table.py

Tables (CoolProp default reference state for R290, IIR: h = 200 kJ/kg for saturated liquid at 0 °C):
  tsat[i]       saturation temperature (°C) at p = p0 + i*dp (bar abs)
  hv[i][j]      vapour enthalpy (kJ/kg) at that pressure and superheat j*dsh K (j = 0 is saturated vapour)
  hl[k]         saturated-liquid enthalpy (kJ/kg) at t = t0 + k*dt (°C); pressure barely affects liquid h
Superheat is used as the second axis so interpolation never straddles the phase boundary.
"""
import json
from pathlib import Path

import CoolProp.CoolProp as CP

F = "R290"
P0, DP, NP = 1.0, 0.25, 117          # 1.0 .. 30.0 bar abs
SH0, DSH, NSH = 0.0, 1.0, 121        # 0 .. 120 K superheat
T0, DT, NT = -40.0, 0.5, 261         # -40 .. 90 °C

tsat, hv = [], []
for i in range(NP):
    p = (P0 + i * DP) * 1e5
    ts = CP.PropsSI("T", "P", p, "Q", 1, F)
    tsat.append(round(ts - 273.15, 4))
    row = [CP.PropsSI("H", "P", p, "Q", 1, F) / 1e3]
    for j in range(1, NSH):
        row.append(CP.PropsSI("H", "P", p, "T", ts + j * DSH, F) / 1e3)
    hv.append([round(h, 3) for h in row])

tcrit = CP.PropsSI("Tcrit", F) - 273.15
hl = [round(CP.PropsSI("H", "T", T0 + k * DT + 273.15, "Q", 0, F) / 1e3, 3) for k in range(NT)]

out = {
    "fluid": F, "source": f"CoolProp {CP.get_global_param_string('version')}", "ref": "IIR (h = 200 kJ/kg sat. liquid at 0 °C)",
    "tcrit": round(tcrit, 2),
    "p0": P0, "dp": DP, "tsat": tsat, "sh0": SH0, "dsh": DSH, "hv": hv, "t0": T0, "dt": DT, "hl": hl,
}
path = Path(__file__).resolve().parent.parent / "r290.json"
path.write_text(json.dumps(out, separators=(",", ":")))
print(f"wrote {path.name}: {path.stat().st_size // 1024} kB, {out['source']}")
