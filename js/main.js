import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js';
import { tokenFromUrl, tokenStore, deriveKey, fetchDecrypt } from './crypto.js';
import { loadChannels, Win, fetchWindow, chMeta, WINDOW_MIN, srcOf, srcChip } from './data.js';
import { Plant, fmt, cssTemp } from './plant.js';
import { Chart } from './chart.js';
import { loadR290 } from './r290.js';
import { STAGE, VERSION, RELEASE } from './version.js';

const $ = (s) => document.querySelector(s);
const TZ = 'Pacific/Auckland';
const tfmt = new Intl.DateTimeFormat('en-NZ', { timeZone: TZ, hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
const dfmt = new Intl.DateTimeFormat('en-NZ', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });

// version stamp (set in js/version.js); shown before unlock as well
{
  const d = new Date(`${RELEASE}T00:00:00Z`); // a calendar date: format it in UTC so no time-zone shift
  const el = $('#ver');
  el.textContent = `${STAGE} · last updated ${new Intl.DateTimeFormat('en-NZ', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' }).format(d)}`;
  el.title = `Version ${VERSION} (${RELEASE})`;
}

// ------------------------------------------------------------------ three.js
const stage = $('#stage');
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
renderer.outputColorSpace = THREE.SRGBColorSpace;
stage.appendChild(renderer.domElement);
const labelRenderer = new CSS2DRenderer();
labelRenderer.domElement.className = 'labels';
stage.appendChild(labelRenderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0c1118);
scene.fog = new THREE.Fog(0x0c1118, 90, 170);
scene.add(new THREE.HemisphereLight(0xcfe3ff, 0x1a2230, 1.1));
const sun = new THREE.DirectionalLight(0xffffff, 1.6);
sun.position.set(20, 40, 25);
scene.add(sun);

const camera = new THREE.PerspectiveCamera(42, 1, 0.5, 400);
const controls = new OrbitControls(camera, labelRenderer.domElement);
controls.enableDamping = true;
controls.maxPolarAngle = Math.PI * 0.49;
controls.minDistance = 8; controls.maxDistance = 140;

let plant = null; // built after channels.json loads (labels need the channel metadata)

const VIEWS = [
  { id: 'overview', name: 'Overview', pos: [-9, 44, 92], tgt: [-9, 4, 3], focus: null },
  { id: 'unit', name: 'PHINIX', pos: [6, 26, 44], tgt: [0, 9, 1], focus: ['unit', 'c1', 'c2', 'water'] },
  { id: 'c1', name: 'Circuit 1', pos: [-40, 22, 42], tgt: [-8, 7, 3], focus: ['c1', 'unit'] },
  { id: 'c2', name: 'Circuit 2', pos: [40, 22, 42], tgt: [8, 7, 3], focus: ['c2', 'unit'] },
  { id: 'water', name: 'Water loop & Lab Cooler 2', pos: [-20, 26, 56], tgt: [-14, 4, 6], focus: ['water', 'unit'] },
  { id: 'elec', name: 'Electrical', pos: [42, 18, 40], tgt: [16, 6, 2], focus: ['elec', 'c1', 'c2'] },
];
let fly = null;
function goView(id, instant = false) {
  const v = VIEWS.find((x) => x.id === id) || VIEWS[0];
  document.querySelectorAll('#views button').forEach((b) => b.classList.toggle('on', b.dataset.v === v.id));
  plant.setFocus(v.focus);
  const to = { pos: new THREE.Vector3(...v.pos), tgt: new THREE.Vector3(...v.tgt) };
  if (instant) { camera.position.copy(to.pos); controls.target.copy(to.tgt); fly = null; }
  else fly = { from: { pos: camera.position.clone(), tgt: controls.target.clone() }, to, t: 0 };
  const h = new URLSearchParams(location.hash.slice(1)); h.set('view', v.id);
  history.replaceState(null, '', `${location.pathname}${location.search}#${h}`);
}
const nav = $('#views');
VIEWS.forEach((v, i) => {
  const b = document.createElement('button');
  b.dataset.v = v.id; b.textContent = v.name; b.title = `${v.name} (${i + 1})`;
  b.onclick = () => goView(v.id);
  nav.appendChild(b);
});
controls.addEventListener('start', () => { fly = null; });

function resize() {
  const w = stage.clientWidth, h = stage.clientHeight;
  renderer.setSize(w, h); labelRenderer.setSize(w, h);
  camera.aspect = w / h;
  // centre the scene in the gap between the side panels
  const L = $('#tests').offsetParent ? $('#tests').offsetWidth + 10 : 0;
  const R = $('#panel').offsetParent ? $('#panel').offsetWidth + 10 : 0;
  camera.setViewOffset(w, h, (R - L) / 2, 0, w, h);
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);

// ------------------------------------------------------------------ state
const S = {
  key: null, index: null, influx: null,
  win: null, f: 0, playing: false, speed: 10, mode: 'inst',
  live: false, liveTimer: null, liveErr: '', current: null,
};
function get(k) {
  if (!S.win) return NaN;
  return S.mode === 'mean' ? S.win.stats(k).mean : S.win.at(k, S.f);
}

// ------------------------------------------------------------------ lock / unlock
async function unlock(token) {
  const key = await deriveKey(token);
  const index = await fetchDecrypt(key, 'data/index.enc'); // throws on a wrong key
  S.key = key; S.index = index; S.influx = index.influx;
  tokenStore.set(token);
  $('#lock').hidden = true;
  return index;
}
$('#lock-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const raw = $('#lock-input').value.trim();
  const m = raw.match(/[#&]k=([^&\s]+)/);
  try { await unlock(m ? m[1] : raw); start(); }
  catch { $('#lock-err').textContent = 'That key does not open this data. Check the link and try again.'; }
});

// ------------------------------------------------------------------ test list
// What a run represents: its Test Log definition (S.index.points, keyed by test number) and how it ran.
const sfmt = new Intl.DateTimeFormat('en-NZ', { timeZone: TZ, day: 'numeric', month: 'short' });
const hm = (iso) => tfmt.format(new Date(iso)).slice(0, 5);
function pointOf(t) {
  return (S.index.points || {})[t.no] || { title: t.title, kind: /_var/.test(t.point || '') ? 'var' : 'max' };
}
function targetTxt(p) {
  return p.ewt != null ? `W${p.ewt}→${p.lwt} · ΔT ${p.lwt - p.ewt} K` : '';
}
// max-capacity point: full load if the compressors are at the 110 Hz cap, or if demand sits at the
// unit's own speed ceiling (d0_2060, which falls as LWT rises; it reads 0 before 4 Dec). var point: a flow step
function loadOf(t) {
  const s = t.summary || {}, p = pointOf(t), hz = Math.max(s.hz1 || 0, s.hz2 || 0);
  if (p.kind === 'var') return { cls: 'step', txt: `Flow step · ${fmt(s.flow, 0)} L/min`, tip: 'Reduced-flow point: the unit modulates by design' };
  if (hz >= 108) return { cls: 'full', txt: `Max · ${fmt(hz, 0)} Hz`, tip: 'Both compressors at the 110 Hz cap: a true max-capacity point' };
  if (hz > 0 && s.ceil > 0 && s.dem >= s.ceil - 1)
    return { cls: 'full', txt: `Max · ${fmt(hz, 0)} Hz (unit limit)`, tip: 'Demand at the unit\'s own speed ceiling, which it lowers at high LWT: max capacity for this condition' };
  return { cls: 'part', txt: `Part load · ${fmt(hz, 0)} Hz`, tip: 'Not at max capacity: the unit reached the set point and modulated' };
}
function runShort(t) {
  return /night/i.test(t.run || '') ? 'night run' : /early/i.test(t.run || '') ? 'early run' : 'operator';
}

function renderList() {
  const list = $('#test-list');
  list.innerHTML = '';
  const byNo = {};
  for (const t of S.index.tests) (byNo[t.no ?? 0] ||= []).push(t);
  const head = (no, p, extra = '') =>
    `<span class="tno">#${no}</span><div><b>${p.title}</b><small>${[targetTxt(p), p.purpose].filter(Boolean).join(' · ')}</small>${extra}</div>`;
  for (const [no, tests] of Object.entries(byNo).sort((a, b) => a[0] - b[0])) {
    const p = pointOf(tests[0]);
    if (p.kind === 'var') {
      // a var test is one entry; its flow steps are a subset that folds open below it (highest flow first)
      const steps = tests.sort((a, b) => (b.summary?.flow || 0) - (a.summary?.flow || 0));
      const qs = steps.map((t) => t.summary?.Q).filter((q) => q != null);
      const d = document.createElement('details'); d.className = 'tvar';
      d.innerHTML = `<summary class="tgroup">${head(no, p,
        `<span class="mini"><em>${steps.length} flow steps</em><em>${fmt(Math.min(...qs), 0)}–${fmt(Math.max(...qs), 0)} kW</em><em>${sfmt.format(new Date(steps[0].start))}</em></span>`)}</summary>`;
      const box = document.createElement('div'); box.className = 'tsteps';
      steps.forEach((t, i) => box.appendChild(stepBtn(t, i + 1)));
      d.appendChild(box);
      list.appendChild(d);
      continue;
    }
    const h = document.createElement('div'); h.className = 'tgroup';
    h.innerHTML = head(no, p);
    list.appendChild(h);
    for (const t of tests.sort((a, b) => a.start.localeCompare(b.start))) list.appendChild(runBtn(t));
  }
}
function runBtn(t) {
  const b = document.createElement('button');
  b.className = 'test'; b.dataset.id = t.id;
  const s = t.summary || {}, L = loadOf(t);
  b.innerHTML = `<span class="trow"><b>${sfmt.format(new Date(t.start))} · ${hm(t.start)}</b><span class="badge ${L.cls}" title="${L.tip}">${L.txt}</span></span>
    <small>Measured W${fmt(s.EWT, 1)}→${fmt(s.LWT, 1)} · ${fmt(s.flow, 0)} L/min · ${runShort(t)}</small>
    <span class="mini"><em>${fmt(s.Q, 1)} kW</em><em>COP ${fmt(s.COP, 2)}</em><em>${fmt(s.amb, 1)} °C air</em></span>`;
  b.onclick = () => openTest(t.id);
  return b;
}
function stepBtn(t, i) {
  const b = document.createElement('button');
  b.className = 'test step'; b.dataset.id = t.id;
  const s = t.summary || {};
  b.innerHTML = `<span class="trow"><b>Step ${i} · ${fmt(s.flow, 0)} L/min</b><small>${hm(t.start)}</small></span>
    <span class="mini"><em>${fmt(s.Q, 1)} kW</em><em>COP ${fmt(s.COP, 2)}</em><em>${fmt(Math.max(s.hz1 || 0, s.hz2 || 0), 0)} Hz</em><em>${fmt(s.amb, 1)} °C air</em></span>`;
  b.onclick = () => openTest(t.id);
  return b;
}
function renderNotes(t) {
  const p = pointOf(t), s = t.summary || {}, L = loadOf(t);
  const row = (k, v) => (v ? `<dt>${k}</dt><dd>${v}</dd>` : '');
  $('#test-notes').innerHTML = `<dl>
    ${row('Purpose', p.purpose)}
    ${row('Target', targetTxt(p))}
    ${row('This run', `W${fmt(s.EWT, 1)}→${fmt(s.LWT, 1)} · ΔT ${fmt(s.LWT - s.EWT, 1)} K · ${fmt(s.flow, 1)} L/min`)}
    ${row('Load', `<span class="badge ${L.cls}">${L.txt}</span>`)}
    ${row('Ambient', `${fmt(s.amb, 1)} °C (PHINIX AT sensor)`)}
    ${row('Run by', t.run)}
  </dl><p>${t.notes || ''}</p>`;
}
function markActive(id) {
  document.querySelectorAll('#tests .test').forEach((b) => b.classList.toggle('on', (b.dataset.id || 'live') === id));
}

async function openTest(id) {
  stopLive();
  const t = S.index.tests.find((x) => x.id === id) || S.index.tests[0];
  markActive(t.id);
  const btn = document.querySelector(`#tests .test[data-id="${t.id}"]`);
  const fold = btn?.closest('details'); if (fold) fold.open = true; // show a flow step inside its folded test
  btn?.scrollIntoView({ block: 'nearest' });
  setStatus('LOADING', 'load');
  const raw = await fetchDecrypt(S.key, `data/${t.file}`);
  S.win = new Win(raw);
  S.current = t;
  S.f = 0; S.playing = true;
  setStatus('TEST DATA', 'test');
  $('#play').classList.remove('live');
  renderNotes(t);
  setHash('test', t.id);
  onWindow();
}

// ------------------------------------------------------------------ live
async function pollLive() {
  try {
    const now = Date.now();
    const w = await fetchWindow(S.influx, now - WINDOW_MIN * 60000, now);
    if (!S.live) return;
    S.win = w; S.f = w.n - 1; S.liveErr = '';
    const age = (now - w.latest) / 1000;
    if (age > 90) setStatus(`STALE · ${w.latest ? tfmt.format(new Date(w.latest)).slice(0, 5) : 'no data'}`, 'stale');
    else setStatus('LIVE', 'live');
    onWindow();
  } catch (e) {
    S.liveErr = e.message;
    setStatus('LIVE ERROR', 'err');
    console.warn(e);
  }
}
function startLive() {
  S.live = true; S.playing = false; S.current = { id: 'live', title: 'Live', point: 'Rolling 15 min' };
  markActive('live');
  setStatus('CONNECTING', 'load');
  $('#play').classList.add('live');
  $('#test-notes').innerHTML = '<h4>Live</h4><p>Last 15 minutes from InfluxDB, refreshed every 10 s. The stability table tells you whether the current point would pass as a steady 15-minute window.</p>';
  setHash('test', 'live');
  pollLive();
  S.liveTimer = setInterval(pollLive, 10000);
}
function stopLive() { S.live = false; clearInterval(S.liveTimer); }
$('#live-item').onclick = startLive;

function setStatus(text, cls) { const p = $('#status'); p.textContent = text; p.className = `pill ${cls}`; }
function setHash(k, v) {
  const h = new URLSearchParams(location.hash.slice(1)); h.set(k, v);
  history.replaceState(null, '', `${location.pathname}${location.search}#${h}`);
}

// ------------------------------------------------------------------ side panel
const KPI = [
  ['Q', 'Heating capacity'], ['HK_P', 'Electrical input (Hioki)'], ['COP', 'COP'],
  ['SO_TT32', 'EWT'], ['SO_TT33', 'LWT'], ['SPLIT', 'Water ΔT'],
  ['SO_VF31', 'Water flow'], ['SO_VS31', 'Pump speed'], ['PX_AMB', 'Ambient air'],
];
const kpiEls = {};
function buildKpis() {
  for (const [k, name] of KPI) {
    const d = document.createElement('div');
    d.className = `kpi k-${k} r-${srcOf(k)}`;
    d.innerHTML = `<span>${srcChip(k)}${name}</span><b>—</b><i>${chMeta(k).unit || ''}</i>`;
    d.title = chMeta(k).desc || '';
    $('#kpis').appendChild(d);
    kpiEls[k] = d.querySelector('b');
  }
}
const CIRC = [
  ['HZ', 'Compressor', 0], ['A', 'Inverter current', 1], ['PEST', 'Power ≈ (√3·V·I·PF)', 2],
  ['DIS', 'Discharge', 1], ['SUC', 'Suction', 1], ['TEV', 'Evaporating (PHINIX calc)', 1], ['SH', 'Superheat', 1],
  ['LP', 'Low pressure', 2], ['TSAT', 'Evap (CoolProp @ LP)', 1], ['EEV', 'EEV position', 0], ['COIL', 'Coil', 1], ['AF', 'Antifreeze / liquid', 1], ['APP', 'Air − evap', 1],
  ['QSPLIT', 'Heat to water (share)', 1], ['DHC', 'Δh condenser', 1], ['MREF', 'R290 mass flow', 0], ['DHW', 'Δh compressor', 1], ['ETAW', 'm·Δh ÷ P_el', 0],
];
function circUnit(k) { return chMeta(`C1_${k}`).unit || ''; }
const STAB = [
  ['SO_TT32', 'EWT (SO-TT32)', 0.3], ['SO_TT33', 'LWT (SO-TT33)', 0.3], ['SO_VF31', 'Water flow', 1.5], ['Q', 'Heating capacity', 2.0],
  ['HK_P', 'Power (Hioki)', 2.0], ['COP', 'COP', 2.5], ['PX_AMB', 'Ambient', 1.0], ['C1_HZ', 'Compressor 1', 2.0], ['C2_HZ', 'Compressor 2', 2.0],
  ['MREF', 'R290 flow total', 3.0],
];
// threshold: temperatures = sd in K; others = sd as % of mean (indicative only)

function renderPanel() {
  const w = S.win; if (!w) return;
  const t = S.current || {};
  if (S.live) {
    $('#p-title').textContent = t.title || '—';
    $('#p-sub').textContent = `${tfmt.format(new Date(w.t0))} – ${tfmt.format(new Date(w.t0 + w.n * w.step * 1000))} NZDT (live)`;
    S.head = null;
  } else if (S.head !== t.id) { // static per test: write once, so tooltips survive the 4 Hz panel refresh
    S.head = t.id;
    const p = pointOf(t);
    $('#p-title').textContent = `#${t.no ?? '?'} · ${p.title || t.title || '—'}`;
    $('#p-sub').textContent = `${dfmt.format(new Date(w.t0))} · ${tfmt.format(new Date(w.t0)).slice(0, 5)}–${tfmt.format(new Date(w.t0 + w.n * w.step * 1000)).slice(0, 5)} NZDT`;
  }
  for (const [k] of KPI) {
    const v = get(k);
    kpiEls[k].textContent = fmt(v, chMeta(k).dp ?? 1);
    if (chMeta(k).unit === '°C') kpiEls[k].style.color = cssTemp(v); else kpiEls[k].style.color = '';
  }
  const wo = get('PX_WOUT'), sp = get('PX_SET');
  $('#ctl').innerHTML = `PHINIX outlet control: ${srcChip('PX_WOUT')}water out <b style="color:${cssTemp(wo)}">${fmt(wo, 1)} °C</b>
    · ${srcChip('PX_SET')}set point <b>${fmt(sp, 1)} °C</b> <span class="dev">(${wo - sp >= 0 ? '+' : ''}${fmt(wo - sp, 1)} K)</span>`;
  $('#circ').innerHTML = `<tr><th></th><th>Circuit 1</th><th>Circuit 2</th><th></th></tr>` + CIRC.map(([k, name, dp]) =>
    `<tr class="r-${srcOf(`C1_${k}`)}"><td>${srcChip(`C1_${k}`)}${name}</td><td>${fmt(get(`C1_${k}`), dp)}</td><td>${fmt(get(`C2_${k}`), dp)}</td><td class="u">${circUnit(k)}</td></tr>`).join('');
  $('#stab').innerHTML = `<tr><th></th><th>mean</th><th>± sd</th><th>drift</th><th></th><th></th></tr>` + STAB.map(([k, name, lim]) => {
    const st = w.stats(k), m = chMeta(k), dp = m.dp ?? 1;
    const isT = m.unit === '°C';
    const metric = isT ? st.sd : (100 * st.sd) / Math.abs(st.mean);
    const ok = Number.isFinite(metric) ? (metric <= lim ? 'ok' : metric <= 2 * lim ? 'warn' : 'bad') : '';
    return `<tr class="r-${srcOf(k)}"><td>${srcChip(k)}${name}</td><td>${fmt(st.mean, dp)}</td><td>${fmt(st.sd, Math.max(dp, 2))}</td><td>${st.drift >= 0 ? '+' : ''}${fmt(st.drift, Math.max(dp, 2))}</td><td class="u">${m.unit || ''}</td><td><span class="dot ${ok}" title="${isT ? `sd ≤ ${lim} K` : `sd ≤ ${lim} % of mean`} (indicative)"></span></td></tr>`;
  }).join('');
}

const charts = [];
const onSeek = (f) => { if (S.live) return; S.f = f; S.playing = false; syncPlay(); };
charts.push(new Chart($('#charts'), 'Capacity & power (kW)', [{ key: 'Q', color: '#ff8a4c', label: 'Q' }, { key: 'HK_P', color: '#7cc4ff', label: 'P (Hioki)' }], onSeek));
charts.push(new Chart($('#charts'), 'Water (°C)', [{ key: 'SO_TT32', color: '#4fb3ff', label: 'EWT' }, { key: 'SO_TT33', color: '#ff6b5c', label: 'LWT' }], onSeek));
charts.push(new Chart($('#charts'), 'Compressors (Hz)', [{ key: 'C1_HZ', color: '#c9f27b', label: 'Comp 1' }, { key: 'C2_HZ', color: '#f2c94c', label: 'Comp 2' }], onSeek));
charts.push(new Chart($('#charts'), 'Superheat (K)', [{ key: 'C1_SH', color: '#c9f27b', label: 'SH 1' }, { key: 'C2_SH', color: '#f2c94c', label: 'SH 2' }], onSeek));
charts.push(new Chart($('#charts'), 'COP', [{ key: 'COP', color: '#b48cff', label: 'COP' }], onSeek));
charts.push(new Chart($('#charts'), 'R290 mass flow (kg/h)', [{ key: 'C1_MREF', color: '#c9f27b', label: 'Circuit 1' }, { key: 'C2_MREF', color: '#f2c94c', label: 'Circuit 2' }], onSeek));

// ------------------------------------------------------------------ playback bar
const scrub = $('#scrub');
function syncPlay() {
  $('#pp').textContent = S.playing ? '❚❚' : '▶';
  if (S.win) scrub.value = Math.round((S.f / Math.max(1, S.win.n - 1)) * 1000);
  $('#ptime').textContent = S.win ? `${tfmt.format(new Date(S.win.time(S.f)))} NZDT` : '—';
}
$('#pp').onclick = () => { if (S.live) return; if (S.win && S.f >= S.win.n - 1) S.f = 0; S.playing = !S.playing; syncPlay(); };
scrub.addEventListener('input', () => { if (!S.win || S.live) return; S.f = (scrub.value / 1000) * (S.win.n - 1); S.playing = false; syncPlay(); });
document.querySelectorAll('#speed button').forEach((b) => {
  b.onclick = () => { S.speed = Number(b.dataset.s); document.querySelectorAll('#speed button').forEach((x) => x.classList.toggle('on', x === b)); };
});
document.querySelectorAll('#valmode button').forEach((b) => {
  b.onclick = () => { S.mode = b.dataset.v; document.querySelectorAll('#valmode button').forEach((x) => x.classList.toggle('on', x === b)); };
});
// ------------------------------------------------------------------ label picker
// 'sel': the ticked tags in the overview (close-ups always show every tag of that system), 'all', 'off'
const LABEL_MODES = ['sel', 'all', 'off'];
const GROUP_NAMES = { unit: 'PHINIX unit', c1: 'Circuit 1', c2: 'Circuit 2', water: 'Water loop & Lab Cooler 2', elec: 'Electrical' };
const LBL_KEY = 'phinix.labels.v1';
let labelMode = 'sel';
let syncLabels = () => {};
function buildLabelMenu() {
  const items = plant.labelItems();
  const keyIds = [...items.filter((i) => i.main).map((i) => i.id), 'equip'];
  let ids = keyIds;
  try {
    const j = JSON.parse(localStorage.getItem(LBL_KEY));
    if (j) {
      // key tags added since the picks were saved are ticked too, so returning viewers see new tags
      const seen = new Set(j.keys || []), fresh = j.keys ? keyIds.filter((id) => !seen.has(id)) : keyIds.filter((id) => /CW_/.test(id));
      ids = [...new Set([...j.ids, ...fresh])]; labelMode = j.mode || 'sel';
    }
  } catch { /* defaults */ }
  plant.setSelected(ids); plant.setLabelMode(labelMode);
  const byG = {};
  items.forEach((i) => (byG[i.group] ||= []).push(i));
  const m = $('#lbl-menu');
  m.innerHTML = `<div class="seg lm">${[['sel', 'Selected'], ['all', 'All'], ['off', 'Off']].map(([v, t]) => `<button data-m="${v}">${t}</button>`).join('')}</div>
    <p class="note">Ticks set the overview. Close-up views (Circuit 1, Water loop…) always show every tag of that system.</p>
    <div class="quick"><button data-q="key">Key tags</button><button data-q="all">Tick all</button><button data-q="none">Clear</button></div>
    <label class="row eq"><input type="checkbox" data-id="equip"><span>Equipment names</span></label>
    ${Object.entries(GROUP_NAMES).filter(([g]) => byG[g]).map(([g, name]) => `<fieldset><legend><label><input type="checkbox" data-g="${g}">${name}</label></legend>
      ${byG[g].map((i) => `<label class="row"><input type="checkbox" data-id="${i.id}"><span>${i.name}</span><small>${i.sub || ''}</small></label>`).join('')}</fieldset>`).join('')}`;
  syncLabels = () => {
    const sel = plant.selected;
    m.querySelectorAll('[data-m]').forEach((b) => b.classList.toggle('on', b.dataset.m === labelMode));
    m.querySelectorAll('input[data-id]').forEach((c) => { c.checked = sel.has(c.dataset.id); });
    m.querySelectorAll('input[data-g]').forEach((c) => {
      const gi = byG[c.dataset.g].map((i) => i.id), n = gi.filter((id) => sel.has(id)).length;
      c.checked = n === gi.length; c.indeterminate = n > 0 && n < gi.length;
    });
    const n = [...sel].filter((x) => x !== 'equip').length;
    $('#labels').textContent = `Labels: ${labelMode === 'sel' ? `${n} picked` : labelMode} ▾`;
    try { localStorage.setItem(LBL_KEY, JSON.stringify({ mode: labelMode, ids: [...sel], keys: keyIds })); } catch { /* ignore */ }
  };
  const setMode = (v) => { labelMode = v; plant.setLabelMode(v); };
  m.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.m) setMode(b.dataset.m);
    if (b.dataset.q) {
      const eq = plant.selected.has('equip');
      const pick = b.dataset.q === 'key' ? keyIds : b.dataset.q === 'all' ? [...items.map((i) => i.id), 'equip'] : (eq ? ['equip'] : []);
      plant.setSelected(pick); setMode('sel');
    }
    syncLabels();
  });
  m.addEventListener('change', (e) => {
    const c = e.target, sel = plant.selected;
    if (c.dataset.id) { if (c.checked) sel.add(c.dataset.id); else sel.delete(c.dataset.id); }
    if (c.dataset.g) byG[c.dataset.g].forEach((i) => (c.checked ? sel.add(i.id) : sel.delete(i.id)));
    setMode('sel'); syncLabels();
  });
  syncLabels();
}
function cycleLabels() {
  labelMode = LABEL_MODES[(LABEL_MODES.indexOf(labelMode) + 1) % 3];
  plant.setLabelMode(labelMode); syncLabels();
}
$('#labels').onclick = (e) => { e.stopPropagation(); $('#lbl-menu').hidden = !$('#lbl-menu').hidden; };
document.addEventListener('pointerdown', (e) => { if (!e.target.closest('#lbl-wrap')) $('#lbl-menu').hidden = true; });
$('#fullscreen').onclick = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen());
window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT') return;
  const n = Number(e.key);
  if (n >= 1 && n <= VIEWS.length) goView(VIEWS[n - 1].id);
  else if (e.key === ' ') { e.preventDefault(); $('#pp').click(); }
  else if (e.key.toLowerCase() === 'l') cycleLabels();
  else if (e.key.toLowerCase() === 'f') $('#fullscreen').click();
});

// CSV of the whole window (engineering units + derived values)
$('#csv').onclick = () => {
  const w = S.win; if (!w) return;
  const keys = Object.keys(w.ch);
  const head = ['time_utc', 'time_nzdt', ...keys.map((k) => `${k} [${chMeta(k).unit || '-'}]`)];
  const rows = [head.join(',')];
  for (let i = 0; i < w.n; i++) {
    const t = new Date(w.time(i));
    rows.push([t.toISOString(), tfmt.format(t), ...keys.map((k) => { const v = w.ch[k][i]; return v == null ? '' : +v.toFixed(4); })].join(','));
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([rows.join('\n')], { type: 'text/csv' }));
  a.download = `phinix_${(S.current && S.current.id) || 'window'}.csv`;
  a.click();
};

// called whenever a new window arrives
function onWindow() { renderPanel(); syncPlay(); }

// ------------------------------------------------------------------ loop
const clock = new THREE.Clock();
let acc = 0;
function frame() {
  const dt = Math.min(0.1, clock.getDelta()), t = clock.elapsedTime;
  if (S.win && S.playing && !S.live) {
    S.f += (dt * S.speed) / S.win.step;
    if (S.f >= S.win.n - 1) { S.f = S.win.n - 1; S.playing = false; }
  }
  if (fly) {
    fly.t = Math.min(1, fly.t + dt / 1.4);
    const e = fly.t < 0.5 ? 4 * fly.t ** 3 : 1 - (-2 * fly.t + 2) ** 3 / 2;
    camera.position.lerpVectors(fly.from.pos, fly.to.pos, e);
    controls.target.lerpVectors(fly.from.tgt, fly.to.tgt, e);
    if (fly.t >= 1) fly = null;
  }
  controls.update();
  plant.update(get, dt, t);
  acc += dt;
  if (acc > 0.25) {
    acc = 0;
    plant.updateLabels(get);
    if (S.win) { renderPanel(); syncPlay(); for (const c of charts) c.draw(S.win, S.f); }
  }
  renderer.render(scene, camera);
  labelRenderer.render(scene, camera);
  requestAnimationFrame(frame);
}

// ------------------------------------------------------------------ boot
function start() {
  renderList();
  const h = new URLSearchParams(location.hash.slice(1));
  const want = h.get('test');
  if (want === 'live') startLive();
  else openTest(want || S.index.tests[0].id).catch((e) => setStatus('LOAD ERROR', 'err') || console.error(e));
}

(async function boot() {
  resize();
  const h = new URLSearchParams(location.hash.slice(1));

  await loadChannels();
  await loadR290();
  plant = new Plant(scene);
  buildKpis();
  buildLabelMenu();
  goView(h.get("view") || "overview", true);
  frame();
  const tok = tokenFromUrl();
  if (!tok) { $('#lock').hidden = false; return; }
  try { await unlock(tok); start(); }
  catch (e) { console.warn(e); tokenStore.clear(); $('#lock').hidden = false; $('#lock-err').textContent = 'The saved key no longer opens this data.'; }
})();
