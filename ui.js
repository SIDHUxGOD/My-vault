(() => {
  const root = document.documentElement, $ = s => document.querySelector(s);
  // stretchy bubbles: the button follows your finger a little and springs back
  const SEL = 'button, .btn, .card'; let el, box, pid, sx, sy;
  const release = () => { if (!el) return; el.classList.remove('drag'); el.style.transform = ''; el = null; };
  addEventListener('pointerdown', e => { const t = e.target.closest(SEL); if (!t || t.disabled) return; el = t; box = t.getBoundingClientRect(); sx = e.clientX; sy = e.clientY; pid = e.pointerId; t.classList.add('drag'); }, true);
  addEventListener('pointermove', e => {
    if (!el || e.pointerId !== pid) return;
    const dx = e.clientX - sx, dy = e.clientY - sy, nx = Math.min(1, Math.abs(dx) / box.width), ny = Math.min(1, Math.abs(dy) / box.height);
    el.style.transform = `translate(${dx * .22}px,${dy * .22}px) scale(${1 + nx * .16 + .03},${1 + ny * .16 - nx * .06 - .02})`;
  }, true);
  ['pointerup', 'pointercancel'].forEach(n => addEventListener(n, release, true));
  // install helper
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
