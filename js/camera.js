/* Camera set-up screen: switch on, find the board, let the player confirm, or align by hand. */
(function (root) {
  'use strict';
  root.CameraSetup = function ({ $, onReady, facing, setFacing, reloading }) {
    const video = $('video'), cv = $('overlay'), ctx = cv.getContext('2d'), loupe = $('loupe');
    let active = false, h = null, hand = null, drag = -1, tries = 0, session = 0, darts = 0, old = null, goAt = 0, calmAt = null, votes = null, looks = 0, touched = false, told = '';
    /* The front camera turns the screen away from the player, so everything important is said aloud, once per change. */
    const tell = k => { if (told !== k) { told = k; Voice.say(Voice.call(k)); } };
    const say = t => { if ($('camState').textContent !== t) $('camState').textContent = t; };
    const HANDLES = [[0, 170, '20'], [170, 0, '6'], [0, -170, '3'], [-170, 0, '11']];

    /* the video is letterboxed; everything is drawn in its own rectangle */
    function rect() {
      const w = cv.clientWidth, H = cv.clientHeight, a = (video.videoWidth || 16) / (video.videoHeight || 9), k = Math.min(w / a, H);
      return { x: (w - k * a) / 2, y: (H - k) / 2, w: k * a, h: k };
    }
    function draw() {
      const d = Math.min(3, devicePixelRatio || 1); cv.width = cv.clientWidth * d; cv.height = cv.clientHeight * d;
      const r = rect(); ctx.setTransform(d, 0, 0, d, r.x * d, r.y * d);
      if (h) Draw.overlay(ctx, h, r.w, r.h, !!hand);
      if (hand) hand.forEach(([x, y], i) => {
        ctx.beginPath(); ctx.arc(x * r.w, y * r.h, 20, 0, 7); ctx.fillStyle = drag === i ? 'rgba(255,210,31,.25)' : 'rgba(22,19,15,.45)'; ctx.fill(); ctx.lineWidth = 3; ctx.strokeStyle = '#ffd21f'; ctx.stroke();
        ctx.beginPath(); ctx.arc(x * r.w, y * r.h, 2.5, 0, 7); ctx.fillStyle = '#ffd21f'; ctx.fill();
        ctx.font = '700 17px Saira, sans-serif'; ctx.textAlign = 'center'; ctx.lineWidth = 4; ctx.strokeStyle = '#16130f'; ctx.strokeText(HANDLES[i][2], x * r.w, y * r.h - 28); ctx.fillText(HANDLES[i][2], x * r.w, y * r.h - 28);
      });
    }
    addEventListener('resize', () => active && draw());

    function ui() {
      const live = Vision.live;
      $('camIntro').hidden = live; $('camSwap').hidden = !live; $('camGo').hidden = !live;
      $('camSwap').textContent = facing() === 'user' ? 'Zur Rückkamera' : 'Zur Frontkamera';
      $('camAdjust').hidden = !live || (!h && !hand && tries < 2);
      $('rotL').hidden = $('rotR').hidden = !h;
      $('camAdjust').style.gridTemplateColumns = h ? '' : '1fr';
      $('byHand').textContent = hand ? 'Automatisch suchen' : 'Von Hand ausrichten';
      $('camGo').disabled = !h || darts > 0 || !(sure || touched || looks > 6);
      $('camGo').textContent = goAt ? `Spiel startet in ${Math.max(1, Math.ceil((goAt - performance.now()) / 1000))}` : 'Spiel starten';
      draw();
    }
    /* The numbers were read by the third network. Several looks add up until one way of turning the board is clearly ahead. */
    function orient(read) {
      if (!read || touched) return;
      looks++; votes = read.map((v, i) => v + (votes ? votes[i] * 0.8 : 0));
      const best = votes.indexOf(Math.max(...votes)), lead = votes[best] - Math.max(...votes.filter((_, i) => i !== best));
      sure = lead > 12 && !best;
      if (lead > 12 && best) { h = Warp.rotate(h, best * 2); votes = null; looks = 0; }
    }
    let sure = false;
    const forget = () => { votes = null; looks = 0; sure = false; };
    const found = () => !darts && !sure && !touched && looks <= 6 ? 'Scheibe gefunden, Zahlen werden gelesen.' : darts ? 'Scheibe gefunden. Bitte erst alle Pfeile ziehen.' : sure ? 'Scheibe gefunden, Zahlen gelesen. Liegt das Gitter genau auf den Drähten?' : 'Scheibe gefunden. Liegt das Gitter genau auf den Drähten und die gelbe Fläche auf der 20?';

    /* Front camera: start by itself once the grid has been resting on an empty board for five seconds. */
    function countdown(ok) {
      const at = ok && h && sure && !darts && !hand && !touched && facing() === 'user' ? Board.project(Board.invert(h), 0, 170) : null;
      if (!at || !calmAt || Math.hypot(at[0] - calmAt[0], at[1] - calmAt[1]) > 0.012) { calmAt = at; goAt = at ? performance.now() + 5000 : 0; }
      if (goAt && performance.now() >= goAt) { go(); return true; }
    }
    function go() { if (!h) return; active = false; goAt = 0; session++; old = null; Vision.setPose(h); onReady(); }

    /* Search until found, then keep the grid glued to the board while the phone is still being placed. */
    async function search(mine) {
      while (active && mine === session && Vision.live) {
        if (document.hidden) { await new Promise(r => setTimeout(r, 250)); continue; }
        if (hand) { // the grid is the player's; only check whether darts are still in the board
          await new Promise(r => setTimeout(r, 900));
          if (!active || mine !== session || !hand || !h || drag >= 0) continue;
          try { const r = await Vision.refine(h, 22), n = r.found ? r.found.tips.length : 0; if (hand && n !== darts) { darts = n; say(found()); ui(); } } catch (_) { /* next round */ }
          continue;
        }
        let r;
        try { r = h ? await Vision.refine(h, 40, !touched) : await Vision.locate(); } catch (e) { say('Die Erkennung ist gestolpert: ' + e.message); await new Promise(q => setTimeout(q, 1500)); continue; }
        if (!active || mine !== session || hand) continue;
        if (r.found) { h = r.found.h; tries = 0; if (r.type === 'refined') orient(r.read); else forget(); darts = r.type === 'refined' ? r.found.tips.length : 1; if (r.type === 'refined') { if (darts) tell('pull'); else if (sure || touched) tell(touched || facing() !== 'user' ? 'seen' : 'found'); else if (looks > 6) tell('check'); }; say(r.type === 'refined' ? found() : 'Scheibe gefunden, wird genau vermessen.'); }
        else if (h && tries < 2) tries++;
        else { h = null; darts = 0; tries++; forget(); if (tries === 6) tell('closer'); say(tries < 3 ? 'Suche die Scheibe. Sie muss ganz im Bild sein.' : 'Noch nicht gefunden. Näher heran, mehr Licht, weniger schräg. Oder von Hand ausrichten.'); }
        if (countdown(r.found && r.type === 'refined')) return;
        ui();
        await new Promise(q => setTimeout(q, h ? 450 : 120));
      }
    }

    async function switchOn() {
      const mine = ++session; active = true; old = null; goAt = 0; touched = false; told = ''; forget();
      $('camNote').textContent = ''; $('camOn').disabled = true;
      reloading(true); // granting access reloads the page once; the match has to survive that
      let track;
      try { track = await Vision.open(video, facing()); } catch (e) {
        $('camOn').disabled = false; setTimeout(() => reloading(false), 5000);
        const none = e.name === 'NotFoundError' || e.name === 'OverconstrainedError';
        $('camNote').textContent = none ? 'Dieses Gerät meldet keine Kamera. Du kannst ohne Kamera spielen.' : self.claude ? 'Kein Zugriff auf die Kamera. In der Claude-App ist sie gesperrt: Seite in Safari oder Chrome öffnen und dort Kamera erlauben. Sonst ohne Kamera spielen.' : self.isSecureContext ? 'Kein Zugriff auf die Kamera. Bitte in den Einstellungen des Browsers für diese Seite erlauben und neu laden. Sonst ohne Kamera spielen.' : 'Die Kamera geht nur über eine Adresse mit https. Du kannst ohne Kamera spielen.';
        ui(); return;
      }
      reloading(false); $('camOn').disabled = false;
      if (!track || mine !== session) return;
      const c = track.getCapabilities ? track.getCapabilities() : {}, z = $('zoom');
      $('zoomRow').hidden = !(c.zoom && c.zoom.max > c.zoom.min);
      if (c.zoom) { z.min = c.zoom.min; z.max = c.zoom.max; z.step = c.zoom.step || 0.1; z.value = (track.getSettings().zoom || c.zoom.min); z.oninput = () => { h = null; track.applyConstraints({ advanced: [{ zoom: +z.value }] }).catch(() => {}); }; }
      h = null; hand = null; tries = 0; ui(); say('Erkennung wird geladen.');
      try { await prepare(); } catch (e) { say('Die Erkennung läuft in diesem Browser nicht (' + e.message + '). Spiel ohne Kamera weiter oder nimm einen aktuellen Browser.'); return; }
      if (mine !== session) return;
      say('Suche die Scheibe. Sie muss ganz im Bild sein.');
      search(mine);
    }
    const prepare = () => Vision.load(m => { if (active && m.part != null) say(`Erkennung wird geladen, ${Math.round(m.part * 100)} %. Nur beim ersten Mal.`); });

    /* four handles on the outer double wire at 20, 6, 3 and 11 */
    $('byHand').onclick = () => {
      touched = true; goAt = 0;
      if (hand) { hand = null; h = null; tries = 0; say('Suche die Scheibe. Sie muss ganz im Bild sein.'); ui(); return; }
      const inv = h && Board.invert(h), a = video.videoWidth / video.videoHeight, k = 0.32;
      hand = HANDLES.map(([x, y]) => inv ? Board.project(inv, x, y) : a > 1 ? [0.5 + x / 170 * k / a, 0.5 - y / 170 * k] : [0.5 + x / 170 * k, 0.5 - y / 170 * k * a]);
      darts = 0; fromHand(); say('Die vier Punkte auf den äußeren Draht der Doppelfelder 20, 6, 3 und 11 ziehen, jeweils in die Mitte.'); ui();
    };
    function fromHand() { const m = Warp.quad(hand, HANDLES.map(q => [q[0] / 170, q[1] / 170])); h = m && m.map((v, i) => i < 6 ? v * 170 : v); }
    async function snap() { // let the network pull a roughly placed grid onto the wires
      const mine = session;
      try { const r = await Vision.refine(h, 22); if (mine !== session || !hand || drag >= 0) return; if (r.found) { h = r.found.h; darts = r.found.tips.length; const inv = Board.invert(h); hand = HANDLES.map(q => Board.project(inv, q[0], q[1])); say(found()); } else say('Punkte weiter auf den Draht ziehen. Wenn das Gitter passt, kannst du starten.'); ui(); } catch (_) { /* the hand-made grid stays */ }
    }
    const pos = e => { const b = cv.getBoundingClientRect(), r = rect(); return [(e.clientX - b.left - r.x) / r.w, (e.clientY - b.top - r.y) / r.h]; };
    let grip = [0, 0];
    cv.addEventListener('pointerdown', e => {
      if (!hand) return; const p = pos(e), r = rect(); let best = 46;
      hand.forEach((q, i) => { const d = Math.hypot((q[0] - p[0]) * r.w, (q[1] - p[1]) * r.h); if (d < best) { best = d; drag = i; } });
      if (drag >= 0) { grip = [hand[drag][0] - p[0], hand[drag][1] - p[1]]; try { cv.setPointerCapture(e.pointerId); } catch (_) { /* synthetic */ } move(e); }
    });
    function move(e) {
      if (drag < 0) return; const p = pos(e); hand[drag] = [Math.min(1, Math.max(0, p[0] + grip[0])), Math.min(1, Math.max(0, p[1] + grip[1]))]; fromHand(); draw();
      const l = loupe.getContext('2d'), s = Math.min(video.videoWidth, video.videoHeight) / 9; loupe.hidden = false;
      loupe.style.left = p[0] < .5 ? 'auto' : '10px'; loupe.style.right = p[0] < .5 ? '10px' : 'auto';
      l.fillRect(0, 0, 132, 132); l.drawImage(video, hand[drag][0] * video.videoWidth - s / 2, hand[drag][1] * video.videoHeight - s / 2, s, s, 0, 0, 132, 132);
      l.strokeStyle = '#ffd21f'; l.lineWidth = 2; l.beginPath(); l.moveTo(66, 48); l.lineTo(66, 84); l.moveTo(48, 66); l.lineTo(84, 66); l.stroke();
    }
    cv.addEventListener('pointermove', move);
    for (const n of ['pointerup', 'pointercancel']) cv.addEventListener(n, () => { if (drag < 0) return; drag = -1; loupe.hidden = true; draw(); snap(); });

    /* same colours every second sector, so a correction is always two sectors */
    const turn = k => { if (!h) return; touched = true; goAt = 0; h = Warp.rotate(h, k); if (hand) { const inv = Board.invert(h); hand = HANDLES.map(q => Board.project(inv, q[0], q[1])); } session++; ui(); search(session); };
    $('rotL').onclick = () => turn(2); $('rotR').onclick = () => turn(-2);
    $('camOn').onclick = () => { Voice.unlock(); switchOn(); };
    $('camSwap').onclick = () => { setFacing(facing() === 'user' ? 'environment' : 'user'); h = null; switchOn(); };
    $('camGo').onclick = () => { Voice.unlock(); go(); };
    cv.addEventListener('pointerdown', () => { touched = true; if (goAt) { goAt = 0; ui(); } });

    return {
      enter() {
        old = Vision.running ? Vision.pose : null; goAt = 0; calmAt = null; touched = false; told = ''; forget();
        Vision.stop(); active = true; h = null; hand = null; tries = 0; darts = 0; $('camNote').textContent = ''; say(''); ui();
        if (Vision.live) { const mine = ++session; h = Vision.pose; ui(); say('Suche die Scheibe. Sie muss ganz im Bild sein.'); search(mine); } else prepare().then(() => { if (!Vision.live) say(''); }, () => {});
      },
      granted() { $('camNote').textContent = 'Kamera ist erlaubt. Einmal noch einschalten, dann geht es los.'; },
      /* Leave without a new alignment. True: the old one still holds and scoring can go on. */
      back() { active = false; session++; goAt = 0; if (old && Vision.live) { Vision.setPose(old); return true; } Vision.close(); return false; },
      leave() { active = false; session++; Vision.close(); }
    };
  };
})(self);
