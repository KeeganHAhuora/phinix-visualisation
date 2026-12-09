"""Export each test window in tests.json from InfluxDB, scale to engineering units,
and write AES-GCM encrypted files to data/ for the static site.

Run:  uv run --with cryptography tools/export_tests.py
      uv run --with cryptography tools/export_tests.py --new-token   (rotate the share token)

Needs:
  ~/.influx_token      read token for bucket "data" (used for the export)
  ~/.influx_token_viz  dedicated read token for the site's live mode (embedded, encrypted, in
                       data/index.enc). Revoke it in InfluxDB to cut off live access for all links.
  .share_token      the share token (created on first run, git-ignored). The share link is
                    https://keeganhahuora.github.io/phinix-visualisation/#k=<token>

Encryption: key = PBKDF2-SHA256(token, salt "phinix-viz-v1", 150000 it, 32 bytes);
file = 12-byte IV || AES-256-GCM(ciphertext+tag) of UTF-8 JSON. Must match js/crypto.js.
"""
import base64
import csv
import io
import json
import os
import secrets
import sys
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC

ROOT = Path(__file__).resolve().parent.parent
INFLUX = {"url": "https://heat-pump.ahuoratech.app", "org": "lab", "bucket": "data"}
STEP_S = 10  # aggregation step, seconds
SALT = b"phinix-viz-v1"
ITER = 150_000


def influx_token():
    return (Path.home() / ".influx_token").read_text().strip()


def live_token():
    """Token embedded (encrypted) for live mode: a dedicated, revocable read token if present."""
    p = Path.home() / ".influx_token_viz"
    if p.exists():
        return p.read_text().strip()
    print("WARNING: ~/.influx_token_viz not found; embedding ~/.influx_token for live mode")
    return influx_token()


def share_token(rotate=False):
    p = ROOT / ".share_token"
    if rotate or not p.exists():
        p.write_text(secrets.token_urlsafe(16))
    return p.read_text().strip()


def key_for(tok):
    kdf = PBKDF2HMAC(algorithm=hashes.SHA256(), length=32, salt=SALT, iterations=ITER)
    return kdf.derive(tok.encode())


def encrypt(key, obj):
    iv = os.urandom(12)
    data = json.dumps(obj, separators=(",", ":"), allow_nan=False).encode()
    return iv + AESGCM(key).encrypt(iv, data, None)


def query(flux):
    req = urllib.request.Request(
        f"{INFLUX['url']}/api/v2/query?org={INFLUX['org']}",
        data=flux.encode(),
        headers={
            "Authorization": "Token " + influx_token(),
            "Content-Type": "application/vnd.flux",
            "Accept": "application/csv",
        },
    )
    text = urllib.request.urlopen(req, timeout=300).read().decode()
    rows, header = [], None
    for line in text.splitlines():
        if not line.strip():
            header = None
            continue
        cells = next(csv.reader([line]))
        if header is None or (len(cells) > 2 and cells[1] == "result" and cells[2] == "table"):
            header = cells
            continue
        rows.append(dict(zip(header, cells)))
    return rows


def flux_queries(ch, start, stop):
    """The same three queries js/data.js runs in live mode."""
    b, rng = INFLUX["bucket"], f"start: {start}, stop: {stop}"
    agg = f"aggregateWindow(every: {STEP_S}s, fn: mean, createEmpty: false)"
    plc_topics = " or ".join(f'r.topic == "{c["topic"]}"' for c in ch["plc"].values())
    by_dev = {}
    for c in ch["modbus"].values():
        by_dev.setdefault(c["dev"], []).append(f'r._field == "{c["reg"]}"')
    mb = " or ".join(
        f'(r.topic == "modbus/device/{d}/registers" and ({" or ".join(f)}))' for d, f in by_dev.items()
    )
    meter = ch["meter"]
    mfields = " or ".join(f'r._field == "{c["field"]}"' for k, c in meter.items() if not k.startswith("_"))
    return [
        f"""from(bucket: "{b}") |> range({rng})
  |> filter(fn: (r) => r._measurement == "mqtt_consumer" and r._field == "value" and ({plc_topics}))
  |> toFloat() |> {agg} |> keep(columns: ["_time", "_value", "topic"])""",
        f"""from(bucket: "{b}") |> range({rng})
  |> filter(fn: (r) => r._measurement == "mqtt_consumer" and ({mb}))
  |> toFloat()
  |> map(fn: (r) => ({{ r with _value: if r._value >= 32768.0 then r._value - 65536.0 else r._value }}))
  |> filter(fn: (r) => r._value != 32767.0 and r._value != -32768.0 and r._value != -32767.0)
  |> {agg} |> keep(columns: ["_time", "_value", "topic", "_field"])""",
        f"""from(bucket: "{b}") |> range({rng})
  |> filter(fn: (r) => r._measurement == "mqtt_consumer" and r.topic == "{meter['_topic']}" and ({mfields}))
  |> toFloat() |> {agg} |> keep(columns: ["_time", "_value", "topic", "_field"])""",
    ]


def parse_t(s):
    s = s.replace("Z", "+00:00")
    if "." in s:
        head, frac = s.split(".", 1)
        tz = frac[frac.find("+"):] if "+" in frac else ""
        s = head + tz
    return datetime.fromisoformat(s)


def export(test, ch):
    t0 = parse_t(test["start"])
    t1 = parse_t(test["end"])
    n = int((t1 - t0).total_seconds() // STEP_S)
    lookup = {}
    for k, c in ch["plc"].items():
        lookup[("plc", c["topic"])] = (k, c["scale"])
    for k, c in ch["modbus"].items():
        lookup[("mb", f'modbus/device/{c["dev"]}/registers', str(c["reg"]))] = (k, c["scale"])
    for k, c in ch["meter"].items():
        if not k.startswith("_"):
            lookup[("m", c["field"])] = (k, c["scale"])
    series = {}
    for q in flux_queries(ch, test["start"], test["end"]):
        for r in query(q):
            if "_value" not in r or not r.get("_time"):
                continue
            top = r.get("topic", "")
            if top.startswith("PLC/"):
                key = ("plc", top)
            elif top.startswith("modbus/"):
                key = ("mb", top, r["_field"])
            else:
                key = ("m", r["_field"])
            if key not in lookup:
                continue
            name, scale = lookup[key]
            # aggregateWindow stamps the window END; shift to the window start
            i = int(((parse_t(r["_time"]) - t0).total_seconds() - STEP_S) // STEP_S)
            if 0 <= i < n:
                series.setdefault(name, [None] * n)[i] = round(float(r["_value"]) * scale, 4)
    # fill single gaps (different logger rates) by carrying the last value forward
    for arr in series.values():
        for i in range(1, n):
            if arr[i] is None:
                arr[i] = arr[i - 1]
        for i in range(n - 2, -1, -1):
            if arr[i] is None:
                arr[i] = arr[i + 1]
    missing = sorted(set(k for g in ("plc", "modbus") for k in ch[g]) - set(series))
    if missing:
        print("  missing:", ", ".join(missing))
    return {"t0": int(t0.timestamp() * 1000), "step": STEP_S, "n": n, "ch": series}


def summarise(c):
    """Window means for the test list (water props as in js/data.js)."""
    def m(k):
        v = [x for x in c.get(k, []) if x is not None]
        return sum(v) / len(v) if v else float("nan")
    ewt, lwt, vf, p = m("SO_TT32"), m("SO_TT33"), m("SO_VF31"), m("HK_P")
    tm = (ewt + lwt) / 2
    rho = 1000 - 0.0178 * abs(tm - 4) ** 1.7
    cp = 4.18 + 1.05e-5 * (tm - 35) ** 2
    q = vf / 60000 * rho * cp * (lwt - ewt)
    r = lambda x, d=2: round(x, d)
    return {"Q": r(q, 1), "P": r(p), "COP": r(q / p), "EWT": r(ewt, 1), "LWT": r(lwt, 1),
            "flow": r(vf, 1), "amb": r(m("PX_AMB"), 1), "hz1": r(m("C1_HZ"), 0), "hz2": r(m("C2_HZ"), 0),
            # demand and ceiling may be absent; None (not NaN) keeps the JSON valid
            "dem": opt(m("PX_DEM")), "ceil": opt(m("PX_CEIL"))}


def opt(x):
    return None if x != x else round(x, 1)


def main():
    rotate = "--new-token" in sys.argv
    ch = json.loads((ROOT / "channels.json").read_text(encoding="utf-8"))
    tj = json.loads((ROOT / "tests.json").read_text(encoding="utf-8"))
    tests, points = tj["tests"], tj.get("points", {})
    tok = share_token(rotate)
    key = key_for(tok)
    out = ROOT / "data"
    out.mkdir(exist_ok=True)
    for old in out.glob("*.enc"):
        old.unlink()
    index = []
    for t in tests:
        print("export", t["id"])
        d = export(t, ch)
        d["meta"] = t
        fname = secrets.token_hex(8) + ".enc"  # opaque name: the file list reveals nothing
        (out / fname).write_bytes(encrypt(key, d))
        index.append({**t, "file": fname, "summary": summarise(d["ch"])})
    idx = {
        "generated": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "influx": {**INFLUX, "token": live_token()},
        "points": points,  # Test Log definitions, keyed by test number
        "tests": index,
    }
    (out / "index.enc").write_bytes(encrypt(key, idx))
    print(f"\n{len(index)} tests written to data/")
    print("Share link: https://keeganhahuora.github.io/phinix-visualisation/#k=" + tok)
    print("Local:      http://localhost:8765/#k=" + tok)


if __name__ == "__main__":
    main()
