/* Camera and eyes: opens the stream, waits until the picture is calm, asks the worker, reports to the game. */
(function (root) {
  'use strict';
  const base = new URL('.', document.baseURI).href;
  let hidden = 0, opening = 0, worker = null, ready = null, id = 0, stream = null, video = null, onProgress = null;
  const waiting = new Map();

  function ask(msg, transfer) {
    return new Promise((res, rej) => {
      if (!worker) return rej(new Error('Erkennung nicht geladen'));
      const k = ++id, slow = setTimeout(() => waiting.has(k) && crash('keine Antwort'), 25000), end = f => v => { clearTimeout(slow); f(v); };
      waiting.set(k, { res: end(res), rej: end(rej) }); worker.postMessage(Object.assign(msg, { id: k }), transfer || []);
    });
  }
  /* The worker died or hangs: free everybody who waits, so that the game goes on and the camera can be started again. */
  function crash(why) {
    if (!worker) return;
    worker.terminate(); worker = null; ready = null;
    for (const w of [...waiting.values()]) w.rej(new Error(why));
    waiting.clear();
    if (on) { close(); Vision.on.ended && Vision.on.ended(); }
  }
  function load(progress) {
    onProgress = progress;
    if (ready) return ready;
    ready = new Promise((res, rej) => {
      worker = new Worker(base + 'js/worker.js');
      worker.onerror = e => { const t = e.message || 'Worker'; rej(new Error(t)); crash(t); };
      worker.onmessage = e => {
        const m = e.data;
        if (m.type === 'progress') { onProgress && onProgress(m); return; }
        if (m.type === 'ready') { Vision.backend = m.backend; Vision.warmMs = m.warmMs; res(m); return; }
        if (m.type === 'error' && m.id == null) { rej(new Error(m.message)); return; }
        const w = waiting.get(m.id); if (!w) return;
        waiting.delete(m.id); m.type === 'error' ? w.rej(new Error(m.message)) : w.res(m);
      };
      worker.postMessage({ type: 'load', base, modelUrl: base + 'model/s_960.tflite', prefer: root.OCHE_BACKEND });
    });
    ready.catch(() => { ready = null; worker && worker.terminate(); worker = null; });
    return ready;
  }

  /* ---- stream ---- */
  async function open(v, facing) {
    close(); video = v; const mine = ++opening;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw Object.assign(new Error('no camera api'), { name: 'NotFoundError' });
    const got = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: facing }, width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } } });
    if (mine !== opening) { got.getTracks().forEach(t => t.stop()); return null; } // the player has left in the meantime
    stream = got; video.srcObject = stream;
    const track = stream.getVideoTracks()[0];
    track.addEventListener('ended', () => { if (stream && stream.getVideoTracks()[0] === track) { close(); Vision.on.ended && Vision.on.ended(); } });
    await video.play();
    for (let i = 0; i < 50 && !video.videoWidth; i++) await new Promise(r => setTimeout(r, 60));
    return track;
  }
  function close() { stop(); opening++; if (stream) for (const t of stream.getTracks()) t.stop(); stream = null; if (video) video.srcObject = null; }

  const full = document.createElement('canvas'), fctx = full.getContext('2d', { willReadFrequently: true });
  function grab() {
    const W = video.videoWidth, H = video.videoHeight, k = Math.min(1, 1920 / Math.max(W, H));
    const w = Math.round(W * k), h = Math.round(H * k);
    if (full.width !== w || full.height !== h) { full.width = w; full.height = h; }
    fctx.drawImage(video, 0, 0, w, h);
    return fctx.getImageData(0, 0, w, h);
  }
  const send = (type, extra) => { const f = grab(); return ask(Object.assign({ type, buf: f.data.buffer, width: f.width, height: f.height }, extra), [f.data.buffer]); };
  const locate = () => send('locate'), refine = (h, reach, read) => send('refine', { h, reach, read });

  /* ---- scoring loop ---- */
  let pose = null, on = false, loop = 0, tracker = new Tracker(), run = 0;
  const G = 176, small = document.createElement('canvas'), sctx = small.getContext('2d', { willReadFrequently: true });
  let grey = null, prev = null, seen = null, calm = 0, busy = false, lastLook = 0, again = false, misses = 0, box = null;

  function region() { // the board with its surround, in video pixels
    const inv = Board.invert(pose), W = video.videoWidth, H = video.videoHeight, xs = [], ys = [];
    for (let a = 0; a < 16; a++) { const q = Board.project(inv, 260 * Math.cos(a * Math.PI / 8), 260 * Math.sin(a * Math.PI / 8)); xs.push(q[0] * W); ys.push(q[1] * H); }
    const x0 = Math.max(0, Math.min(...xs)), y0 = Math.max(0, Math.min(...ys)), x1 = Math.min(W, Math.max(...xs)), y1 = Math.min(H, Math.max(...ys));
    box = [x0, y0, x1 - x0, y1 - y0]; small.width = G; small.height = Math.max(8, Math.round(G * box[3] / box[2]));
  }
  /* Share of pixels that changed, after taking out a change of exposure. */
  function change(a, b) {
    if (!a || !b || a.length !== b.length) return 1;
    let m = 0; for (let i = 0; i < a.length; i++) m += a[i] - b[i]; m /= a.length;
    let n = 0; for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i] - m) > 16) n++;
    return n / a.length;
  }
  function tick() {
    if (!on) return;
    if (!video || video.readyState < 2) return;
    sctx.drawImage(video, ...box, 0, 0, small.width, small.height);
    const d = sctx.getImageData(0, 0, small.width, small.height).data;
    grey = new Float32Array(d.length / 4); for (let i = 0, j = 0; j < d.length; i++, j += 4) grey[i] = d[j] * .3 + d[j + 1] * .59 + d[j + 2] * .11;
    const step = change(grey, prev); prev = grey;
    calm = step < 0.0025 ? calm + 1 : 0;
    if (step > 0.02) state('move');
    const now = performance.now(), moved = change(grey, seen) > 0.0012;
    // A restless picture (flickering light, swinging lamp) must not block scoring for ever.
    const still = calm >= 3 || (step < 0.02 && now - lastLook > 3500);
    if (!busy && still && (moved || again || now - lastLook > 3000)) look();
  }
  async function look() {
    busy = true; lastLook = performance.now(); seen = grey; again = false;
    const mine = run; let r;
    try { r = await send('look', { occupied: tracker.known.length > 0 || tracker.waitEmpty }); } catch (e) { busy = false; Vision.lastError = e; return; }
    busy = false;
    if (!on || mine !== run) return;
    Vision.last = r;
    if (r.moving) { again = true; return; }
    if (r.covered) { misses++; tracker.observe({ covered: true }); again = true; hidden = hidden || lastLook; state(lastLook - hidden > (Vision.waiting() ? 20000 : 8000) && misses > 5 ? 'lost' : 'covered'); return; }
    misses = 0;
    // Somebody stood at the board and left it empty, although no dart had been seen in this visit.
    if (r.seen === 0 && hidden && lastLook - hidden > 1200 && !Vision.waiting()) Vision.on.nothing();
    hidden = 0;
    if (r.moved > 1.2) { pose = r.h; region(); seen = prev = null; }
    const ev = tracker.observe({ tips: r.tips, single: r.single, seen: r.seen, gone: r.gone, back: r.back, room: Vision.on.room() });
    const darts = ev.filter(e => e.t === 'dart'), took = darts.length > 0, out = ev.find(e => e.t === 'pulled');
    for (const e of darts) e.pic = closeUp(r.h, e);
    keep(r, ev);
    if (took) Vision.on.darts(darts);
    if (out) Vision.on.pulled(out.closed);
    const pending = tracker.maybe.length > 0 || (r.seen === 0 && (tracker.known.length > 0 || tracker.waitEmpty)); // once "pulled" is out, the empty board is the new reference
    // Keep comparing with the old picture while something is undecided.
    if (!pending) { tracker.accepted(r); worker.postMessage({ type: 'accept', empty: r.seen === 0 }); }
    again = pending || took;
    state(tracker.waitEmpty ? 'pull' : 'ok');
  }
  /* The last pictures that mattered stay in memory, so that the player can hand them on when something was read wrongly. */
  const shots = [];
  function keep(r, ev) {
    if (!ev.length && !r.tips.length && !tracker.maybe.length) return;
    const k = Math.min(1, 1280 / Math.max(full.width, full.height)), c = document.createElement('canvas'); c.width = Math.round(full.width * k); c.height = Math.round(full.height * k);
    c.getContext('2d').drawImage(full, 0, 0, c.width, c.height);
    const e = { at: Date.now(), h: r.h, seen: r.seen, gone: r.gone, tips: r.tips, single: r.single, ev: ev.map(q => ({ t: q.t, x: q.x, y: q.y, p: q.p })) };
    shots.push(e); if (shots.length > 40) shots.shift();
    c.toBlob(b => { e.jpg = b; }, 'image/jpeg', 0.85);
  }
  const state = k => Vision.on.state && Vision.on.state(k);

  /* Close-up of the spot for the correction sheet, cut from the picture that was judged. */
  function closeUp(h, p) {
    const inv = Board.invert(h), c = Board.project(inv, p.x, p.y), W = full.width, H = full.height;
    const e = [[40, 0], [-40, 0], [0, 40], [0, -40]].map(([a, b]) => { const q = Board.project(inv, p.x + a, p.y + b); return Math.hypot((q[0] - c[0]) * W, (q[1] - c[1]) * H); });
    const r = Math.max(24, ...e), cv = document.createElement('canvas'); cv.width = cv.height = 220;
    const x = cv.getContext('2d'); x.drawImage(full, c[0] * W - r, c[1] * H - r, 2 * r, 2 * r, 0, 0, 220, 220);
    for (const [w, s] of [[5, '#16130f'], [2.5, '#ffd21f']]) { x.lineWidth = w; x.strokeStyle = s; x.beginPath(); x.arc(110, 110, 13, 0, 7); x.stroke(); }
    return cv;
  }

  /* Aiming ends with an empty board, so the tracker always starts from nothing. */
  function start(resume) {
    if (!stream || !pose) return;
    run++; on = true; calm = 0; seen = prev = null; again = true; misses = 0; lastLook = 0;
    const wait = tracker.waitEmpty, had = tracker.known.length || tracker.absorb;
    tracker.reset(); hidden = 0;
    if (resume && wait) tracker.awaitPull(); else if (resume && had) tracker.adopt(); // on an empty board the next dart is a new one
    region();
    worker.postMessage({ type: 'begin', h: pose, width: video.videoWidth, height: video.videoHeight });
    clearInterval(loop); loop = setInterval(tick, 110);
  }
  function stop() { on = false; run++; clearInterval(loop); busy = false; }

  const Vision = {
    on: { room: () => 0 }, shots, load, open, close, locate, refine, start, stop,
    setPose(h) { pose = h; }, get pose() { return pose; }, get running() { return on; }, get live() { return !!stream; }, get track() { return stream && stream.getVideoTracks()[0]; },
    waiting: () => tracker.known.length > 0 || tracker.waitEmpty,
    closedByHand() { if (tracker.known.length) { tracker.awaitPull(); again = true; state('pull'); } },
    /* A dart was typed in or the change of player was undone. Results still on their way belong to the past. */
    typed(spot) { run++; busy = false; tracker.typed(spot); again = true; },
    reopen() { tracker.reopen(); again = true; }, tracker: () => tracker
  };
  root.Vision = Vision;
})(self);
