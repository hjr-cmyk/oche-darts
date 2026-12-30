/* X01 rules as a replayable event log. Pure functions, no DOM.
   Every correction or undo edits the log and the whole match is derived from it again, so score,
   averages and turn order can never drift apart. */
(function (root) {
  'use strict';
  const Board = root.Board || (typeof require !== 'undefined' ? require('./board.js') : null);

  /* cfg: {start:501|301, out:'double'|'straight', in:'straight'|'double', legs:n (first to n), players:[names]} */
  function create(cfg) { return { v: 1, cfg: Object.assign({ start: 501, out: 'double', in: 'straight', legs: 1, players: ['Spieler 1'] }, cfg), log: [] }; }

  function freshStats() { return { darts: 0, points: 0, f9d: 0, f9p: 0, coHit: 0, coTry: 0, high: 0, n180: 0, n140: 0, n100: 0, bestLeg: 0, bestVisit: 0 }; }

  function derive(m) {
    const { cfg } = m, n = cfg.players.length;
    const s = {
      cfg, turn: 0, leg: 0, starter: 0, over: false, winner: -1,
      players: cfg.players.map(name => ({ name, rest: cfg.start, open: cfg.in !== 'double', legs: 0, legDarts: 0, last: null, stats: freshStats() })),
      visits: [], visit: null, message: ''
    };
    const begin = () => {
      const p = s.players[s.turn];
      s.visit = { player: s.turn, leg: s.leg, start: p.rest, wasOpen: p.open, rest: p.rest, open: p.open, darts: [], bust: false, won: false, locked: false, scored: 0 };
    };
    begin();
    m.log.forEach((ev, i) => {
      if (s.over) return;
      const v = s.visit;
      if (ev.t === 'd') {
        if (v.locked || v.darts.length >= 3) return;
        const d = Board.dart(ev.m, ev.b), before = v.rest, wasOpen = v.open;
        let counted = d.points;
        if (!v.open) { if (d.mult === 2) v.open = true; else counted = 0; }
        const dbl = cfg.out === 'double';
        // A checkout attempt: the usual route from here is a single dart. (50 with three darts in hand is a set-up.)
        const way = wasOpen && checkout(before, 3 - v.darts.length, cfg.out), atDouble = !!way && way.length === 1;
        const rest = before - counted;
        const item = Object.assign({ i, rest: before, counted, atDouble, x: ev.x, y: ev.y, src: ev.s || 'm', p: ev.p, near: ev.near }, d);
        v.darts.push(item);
        if (rest === 0 && (!dbl || d.mult === 2)) { v.rest = 0; v.won = v.locked = true; }
        else if (rest < 0 || rest === 0 || (dbl && rest === 1)) { v.bust = v.locked = true; }
        else v.rest = rest;
        if (v.darts.length === 3) v.locked = true;
      } else if (ev.t === 'e') {
        s.visit.end = i; close();
      }
    });

    function close() {
      const v = s.visit, p = s.players[v.player], st = p.stats;
      const scored = v.bust ? 0 : v.start - v.rest;
      v.scored = scored;
      const thrown = v.won ? v.darts.length : 3; // a bust costs the whole visit, as in tournament statistics
      for (let k = p.legDarts; k < p.legDarts + thrown && k < 9; k++) st.f9d++;
      if (p.legDarts < 9) st.f9p += scored;
      p.legDarts += thrown; st.darts += thrown; st.points += scored;
      st.coTry += Math.max(v.darts.filter(d => d.atDouble).length, v.won ? 1 : 0);
      if (v.won) { st.coHit++; st.high = Math.max(st.high, v.start); }
      st.bestVisit = Math.max(st.bestVisit, scored);
      if (scored === 180) st.n180++; else if (scored >= 140) st.n140++; else if (scored >= 100) st.n100++;
      p.last = scored;
      if (!v.bust) { p.rest = v.rest; p.open = v.open; }
      s.visits.push(v);
      if (v.won) {
        p.legs++;
        st.bestLeg = st.bestLeg ? Math.min(st.bestLeg, p.legDarts) : p.legDarts;
        if (p.legs >= cfg.legs) { s.over = true; s.winner = v.player; s.visit = null; return; }
        s.leg++;
        s.starter = s.leg % n; s.turn = s.starter;
        for (const q of s.players) { q.rest = cfg.start; q.open = cfg.in !== 'double'; q.legDarts = 0; q.last = null; }
      } else s.turn = (s.turn + 1) % n;
      begin();
    }
    s.canUndo = m.log.length > 0;
    return s;
  }

  /* Provisional numbers include the visit in progress, so the average moves with every dart. */
  function average(s, i) {
    const p = s.players[i], v = s.visit, live = v && v.player === i && v.darts.length;
    const d = p.stats.darts + (live ? (v.bust ? 3 : v.darts.length) : 0), pts = p.stats.points + (live && !v.bust ? v.start - v.rest : 0);
    return d ? pts / d * 3 : 0;
  }

  function add(m, dart) {
    const s = derive(m);
    if (s.over || !s.visit || s.visit.locked) return false;
    m.log.push(Object.assign({ t: 'd' }, dart));
    return true;
  }
  function endVisit(m) {
    const s = derive(m);
    if (s.over) return false;
    m.log.push({ t: 'e', at: Date.now() });
    return true;
  }
  function undo(m) { return m.log.pop() || null; }
  /* Replace dart k of the running visit; later darts of the visit stay as they are. */
  function edit(m, logIndex, mult, base) {
    const ev = m.log[logIndex];
    if (!ev || ev.t !== 'd') return false;
    ev.m = mult; ev.b = base; ev.s = 'k'; delete ev.near;
    if (ev.x != null) { ev.ox = ev.x; ev.oy = ev.y; delete ev.x; delete ev.y; }
    return true;
  }
  function removeDart(m, logIndex) { if (m.log[logIndex] && m.log[logIndex].t === 'd') { m.log.splice(logIndex, 1); return true; } return false; }

  /* ---- checkout routes ----
     Standard tournament table for double out; the tests add every route up again. */
  const TABLE = parse(`170 T20 T20 DB,167 T20 T19 DB,164 T20 T18 DB,161 T20 T17 DB,160 T20 T20 D20,158 T20 T20 D19,157 T20 T19 D20,156 T20 T20 D18,
155 T20 T19 D19,154 T20 T18 D20,153 T20 T19 D18,152 T20 T20 D16,151 T20 T17 D20,150 T20 T18 D18,149 T20 T19 D16,148 T20 T16 D20,147 T20 T17 D18,
146 T20 T18 D16,145 T20 T15 D20,144 T20 T20 D12,143 T20 T17 D16,142 T20 T14 D20,141 T20 T19 D12,140 T20 T20 D10,139 T20 T13 D20,138 T20 T18 D12,
137 T20 T19 D10,136 T20 T20 D8,135 T20 T17 D12,134 T20 T14 D16,133 T20 T19 D8,132 T20 T16 D12,131 T20 T13 D16,130 T20 T18 D8,129 T19 T16 D12,
128 T18 T14 D16,127 T20 T17 D8,126 T19 T19 D6,125 T20 T19 D4,124 T20 T16 D8,123 T19 T16 D9,122 T18 T18 D7,121 T20 T11 D14,120 T20 S20 D20,
119 T19 T10 D16,118 T20 S18 D20,117 T20 S17 D20,116 T20 S16 D20,115 T20 S15 D20,114 T20 S14 D20,113 T20 S13 D20,112 T20 S12 D20,111 T20 S11 D20,
110 T20 S10 D20,109 T20 S9 D20,108 T20 S16 D16,107 T19 S10 D20,106 T20 S6 D20,105 T20 S13 D16,104 T18 S10 D20,103 T19 S6 D20,102 T20 S10 D16,
101 T17 S10 D20,100 T20 D20,99 T19 S10 D16,98 T20 D19,97 T19 D20,96 T20 D18,95 T19 D19,94 T18 D20,93 T19 D18,92 T20 D16,91 T17 D20,90 T18 D18,
89 T19 D16,88 T20 D14,87 T17 D18,86 T18 D16,85 T15 D20,84 T20 D12,83 T17 D16,82 T14 D20,81 T19 D12,80 T20 D10,79 T13 D20,78 T18 D12,77 T19 D10,
76 T20 D8,75 T17 D12,74 T14 D16,73 T19 D8,72 T16 D12,71 T13 D16,70 T18 D8,69 T19 D6,68 T20 D4,67 T17 D8,66 T10 D18,65 T19 D4,64 T16 D8,63 T13 D12,
62 T10 D16,61 T15 D8,60 S20 D20,59 S19 D20,58 S18 D20,57 S17 D20,56 S16 D20,55 S15 D20,54 S14 D20,53 S13 D20,52 S12 D20,51 S19 D16,50 S18 D16,
49 S17 D16,48 S16 D16,47 S15 D16,46 S6 D20,45 S13 D16,44 S12 D16,43 S11 D16,42 S10 D16,41 S9 D16,39 S7 D16,37 S5 D16,35 S3 D16,33 S1 D16,31 S15 D8,
29 S13 D8,27 S11 D8,25 S9 D8,23 S7 D8,21 S5 D8,19 S3 D8,17 S1 D8,15 S7 D4,13 S5 D4,11 S3 D4,9 S1 D4,7 S3 D2,5 S1 D2,3 S1 D1,
110b T20 DB,107b T19 DB,104b T18 DB,101b T17 DB`);
  function parse(t) {
    const o = {};
    for (const row of t.split(',')) {
      const [k, ...r] = row.trim().split(/\s+/);
      o[k] = r.map(d => d === 'DB' ? { m: 2, b: 25 } : { m: 'SDT'.indexOf(d[0]) + 1, b: +d.slice(1) });
    }
    return o;
  }
  const val = d => d.m * d.b;
  function checkout(rest, darts, out) {
    if (darts < 1 || rest < 1) return null;
    if (out === 'straight') return straight(rest, darts);
    if (rest <= 40 && rest % 2 === 0) return [{ m: 2, b: rest / 2 }];
    if (rest === 50 && darts === 1) return [{ m: 2, b: 25 }];
    const r = TABLE[rest], two = TABLE[rest + 'b'];
    if (r && r.length <= darts) return r;
    return two && darts >= 2 ? two : null;
  }
  const singles = [];
  for (let b = 20; b >= 1; b--) singles.push({ m: 1, b });
  function straight(rest, darts) {
    // Nobody needs a double here: two or three big singles beat one narrow bed.
    const k = Math.ceil(rest / 20);
    if (k > 1 && k <= darts && rest !== 25) return [...Array(k - 1).fill(0).map(() => ({ m: 1, b: 20 })), { m: 1, b: rest - 20 * (k - 1) }];
    const all = [...singles, { m: 1, b: 25 }, { m: 2, b: 25 }];
    for (let b = 20; b; b--) all.push({ m: 2, b });
    for (let b = 20; b; b--) all.push({ m: 3, b });
    const rank = d => (d.m === 1 && d.b !== 25 ? 0 : d.m === 3 ? 1 : 2) * 100 - d.b;
    all.sort((a, b) => rank(a) - rank(b));
    const go = (r, k) => {
      for (const d of all) if (val(d) === r) return [d];
      if (k <= 1) return null;
      for (const d of [...all].sort((a, b) => val(b) - val(a))) { if (val(d) < r) { const q = go(r - val(d), k - 1); if (q) return [d, ...q]; } }
      return null;
    };
    return rest > 60 * darts ? null : go(rest, darts);
  }
  const routeText = r => r ? r.map(d => Board.dart(d.m, d.b).label).join('  ') : '';

  const Game = { create, derive, average, add, endVisit, undo, edit, removeDart, checkout, routeText };
  root.Game = Game;
  if (typeof module !== 'undefined') module.exports = Game;
})(typeof self !== 'undefined' ? self : globalThis);
