// Small canvas trend charts over the whole test window, with a playhead.
import { chMeta } from './data.js';

const dpr = () => Math.min(2, window.devicePixelRatio || 1);

export class Chart {
  /** series: [{ key, color, label? }]; onSeek(fractionalIndex) */
  constructor(parent, title, series, onSeek) {
    this.series = series;
    this.el = document.createElement('div');
    this.el.className = 'chart';
    this.el.innerHTML = `<div class="ch-head"><span>${title}</span><span class="ch-leg">${series.map((s) =>
      `<i style="--c:${s.color}"></i>${s.label || chMeta(s.key).label}`).join('')}</span></div>`;
    this.cv = document.createElement('canvas');
    this.el.appendChild(this.cv);
    parent.appendChild(this.el);
    const seek = (e) => {
      if (!this.win) return;
      const r = this.cv.getBoundingClientRect();
      const x = (e.clientX - r.left - this.padL) / (r.width - this.padL - 4);
      onSeek(Math.max(0, Math.min(1, x)) * (this.win.n - 1));
    };
    this.cv.addEventListener('pointerdown', (e) => { this.drag = true; this.cv.setPointerCapture(e.pointerId); seek(e); });
    this.cv.addEventListener('pointermove', (e) => { if (this.drag) seek(e); });
    this.cv.addEventListener('pointerup', () => { this.drag = false; });
    this.padL = 34;
  }

  draw(win, f) {
    this.win = win;
    const cv = this.cv, w = cv.clientWidth, h = cv.clientHeight, k = dpr();
    if (!w || !h) return;
    if (cv.width !== Math.round(w * k)) { cv.width = Math.round(w * k); cv.height = Math.round(h * k); }
    const x = cv.getContext('2d');
    x.setTransform(k, 0, 0, k, 0, 0);
    x.clearRect(0, 0, w, h);
    if (!win || win.n < 2) return;
    let lo = Infinity, hi = -Infinity;
    for (const s of this.series) {
      for (const v of win.ch[s.key] || []) if (v != null && Number.isFinite(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    }
    if (!Number.isFinite(lo)) return;
    const span = Math.max(hi - lo, 0.5);
    lo -= span * 0.12; hi += span * 0.12;
    const L = this.padL, R = w - 4, T = 4, B = h - 14;
    const X = (i) => L + (i / (win.n - 1)) * (R - L), Y = (v) => B - ((v - lo) / (hi - lo)) * (B - T);
    // grid + y labels
    x.font = '10px JetBrains Mono, monospace'; x.fillStyle = '#7d8ba0'; x.strokeStyle = 'rgba(140,160,190,.14)'; x.lineWidth = 1;
    const dp = span < 2 ? 1 : 0;
    for (let j = 0; j <= 2; j++) {
      const v = lo + ((hi - lo) * j) / 2, y = Y(v);
      x.beginPath(); x.moveTo(L, y); x.lineTo(R, y); x.stroke();
      x.fillText(v.toFixed(dp), 2, y + 3);
    }
    // time labels (minutes into window)
    const mins = ((win.n - 1) * win.step) / 60;
    for (let m = 0; m <= mins + 0.01; m += 5) x.fillText(`${m}′`, X((m * 60) / win.step) - 6, h - 2);
    for (const s of this.series) {
      const a = win.ch[s.key] || [];
      x.strokeStyle = s.color; x.lineWidth = 1.6; x.beginPath();
      let pen = false;
      a.forEach((v, i) => {
        if (v == null || !Number.isFinite(v)) { pen = false; return; }
        if (!pen) { x.moveTo(X(i), Y(v)); pen = true; } else x.lineTo(X(i), Y(v));
      });
      x.stroke();
      // window mean as a dashed line
      const st = win.stats(s.key);
      if (Number.isFinite(st.mean)) {
        x.setLineDash([3, 3]); x.globalAlpha = 0.5; x.beginPath(); x.moveTo(L, Y(st.mean)); x.lineTo(R, Y(st.mean)); x.stroke();
        x.setLineDash([]); x.globalAlpha = 1;
      }
    }
    // playhead
    const px = X(f);
    x.strokeStyle = '#ffffff'; x.globalAlpha = 0.8; x.lineWidth = 1;
    x.beginPath(); x.moveTo(px, T); x.lineTo(px, B); x.stroke(); x.globalAlpha = 1;
  }
}
