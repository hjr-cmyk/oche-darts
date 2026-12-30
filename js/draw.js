/* Drawings: the flat board, the camera overlay, the placement sketch. */
(function (root) {
  'use strict';
  const S = Board.SECTORS, R = Board.R, C = { red: '#c2272d', green: '#12734c', cream: '#f3e5c3', ink: '#1b1713', wire: '#cfc7b4' };
  const pt = (r, deg) => [r * Math.sin(deg * Math.PI / 180), -r * Math.cos(deg * Math.PI / 180)].map(v => v.toFixed(2)).join(' ');
  const ringSeg = (r0, r1, a) => `M${pt(r1, a - 9)}A${r1} ${r1} 0 0 1 ${pt(r1, a + 9)}L${pt(r0, a + 9)}A${r0} ${r0} 0 0 0 ${pt(r0, a - 9)}Z`;

  function board() {
    const seg = [];
    S.forEach((n, i) => {
      const a = i * 18, dark = i % 2 === 0;
      const cell = (r0, r1, fill) => seg.push(`<path d="${ringSeg(r0, r1, a)}" fill="${fill}"/>`);
      cell(R.bullOuter, R.tripleInner, dark ? C.ink : C.cream);
      cell(R.tripleInner, R.tripleOuter, dark ? C.red : C.green);
      cell(R.tripleOuter, R.doubleInner, dark ? C.ink : C.cream);
      cell(R.doubleInner, R.doubleOuter, dark ? C.red : C.green);
    });
    const nums = S.map((n, i) => { const [x, y] = pt(196, i * 18).split(' '); return `<text x="${x}" y="${y}" dy=".36em">${n}</text>`; }).join('');
    return `<circle r="226" fill="#0d0b09"/><g>${seg.join('')}</g><circle r="${R.bullOuter}" fill="${C.green}"/><circle r="${R.bullInner}" fill="${C.red}"/>` +
      `<g fill="none" stroke="${C.wire}" stroke-width="1.1" opacity=".75">${[R.bullOuter, R.tripleInner, R.tripleOuter, R.doubleInner, R.doubleOuter].map(r => `<circle r="${r}"/>`).join('')}${S.map((n, i) => `<path d="M${pt(R.bullOuter, i * 18 + 9)}L${pt(R.doubleOuter, i * 18 + 9)}"/>`).join('')}</g>` +
      `<g class="nums" fill="#f3efe6" text-anchor="middle">${nums}</g><g class="marks"></g>`;
  }

  /* Where darts without a camera position are drawn: the middle of their bed. */
  function bed(d) {
    if (!d.mult) return [150, 172];
    if (d.base === 25) return d.mult === 2 ? [0, 0] : [0, 11];
    const a = S.indexOf(d.base) * 18 * Math.PI / 180, r = d.mult === 3 ? 102 : d.mult === 2 ? 165 : 133;
    return [r * Math.sin(a), r * Math.cos(a)];
  }
  function marks(svg, darts) {
    const g = svg.querySelector('.marks');
    g.innerHTML = darts.map((d, i) => {
      let [x, y] = d.x != null ? [d.x, d.y] : bed(d);
      const r = Math.hypot(x, y); if (r > 214) { x *= 214 / r; y *= 214 / r; }
      return `<g transform="translate(${x.toFixed(1)} ${(-y).toFixed(1)})"><circle r="17" fill="#ffd21f" stroke="#16130f" stroke-width="3"/><text dy=".36em" text-anchor="middle" fill="#16130f">${i + 1}</text></g>`;
    }).join('');
  }

  /* The recognised board as a wire grid over the live picture; the 20 is filled so the eye checks one thing. */
  function overlay(ctx, h, W, H, plain) {
    const inv = Board.invert(h); if (!inv) return;
    const p = (r, deg) => { const t = deg * Math.PI / 180, q = Board.project(inv, r * Math.sin(t), r * Math.cos(t)); return [q[0] * W, q[1] * H]; };
    const poly = (pts, close) => { ctx.beginPath(); pts.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)); if (close) ctx.closePath(); };
    const arc = (r, a, b, n) => Array.from({ length: n + 1 }, (_, i) => p(r, a + (b - a) * i / n));
    const u = Math.max(1, Math.min(W, H) / 420);
    ctx.lineJoin = 'round';
    poly([...arc(R.doubleOuter, -9, 9, 6), ...arc(R.bullOuter, 9, -9, 2)], true); ctx.fillStyle = 'rgba(255,210,31,.7)'; ctx.fill();
    for (const [w, c] of [[4 * u, 'rgba(0,0,0,.55)'], [1.8 * u, '#ffd21f']]) {
      ctx.lineWidth = w; ctx.strokeStyle = c;
      for (const r of [R.bullOuter, R.tripleInner, R.tripleOuter, R.doubleInner, R.doubleOuter]) { poly(arc(r, 0, 360, 60), true); ctx.stroke(); }
      for (let i = 0; i < 20; i++) { poly([p(R.bullOuter, i * 18 + 9), p(R.doubleOuter, i * 18 + 9)]); ctx.stroke(); }
    }
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    if (plain) return;
    const size = Math.hypot(p(196, 0)[0] - p(170, 0)[0], p(196, 0)[1] - p(170, 0)[1]);
    for (const [n, a] of [[20, 0], [6, 90], [3, 180], [11, 270]]) {
      const [x, y] = p(248, a), f = Math.max(13 * u, Math.min(30 * u, size * 1.1));
      ctx.font = `700 ${f}px Saira, system-ui, sans-serif`;
      ctx.lineWidth = f * .28; ctx.strokeStyle = 'rgba(0,0,0,.8)'; ctx.strokeText(n, x, y);
      ctx.fillStyle = '#ffd21f'; ctx.fillText(n, x, y);
    }
  }

  const place = `<path d="M10 173H310" stroke="#f5e8c9" stroke-width="3" stroke-linecap="round" opacity=".5"/>
<g transform="translate(92 72) scale(.27)">${board()}</g>
<path d="M232 88 L120 22 L120 122Z" fill="#ffd21f" opacity=".28"/>
<g transform="translate(236 62) rotate(8)"><rect x="-4" y="0" width="34" height="64" rx="6" fill="#16130f"/><rect x="0" y="5" width="26" height="54" rx="2" fill="#f3e5c3"/><circle cx="13" cy="32" r="9" fill="#c2272d"/></g>
<path d="M243 126L222 172M252 128L274 172M248 126V172" stroke="#16130f" stroke-width="5" stroke-linecap="round"/>`;

  root.Draw = { board, marks, overlay, place, bed, C };
})(self);
