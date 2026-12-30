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

  /* Where the camera stands, as an angle in the view's own picture (0 = right, clockwise). The near side of the board looks bigger. */
  function cameraAngle(h, view, W, H) {
    const inv = Board.invert(h), px = (x, y) => { const q = Board.project(inv, x, y); return [q[0] * W, q[1] * H]; };
    const jac = (x, y) => { const a = px(x + 1, y), b = px(x - 1, y), c = px(x, y + 1), d = px(x, y - 1); return [(a[0] - b[0]) / 2, (c[0] - d[0]) / 2, (a[1] - b[1]) / 2, (c[1] - d[1]) / 2]; };
    const [a, b, c, d] = jac(0, 0), t = 0.5 * Math.atan2(2 * (a * b + c * d), a * a + c * c - b * b - d * d) + Math.PI / 2; // the foreshortened direction
    let x = 60 * Math.cos(t), y = 60 * Math.sin(t); const size = j => Math.abs(j[0] * j[3] - j[1] * j[2]);
    if (size(jac(x * 1.6, y * 1.6)) < size(jac(-x * 1.6, -y * 1.6))) { x = -x; y = -y; }
    const back = Board.invert(view), p = Board.project(back, x, y), o = Board.project(back, 0, 0);
    return Math.atan2(p[1] - o[1], p[0] - o[0]);
  }
  /* The same view, turned so that the camera stands on the right: the tip is then always the right end of a dart. */
  function cameraRight(h, view, W, H) {
    const t = cameraAngle(h, view, W, H), c = Math.cos(t), s = Math.sin(t);
    return mul(view, [c, -s, 0.5 - 0.5 * c + 0.5 * s, s, c, 0.5 - 0.5 * s - 0.5 * c, 0, 0, 1]);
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

  /* Exposure and white balance of a view, in place: a living room at night becomes as bright and neutral as the pictures
     the networks learned from. Measured per colour on the board itself; bright pictures stay as they are. */
  function daylight(px, w, hgt) {
    const H = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)], cx = w / 2, cy = hgt / 2, R = Math.min(w, hgt) * 0.36; let n = 0;
    for (let y = 0; y < hgt; y += 3) for (let x = 0; x < w; x += 3) { if ((x - cx) ** 2 + (y - cy) ** 2 > R * R) continue; const i = (y * w + x) * 4; H[0][px[i]]++; H[1][px[i + 1]]++; H[2][px[i + 2]]++; n++; }
    const at = (h, q) => { let s = 0, v = 0; while (v < 255 && (s += h[v]) < n * q) v++; return v; };
    const lo = H.map(h => at(h, 0.02)), hi = H.map(h => at(h, 0.93)), goal = [222, 208, 186], T = [];
    for (let c = 0; c < 3; c++) {
      const k = Math.max(1, Math.min(6, (goal[c] - 14) / Math.max(12, hi[c] - lo[c]))), base = k > 1 ? Math.max(0, lo[c] - 14 / k) : 0, t = new Uint8ClampedArray(256);
      for (let v = 0; v < 256; v++) t[v] = (v - base) * k;
      T.push(t);
    }
    for (let i = 0; i < px.length; i += 4) { px[i] = T[0][px[i]]; px[i + 1] = T[1][px[i + 1]]; px[i + 2] = T[2][px[i + 2]]; }
    return px;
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

  const Warp = { daylight, cameraAngle, cameraRight, mul, norm, quad, pose, uprightView, sample, parity, rotate };
  root.Warp = Warp;
  if (typeof module !== 'undefined') module.exports = Warp;
})(typeof self !== 'undefined' ? self : globalThis);
