/* Caller. German by default, the English tournament calls as a second choice. */
(function (root) {
  'use strict';
  const syn = 'speechSynthesis' in self ? self.speechSynthesis : null;
  let mode = 'de', ac = null, voices = [];
  const refresh = () => { try { voices = syn ? syn.getVoices() : []; } catch (_) { voices = []; } };
  refresh(); if (syn) try { syn.addEventListener('voiceschanged', refresh); } catch (_) { /* old Safari */ }
  const lang = () => mode === 'en' ? 'en-GB' : 'de-DE';

  function say(text, urgent) {
    if (!syn || mode === 'off' || !text) return;
    try {
      if (urgent) syn.cancel();
      const u = new SpeechSynthesisUtterance(text), l = lang();
      u.lang = l; u.rate = 1.05;
      const v = voices.find(q => q.lang.replace('_', '-') === l && q.localService) || voices.find(q => q.lang.slice(0, 2) === l.slice(0, 2));
      if (v) u.voice = v;
      syn.speak(u);
    } catch (_) { /* a silent phone still scores */ }
  }
  /* iOS only speaks after the first call came from a tap. */
  function unlock() {
    try { ac = ac || new (self.AudioContext || self.webkitAudioContext)(); ac.resume(); } catch (_) { ac = null; }
    if (syn && mode !== 'off') try { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; syn.speak(u); } catch (_) { /* same */ }
  }
  function tick(kind) {
    if (!ac || mode === 'off') return;
    try {
      const t = ac.currentTime, o = ac.createOscillator(), g = ac.createGain();
      o.type = 'triangle'; o.frequency.setValueAtTime(kind === 'pull' ? 330 : 880, t); if (kind === 'pull') o.frequency.linearRampToValueAtTime(520, t + .12);
      g.gain.setValueAtTime(.22, t); g.gain.exponentialRampToValueAtTime(.001, t + .16);
      o.connect(g).connect(ac.destination); o.start(t); o.stop(t + .18);
    } catch (_) { /* no sound, no harm */ }
  }
  const DE = { 1: '', 2: 'Doppel ', 3: 'Triple ' }, EN = { 1: '', 2: 'double ', 3: 'treble ' };
  function dartName(d) {
    if (!d.mult) return mode === 'en' ? 'no score' : 'daneben';
    if (d.base === 25) return d.mult === 2 ? (mode === 'en' ? 'bullseye' : 'Bull') : '25';
    return (mode === 'en' ? EN : DE)[d.mult] + d.base;
  }
  const T = {
    de: { total: n => n ? String(n) : 'keine Punkte', bust: 'Überworfen', turn: (p, n, way) => (p ? p + ', ' : '') + (way || !p ? 'noch ' : '') + n + (way ? '. ' + way : ''), start: p => p + ' beginnt', left: n => `noch ${n}`, few: (k, n) => `${k === 1 ? 'Ein Pfeil' : 'Zwei Pfeile'}, ${n || 'keine Punkte'}`, fixed: (p, n) => `${p}, neuer Rest ${n}`,
      lost: 'Ich sehe die Scheibe nicht mehr.', back: 'Kamera zählt wieder mit.', off: 'Die Kamera ist aus.', nothing: p => `Keine Pfeile gesehen. ${p} ist noch dran.`,
      check: 'Scheibe gefunden, aber die Zahlen sind schwer zu lesen. Bitte am Handy prüfen, ob die 20 stimmt.', found: 'Scheibe gefunden. Gleich geht es los.', seen: 'Scheibe gefunden.', pull: 'Bitte erst die Pfeile ziehen.', closer: 'Ich finde die Scheibe nicht. Näher heran oder mehr Licht.', leg: p => `Leg für ${p}`, match: p => `Spiel für ${p}. Glückwunsch!`, on: 'Los geht es. ' },
    en: { total: n => n === 180 ? 'One hundred and eighty!' : n ? String(n) : 'no score', bust: 'Bust', turn: (p, n, way) => (p ? p + ', ' : '') + (way ? 'you require ' : '') + n + (way ? '. ' + way : ''), start: p => p + ' to throw first', left: n => `${n} left`, few: (k, n) => `${k === 1 ? 'One dart' : 'Two darts'}, ${n || 'no score'}`, fixed: (p, n) => `${p}, now on ${n}`,
      lost: 'I cannot see the board any more.', back: 'Camera is scoring again.', off: 'The camera is off.', nothing: p => `No darts seen. Still ${p} to throw.`,
      check: 'Board found, but the numbers are hard to read. Please check on the phone that the 20 is right.', found: 'Board found. Starting in a moment.', seen: 'Board found.', pull: 'Please pull the darts first.', closer: 'I cannot find the board. Move closer or add light.', leg: p => `Game shot, and the leg, ${p}`, match: p => `Game shot, and the match, ${p}!`, on: 'Game on. ' }
  };
  const call = k => (T[mode] || T.de)[k];
  root.Voice = { say, unlock, tick, dartName, call, set(m) { mode = m; if (m === 'off' && syn) try { syn.cancel(); } catch (_) { /* */ } }, get mode() { return mode; }, has: !!syn };
})(self);
