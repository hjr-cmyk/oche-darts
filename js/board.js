/* Board geometry: scoring, homography, lens. Pure functions, no DOM.
   Board space: millimetres, bull = (0,0), x to the right, y up, 20 at the top.
   Loaded by the page, by the vision worker and by the Node tests. */
(function (root) {
  'use strict';
  const SECTORS = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5];
  // WDF radii in mm. Bull wires vary slightly between makers (32-34 / 12.7-14 mm).
  const R = { doubleOuter: 170, doubleInner: 160, tripleOuter: 107, tripleInner: 97, bullOuter: 16, bullInner: 6.5, board: 225.5 };

  function dart(mult, base) {
    if (!mult || !base) return { label: 'Miss', points: 0, mult: 0, base: 0 };
    if (base === 25) return mult === 2 ? { label: 'Bull', points: 50, mult: 2, base: 25 } : { label: '25', points: 25, mult: 1, base: 25 };
    return { label: (mult === 3 ? 'T' : mult === 2 ? 'D' : '') + base, points: mult * base, mult, base };
  }

  function scoreAt(x, y) {
    const r = Math.hypot(x, y);
    if (!(r <= R.doubleOuter)) return dart(0, 0);
    if (r <= R.bullInner) return dart(2, 25);
    if (r <= R.bullOuter) return dart(1, 25);
    const deg = (Math.atan2(x, y) * 180 / Math.PI + 369) % 360;
    const base = SECTORS[Math.floor(deg / 18) % 20];
    if (r >= R.doubleInner) return dart(2, base);
    if (r >= R.tripleInner && r <= R.tripleOuter) return dart(3, base);
    return dart(1, base);
  }

  /* Distance in mm to the closest scoring wire and what lies on its other side. */
  function nearestWire(x, y) {
    const here = scoreAt(x, y), r = Math.hypot(x, y), th = Math.atan2(x, y);
    let best = { mm: Infinity, other: null };
    const consider = (mm, px, py) => {
      if (mm >= best.mm) return;
      const o = scoreAt(px, py);
      if (o.label !== here.label) best = { mm, other: o };
    };
    for (const w of [R.bullInner, R.bullOuter, R.tripleInner, R.tripleOuter, R.doubleInner, R.doubleOuter]) {
      const t = r > w ? w - 0.3 : w + 0.3;
      consider(Math.abs(r - w), t * Math.sin(th), t * Math.cos(th));
    }
    if (r > R.bullOuter && r < R.doubleOuter) {
      const deg = ((th * 180 / Math.PI + 9) % 18 + 18) % 18;
      const d = deg < 9 ? -deg : 18 - deg;
      const mm = r * Math.sin(Math.abs(d) * Math.PI / 180);
      const t2 = th + (d + Math.sign(d || 1) * 0.3) * Math.PI / 180;
      consider(mm, r * Math.sin(t2), r * Math.cos(t2));
    }
    return best;
  }

  /* The eight landmarks the network looks for: sector borders on the outer double wire. */
  const LANDMARKS = [[18, 4], [4, 13], [10, 15], [15, 2], [7, 16], [16, 8], [14, 9], [9, 12]].map(([a, b]) => {
    const i = SECTORS.indexOf(a), j = SECTORS.indexOf(b), t = (i + j) / 2 * 18 * Math.PI / 180;
    return [R.doubleOuter * Math.sin(t), R.doubleOuter * Math.cos(t)];
  });

  function project(h, x, y) {
    const w = h[6] * x + h[7] * y + h[8];
    return [(h[0] * x + h[1] * y + h[2]) / w, (h[3] * x + h[4] * y + h[5]) / w];
  }
  function invert(m) {
    const [a, b, c, d, e, f, g, h, i] = m, A = e * i - f * h, B = f * g - d * i, C = d * h - e * g, det = a * A + b * B + c * C;
    if (!isFinite(det) || Math.abs(det) < 1e-14) return null;
    return [A, c * h - b * i, b * f - c * e, B, a * i - c * g, c * d - a * f, C, b * g - a * h, a * e - b * d].map(v => v / det);
  }
  function solve(A, b) {
    const n = b.length, M = A.map((r, i) => [...r, b[i]]);
    for (let p = 0; p < n; p++) {
      let q = p;
      for (let r = p + 1; r < n; r++) if (Math.abs(M[r][p]) > Math.abs(M[q][p])) q = r;
      if (Math.abs(M[q][p]) < 1e-12) return null;
      [M[p], M[q]] = [M[q], M[p]];
      for (let r = 0; r < n; r++) {
        if (r === p) continue;
        const f = M[r][p] / M[p][p];
        for (let c = p; c <= n; c++) M[r][c] -= f * M[p][c];
      }
    }
    return M.map((r, i) => r[n] / r[i]);
  }
  /* Weighted least squares through all given pairs (4 pairs: exact). src ~ [0,1], dst in mm / 170. */
  function fit(src, dst, w) {
    const A = Array.from({ length: 8 }, () => new Array(8).fill(0)), b = new Array(8).fill(0);
    const add = (row, v, k) => { for (let i = 0; i < 8; i++) { b[i] += k * row[i] * v; for (let j = 0; j < 8; j++) A[i][j] += k * row[i] * row[j]; } };
    for (let i = 0; i < src.length; i++) {
      const [x, y] = src[i], u = dst[i][0] / 170, v = dst[i][1] / 170, k = w ? w[i] : 1;
      add([x, y, 1, 0, 0, 0, -u * x, -u * y], u, k);
      add([0, 0, 0, x, y, 1, -v * x, -v * y], v, k);
    }
    const s = solve(A, b);
    return s && [s[0] * 170, s[1] * 170, s[2] * 170, s[3] * 170, s[4] * 170, s[5] * 170, s[6], s[7], 1];
  }
  function combos(n, k) {
    const out = [], cur = [];
    (function go(s) { if (cur.length === k) { out.push(cur.slice()); return; } for (let i = s; i < n; i++) { cur.push(i); go(i + 1); cur.pop(); } })(0);
    return out;
  }
  /* Exhaustive consensus over 4-subsets, then a refit through every inlier. */
  function homography(points, tolMm) {
    const tol = tolMm || 4;
    if (points.length < 4) return null;
    const src = points.map(p => [p.x, p.y]), dst = points.map(p => LANDMARKS[p.cls]);
    const err = h => src.map((s, i) => { const q = project(h, s[0], s[1]); return Math.hypot(q[0] - dst[i][0], q[1] - dst[i][1]); });
    let best = null;
    for (const c of combos(src.length, 4)) {
      const h = fit(c.map(i => src[i]), c.map(i => dst[i]));
      if (!h) continue;
      const e = err(h), inl = e.map((v, i) => v <= tol ? i : -1).filter(i => i >= 0);
      const mean = inl.reduce((s, i) => s + e[i], 0) / (inl.length || 1);
      if (!best || inl.length > best.inl.length || (inl.length === best.inl.length && mean < best.mean)) best = { h, inl, mean };
    }
    if (!best || best.inl.length < Math.min(5, src.length)) return null;
    const h = fit(best.inl.map(i => src[i]), best.inl.map(i => dst[i])) || best.h;
    const e = err(h);
    return { h, inliers: best.inl.length, rms: Math.sqrt(best.inl.reduce((s, i) => s + e[i] * e[i], 0) / best.inl.length) };
  }

  /* One-parameter radial lens model around the image centre, coordinates scaled by the half diagonal. */
  function undistort(x, y, k, aspect) {
    if (!k) return [x, y];
    const ax = aspect || 1, n = Math.hypot(ax, 1) / 2, dx = (x - 0.5) * ax / n, dy = (y - 0.5) / n;
    let ux = dx, uy = dy;
    for (let i = 0; i < 8; i++) { const s = 1 + k * (ux * ux + uy * uy); ux = dx / s; uy = dy / s; }
    return [0.5 + ux * n / ax, 0.5 + uy * n];
  }
  function distort(x, y, k, aspect) {
    if (!k) return [x, y];
    const ax = aspect || 1, n = Math.hypot(ax, 1) / 2, dx = (x - 0.5) * ax / n, dy = (y - 0.5) / n, s = 1 + k * (dx * dx + dy * dy);
    return [0.5 + dx * s * n / ax, 0.5 + dy * s * n];
  }

  const Board = { SECTORS, R, LANDMARKS, dart, scoreAt, nearestWire, project, invert, homography, undistort, distort };
  root.Board = Board;
  if (typeof module !== 'undefined') module.exports = Board;
})(typeof self !== 'undefined' ? self : globalThis);
