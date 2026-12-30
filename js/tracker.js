/* Decides what an observed board means for the match. Pure logic, no camera, no DOM.
   observe() receives one evaluated still image and returns events:
     {t:'dart', x, y, p}   a new dart is confirmed
     {t:'pulled', closed}  the darts have been taken out; closed: the visit had already been ended by hand
     {t:'covered'}         the board is hidden (somebody stands in front of it)
   The tracker never invents: a new dart needs two agreeing looks unless the first one is very clear. */
(function (root) {
  'use strict';
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

  class Tracker {
    constructor(o) { this.o = Object.assign({ same: 12, sure: 0.75, min: 0.25, second: 0.6, clear: 0.6, back: 0.15, pullLooks: 2, pullLooksOne: 3 }, o); this.reset(); }
    /* A new visit starts on an empty board. */
    reset() { this.old = []; this.absorb = false; this.known = []; this.maybe = []; this.empty = 0; this.waitEmpty = false; }
    /* The visit was closed by hand while darts are still in the board: ignore everything until it is empty. */
    awaitPull() { this.maybe = []; this.empty = 0; this.waitEmpty = true; }
    /* The change of player was undone: the darts in the board belong to the running visit again. */
    reopen() { this.waitEmpty = false; this.empty = 0; }
    /* The last look became the picture to compare with: darts known so far cannot show up as new any more. */
    accepted(look) { for (const k of this.known) k.fresh = false; if (look && look.single) this.old = [...this.old, ...look.single].slice(-40); }
    /* A dart was typed in while the camera watches: whatever is new in the next picture is that dart, not another one. */
    adopt() { this.absorb = 'all'; } // scoring goes on after a break: darts already in the board are not new
    typed(spot) { this.maybe = []; if (this.absorb !== 'all') this.absorb = [...(this.absorb || []), spot || {}]; }

    /* Two networks look at every throw: one compares before and after (tips), one judges the single picture (single).
       Both agree: take the middle. Only the single picture shows a new dart, in one place: believe it. */
    fuse(look) {
      const o = this.o, S = (look.single || []).filter(s => s.p > 0.5), more = S.length > this.known.length;
      for (const k of this.known) { // every known dart takes the one tip that belongs to it; a second tip beside it is a new dart
        const s = S.filter(q => dist(q, k) < 7).sort((a, b) => dist(a, k) - dist(b, k))[0];
        if (s) S.splice(S.indexOf(s), 1);
      }
      for (let i = S.length; i--;) if (this.known.some(k => dist(k, S[i]) < 3.5)) S.splice(i, 1);
      // Dark flights and shadows look like tips to the single-picture network. On its own it is only believed about a spot where it
      // saw nothing before this throw, and only if the comparison does not point somewhere else.
      const hint = look.tips.filter(t => t.p >= 0.15);
      const alone = S.filter(s => !this.old.some(k => dist(k, s) < 12) && (!hint.length || hint.some(t => dist(t, s) < 14)));
      const all = [];
      for (const t of look.tips.filter(t => t.p >= o.min).sort((a, b) => b.p - a.p)) {
        if (all.length && (t.p < o.second || all.some(q => dist(q.from, t) < 9))) continue; // a second peak beside the first is the same dart
        const s = S.filter(q => dist(q, t) < 9).sort((a, b) => dist(a, t) - dist(b, t))[0];
        all.push(s ? { x: (t.x + s.x) / 2, y: (t.y + s.y) / 2, p: Math.max(t.p, o.sure), from: t } : { x: t.x, y: t.y, p: t.p, from: t });
      }
      S.length = 0; S.push(...alone.sort((a, b) => b.p - a.p)); // two tips close together are one dart seen twice, also beside a known dart as long as the count did not grow
      return all.length || !S.length || S[0].p < 0.6 || (!more && this.known.some(k => dist(k, S[0]) < 14)) || S.some(s => dist(s, S[0]) > 16) ? all : [{ x: S[0].x, y: S[0].y, p: 0.5 }];
    }
    /* look: {covered, tips:[{x,y,p}] new tips against the last accepted image, seen: number of darts in the
       board (absolute), gone: darts vanished since the last accepted image, room: free slots in the visit} */
    observe(look) {
      const o = this.o;
      if (look.covered) { this.maybe = []; return [{ t: 'covered' }]; }
      const out = [];
      if (look.seen === 0) {
        this.absorb = false; // nothing there that would have to be taken over
        this.empty++;
        this.maybe = [];
        const need = this.known.length >= 2 || this.waitEmpty ? o.pullLooks : o.pullLooksOne;
        if ((this.known.length || this.waitEmpty) && this.empty >= need) { const closed = this.waitEmpty; this.reset(); out.push({ t: 'pulled', closed }); }
        return out;
      }
      this.empty = 0;
      // A dart left its place and there are fewer than before, or nothing new: somebody is pulling. Otherwise a new dart pushed it aside.
      if (this.waitEmpty || (look.gone && (look.seen < this.known.length || !this.fuse(look).length))) { this.maybe = []; return out; }
      if (this.absorb) {
        const all = this.absorb === 'all', now = all ? (look.single || []).filter(q => q.p > 0.5) : this.fuse(look);
        // Every typed dart takes the new tip nearest to it. What is left was thrown meanwhile and counts as usual.
        const mine = all ? now : this.absorb.map(s => now.length ? now.splice(now.reduce((b, q, i) => dist(q, s) < dist(now[b], s) ? i : b, 0), 1)[0] : s).filter(q => q.x != null);
        this.known.push(...mine.map(q => Object.assign({ fresh: true }, q)));
        this.absorb = false; this.maybe = [];
        if (all || !now.length) return out;
      }
      const next = [], left = (look.back || []).some(g => g.p >= o.back && this.known.some(k => !k.fresh && dist(k, g) < 14));
      const fresh = this.fuse(look).filter(t => (look.seen >= this.known.length || t.p >= o.clear || !left) // a known dart is gone: somebody is pulling, a faint tip is no throw
        && !this.known.some(k => dist(k, t) < (k.fresh ? 8 : t.p < 0.6 ? 4 : 0)));
      for (const t of fresh) {
        if (out.length >= look.room) break;
        const m = this.maybe.find(q => dist(q, t) < o.same);
        if (t.p >= o.sure || m) {
          const d = m && m.p > 0 ? { x: (t.x * t.p + m.x * m.p) / (t.p + m.p), y: (t.y * t.p + m.y * m.p) / (t.p + m.p), p: Math.max(t.p, m.p) } : { x: t.x, y: t.y, p: t.p };
          this.known.push(Object.assign({ fresh: true }, d));
          out.push(Object.assign({ t: 'dart' }, d));
        } else next.push(t);
      }
      this.maybe = next;
      return out;
    }
  }
  root.Tracker = Tracker;
  if (typeof module !== 'undefined') module.exports = Tracker;
})(typeof self !== 'undefined' ? self : globalThis);
