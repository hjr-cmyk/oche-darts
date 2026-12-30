/* Image views for the vision worker. All functions take a frame {data,width,height} (RGBA) and a
   homography h that maps normalised frame coordinates (0..1) to board millimetres. */
(function (root) {
  'use strict';
  const Board = root.Board || (typeof require !== 'undefined' ? require('./board.js') : null);
  const mul = (a, b) => { const r = []; for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) r.push(a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j]); return r; };
  const norm = m => m.map(v => v / m[8]);

  function quad(src, dst) { // exact homography through four pairs
    const A = [], b = [];
    src.forEach(([x, y], i) => { const [u, v] = dst[i]; A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u); A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v); });
    const n = 8, M = A.map((r, i) => [...r, b[i]]);
    for (let p = 0; p < n; p++) {
      let q = p; for (let r = p + 1; r < n; r++) if (Math.abs(M[r][p]) > Math.abs(M[q][p])) q = r;
      if (Math.abs(M[q][p]) < 1e-12) return null;
      [M[p], M[q]] = [M[q], M[p]];
      for (let r = 0; r < n; r++) { if (r === p) continue; const f = M[r][p] / M[p][p]; for (let c = p; c <= n; c++) M[r][c] -= f * M[p][c]; }
    }
    return [...M.map((r, i) => r[n] / r[i]), 1];
  }

  /* Pose summary of the board inside the frame: centre and up-direction in pixels, tilt. */
  function pose(h, W, H) {
    const inv = Board.invert(h), px = (x, y) => { const q = Board.project(inv, x, y); return [q[0] * W, q[1] * H]; };
    const c = px(0, 0), u = px(0, 150);
    return { inv, px, c, rot: Math.atan2(u[0] - c[0], -(u[1] - c[1])) };
  }

  /* A view is a homography from the output square (0..1) to board mm: upright, centred on the bull and
     blended halfway between the camera's perspective and a straight frontal look. */
  function uprightView(h, W, H, mix, R) {
    mix = mix == null ? 0.5 : mix; R = R || 228;
    const p = pose(h, W, H), ca = Math.cos(-p.rot), sa = Math.sin(-p.rot), cor = [[-R, R], [R, R], [R, -R], [-R, -R]];
    const P = cor.map(([x, y]) => { const q = p.px(x * 0.75, y * 0.75), dx = q[0] - p.c[0], dy = q[1] - p.c[1]; return [(ca * dx - sa * dy) / 0.75, (sa * dx + ca * dy) / 0.75]; });
    const ext = Math.max(...P.flat().map(Math.abs));
    const Q = P.map((q, i) => [0.5 + 0.5 * (mix * cor[i][0] / R + (1 - mix) * q[0] / ext), 0.5 + 0.5 * (-mix * cor[i][1] / R + (1 - mix) * q[1] / ext)]);
    const k = quad(Q, cor.map(c => [c[0] / 170, c[1] / 170]));
    return k && k.map((v, i) => i < 6 ? v * 170 : v);
  }

  /* Bilinear resampling. m maps output (0..1) to frame (0..1). Outside the frame stays black. */
  function sample(frame, m, w, hgt, out) {
    const d = frame.data, W = frame.width, H = frame.height, stride = W * 4;
    out = out || new Uint8ClampedArray(w * hgt * 4);
    const ax = m[0] * W / w, bx = m[3] * H / w, cx = m[6] / w;
    for (let y = 0; y < hgt; y++) {
      const Y = (y + 0.5) / hgt, X0 = 0.5 / w;
      let nx = (m[0] * X0 + m[1] * Y + m[2]) * W, ny = (m[3] * X0 + m[4] * Y + m[5]) * H, nw = m[6] * X0 + m[7] * Y + m[8], o = y * w * 4;
      for (let x = 0; x < w; x++, o += 4, nx += ax, ny += bx, nw += cx) {
        const sx = nx / nw - 0.5, sy = ny / nw - 0.5, ix = Math.floor(sx), iy = Math.floor(sy);
        out[o + 3] = 255;
        if (ix < 0 || iy < 0 || ix >= W - 1 || iy >= H - 1) { out[o] = out[o + 1] = out[o + 2] = 0; continue; }
        const fx = sx - ix, fy = sy - iy, a = (1 - fx) * (1 - fy), b = fx * (1 - fy), c = (1 - fx) * fy, e = fx * fy, i = iy * stride + ix * 4, j = i + stride;
        out[o] = d[i] * a + d[i + 4] * b + d[j] * c + d[j + 4] * e;
        out[o + 1] = d[i + 1] * a + d[i + 5] * b + d[j + 1] * c + d[j + 5] * e;
        out[o + 2] = d[i + 2] * a + d[i + 6] * b + d[j + 2] * c + d[j + 6] * e;
      }
    }
    return out;
  }

  /* Colour check. +1: black/cream and red/green sit where they should; -1: one sector off. */
  function parity(frame, h) {
    const inv = Board.invert(h), W = frame.width, H = frame.height, d = frame.data;
    const at = (r, deg) => {
      const t = deg * Math.PI / 180, q = Board.project(inv, r * Math.sin(t), r * Math.cos(t)), x = Math.round(q[0] * W), y = Math.round(q[1] * H);
      if (x < 0 || y < 0 || x >= W || y >= H) return null;
      const i = (y * W + x) * 4; return [d[i], d[i + 1], d[i + 2]];
    };
    const med = a => { a.sort((x, y) => x - y); return a[a.length >> 1]; };
    const lum = [[], []], rg = [[], []];
    for (let s = 0; s < 20; s++) for (const off of [-4, 0, 4]) {
      for (const r of [70, 130, 145]) { const c = at(r, s * 18 + off); if (c) lum[s % 2].push(c[0] * 0.3 + c[1] * 0.59 + c[2] * 0.11); }
      for (const r of [102, 165]) { const c = at(r, s * 18 + off); if (c) rg[s % 2].push((c[0] - c[1]) / (c[0] + c[1] + 20)); }
    }
    if (lum[0].length < 40 || lum[1].length < 40) return { score: 0, light: 0, colour: 0 };
    const light = (med(lum[1]) - med(lum[0])) / (med(lum[1]) + med(lum[0]) + 1), colour = med(rg[0]) - med(rg[1]);
    return { score: light + colour, light, colour };
  }

  /* Turn the board model by n sectors: what was read as sector i is really sector i+n. */
  function rotate(h, sectors) {
    const t = sectors * 18 * Math.PI / 180, c = Math.cos(t), s = Math.sin(t);
    return mul([c, s, 0, -s, c, 0, 0, 0, 1], h);
  }

  const Warp = { mul, norm, quad, pose, uprightView, sample, parity, rotate };
  root.Warp = Warp;
  if (typeof module !== 'undefined') module.exports = Warp;
})(typeof self !== 'undefined' ? self : globalThis);
