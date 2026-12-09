// Channel metadata, test windows (decrypted exports) and live InfluxDB windows.
// A "window" is { t0 (ms), step (s), n, ch: { KEY: [values...] }, meta } in engineering units.

import { tsat, psat, hVap, hLiq } from './r290.js';

export const STEP = 10;           // s, same as the exporter
// Condensing temperature is not measured (no high-pressure transducer). It is estimated as
// PHINIX water out + COND_APPROACH. The condenser Δh changes only ~0.3 %/K with this guess.
export const COND_APPROACH = 2;   // K
export const WINDOW_MIN = 15;     // live window length

let CH = null;                    // channels.json, flattened: KEY -> meta
export async function loadChannels() {
  const j = await (await fetch('channels.json', { cache: 'no-cache' })).json();
  CH = {};
  for (const g of ['plc', 'modbus', 'meter']) {
    for (const [k, v] of Object.entries(j[g])) if (!k.startsWith('_')) CH[k] = { ...v, group: g };
  }
  CH._meterTopic = j.meter._topic;
  return CH;
}
export const chMeta = (k) => (CH && CH[k]) || DERIVED_META[k] || { unit: '', dp: 1, label: k, desc: k };

// ------------------------------------------------------------------ where each value comes from
// meas = a sensor or recorded value (PHINIX Modbus, PLC, inverter, Hioki; includes compressor Hz and EEV steps);
// calc = calculated, not measured (in this viewer, or by the PHINIX for its evap temperature);
// ctrl = a command we send (pump speed, CW valve, set point), not a measurement.
export const SRC = {
  meas: { short: 'S', name: 'Sensor', desc: 'Measured by a physical sensor' },
  calc: { short: 'C', name: 'Calculated', desc: 'Calculated from other values: not measured by a sensor' },
  ctrl: { short: 'O', name: 'Control', desc: 'A command we send (pump speed, valve, set point): not a measurement' },
};
export function srcOf(k) {
  if (CH && CH[k]) return CH[k].src || 'meas';
  return DERIVED_META[k] ? 'calc' : 'meas';
}
/** Small coloured letter chip that says where a value comes from. */
export function srcChip(k) {
  const s = srcOf(k), d = SRC[s];
  return `<em class="src s-${s}" title="${d.name}: ${d.desc}">${d.short}</em>`;
}

// ------------------------------------------------------------------ water properties
const rho = (t) => 1000 - 0.0178 * Math.pow(Math.abs(t - 4), 1.7);   // kg/m3
const cp = (t) => 4.18 + 1.05e-5 * (t - 35) ** 2;                    // kJ/kgK
export function duty(lpm, tIn, tOut) {
  const tm = (tIn + tOut) / 2;
  return (lpm / 60000) * rho(tm) * cp(tm) * (tOut - tIn);
}

// ------------------------------------------------------------------ derived values
export const DERIVED_META = {
  Q:      { unit: 'kW', dp: 1, label: 'Heating capacity', desc: 'Water side: SO-VF31 × ρ·cp × (SO-TT33 − SO-TT32)' },
  Q_PX:   { unit: 'kW', dp: 1, label: 'Capacity (PHINIX sensors)', desc: 'SO-VF31 × ρ·cp × (PHINIX water out − in)' },
  COP:    { unit: '', dp: 2, label: 'COP', desc: 'Q / Hioki total power' },
  SPLIT:  { unit: 'K', dp: 2, label: 'Water ΔT', desc: 'SO-TT33 − SO-TT32' },
  C1_SH:  { unit: 'K', dp: 1, label: 'Superheat 1', desc: 'Suction 1 − evaporating 1' },
  C2_SH:  { unit: 'K', dp: 1, label: 'Superheat 2', desc: 'Suction 2 − evaporating 2' },
  C1_APP: { unit: 'K', dp: 1, label: 'Air approach 1', desc: 'Ambient − evaporating 1' },
  C2_APP: { unit: 'K', dp: 1, label: 'Air approach 2', desc: 'Ambient − evaporating 2' },
  C1_PEST:{ unit: 'kW', dp: 2, label: 'Comp 1 power (est.)', desc: '√3 · V · I · PF(Hioki), inverter 1' },
  C2_PEST:{ unit: 'kW', dp: 2, label: 'Comp 2 power (est.)', desc: '√3 · V · I · PF(Hioki), inverter 2' },
  CARNOT: { unit: '', dp: 2, label: 'Carnot COP', desc: '(LWT+273.15) / (LWT − ambient)' },
  ETA:    { unit: '%', dp: 1, label: 'Carnot efficiency', desc: 'COP / Carnot COP' },
  LC2_CW: { unit: 'K', dp: 1, label: 'CW ΔT', desc: 'CW-TC23 − CW-TC22' },
  Q_LC2:  { unit: 'kW', dp: 1, label: 'Lab Cooler 2 duty', desc: 'Hot side: SO-VF31 × ρ·cp × (SO-TT33 − SO-TT31)' },
  CW_VF:  { unit: 'L/min', dp: 1, label: 'CW flow', desc: 'Not metered: Lab Cooler 2 duty ÷ (ρ·cp × (CW-TC23 − CW-TC22)). Valid at steady state only (buffer tank and pipes store heat); blank when CW ΔT < 0.5 K or duty < 1 kW' },
  TCOND:  { unit: '°C', dp: 1, label: 'Condensing (est.)', desc: `PHINIX water out + ${COND_APPROACH} K (not measured)` },
  MREF:   { unit: 'kg/h', dp: 0, label: 'R290 flow total', desc: 'Sum of both circuits (condenser energy balance)' },
};
for (const n of [1, 2]) {
  Object.assign(DERIVED_META, {
    [`C${n}_TSAT`]:   { unit: '°C', dp: 1, label: `Tsat at LP ${n}`, desc: `R290 saturation at LP ${n} (CoolProp), check on the PHINIX evap value` },
    [`C${n}_QSPLIT`]: { unit: 'kW', dp: 1, label: `Heat to water ${n}`, desc: `Q × compressor ${n} share of (√3·V·I·PF) power; the two plate HXs share one water ΔT` },
    [`C${n}_DHC`]:    { unit: 'kJ/kg', dp: 1, label: `Δh condenser ${n}`, desc: `h(exhaust ${n}, P_cond) − h_liquid(antifreeze ${n})` },
    [`C${n}_MREF`]:   { unit: 'kg/h', dp: 0, label: `R290 flow ${n}`, desc: `Heat to water ${n} ÷ Δh condenser ${n}` },
    [`C${n}_DHW`]:    { unit: 'kJ/kg', dp: 1, label: `Δh compressor ${n}`, desc: `h(exhaust ${n}, P_cond) − h(suction ${n}, LP ${n})` },
    [`C${n}_ETAW`]:   { unit: '%', dp: 0, label: `Compressor check ${n}`, desc: `m × Δh compressor ÷ electrical power ${n}: the share of input power that reaches the refrigerant (rest = inverter, motor and shell losses)` },
  });
}

function derive(v) {
  const d = {};
  d.Q = duty(v.SO_VF31, v.SO_TT32, v.SO_TT33);
  d.Q_PX = duty(v.SO_VF31, v.PX_WIN, v.PX_WOUT);
  d.COP = v.HK_P > 0.3 ? d.Q / v.HK_P : NaN;
  d.SPLIT = v.SO_TT33 - v.SO_TT32;
  for (const c of ['C1', 'C2']) {
    d[`${c}_SH`] = v[`${c}_SUC`] - v[`${c}_TEV`];
    d[`${c}_APP`] = v.PX_AMB - v[`${c}_TEV`];
    d[`${c}_PEST`] = Math.sqrt(3) * v[`${c}_V`] * v[`${c}_A`] * (Number.isFinite(v.HK_PF) ? v.HK_PF : 0.93) / 1000;
  }
  // --- R290 mass flow per circuit (CoolProp tables)
  d.TCOND = v.PX_WOUT + COND_APPROACH;
  const pc = psat(d.TCOND);
  const p1 = d.C1_PEST, p2 = d.C2_PEST;
  let share1 = p1 / (p1 + p2);
  if (!Number.isFinite(share1)) share1 = v.C1_HZ / (v.C1_HZ + v.C2_HZ);
  d.MREF = 0;
  for (const [c, sh] of [['C1', share1], ['C2', 1 - share1]]) {
    const pl = v[`${c}_LP`] + 1.01325;
    d[`${c}_TSAT`] = tsat(pl);
    const hd = hVap(pc, v[`${c}_DIS`]), hl = hLiq(v[`${c}_AF`]), hs = hVap(pl, v[`${c}_SUC`]);
    d[`${c}_QSPLIT`] = d.Q * sh;
    d[`${c}_DHC`] = hd - hl;
    const m = d.Q > 0.5 && d[`${c}_DHC`] > 50 ? d[`${c}_QSPLIT`] / d[`${c}_DHC`] : NaN; // kg/s
    d[`${c}_MREF`] = m * 3600;
    d[`${c}_DHW`] = hd - hs;
    d[`${c}_ETAW`] = 100 * m * d[`${c}_DHW`] / d[`${c}_PEST`];
    d.MREF += d[`${c}_MREF`];
  }
  d.CARNOT = (v.SO_TT33 + 273.15) / (v.SO_TT33 - v.PX_AMB);
  d.ETA = 100 * d.COP / d.CARNOT;
  d.LC2_CW = v.CW_TC23 - v.CW_TC22;
  // CW flow from the Lab Cooler 2 energy balance: the hot-side duty must leave in the cooling water
  d.Q_LC2 = duty(v.SO_VF31, v.SO_TT31, v.SO_TT33);
  const tw = (v.CW_TC22 + v.CW_TC23) / 2;
  d.CW_VF = d.Q_LC2 > 1 && d.LC2_CW > 0.5 ? (d.Q_LC2 / (rho(tw) * cp(tw) * d.LC2_CW)) * 60000 : NaN;
  return d;
}

/** Wraps a window; adds derived channels so every key can be read the same way. */
export class Win {
  constructor(raw) {
    Object.assign(this, raw);
    const keys = Object.keys(raw.ch);
    for (const k of Object.keys(DERIVED_META)) this.ch[k] = new Array(this.n);
    for (let i = 0; i < this.n; i++) {
      const v = {};
      for (const k of keys) { const x = raw.ch[k][i]; v[k] = x == null ? NaN : x; }
      const d = derive(v);
      for (const k in d) this.ch[k][i] = Number.isFinite(d[k]) ? d[k] : null;
    }
    this._stats = {};
  }
  time(i) { return this.t0 + i * this.step * 1000; }
  /** value at fractional index (linear interpolation) */
  at(k, f) {
    const a = this.ch[k];
    if (!a || !this.n) return NaN;
    f = Math.min(this.n - 1, Math.max(0, f));
    const i = Math.floor(f), j = Math.min(this.n - 1, i + 1), w = f - i;
    const x = a[i], y = a[j];
    if (x == null) return y == null ? NaN : y;
    if (y == null) return x;
    return x + (y - x) * w;
  }
  stats(k) {
    if (this._stats[k]) return this._stats[k];
    const a = (this.ch[k] || []).map((x, i) => [i, x]).filter(([, x]) => x != null && Number.isFinite(x));
    if (!a.length) return (this._stats[k] = { mean: NaN, sd: NaN, min: NaN, max: NaN, drift: NaN, maxDev: NaN });
    const n = a.length, mean = a.reduce((s, [, x]) => s + x, 0) / n;
    const sd = Math.sqrt(a.reduce((s, [, x]) => s + (x - mean) ** 2, 0) / Math.max(1, n - 1));
    // drift = least-squares slope × window length
    const mi = a.reduce((s, [i]) => s + i, 0) / n;
    let sxy = 0, sxx = 0;
    for (const [i, x] of a) { sxy += (i - mi) * (x - mean); sxx += (i - mi) ** 2; }
    const drift = sxx ? (sxy / sxx) * (this.n - 1) : 0;
    let min = Infinity, max = -Infinity;
    for (const [, x] of a) { if (x < min) min = x; if (x > max) max = x; }
    return (this._stats[k] = { mean, sd, min, max, drift, maxDev: Math.max(max - mean, mean - min) });
  }
}

// ------------------------------------------------------------------ InfluxDB (live)
function splitCSV(line) {
  const out = []; let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) { if (ch === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
    else if (ch === '"') q = true;
    else if (ch === ',') { out.push(cur); cur = ''; }
    else cur += ch;
  }
  out.push(cur);
  return out;
}
function parseCSV(text) {
  const rows = []; let header = null;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) { header = null; continue; }
    const cells = splitCSV(line);
    if (!header || (cells[1] === 'result' && cells[2] === 'table')) { header = cells; continue; }
    const o = {}; header.forEach((h, i) => { o[h] = cells[i]; }); rows.push(o);
  }
  return rows;
}
const parseTime = (s) => Date.parse(s.replace(/(\.\d{3})\d+/, '$1'));

/** The same three queries as tools/export_tests.py. */
function fluxQueries(bucket, start, stop) {
  const rng = `start: ${start}, stop: ${stop}`;
  const agg = `aggregateWindow(every: ${STEP}s, fn: mean, createEmpty: false)`;
  const plc = Object.values(CH).filter((c) => c.group === 'plc').map((c) => `r.topic == "${c.topic}"`).join(' or ');
  const byDev = {};
  for (const c of Object.values(CH)) if (c.group === 'modbus') (byDev[c.dev] ||= []).push(`r._field == "${c.reg}"`);
  const mb = Object.entries(byDev).map(([d, f]) => `(r.topic == "modbus/device/${d}/registers" and (${f.join(' or ')}))`).join(' or ');
  const mf = Object.values(CH).filter((c) => c.group === 'meter').map((c) => `r._field == "${c.field}"`).join(' or ');
  return [
    `from(bucket: "${bucket}") |> range(${rng})
  |> filter(fn: (r) => r._measurement == "mqtt_consumer" and r._field == "value" and (${plc}))
  |> toFloat() |> ${agg} |> keep(columns: ["_time", "_value", "topic"])`,
    `from(bucket: "${bucket}") |> range(${rng})
  |> filter(fn: (r) => r._measurement == "mqtt_consumer" and (${mb}))
  |> toFloat()
  |> map(fn: (r) => ({ r with _value: if r._value >= 32768.0 then r._value - 65536.0 else r._value }))
  |> filter(fn: (r) => r._value != 32767.0 and r._value != -32768.0 and r._value != -32767.0)
  |> ${agg} |> keep(columns: ["_time", "_value", "topic", "_field"])`,
    `from(bucket: "${bucket}") |> range(${rng})
  |> filter(fn: (r) => r._measurement == "mqtt_consumer" and r.topic == "${CH._meterTopic}" and (${mf}))
  |> toFloat() |> ${agg} |> keep(columns: ["_time", "_value", "topic", "_field"])`,
  ];
}

export async function influxQuery(cfg, flux) {
  const r = await fetch(`${cfg.url}/api/v2/query?org=${encodeURIComponent(cfg.org)}`, {
    method: 'POST',
    headers: { Authorization: `Token ${cfg.token}`, 'Content-Type': 'application/vnd.flux', Accept: 'application/csv' },
    body: flux,
  });
  const text = await r.text();
  if (!r.ok) {
    let msg = text; try { msg = JSON.parse(text).message; } catch { /* keep */ }
    throw new Error(`InfluxDB ${r.status}: ${msg}`);
  }
  return parseCSV(text);
}

/** Last WINDOW_MIN minutes from InfluxDB as a Win (or any [startMs, stopMs]). */
export async function fetchWindow(cfg, startMs, stopMs) {
  const t0 = Math.floor(startMs / (STEP * 1000)) * STEP * 1000;
  const n = Math.max(1, Math.floor((stopMs - t0) / (STEP * 1000)));
  const iso = (ms) => new Date(ms).toISOString();
  const look = {};
  for (const [k, c] of Object.entries(CH)) {
    if (k.startsWith('_')) continue;
    if (c.group === 'plc') look[`p|${c.topic}`] = [k, c.scale];
    else if (c.group === 'modbus') look[`m|modbus/device/${c.dev}/registers|${c.reg}`] = [k, c.scale];
    else look[`e|${c.field}`] = [k, c.scale];
  }
  const res = await Promise.all(fluxQueries(cfg.bucket, iso(t0), iso(t0 + n * STEP * 1000)).map((q) => influxQuery(cfg, q)));
  const ch = {};
  for (const rows of res) {
    for (const r of rows) {
      if (!r._time || r._value === undefined) continue;
      const top = r.topic || '';
      const key = top.startsWith('PLC/') ? `p|${top}` : top.startsWith('modbus/') ? `m|${top}|${r._field}` : `e|${r._field}`;
      const hit = look[key];
      if (!hit) continue;
      const i = Math.floor((parseTime(r._time) - t0) / (STEP * 1000)) - 1; // window end -> start
      if (i < 0 || i >= n) continue;
      (ch[hit[0]] ||= new Array(n).fill(null))[i] = Number(r._value) * hit[1];
    }
  }
  // newest sample from the PHINIX controller and the PLC (for the live/stale pill)
  let latest = 0;
  for (const rows of res) for (const r of rows) { const t = r._time && parseTime(r._time); if (t > latest) latest = t; }
  // carry values across gaps (loggers run at different rates)
  for (const a of Object.values(ch)) {
    for (let i = 1; i < n; i++) if (a[i] == null) a[i] = a[i - 1];
    for (let i = n - 2; i >= 0; i--) if (a[i] == null) a[i] = a[i + 1];
  }
  return new Win({ t0, step: STEP, n, ch, meta: { id: 'live', title: 'Live', live: true }, latest });
}
