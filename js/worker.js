/* Vision worker: runs the networks off the main thread so the scoreboard never stutters.
   Three networks share the work:
     s_960    (InstaDarts, AGPL-3.0)  finds eight wire crossings of the board, and dart tips in a single picture
     numbers  (own, trained for this) reads the number ring, so that a tilted phone does not take the 12 for the 20
     newdart  (own, trained for this) compares two pictures of the board and marks the tip of every added dart
   Messages in: load, infer, locate, refine, begin, look, accept. Every answer carries the id of its question. */
'use strict';
const SIZE = 960, MODEL_BYTES = 2385908;
let model = null, backend = '', input = new Float32Array(SIZE * SIZE * 3), chain = Promise.resolve();

self.onmessage = e => {
  const m = e.data;
  chain = chain.then(() => ({ load, infer, locate, refine, begin, look, accept }[m.type])(m)).catch(err => {
    postMessage({ type: 'error', id: m.id, stage: m.type, message: String(err && err.message || err) });
  });
};

let diffNet = null, numNet = null;
async function download(url, onPart) {
  const r = await fetch(url);
  if (!r.ok) throw new Error('download ' + r.status);
  if (!onPart || !r.body) return new Uint8Array(await r.arrayBuffer());
  const total = +r.headers.get('content-length') || MODEL_BYTES, rd = r.body.getReader(), parts = [];
  let n = 0;
  for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); n += value.length; onPart(Math.min(1, n / total)); }
  const all = new Uint8Array(n); let o = 0; for (const p of parts) { all.set(p, o); o += p.length; }
  return all;
}

async function load(m) {
  importScripts(m.base + 'vendor/litert.js', m.base + 'js/board.js', m.base + 'js/warp.js');
  const step = text => postMessage({ type: 'progress', text });
  step('runtime');
  self.Module = { locateFile: f => m.base + 'vendor/' + f };
  await LiteRT.loadLiteRt(m.base + 'vendor/');
  step('model');
  const [own, num] = await Promise.all([download(m.base + 'model/newdart.tflite'), download(m.base + 'model/numbers.tflite')]);
  const bytes = await download(m.modelUrl, f => postMessage({ type: 'progress', text: 'model', part: f }));
  diffNet = await LiteRT.loadAndCompile(own, { accelerator: 'wasm' });
  numNet = await LiteRT.loadAndCompile(num, { accelerator: 'wasm' });
  const order = m.prefer === 'wasm' ? ['wasm'] : ['webgpu', 'wasm'];
  let last;
  for (const acc of order) {
    try {
      if (acc === 'webgpu') {
        if (!(self.navigator && navigator.gpu)) throw new Error('no WebGPU');
        if (!LiteRT.getWebGpuDevice()) {
          const a = await navigator.gpu.requestAdapter();
          if (!a) throw new Error('no WebGPU adapter');
          LiteRT.setWebGpuDevice(await a.requestDevice());
        }
      }
      step(acc);
      model = await LiteRT.loadAndCompile(bytes, { accelerator: acc });
      backend = acc;
      // A GPU driver can return plausible nonsense without an error. A photo with a known board decides
      // whether the graphics chip may be used; otherwise the slower, exact path takes over.
      const t0 = performance.now(), good = await proof(m.base);
      if (good === false && acc !== order[order.length - 1]) throw new Error('self-test failed on ' + acc);
      const t1 = performance.now();
      await run(new Uint8ClampedArray(SIZE * SIZE * 4));
      postMessage({ type: 'ready', backend, warmMs: Math.round(performance.now() - t1), firstMs: Math.round(t1 - t0), verified: good });
      return;
    } catch (err) {
      last = err;
      try { model && model.delete && model.delete(); } catch (_) { /* gone already */ }
      model = null;
    }
  }
  throw last || new Error('no backend');
}

async function proof(base) {
  let px;
  try {
    const bmp = await createImageBitmap(await (await fetch(base + 'model/check.jpg')).blob()), c = new OffscreenCanvas(SIZE, SIZE).getContext('2d');
    c.drawImage(bmp, 0, 0, SIZE, SIZE); px = c.getImageData(0, 0, SIZE, SIZE).data;
  } catch (_) { await run(new Uint8ClampedArray(SIZE * SIZE * 4)); return null; } // cannot be checked here
  const g = Board.homography(decode(await run(px)).board.filter(k => k.p > 0.5), 6);
  return !!g && g.inliers >= 6;
}

async function run(px) {
  const n = SIZE * SIZE;
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    input[i] = px[j] / 255; input[n + i] = px[j + 1] / 255; input[2 * n + i] = px[j + 2] / 255;
  }
  let t = new LiteRT.Tensor(input, [1, 3, SIZE, SIZE]);
  if (backend === 'webgpu') t = await t.moveTo('webgpu');
  let outs;
  try { outs = await model.run(t); } finally { t.delete(); }
  const list = Array.from(outs);
  const arrays = await Promise.all(list.map(async o => {
    const c = o.accelerator === 'wasm' ? o : await o.moveTo('wasm');
    const a = c.toTypedArray().slice();
    c.delete();
    return a;
  }));
  return arrays;
}

/* Two outputs: [10,N] = 8 landmark scores + x + y, and [3,N] = tip score + x + y. */
function decode(arr) {
  const ns = arr.map(a => a.length);
  const single = arr[0], multi = arr[1];
  const nS = ns[0] / 10, nM = ns[1] / 3, board = [], tips = [];
  for (let c = 0; c < 8; c++) {
    let bi = 0, bs = -1;
    for (let i = 0; i < nS; i++) { const s = single[c * nS + i]; if (s > bs) { bs = s; bi = i; } }
    if (bs >= 0.1) board.push({ cls: c, x: single[8 * nS + bi], y: single[9 * nS + bi], p: bs });
  }
  for (let i = 0; i < nM; i++) if (multi[i] >= 0.1) tips.push({ x: multi[nM + i], y: multi[2 * nM + i], p: multi[i] });
  tips.sort((a, b) => b.p - a.p);
  let mx = 0;
  for (const k of [...board, ...tips]) mx = Math.max(mx, Math.abs(k.x), Math.abs(k.y));
  if (mx > 2) for (const k of [...board, ...tips]) { k.x /= SIZE; k.y /= SIZE; }
  const kept = [];
  for (const t of tips) if (kept.length < 24 && !kept.some(k => Math.hypot(k.x - t.x, k.y - t.y) < 0.004)) kept.push(t);
  return { board, tips: kept };
}

async function infer(m) {
  if (!model) throw new Error('model not loaded');
  const t = performance.now();
  const d = decode(await run(new Uint8ClampedArray(m.buf)));
  postMessage({ type: 'result', id: m.id, board: d.board, tips: d.tips, ms: Math.round(performance.now() - t) });
}

/* Net on a view of the frame. Keypoints come back in frame coordinates (0..1) and in board mm. */
let viewBuf = null;
async function viewNet(frame, toFrame, h) {
  viewBuf = Warp.daylight(Warp.sample(frame, toFrame, SIZE, SIZE, viewBuf), SIZE, SIZE);
  const d = decode(await run(viewBuf));
  for (const k of [...d.board, ...d.tips]) {
    const f = Board.project(toFrame, k.x, k.y); k.x = f[0]; k.y = f[1];
    if (h) { const q = Board.project(h, f[0], f[1]); k.mx = q[0]; k.my = q[1]; }
  }
  return d;
}
const cropView = (W, H, cx, cy, side, rot) => { // square crop, optionally rotated, as output->frame map
  const c = Math.cos(rot) * side, s = Math.sin(rot) * side;
  return [c / W, -s / W, (cx - c / 2 + s / 2) / W, s / H, c / H, (cy - s / 2 - c / 2) / H, 0, 0, 1];
};
function solveBoard(pts, W, H, minP, tol) {
  // Fit in pixel-proportional units, otherwise tall frames weigh x and y differently.
  const g = Board.homography(pts.filter(p => p.p >= minP), tol);
  if (!g) return null;
  const inv = Board.invert(g.h); if (!inv) return null;
  // Reject mirrored or absurd solutions: bull inside the frame, right-handed, sane size.
  const px = (x, y) => { const q = Board.project(inv, x, y); return [q[0] * W, q[1] * H]; };
  const c = px(0, 0), u = px(0, 100), r = px(100, 0);
  const cross = (r[0] - c[0]) * (u[1] - c[1]) - (r[1] - c[1]) * (u[0] - c[0]);
  if (!(cross < 0) || c[0] < 0 || c[1] < 0 || c[0] > W || c[1] > H) return null;
  if (Math.sqrt(-cross) < 0.05 * Math.min(W, H)) return null;
  return g;
}
async function uprightPass(frame, h) {
  const v = Warp.uprightView(h, frame.width, frame.height);
  if (!v) return null;
  const d = await viewNet(frame, Warp.mul(Board.invert(h), v), h);
  d.fit = solveBoard(d.board, frame.width, frame.height, 0.5, 4);
  return d;
}
/* Largest distance in mm between two poses, measured at the four ends of the board. */
const shift = (a, b) => { const inv = Board.invert(b); return Math.max(...[[0, 150], [150, 0], [0, -150], [-150, 0]].map(p => { const q = Board.project(a, ...Board.project(inv, ...p)); return Math.hypot(q[0] - p[0], q[1] - p[1]); })); };
async function settle(frame, h, rounds) {
  const from = h; let best = null;
  for (let i = 0; i < rounds; i++) {
    const d = await uprightPass(frame, h);
    if (!d || !d.fit) break;
    const conf = d.board.reduce((s, k) => s + k.p, 0);
    const moved = shift(d.fit.h, h);
    best = { h: d.fit.h, inliers: d.fit.inliers, rms: d.fit.rms, conf, tips: d.tips, moved, total: shift(d.fit.h, from) };
    h = d.fit.h;
    if (moved < 1 && i > 0) break;
  }
  return best;
}
async function locateBoard(frame) {
  const W = frame.width, H = frame.height, mx = Math.max(W, H), mn = Math.min(W, H), tried = [];
  const tall = H >= W, at = f => tall ? [W / 2, H * f] : [W * f, H / 2];
  const plan = [[...at(0.5), mn, 0], [...at(0.5), mx, 0]];
  for (const f of [0.32, 0.68]) plan.push([...at(f), mn, 0]);
  for (const r of [0.45, -0.45]) plan.push([...at(0.5), mn * 1.15, r]);
  plan.push([...at(0.5), mn * 0.6, 0]);
  for (const f of [0.32, 0.68]) for (const r of [0.45, -0.45]) plan.push([...at(f), mn * 1.1, r]);
  let runs = 0;
  for (const [cx, cy, side, rot] of plan) {
    const d = await viewNet(frame, cropView(W, H, cx, cy, side, rot)); runs++;
    const g = solveBoard(d.board, W, H, 0.4, 8);
    if (!g || g.inliers < 4) continue;
    let s = await settle(frame, g.h, 3); runs += 2;
    if (!s || s.inliers < 6) continue;
    let par = Warp.parity(frame, s.h);
    if (par.score < -0.1) { // numbers one sector off: try both neighbours, keep the one the net likes
      const alt = [];
      for (const k of [1, -1]) { const a = await settle(frame, Warp.rotate(s.h, k), 2); runs += 2; if (a && Warp.parity(frame, a.h).score > 0.1) alt.push(a); }
      alt.sort((a, b) => b.conf - a.conf);
      if (alt[0]) { s = alt[0]; par = Warp.parity(frame, s.h); }
    }
    s.parity = par.score; s.runs = runs; s.rot = Warp.pose(s.h, W, H).rot;
    tried.push(s);
    if (s.inliers >= 7 && s.parity > 0.1 && s.rms < 2.5) break;
  }
  tried.sort((a, b) => (b.parity > 0.1) - (a.parity > 0.1) || b.inliers - a.inliers || b.conf - a.conf);
  return tried[0] || null;
}
const frameOf = m => ({ data: new Uint8ClampedArray(m.buf), width: m.width, height: m.height });
async function locate(m) {
  const t = performance.now(), frame = frameOf(m), s = await locateBoard(frame);
  postMessage({ type: 'located', id: m.id, found: s && s.parity > 0.1 ? s : null, near: s, ms: Math.round(performance.now() - t) });
}
/* Sharpen a known or hand-made pose. Labels are read in the upright view, so the given rotation is kept. */
const N = 48, rings = new Float32Array(20 * N * N);
/* Which number is on top? Every one of the 20 number fields is read on its own, then all ways to turn the
   board are compared (the colours already rule out odd ones). Returns the turn in sectors and how clear it is. */
async function numbers(frame, h) {
  const inv = Board.invert(h), half = 31;
  for (let i = 0; i < 20; i++) {
    const a = i * Math.PI / 10, s = Math.sin(a), c = Math.cos(a), S = 2 * half;
    const px = Warp.sample(frame, Warp.mul(inv, [c * S, -s * S, s * 207 - c * half + s * half, -s * S, -c * S, c * 207 + s * half + c * half, 0, 0, 1]), 2 * N, 2 * N);
    let m = 0, q = 0; const o = i * N * N;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      let v = 0; for (const k of [0, 4, 8 * N, 8 * N + 4]) { const j = (y * 4 * N + 2 * x) * 4 + k; v += px[j] * .299 + px[j + 1] * .587 + px[j + 2] * .114; }
      v /= 4; rings[o + y * N + x] = v; m += v; q += v * v;
    }
    m /= N * N; const d = Math.sqrt(Math.max(0, q / (N * N) - m * m)) + 4;
    for (let k = 0; k < N * N; k++) rings[o + k] = (rings[o + k] - m) / d;
  }
  const t = new LiteRT.Tensor(rings, [20, N, N, 1]); let out; try { out = await numNet.run(t); } finally { t.delete(); }
  const r = Array.from(out)[0], v = r.toTypedArray().slice(); r.delete();
  const score = [];
  for (let k = 0; k < 20; k += 2) {
    let s = 0;
    for (let i = 0; i < 20; i++) { let z = 0; const top = Math.max(...v.subarray(i * 20, i * 20 + 20)); for (let n = 0; n < 20; n++) z += Math.exp(v[i * 20 + n] - top); s += v[i * 20 + Board.SECTORS[(i + k) % 20] - 1] - top - Math.log(z); }
    score.push(s);
  }
  return score;
}
async function refine(m) {
  const frame = frameOf(m), s = await settle(frame, m.h, m.rounds || 2);
  const ok = s && s.inliers >= 6 && s.total < (m.reach || 25);
  const tips = ok ? tipsOnBoard(s.tips) : null;
  if (ok) prep = tips.length ? null : { frame, h: s.h, at: performance.now() }; // an empty board, ready to compare with
  const read = ok && m.read ? await numbers(frame, s.h) : null;
  postMessage({ type: 'refined', read, id: m.id, found: ok ? Object.assign(s, { parity: Warp.parity(frame, s.h).score, tips }) : null });
}
const tipsOnBoard = tips => tips.filter(t => t.p > 0.5 && Math.hypot(t.mx, t.my) < 215).map(t => ({ x: t.mx, y: t.my, p: t.p }));

/* ---- darts by comparison ----
   One fixed view per camera pose, 512 px wide, turned so that the camera stands on the right. The network sees its inner 416 px (the board)
   of both pictures, blue-green-red as in training, first the new picture, then the old one. */
const V = 512, C = 416, M = (V - C) / 2;
let prep = null, view = null, ref = null, empty = null, last = null, pose = null, ahead = null, checked = 0;
function shot(frame, h) {
  const px = Warp.daylight(Warp.sample(frame, Warp.mul(Board.invert(h), view), V, V), V, V), out = new Float32Array(C * C * 3);
  for (let y = 0, o = 0; y < C; y++) for (let x = 0, i = ((y + M) * V + M) * 4; x < C; x++, i += 4, o += 3) { out[o] = px[i + 2] / 255; out[o + 1] = px[i + 1] / 255; out[o + 2] = px[i] / 255; }
  return out;
}
const both = new Float32Array(C * C * 6);
/* Darts that are in `now` but not in `before`, in board mm. */
async function added(now, before, min) {
  for (let i = 0, o = 0; i < now.length; i += 3, o += 6) { both[o] = now[i]; both[o + 1] = now[i + 1]; both[o + 2] = now[i + 2]; both[o + 3] = before[i]; both[o + 4] = before[i + 1]; both[o + 5] = before[i + 2]; }
  const t = new LiteRT.Tensor(both, [1, C, C, 6]);
  let out;
  try { out = await diffNet.run(t); } finally { t.delete(); }
  const o = Array.from(out)[0], map = o.toTypedArray().slice(); o.delete();
  return peaks(map, C / 2, min, 3).map(k => { const q = Board.project(view, (k.x * 2 + M) / V, (k.y * 2 + M) / V); return { x: q[0], y: q[1], p: k.p }; });
}
function peaks(map, n, min, apart) {
  const all = [];
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const v = map[y * n + x]; if (v < min) continue;
    let top = true;
    for (let j = -1; j <= 1 && top; j++) for (let i = -1; i <= 1; i++) { const q = y + j, r = x + i; if (q >= 0 && r >= 0 && q < n && r < n && map[q * n + r] > v) { top = false; break; } }
    if (!top) continue;
    let sx = 0, sy = 0, w = 0;
    for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) { const q = y + j, r = x + i; if (q < 0 || r < 0 || q >= n || r >= n) continue; const e = map[q * n + r]; sx += e * r; sy += e * q; w += e; }
    all.push({ x: sx / w + 0.5, y: sy / w + 0.5, p: v });
  }
  all.sort((a, b) => b.p - a.p);
  const keep = []; for (const k of all) if (keep.length < 4 && !keep.some(q => Math.hypot(q.x - k.x, q.y - k.y) < apart)) keep.push(k);
  return keep;
}
const changed = (a, b) => { let n = 0, k = 0; for (let i = 1; i < a.length; i += 21, k++) if (Math.abs(a[i] - b[i]) > 0.16) n++; return n / k; };
/* How different two pictures are, without counting noise. */
const apart = (a, b) => { let s = 0; for (let i = 1; i < a.length; i += 6) { const d = Math.abs(a[i] - b[i]) - 0.07; if (d > 0) s += d; } return s; };
/* Start of scoring with a confirmed pose. */
async function begin(m) {
  pose = m.h; ref = empty = last = ahead = null; checked = 0;
  view = Warp.cameraRight(pose, Warp.uprightView(pose, m.width, m.height), m.width, m.height);
  // The board was seen empty while aiming: a dart thrown right after "start" is then a new dart, not the background.
  if (prep && performance.now() - prep.at < 60000 && shift(prep.h, pose) < 30) ref = empty = shot(prep.frame, prep.h);
  prep = null;
  postMessage({ type: 'begun', id: m.id });
}
async function look(m) {
  const t = performance.now(), frame = frameOf(m);
  const hidden = why => postMessage({ type: 'looked', id: m.id, covered: true, why, ms: Math.round(performance.now() - t) });
  let moved = 0, h = pose, single = [], sure = false;
  // The big network checks that the board is still where it was. Without a graphics chip it takes a second
  // or more, so there it only runs now and then; the comparison below is quick everywhere.
  if (backend === 'webgpu' || !ref || t - checked > 20000) {
    const d = await uprightPass(frame, pose), fit = d && d.fit;
    if (!fit || fit.inliers < 6 || fit.rms > 4) return hidden('board');
    checked = performance.now();
    // The phone moved a little: follow. It moved a lot: follow once two looks agree on the new place.
    moved = shift(fit.h, pose);
    if (moved > 1.2) {
      if (moved > 6 && (!ahead || shift(fit.h, ahead) >= 2.5)) { ahead = fit.h; checked = 0; return postMessage({ type: 'looked', id: m.id, moving: true, moved, ms: Math.round(performance.now() - t) }); }
      h = pose = fit.h;
    }
    ahead = null;
    single = tipsOnBoard(d.tips); sure = true;
  }
  last = shot(frame, h);
  // Much of the picture is different: a body or a hand, unless the big network still sees the whole board (then the light changed).
  if (ref && !sure && changed(last, ref) > 0.3) { checked = 0; return hidden('change'); }
  const res = { type: 'looked', id: m.id, h, moved, single, tips: [], gone: 0, seen: single.length };
  if (ref) {
    res.tips = await added(last, ref, 0.15);
    const hit = res.tips.some(q => q.p >= 0.25);
    // Without the big network: ask it after all when the new dart is so close to a wire that a second opinion counts,
    // or when no picture of the empty board exists to tell whether the darts are still there.
    if (!sure && ((m.occupied && !empty) || res.tips.some(q => q.p >= 0.25 && Board.nearestWire(q.x, q.y).mm < 5))) { const d = await uprightPass(frame, h); if (d) { res.single = single = tipsOnBoard(d.tips); res.seen = single.length; } }
    // Neither the big network nor the comparison with the empty board sees a dart: the board is empty.
    if (m.occupied && empty && !single.length) {
      res.seen = (await added(last, empty, 0.3)).length;
      if (!res.seen && apart(last, ref) < apart(last, empty) && !(await added(ref, last, 0.15)).length) res.seen = 1; // still closer to the picture with darts and nothing has vanished: a faint dart, nobody has pulled
      if (!res.seen) res.tips = [];
    }
    else if (hit) res.seen = Math.max(1, res.seen);
    if (m.occupied && hit && res.seen) for (const g of res.back = await added(ref, last, 0.1)) { // a dart left its place: pushed aside by the new one, or pulled
      if (g.p < 0.4) continue;
      const k = res.tips.findIndex(q => Math.hypot(q.x - g.x, q.y - g.y) < 14);
      if (k >= 0) res.tips.splice(k, 1); else res.gone++;
    }
  }
  if (!ref) { ref = last; if (!single.length) empty = last; }
  res.ms = Math.round(performance.now() - t);
  postMessage(res);
}
/* The page has dealt with the last look: it becomes the picture to compare with. */
async function accept(m) { if (last) { ref = last; if (m.empty) empty = last; } }
