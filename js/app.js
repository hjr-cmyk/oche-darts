/* The game flow: start screen, camera set-up, scoring, corrections, result. */
{
  'use strict';
  const $ = id => document.getElementById(id), KEY = 'oche.v1';
  const FIELDS = ['red', 'green', 'cream', 'ink'];
  const el = (tag, props, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids.filter(k => k != null)); return n; };
  const X = '<svg width="18" height="18" viewBox="0 0 18 18" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M3 3l12 12M15 3L3 15"/></svg>';

  /* ---------- state ---------- */
  let store = {
    opts: { start: 501, out: 'double', legs: 1, voice: 'de', facing: 'user' },
    players: ['', ''], known: [], match: null, screen: 'setup', wantCam: false
  };
  const merge = d => { if (d && d.opts) store = Object.assign(store, d, { opts: Object.assign(store.opts, d.opts) }); };
  try { merge(JSON.parse(localStorage.getItem(KEY))); } catch (_) { /* private mode: play without memory */ }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(store)); } catch (_) { /* same */ } };
  self.claude?.hot?.snapshot?.(() => store);

  let s = null;                 // derived match state
  let cam = false;              // camera is scoring
  let pad = true;               // number pad or board on the stage
  let mult = 1, timer = 0, saidLock = -1;
  const pics = new Map();       // dart key -> close-up canvas

  /* ---------- small helpers ---------- */
  function seg(box, items, get, set) {
    const draw = () => box.replaceChildren(...items.map(([v, t]) => {
      const on = get() === v, b = el('button', { type: 'button', textContent: t, onclick() { set(v); save(); draw(); box.querySelector('[aria-checked=true]').focus({ preventScroll: true }); } });
      b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', on); return b;
    }));
    draw(); return draw;
  }
  function show(name) {
    clearTimeout(timer); bar(false);
    for (const m of document.querySelectorAll('main')) m.hidden = m.id !== name;
    store.screen = name; save();
    if (name !== 'game') document.body.dataset.f = name === 'camera' ? 'ink' : name === 'result' && s ? FIELDS[(s.winner >= 0 ? s.winner : lastWon()) % 4] : 'red';
    scrollTo(0, 0);
  }
  const lastWon = () => { const v = s.visit && s.visit.won ? s.visit : s.visits[s.visits.length - 1]; return v ? v.player : 0; };
  const names = () => { const n = store.players.map((p, i) => p.trim() || 'Spieler ' + (i + 1)); return n.map((p, i) => n.indexOf(p) === i ? p : p + ' ' + (i + 1)); };

  /* ---------- start screen ---------- */
  $('heroBoard').innerHTML = `<rect width="400" height="300" fill="#16130f"/><g transform="translate(200 268) scale(1.12)">${Draw.board()}</g>`;
  $('placeArt').innerHTML = Draw.place;
  seg($('segStart'), [[501, '501'], [301, '301']], () => store.opts.start, v => { store.opts.start = v; });
  const rulesText = () => { const o = store.opts; $('rulesText').textContent = `${o.out === 'double' ? 'Double Out' : 'Straight Out'}, ${o.legs === 1 ? '1 Leg' : 'zuerst ' + o.legs + ' Legs'}, Ansage ${{ de: 'deutsch', en: 'englisch', off: 'aus' }[o.voice]}`; };
  seg($('segOut'), [['double', 'Doppelfeld'], ['straight', 'beliebigem Feld']], () => store.opts.out, v => { store.opts.out = v; rulesText(); });
  seg($('segLegs'), [[1, '1'], [2, '2'], [3, '3'], [5, '5']], () => store.opts.legs, v => { store.opts.legs = v; rulesText(); });
  const VO = [['de', 'Deutsch'], ['en', 'Englisch'], ['off', 'Aus']], setVoice = v => { store.opts.voice = v; Voice.set(v); Voice.unlock(); rulesText(); voice1(); voice2(); };
  const voice1 = seg($('segVoice'), VO, () => store.opts.voice, setVoice), voice2 = seg($('segVoice2'), VO, () => store.opts.voice, setVoice);
  Voice.set(store.opts.voice); rulesText();

  function drawPlayers(focus) {
    $('players').replaceChildren(...store.players.map((p, i) => {
      const inp = el('input', { id: 'p' + i, value: p, placeholder: 'Spieler ' + (i + 1), maxLength: 24, autocomplete: 'off', enterKeyHint: i < store.players.length - 1 ? 'next' : 'done', oninput() { store.players[i] = inp.value; save(); drawKnown(); $('mix').hidden = store.players.filter(p => p.trim()).length < 2; } });
      inp.setAttribute('aria-label', 'Name von Spieler ' + (i + 1)); inp.setAttribute('autocapitalize', 'words');
      inp.onkeydown = e => { if (e.key === 'Enter') { const n = $('p' + (i + 1)); n ? n.focus() : inp.blur(); } };
      const flag = el('i'); flag.style.background = { red: 'var(--red)', green: 'var(--green)', cream: 'var(--cream)', ink: 'var(--ink)' }[FIELDS[i % 4]];
      const del = el('button', { type: 'button', innerHTML: X, hidden: store.players.length < 2, onclick() { store.players.splice(i, 1); save(); drawPlayers(); } });
      del.setAttribute('aria-label', (p || 'Spieler ' + (i + 1)) + ' entfernen');
      return el('li', {}, flag, inp, del);
    }));
    $('addPlayer').hidden = store.players.length >= 8; $('mix').hidden = store.players.filter(p => p.trim()).length < 2;
    drawKnown();
    if (focus != null) $('p' + focus)?.focus();
  }
  function drawKnown() {
    const left = store.known.filter(k => !store.players.some(p => p.trim() === k)).slice(0, 6);
    $('known').hidden = !left.length;
    $('known').replaceChildren(...left.map(k => el('button', { type: 'button', textContent: k, onclick() {
      const free = store.players.findIndex(p => !p.trim());
      if (free >= 0) store.players[free] = k; else if (store.players.length < 8) store.players.push(k);
      save(); drawPlayers();
    } })));
  }
  $('mix').onclick = () => { const p = store.players; for (let i = p.length - 1; i > 0; i--) { const k = Math.floor(Math.random() * (i + 1)); [p[i], p[k]] = [p[k], p[i]]; } save(); drawPlayers(); };
  $('addPlayer').onclick = () => { store.players.push(''); save(); drawPlayers(store.players.length - 1); };
  const running = () => { const m = store.match, d = m && m.log.length && Game.derive(m); return d && !d.over ? d.players.map(p => p.name + ' ' + p.rest).join(', ') : ''; };
  function drawSetup() {
    drawPlayers();
    const open = running();
    $('resume').hidden = !open; $('setup').classList.toggle('open', !!open);
    $('resumeText').textContent = open;
  }
  function newMatch() {
    const n = names(), o = store.opts;
    store.known = [...new Set([...store.players.map(p => p.trim()).filter(Boolean), ...store.known])].slice(0, 12);
    store.match = Game.create({ start: o.start, out: o.out, legs: o.legs, players: n });
    pics.clear(); saidLock = -1; save();
  }
  let wish = null; // 'cam' or 'man', while the player decides about the game that is still open
  function begin(how, keep) {
    if (!keep) newMatch();
    if (how === 'cam') openCamera(); else { stopCam(); enterGame(!keep); }
  }
  const want = how => { Voice.unlock(); const open = running(); if (!open) return begin(how); wish = how; $('askText').textContent = open; $('ask').showModal(); };
  $('startMan').onclick = () => want('man');
  $('startCam').onclick = () => want('cam');
  $('askKeep').onclick = () => { $('ask').close(); begin(wish, true); };
  $('askNew').onclick = () => { $('ask').close(); begin(wish); };
  $('askClose').onclick = () => $('ask').close();
  $('resume').onclick = () => { Voice.unlock(); stopCam(); enterGame(false); };
  for (const id of ['openAbout', 'menuAbout']) $(id).onclick = () => { $('menu').close(); $('about').showModal(); $('about').scrollTop = 0; };
  const LIC = [['Scheiben-Netz und Prüffoto: ', 'InstaDarts', 'https://github.com/Instadarts/instadarts', ', AGPL-3.0. '], ['Pfeil- und Zahlen-Netz: selbst trainiert mit Bildern aus ', 'dartscribe', 'https://huggingface.co/datasets/geforcefan/dartscribe', ', CC BY-SA 4.0. '], ['Laufzeit: ', 'LiteRT.js', 'https://github.com/google-ai-edge/LiteRT', ', Apache-2.0. '], ['Quelltext dieser App: ', 'GitHub', 'https://github.com/hjr-cmyk/oche-darts', ', AGPL-3.0.']];
  for (const [a, n, u, z] of LIC) $('licence').append(a, el('a', { href: u, textContent: n, target: '_blank', rel: 'noopener' }), z);
  $('aboutClose').onclick = () => $('about').close();

  /* ---------- camera set-up ---------- */
  const camera = CameraSetup({ $, onReady: () => { cam = true; pad = false; store.wantCam = false; enterGame(!store.match.log.length); if (store.screen === 'game' && s.visit.locked) next(true); }, facing: () => store.opts.facing, setFacing: f => { store.opts.facing = f; save(); }, reloading: v => { store.wantCam = v; save(); } });
  const seg3 = seg($('segFacing'), [['user', 'Frontkamera'], ['environment', 'Rückkamera']], () => store.opts.facing, v => { store.opts.facing = v; facingText(); });
  const facingText = () => { $('facingText').textContent = store.opts.facing === 'user' ? 'Der Bildschirm zeigt zur Scheibe. Jeder Pfeil und jeder Rest wird angesagt, also Ton an.' : 'Der Bildschirm zeigt zu dir. Du siehst den Punktestand beim Werfen.'; };
  function openCamera() { show('camera'); seg3(); facingText(); camera.enter(); }
  function stopCam() { cam = false; pad = true; Vision.close(); }
  $('camBack').onclick = () => {
    const on = cam && camera.back(), open = store.match && store.match.log.length;
    if (!on) { camera.leave(); stopCam(); }
    if (on || open) enterGame(false, on); else { drawSetup(); show('setup'); }
  };
  $('camSkip').onclick = () => { camera.leave(); stopCam(); store.wantCam = false; enterGame(!store.match.log.length); };

  /* ---------- game ---------- */
  let turnAt = 0, toldNothing = false;
  function enterGame(first, resumed) {
    s = Game.derive(store.match); turnAt = Date.now(); camState = 'ok';
    show('game'); render();
    if (s.visit && s.visit.won) return finish(s.visit);
    keepAwake();
    if (cam && !Vision.running) Vision.start(resumed);
    if (first) Voice.say(Voice.call('on') + Voice.call('start')(s.players[s.turn].name));
  }
  let lock = null;
  async function keepAwake() { try { lock = lock && !lock.released ? lock : await navigator.wakeLock.request('screen'); } catch (_) { /* not offered here */ } }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && store.screen === 'game') keepAwake(); });

  function render() {
    s = Game.derive(store.match);
    const v = s.visit; if (!v) return;
    const p = s.players[v.player];
    document.body.dataset.f = FIELDS[v.player % 4];
    $('game').className = 'screen' + (pad ? ' pad' : '') + (v.bust ? ' bust' : '') + (s.players.length > 4 ? ' many' : '');
    $('who').textContent = p.name;
    $('legsNow').textContent = s.cfg.legs > 1 ? `${p.legs} von ${s.cfg.legs} Legs` : 'Schnitt ' + num(Game.average(s, v.player));
    $('rest').textContent = v.bust ? v.start : v.rest;
    $('slots').replaceChildren(...[0, 1, 2].map(i => {
      const d = v.darts[i], b = el('button', { type: 'button', textContent: d ? (d.label === 'Miss' ? '0' : d.label) : '', onclick: () => d ? openFix(d, i, v) : setPad(true) });
      if (d) { b.dataset.on = ''; b.append(el('small', { textContent: d.src === 'c' && d.near && d.near.mm < 3 ? 'knapp ' + short(d.near.other) : d.label === 'Miss' ? 'daneben' : d.points === d.base ? '' : String(d.points) })); if (v.bust) b.classList.add('void'); }
      b.setAttribute('aria-label', d ? `Pfeil ${i + 1}: ${d.label}, berichtigen` : `Pfeil ${i + 1} eintippen`);
      return b;
    }));
    $('sum').textContent = v.bust ? 0 : v.start - v.rest;
    $('others').hidden = s.players.length < 2;
    $('others').replaceChildren(...Array.from({ length: s.players.length - 1 }, (_, k) => {
      const i = (v.player + 1 + k) % s.players.length, q = s.players[i];
      const kids = [el('b', { textContent: q.rest }), el('span', { textContent: q.name }), el('small', { textContent: (q.last == null ? 'noch kein Wurf' : 'zuletzt ' + q.last) + (s.cfg.legs > 1 ? ', ' + q.legs + (q.legs === 1 ? ' Leg' : ' Legs') : '') })];
      const old = lastVisit(); if (!old || old.player !== i) return el('li', {}, el('div', {}, ...kids));
      const b = el('button', { type: 'button', onclick: openLast }, ...kids); b.setAttribute('aria-label', `Letzte Aufnahme von ${q.name}: ${q.last}, berichtigen`); return el('li', {}, b);
    }));
    $('pad').hidden = !pad; $('pad').classList.toggle('off', cam && v.locked);
    $('next').classList.toggle('dim', !v.darts.length); $('liveBoard').toggleAttribute('hidden', pad);
    Draw.marks($('liveBoard'), v.darts);
    $('undo').disabled = !store.match.log.length;
    $('mode').textContent = pad ? (cam ? 'Scheibe zeigen' : 'Scheibe') : 'Tasten';
    $('nextText').textContent = v.won ? 'Weiter' : v.darts.length && !v.locked ? 'Fertig' : v.darts.length ? 'Nächster' : 'Überspringen';
    if (s.players.length === 1 && v.locked && !v.won) $('nextText').textContent = 'Weiter';
    chip(); hint();
  }
  const num = n => n.toFixed(1).replace('.', ','), short = d => d.label === 'Miss' ? 'daneben' : d.label;
  let camState = 'ok', lost = false;
  const CAM = { ok: ['ok', 'Kamera zählt mit'], busy: ['busy', 'Kamera liest'], move: ['busy', 'Bewegung'], covered: ['', 'Scheibe verdeckt'], lost: ['', 'Scheibe nicht gefunden'], pull: ['ok', 'Wartet auf leere Scheibe'] };
  function chip() {
    const c = cam ? CAM[camState] || CAM.ok : ['', 'Kamera einschalten'];
    $('camChip').dataset.s = c[0]; $('camChipText').textContent = c[1];
  }
  /* One line under the score: the checkout route, or what has to happen next. */
  function hint(extra) {
    const v = s.visit; if (!v) return;
    const pull = Vision.waiting() ? 'Pfeile ziehen, dann geht es weiter' : 'Weiter mit „Nächster“';
    let t = '', way = false;
    if (extra) t = extra;
    else if (v.bust) t = 'Überworfen' + (cam ? '. Pfeile ziehen' : ', zählt nicht');
    else if (v.won) t = 'Check!';
    else if (cam && camState === 'lost') t = 'Handy verrutscht? Oben rechts antippen';
    else if (v.locked) t = cam ? pull : s.players.length > 1 ? 'Gleich: ' + s.players[(v.player + 1) % s.players.length].name : '';
    else if (cam && camState === 'pull') t = 'Erst die Pfeile ziehen';
    else {
      t = Game.routeText(Game.checkout(v.rest, 3 - v.darts.length, s.cfg.out)); way = !!t;
      if (!t && !v.darts.length && v.rest <= 170) t = 'kein Finish';
    }
    $('route').textContent = t; $('route').classList.toggle('way', way);
  }

  let uid = Date.now();
  function throwDart(m, b, src, seen) {
    clearTimeout(timer); bar(false);
    const ev = { m, b, s: src, k: ++uid };
    if (seen) { ev.x = Math.round(seen.x * 10) / 10; ev.y = Math.round(seen.y * 10) / 10; ev.p = Math.round(seen.p * 100) / 100; const w = Board.nearestWire(seen.x, seen.y); if (w.other && w.mm < 9) ev.near = { mm: Math.round(w.mm * 10) / 10, other: w.other }; if (seen.pic) pics.set(ev.k, seen.pic); }
    if (!Game.add(store.match, ev)) return false;
    if (cam && src === 'k') { const [x, y] = Draw.bed(Board.dart(m, b)); Vision.typed(m ? { x, y } : null); pad = false; }
    save(); render();
    const v = s.visit, d = v.darts[v.darts.length - 1];
    if (src === 'c') { Voice.tick(); Voice.say(Voice.dartName(d), true); if (!v.locked && Game.checkout(v.rest, 3 - v.darts.length, s.cfg.out)) Voice.say(Voice.call('left')(v.rest)); }
    if (navigator.vibrate && src === 'k') try { navigator.vibrate(12); } catch (_) { /* no motor */ }
    if (v.locked) closeSoon();
    return true;
  }
  /* The visit is complete: say the score, then wait for the darts to be pulled or for a moment. */
  function closeSoon() {
    const v = s.visit, id = store.match.log.length;
    if (saidLock !== id) { saidLock = id; Voice.say(v.bust ? Voice.call('bust') : v.won ? '' : Voice.call('total')(v.start - v.rest)); }
    if (v.won) { timer = setTimeout(() => finish(v), 900); return; }
    if (!cam) { bar(true, 3000); timer = setTimeout(() => next(), 3000); }
  }
  function bar(on, ms) { const b = $('nextBar'); b.classList.remove('run'); if (on) { b.style.setProperty('--ms', ms + 'ms'); void b.offsetWidth; b.classList.add('run'); } }

  function next(byCamera) {
    clearTimeout(timer); bar(false);
    if (!s.visit) return;
    if (s.visit.won) return finish(s.visit);
    if (cam && !byCamera) Vision.closedByHand();
    const v = s.visit; if (!v.locked && v.darts.length) Voice.say(Voice.call('few')(v.darts.length, v.start - v.rest));
    Game.endVisit(store.match); save(); while (pics.size > 6) pics.delete(pics.keys().next().value);
    turnAt = Date.now(); toldNothing = false; render(); mult = 1; drawPad();
    announceTurn();
  }
  function announceTurn() {
    if (!s.visit) return;
    const p = s.players[s.turn], way = Game.checkout(p.rest, 3, s.cfg.out);
    Voice.say(Voice.call('turn')(s.players.length > 1 ? p.name : '', p.rest, way && way.map(d => Voice.dartName(Board.dart(d.m, d.b))).join(', ')));
  }
  function undo() {
    clearTimeout(timer); bar(false);
    const ev = Game.undo(store.match); if (!ev) return;
    saidLock = -1; save(); render();
    if (cam && ev.t === 'e') { Vision.reopen(); hint(); }
  }
  $('undo').onclick = undo;
  $('next').onclick = () => { if (s.visit && !s.visit.darts.length && Date.now() - turnAt < 1000) return; next(); }; // a second tap must not skip the next player
  const setPad = on => { pad = on; render(); };
  $('mode').onclick = () => setPad(!pad);
  $('camChip').onclick = () => openCamera();

  /* number pad, used on the stage and in the correction sheet */
  function buildPad(box, get, set, pick) {
    const ms = el('div', { className: 'mults' }); ms.setAttribute('role', 'radiogroup'); ms.setAttribute('aria-label', 'Feld');
    const draw = () => {
      ms.replaceChildren(...[[1, 'Einfach'], [2, 'Doppel'], [3, 'Triple']].map(([v, t]) => { const b = el('button', { type: 'button', textContent: t, onclick() { set(get() === v && v !== 1 ? 1 : v); draw(); } }); b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', get() === v); return b; }));
      for (const b of box.querySelectorAll('[data-n]')) b.textContent = ['', '', 'D', 'T'][get()] + b.dataset.n;
    };
    const key = (t, on, n) => { const b = el('button', { type: 'button', textContent: t, onclick: on }); if (n) b.dataset.n = n; return b; };
    box.replaceChildren(ms, ...Array.from({ length: 20 }, (_, i) => key(i + 1, () => pick(get(), i + 1), i + 1)), key('25', () => pick(1, 25)), key('Bull', () => pick(2, 25)), key('daneben', () => pick(0, 0)));
    box.lastChild.style.gridColumn = 'span 3';
    draw(); return draw;
  }
  const drawPad = buildPad($('pad'), () => mult, v => { mult = v; }, (m, b) => {
    if (s.visit.locked) { if (cam || s.visit.won || s.visit.bust) return; next(); } // a full visit rolls over, a bust one does not
    throwDart(m, b, 'k'); mult = 1; drawPad();
  });
  $('liveBoard').innerHTML = Draw.board();
  $('liveBoard').onclick = e => { // tapping the board scores as well
    if (cam || s.visit.locked) return;
    const svg = $('liveBoard'), q = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.getScreenCTM().inverse());
    if (Math.hypot(q.x, q.y) > 226) return;
    const f = Board.scoreAt(q.x, -q.y);
    throwDart(f.mult, f.base, 'k', { x: q.x, y: -q.y, p: 1 });
  };

  /* correction */
  let fixing = null, fixMult = 1, pulledLate = false;
  const late = () => { if (!pulledLate) return false; pulledLate = false; next(true); return true; };
  const drawFix = buildPad($('fixPad'), () => fixMult, v => { fixMult = v; }, (m, b) => applyFix(m, b));
  /* the visit before the running one, as long as it did not end the leg */
  function lastVisit() { const v = s.visits[s.visits.length - 1]; return v && !v.won && s.visit && v.leg === s.visit.leg ? v : null; }
  function openLast() {
    const v = lastVisit(); if (!v) return;
    clearTimeout(timer); bar(false);
    $('lastTitle').textContent = 'Letzte Aufnahme von ' + s.players[v.player].name;
    $('lastSlots').replaceChildren(...[0, 1, 2].map(i => {
      const d = v.darts[i], b = el('button', { type: 'button', textContent: d ? (d.label === 'Miss' ? '0' : d.label) : '+', disabled: !d && (v.bust || i > v.darts.length), onclick() { $('last').close(); openFix(d, i, v); } });
      b.setAttribute('aria-label', d ? `Pfeil ${i + 1}: ${d.label}, berichtigen` : `Pfeil ${i + 1} nachtragen`); return b;
    }));
    $('last').showModal();
  }
  $('lastClose').onclick = () => $('last').close();
  function openFix(d, i, v) {
    clearTimeout(timer); bar(false);
    const past = v !== s.visit;
    fixing = { i: d ? d.i : v.end, add: !d, past }; fixMult = 1; drawFix(); $('fixDel').hidden = !d;
    if (!d) { $('fixTitle').textContent = `Pfeil ${i + 1} nachtragen`; $('fixText').textContent = 'Welches Feld?'; $('fixAlt').replaceChildren(); $('fixPic').hidden = true; $('fix').showModal(); return; }
    $('fixTitle').textContent = `Pfeil ${i + 1}: ${d.label === 'Miss' ? 'daneben' : d.label}`;
    $('fixText').textContent = d.src === 'c' && d.near ? `Lag ${num(d.near.mm)} mm vom Draht.` : d.src === 'c' ? 'Von der Kamera gelesen.' : 'Welches Feld war es?';
    const alt = new Map(); const put = o => { if (o && o.label !== d.label) alt.set(o.label, o); };
    if (d.near) put(d.near.other);
    if (d.base && d.base !== 25) for (const m of [1, 2, 3]) put(Board.dart(m, d.base));
    $('fixAlt').replaceChildren(...[...alt.values()].slice(0, 3).map(o => el('button', { type: 'button', textContent: short(o), onclick: () => applyFix(o.mult, o.base) })));
    const pic = pics.get(store.match.log[d.i].k); $('fixPic').hidden = !pic;
    if (pic) $('fixPic').getContext('2d').drawImage(pic, 0, 0, 220, 220);
    $('fix').showModal();
  }
  function applyFix(m, b) {
    if (fixing.add) store.match.log.splice(fixing.i, 0, { t: 'd', m, b, s: 'k', k: ++uid }); else Game.edit(store.match, fixing.i, m, b);
    fixing.said = Voice.dartName(Board.dart(m, b));
    if (fixing.past) { // a checkout that was read wrongly: the leg ended there
      const d = Game.derive(store.match), w = [...d.visits, d.visit].find(q => q && q.won && q.darts.some(e => e.i === fixing.i));
      if (w) store.match.log.length = w.darts[w.darts.length - 1].i + 1;
    }
    trimLog(); $('fix').close();
  }
  /* A correction can end the visit earlier (bust, checkout). Darts behind that point never happened. */
  function trimLog() { const v = Game.derive(store.match).visit; if (v && v.locked && v.darts.length) store.match.log.length = v.darts[v.darts.length - 1].i + 1; }
  $('fixDel').onclick = () => { Game.removeDart(store.match, fixing.i); fixing.said = ' '; $('fix').close(); };
  $('fixClose').onclick = () => $('fix').close();
  $('fix').addEventListener('close', () => { saidLock = -1; save(); render();
    if (fixing && fixing.said) { if (fixing.past && !(s.visit && s.visit.won)) { const q = lastVisit(), p = q && s.players[q.player]; if (p) Voice.say(Voice.call('fixed')(p.name, p.rest), true); } else Voice.say(fixing.said.trim(), true); }
    fixing = null;
    if (!late() && s.visit && s.visit.locked) closeSoon(); });

  /* menu */
  $('menuBtn').onclick = () => { clearTimeout(timer); bar(false); $('menuLast').hidden = !lastVisit(); $('menuShots').hidden = !Vision.shots.length; $('menuCam').textContent = cam ? 'Kamera neu ausrichten' : 'Kamera einschalten'; $('menu').showModal(); };
  $('menuLast').onclick = () => { $('menu').close(); openLast(); };
  /* One text file with the last camera pictures and what was read in them. No names. It leaves the phone only by the player's own hand. */
  $('menuShots').onclick = async () => {
    const b64 = b => new Promise(r => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(b); });
    const out = []; for (const q of Vision.shots) if (q.jpg) out.push(Object.assign({}, q, { jpg: await b64(q.jpg) }));
    const file = new File([JSON.stringify({ app: 2, agent: navigator.userAgent, facing: store.opts.facing, backend: Vision.backend, log: store.match.log, shots: out })], `oche-kamerabilder-${Date.now()}.txt`, { type: 'text/plain' });
    $('menu').close();
    try { if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file] }); return; } } catch (e) { if (e.name === 'AbortError') return; }
    const a = el('a', { href: URL.createObjectURL(file), download: file.name }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  };
  $('menuClose').onclick = () => $('menu').close();
  $('menuCam').onclick = () => { $('menu').close(); openCamera(); };
  $('menuQuit').onclick = () => { $('menu').close(); stopCam(); drawSetup(); show('setup'); };
  $('menuFull').hidden = !document.documentElement.requestFullscreen;
  $('menuFull').onclick = () => { $('menu').close(); (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => { $('menuFull').hidden = true; }); };
  for (const id of ['menu', 'last', 'about']) $(id).addEventListener('close', () => { if (store.screen === 'game' && s && s.visit && !document.querySelector('dialog[open]') && !late() && s.visit.locked) closeSoon(); });

  /* ---------- leg and match ---------- */
  function finish(v) {
    clearTimeout(timer);
    const p = s.players[v.player], legDarts = p.legDarts + v.darts.length, over = p.legs + 1 >= s.cfg.legs;
    const after = Game.derive({ cfg: s.cfg, log: [...store.match.log, { t: 'e' }] });
    $('resKicker').textContent = over ? (s.players.length > 1 || s.cfg.legs > 1 ? 'Gewonnen hat' : 'Geschafft') : 'Das Leg geht an';
    $('resName').textContent = p.name;
    $('resText').textContent = `${legDarts} Darts, Finish ${v.start}` + (s.cfg.legs > 1 && s.players.length > 1 ? '. Legs ' + after.players.map(q => q.legs).join(' : ') : '');
    table(after);
    $('resNext').textContent = over ? 'Revanche' : 'Nächstes Leg';
    $('resNext').onclick = () => over ? rematch() : nextLeg();
    show('result'); document.body.dataset.f = FIELDS[v.player % 4];
    Voice.say(Voice.call(over ? 'match' : 'leg')(p.name));
  }
  function table(d) {
    const rows = [['Schnitt', q => num(q.stats.darts ? q.stats.points / q.stats.darts * 3 : 0)], ['Erste 9 Darts', q => num(q.stats.f9d ? q.stats.f9p / q.stats.f9d * 3 : 0)],
      ['Beste Aufnahme', q => q.stats.bestVisit], ['180 / 140+ / 100+', q => `${q.stats.n180} / ${q.stats.n140} / ${q.stats.n100}`], ['Checkout-Treffer', q => q.stats.coTry ? `${q.stats.coHit} von ${q.stats.coTry}` : '0'], ['Bestes Leg', q => q.stats.bestLeg ? q.stats.bestLeg + ' Darts' : 'offen']];
    const head = el('thead', {}, el('tr', {}, el('th'), ...d.players.map(q => el('th', { textContent: q.name }))));
    $('resTable').replaceChildren(head, el('tbody', {}, ...rows.map(([t, f]) => el('tr', {}, el('th', { textContent: t }), ...d.players.map(q => el('td', { textContent: f(q) }))))));
  }
  function nextLeg(byCamera) {
    if (cam && !byCamera) Vision.closedByHand();
    Game.endVisit(store.match); pics.clear(); saidLock = -1; save(); enterGame(false); announceTurn();
  }
  function rematch() {
    const cfg = store.match.cfg; Voice.unlock();
    if (cam) Vision.closedByHand();
    store.match = Game.create(Object.assign({}, cfg, { players: [...cfg.players.slice(1), cfg.players[0]] }));
    pics.clear(); saidLock = -1; save(); enterGame(true);
  }
  $('resUndo').onclick = () => { undo(); show('game'); render(); };
  $('resNew').onclick = () => { store.match = null; stopCam(); drawSetup(); show('setup'); };

  /* ---------- what the camera reports ---------- */
  Vision.on = {
    room: () => s && s.visit && !s.visit.locked && store.screen === 'game' ? 3 - s.visit.darts.length : 0,
    darts(list) {
      const all = list.map(d => ({ d, f: Board.scoreAt(d.x, d.y) }));
      // Two darts in one look: nobody saw the order. If together they finish the leg, the double was the last one.
      if (all.length > 1 && all.reduce((n, q) => n + q.f.points, 0) === s.visit.rest) all.sort((a, b) => (a.f.mult === 2) - (b.f.mult === 2));
      for (const { d, f } of all) throwDart(f.mult, f.base, 'c', d);
    },
    pulled(closed) {
      if (store.screen === 'result') { if ($('resNext').textContent === 'Nächstes Leg') { Voice.tick('pull'); nextLeg(true); } return; }
      if (store.screen !== 'game' || closed || !s.visit.darts.length) { render(); return; }
      if (document.querySelector('dialog[open]')) { pulledLate = true; return; } // let the correction finish first
      Voice.tick('pull'); next(true);
    },
    state(k) {
      if (k === camState) return;
      if (k === 'lost' && !lost) { lost = true; Voice.say(Voice.call('lost')); }
      if (lost && (k === 'ok' || k === 'pull')) { lost = false; Voice.say(Voice.call('back')); }
      camState = k; if (store.screen === 'game' && s) { chip(); hint(); }
    },
    /* Three darts beside the board, or none recognised: say so while the player is still standing next to the phone. */
    nothing() {
      if (store.screen !== 'game' || toldNothing || s.visit.darts.length || Date.now() - turnAt < 8000) return;
      toldNothing = true; Voice.say(Voice.call('nothing')(s.players[s.turn].name)); hint('Keine Pfeile gesehen');
    },
    ended() { stopCam(); Voice.say(Voice.call('off')); if (store.screen === 'game') { render(); hint('Kamera ist aus. Bitte eintippen'); } }
  };

  /* ---------- keyboard for desktops ---------- */
  addEventListener('keydown', e => {
    if (store.screen !== 'game' || document.querySelector('dialog[open]') || e.ctrlKey || e.metaKey) return;
    if (e.key === 'Backspace') { e.preventDefault(); undo(); }
  });

  /* ---------- boot ---------- */
  function boot(d) {
    merge(d); drawSetup();
    const m = store.match;
    if (store.wantCam && m) { store.wantCam = false; openCamera(); camera.granted(); }
    else if (m && ['game', 'camera', 'result'].includes(store.screen) && m.log.length && !Game.derive(m).over) enterGame(false);
    else show('setup');
  }
  for (const e of document.querySelectorAll('.inclaude')) e.hidden = !self.claude;
  const hot = self.claude?.hot;
  hot?.ready ? hot.ready(boot) : boot(hot?.data);
}
