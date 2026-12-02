// R290 properties by interpolation in r290.json (generated with CoolProp: tools/make_r290_table.py).
// Pressures in bar abs, temperatures in °C, enthalpies in kJ/kg (IIR reference).
let R = null;
export async function loadR290() {
  R = await (await fetch('r290.json', { cache: 'no-cache' })).json();
  return R;
}

const lin = (a, i, w) => a[i] + (a[i + 1] - a[i]) * w;
function idx(x, x0, dx, n) {
  const f = Math.min(n - 1 - 1e-9, Math.max(0, (x - x0) / dx));
  const i = Math.floor(f);
  return [i, f - i];
}

/** Saturation temperature (°C) at p (bar abs). */
export function tsat(p) {
  if (!R || !(p > 0)) return NaN;
  const [i, w] = idx(p, R.p0, R.dp, R.tsat.length);
  return lin(R.tsat, i, w);
}

/** Saturation pressure (bar abs) at t (°C): inverse of the tsat table. */
export function psat(t) {
  if (!R || !Number.isFinite(t)) return NaN;
  const a = R.tsat;
  if (t <= a[0]) return R.p0;
  if (t >= a[a.length - 1]) return R.p0 + (a.length - 1) * R.dp;
  let lo = 0, hi = a.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (a[m] <= t) lo = m; else hi = m; }
  return R.p0 + (lo + (t - a[lo]) / (a[hi] - a[lo])) * R.dp;
}

/** Vapour enthalpy at p (bar abs) and t (°C). Below saturation it returns saturated vapour. */
export function hVap(p, t) {
  if (!R || !(p > 0) || !Number.isFinite(t)) return NaN;
  const [i, wp] = idx(p, R.p0, R.dp, R.tsat.length);
  const ts = lin(R.tsat, i, wp);
  const [j, ws] = idx(t - ts, R.sh0, R.dsh, R.hv[0].length);
  const a = lin(R.hv[i], j, ws), b = lin(R.hv[i + 1], j, ws);
  return a + (b - a) * wp;
}

/** Liquid enthalpy at t (°C), taken as saturated liquid at that temperature. */
export function hLiq(t) {
  if (!R || !Number.isFinite(t)) return NaN;
  const [k, w] = idx(t, R.t0, R.dt, R.hl.length);
  return lin(R.hl, k, w);
}
