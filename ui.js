(() => {
  const $ = s => document.querySelector(s), reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  /* animation helpers used by the app */
  window.UI = {
    show(el) { clearTimeout(el._ht); el.classList.remove('leaving'); el.hidden = false; },
    hide(el, cb) {
      if (el.hidden) { cb && cb(); return; }
      if (reduce) { el.hidden = true; cb && cb(); return; }
      el.classList.add('leaving'); clearTimeout(el._ht); el._ht = setTimeout(() => { el.hidden = true; el.classList.remove('leaving'); cb && cb(); }, 270);
    },
    flipOpen(el, from) {
      if (reduce || !from || !el.animate) return;
      const r = from.getBoundingClientRect(), W = innerWidth, H = innerHeight;
      el.animate([{ transform: `translate(${r.left + r.width / 2 - W / 2}px,${r.top + r.height / 2 - H / 2}px) scale(${r.width / W},${r.height / H})`, opacity: 0, borderRadius: '48px' }, { transform: 'none', opacity: 1, borderRadius: '0px' }], { duration: 520, easing: 'cubic-bezier(.2,.9,.25,1)' });
    },
    flipClose(el, from, cb) {
      const done = () => { el.hidden = true; cb && cb(); };
      if (reduce || !el.animate) return done();
      let to;
      if (from) { const r = from.getBoundingClientRect(), W = innerWidth, H = innerHeight; to = { transform: `translate(${r.left + r.width / 2 - W / 2}px,${r.top + r.height / 2 - H / 2}px) scale(${r.width / W},${r.height / H})`, opacity: 0, borderRadius: '48px' }; }
      else to = { transform: 'translateY(40px) scale(.96)', opacity: 0, borderRadius: '24px' };
      const a = el.animate([{ transform: 'none', opacity: 1, borderRadius: '0px' }, to], { duration: 340, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'forwards' });
      a.onfinish = () => { done(); a.cancel(); };
    }
  };
  /* sliding indicator for the All / Photos / Videos / Other control */
  const seg = $('.seg'), ind = document.createElement('i'); ind.id = 'segInd'; seg.prepend(ind);
  const place = fast => { const on = seg.querySelector('.chip.on'); if (!on || !on.offsetWidth) return; if (fast) ind.style.transition = 'none'; ind.style.width = on.offsetWidth + 'px'; ind.style.transform = `translateX(${on.offsetLeft}px)`; if (fast) { ind.offsetWidth; ind.style.transition = ''; } };
  new MutationObserver(() => place(false)).observe(seg, { attributes: true, subtree: true, attributeFilter: ['class'] });
  new ResizeObserver(() => place(true)).observe(seg); document.fonts && document.fonts.ready.then(() => place(true));
  /* header turns to glass once you scroll */
  const hd = $('header'); addEventListener('scroll', () => hd.classList.toggle('stuck', scrollY > 6), { passive: true });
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
