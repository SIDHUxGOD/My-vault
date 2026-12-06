self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
const MT = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', avif: 'image/avif', mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mkv: 'video/x-matroska', '3gp': 'video/3gpp', mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', ogg: 'audio/ogg', aac: 'audio/aac', flac: 'audio/flac', opus: 'audio/ogg', pdf: 'application/pdf' };
const mime = n => MT[n.split('.').pop().toLowerCase()] || 'application/octet-stream';
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url), m = u.pathname.match(/\/_v\/([^/]+)\/([^/]+)$/);
  if (m) e.respondWith(serve(e, m[1], decodeURIComponent(m[2]), u.searchParams.has('dl')));
});
const ask = (c, msg) => new Promise(res => { const ch = new MessageChannel(); ch.port1.onmessage = ev => res(ev.data); c.postMessage(msg, [ch.port2]); setTimeout(() => res(null), 5000); });
async function serve(e, uid, name, dl) {
  const cs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true }); let c, meta;
  for (const x of cs) { meta = await ask(x, { t: 'meta', uid }); if (meta) { c = x; break; } }
  if (!c) return new Response('Open the vault page first, then try again.', { status: 503 });
  const size = meta.size, r = e.request.headers.get('range'), g = !dl && r && /bytes=(\d*)-(\d*)/.exec(r); let s = 0, en = size - 1, status = 200;
  if (g) { status = 206; if (g[1] === '') s = Math.max(0, size - +g[2]); else { s = +g[1]; if (g[2] !== '') en = Math.min(+g[2], size - 1); } }
  if (s > en || s >= size) return new Response('', { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
  const ch = new MessageChannel(); c.postMessage({ t: 'stream', uid, start: s, end: en, dl }, [ch.port2]);
  const body = new ReadableStream({
    pull: ctrl => new Promise(res => { ch.port1.onmessage = ev => { const d = ev.data; if (d.done) ctrl.close(); else if (d.err) ctrl.error(new Error(d.err)); else ctrl.enqueue(new Uint8Array(d.buf)); res(); }; ch.port1.postMessage('next'); }),
    cancel: () => ch.port1.postMessage('stop')
  });
  const h = { 'Content-Length': String(en - s + 1), 'Accept-Ranges': 'bytes', 'Content-Type': dl ? 'application/octet-stream' : mime(name) };
  if (status === 206) h['Content-Range'] = `bytes ${s}-${en}/${size}`;
  if (dl) h['Content-Disposition'] = `attachment; filename*=UTF-8''${encodeURIComponent(name)}`;
  return new Response(body, { status, headers: h });
}
