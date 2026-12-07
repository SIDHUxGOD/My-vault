(() => {
  const $ = s => document.querySelector(s);
  /* Stretchy bubble buttons: hold and the bubble keeps inflating, drag and it stretches toward your finger
     (volume-preserving), let go and it wobbles back like jelly. */
  const SEL = 'button:not(.chip):not(:disabled), .btn', S = new Map(); let raf = 0, last = 0, moved = 0, blockClick = 0;
  const K = 340, C = 15;
  function frame(t) {
    const dt = Math.min(.03, (t - last) / 1000 || .016); last = t; let live = false;
    for (const [el, s] of S) {
      let ta = 1, tb = 1, tx = 0, ty = 0, rot = 0;
      if (s.down) {
        const hold = Math.min(1, (t - s.t0) / 1100), dx = s.px - s.cx, dy = s.py - s.cy, L = Math.hypot(dx, dy);
        const ang = L > 4 ? Math.atan2(dy, dx) : 0;
        ta = Math.min(3.4, 1 + 2.4 * (1 - Math.exp(-L / 180)) + hold * .16 + (L > 4 ? 0 : .04 * Math.sin(t / 110)));
        tb = Math.max(.5, 1 / ta * (1 - hold * .03));
        const sh = Math.min(L * .5, 170); tx = Math.cos(ang) * sh; ty = Math.sin(ang) * sh; rot = ang;
        if (L <= 4) rot = 0;
        s.rot = rot;
      }
      for (let i = 0; i < 2; i++) {
        const h = dt / 2;
        for (const [k, tgt] of [['x', tx], ['y', ty], ['a', ta], ['b', tb]]) { s.v[k] += ((tgt - s.p[k]) * K - s.v[k] * C) * h; s.p[k] += s.v[k] * h; }
      }
      const rest = !s.down && Math.abs(s.p.x) + Math.abs(s.p.y) < .05 && Math.abs(s.p.a - 1) + Math.abs(s.p.b - 1) < .001 && Math.abs(s.v.a) + Math.abs(s.v.b) < .01;
      if (rest) { el.style.transform = ''; el.style.willChange = ''; S.delete(el); continue; }
      live = true;
      el.style.transform = `translate(${s.p.x.toFixed(2)}px,${s.p.y.toFixed(2)}px) rotate(${s.rot}rad) scale(${s.p.a.toFixed(4)},${s.p.b.toFixed(4)}) rotate(${-s.rot}rad)`;
    }
    raf = live ? requestAnimationFrame(frame) : 0;
  }
  const kick = () => { if (!raf) { last = performance.now(); raf = requestAnimationFrame(frame); } };
  addEventListener('pointerdown', e => {
    const el = e.target.closest(SEL); if (!el) return;
    const r = el.getBoundingClientRect(); let s = S.get(el);
    if (!s) S.set(el, s = { p: { x: 0, y: 0, a: 1, b: 1 }, v: { x: 0, y: 0, a: 0, b: 0 }, rot: 0 });
    Object.assign(s, { down: true, t0: performance.now(), px: e.clientX, py: e.clientY, sx: e.clientX, sy: e.clientY, cx: r.left + r.width / 2 - s.p.x, cy: r.top + r.height / 2 - s.p.y, w: Math.max(40, r.width), pid: e.pointerId });
    el.style.willChange = 'transform'; moved = 0; try { el.setPointerCapture(e.pointerId); } catch {} kick();
  }, true);
  addEventListener('pointermove', e => {
    for (const s of S.values()) if (s.down && s.pid === e.pointerId) { s.px = e.clientX; s.py = e.clientY; moved = Math.max(moved, Math.hypot(e.clientX - s.sx, e.clientY - s.sy)); }
  }, true);
  const up = e => { for (const s of S.values()) if (s.down && s.pid === e.pointerId) { s.down = false; if (moved > 14) blockClick = performance.now() + 450; } kick(); };
  ['pointerup', 'pointercancel'].forEach(n => addEventListener(n, up, true));
  addEventListener('click', e => { if (performance.now() < blockClick && e.target.closest(SEL)) { e.stopImmediatePropagation(); e.preventDefault(); } }, true);
  /* install helper */
  let deferred; const app = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  if (app) document.body.classList.add('is-app');
  addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred = e; document.body.classList.add('can-install'); });
  addEventListener('appinstalled', () => { deferred = null; document.body.classList.remove('can-install'); });
  $('#install').onclick = async () => {
    if (deferred) { deferred.prompt(); await deferred.userChoice.catch(() => {}); deferred = null; document.body.classList.remove('can-install'); return; }
    const ok = x => x ? '✓' : '✗', lines = [];
    const m = await fetch('manifest.webmanifest', { cache: 'no-store' }).then(r => r.ok ? r.json() : null).catch(() => null);
    lines.push(`${ok(location.protocol === 'https:' || location.hostname === 'localhost')} Secure (https) page`);
    lines.push(`${ok(m)} manifest.webmanifest found`);
    const icons = m ? await Promise.all(m.icons.map(i => fetch(i.src, { cache: 'no-store' }).then(r => r.ok).catch(() => false))) : [];
    lines.push(`${ok(m && icons.length && icons.every(Boolean))} All app icons found`);
    const sw = await navigator.serviceWorker?.getRegistration().catch(() => null);
    lines.push(`${ok(sw)} Service worker registered`);
    const est = await navigator.storage?.estimate?.().catch(() => null), incog = est && est.quota && est.quota < 300 * 1048576;
    lines.push(`${ok(!incog)} Normal tab (not Incognito)`);
    alert(`Install check\n\n${lines.join('\n')}\n\n` + (lines.some(l => l[0] === '✗') ? 'Fix the ✗ items. Upload any missing file to your GitHub repo, wait for the green tick, and open the page in a normal Chrome tab (not Incognito).' : 'Everything looks fine. Open Chrome\'s ⋮ menu and tap "Install app" or "Add to Home screen". If it says it is already installed, open it from your app drawer.'));
  };
})();
