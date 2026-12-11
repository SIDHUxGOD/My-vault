importScripts("./vault-storage.js?v=16");

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));

const types = {
  jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif",
  webp: "image/webp", bmp: "image/bmp", avif: "image/avif", heic: "image/heic",
  heif: "image/heif", mp4: "video/mp4", m4v: "video/mp4", mov: "video/quicktime",
  webm: "video/webm", mkv: "video/x-matroska", "3gp": "video/3gpp", avi: "video/x-msvideo",
  mpg: "video/mpeg", mpeg: "video/mpeg", ts: "video/mp2t", mp3: "audio/mpeg",
  m4a: "audio/mp4", wav: "audio/wav", ogg: "audio/ogg", aac: "audio/aac",
  flac: "audio/flac", opus: "audio/ogg", amr: "audio/amr", pdf: "application/pdf"
};

self.addEventListener("fetch", event => {
  const url = new URL(event.request.url);
  const scope = new URL(self.registration.scope);
  if (url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return;
  const path = url.pathname.slice(scope.pathname.length);
  if (path === "share-target" && event.request.method === "POST" && event.request.mode === "navigate") {
    event.respondWith(receiveShare(event.request, scope));
    return;
  }
  if (path === "_ping") {
    event.respondWith(new Response(null, { status: 204 }));
    return;
  }
  const match = /^_v\/([^/]+)\/([^/]+)$/.exec(path);
  if (match) event.respondWith(serve(event, match, url.searchParams.has("dl"), url.searchParams.has("cache")));
});

function ask(client, message) {
  return new Promise(resolve => {
    const channel = new MessageChannel();
    const finish = result => {
      clearTimeout(timer);
      channel.port1.close();
      resolve(result);
    };
    const timer = setTimeout(() => finish(null), 2500);
    channel.port1.onmessage = event => finish(event.data);
    try {
      client.postMessage(message, [channel.port2]);
    } catch {
      finish(null);
    }
  });
}

function readRange(header, size) {
  if (!header) return { start: 0, end: size - 1 };
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header.trim());
  if (!match || (!match[1] && !match[2]) || !size) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  if (start > end || start >= size) return null;
  return { start, end };
}

function streamFrom(client, request) {
  const channel = new MessageChannel();
  const port = channel.port1;
  let pending;
  const finish = () => {
    port.close();
    pending?.();
    pending = null;
  };

  client.postMessage(request, [channel.port2]);
  return new ReadableStream({
    pull(controller) {
      return new Promise(resolve => {
        pending = resolve;
        port.onmessage = ({ data }) => {
          if (data.done || data.err) {
            if (data.err) controller.error(new Error(data.err));
            else controller.close();
            finish();
            return;
          }
          controller.enqueue(new Uint8Array(data.buf));
          pending = null;
          resolve();
        };
        port.postMessage("next");
      });
    },
    cancel() {
      port.postMessage("stop");
      finish();
    }
  });
}

async function serve(event, match, download, cached) {
  let uid, name;
  try {
    uid = decodeURIComponent(match[1]);
    name = decodeURIComponent(match[2]);
  } catch {
    return new Response("Invalid file URL.", { status: 400 });
  }
  const direct = event.clientId && await self.clients.get(event.clientId);
  const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  let owner, meta;
  for (const client of [direct, ...windows.filter(window => window.id !== direct?.id)]) {
    if (!client || !client.url.startsWith(self.registration.scope)) continue;
    meta = await ask(client, { t: "meta", uid, cached });
    if (meta) {
      owner = client;
      break;
    }
  }
  if (!owner) return new Response("Open and unlock the vault, then try again.", { status: 503 });

  const range = event.request.headers.get("range");
  const bounds = readRange(range, meta.size);
  if (!bounds) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${meta.size}` } });
  const { start, end } = bounds;
  const headers = {
    "Content-Length": String(end - start + 1),
    "Accept-Ranges": "bytes",
    "Content-Type": download ? "application/octet-stream" : types[name.split(".").at(-1).toLowerCase()] || "application/octet-stream",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
  };
  if (range) headers["Content-Range"] = `bytes ${start}-${end}/${meta.size}`;
  if (download) {
    const encoded = encodeURIComponent(name).replace(/['()*]/g, char => "%" + char.charCodeAt(0).toString(16));
    headers["Content-Disposition"] = `attachment; filename*=UTF-8''${encoded}`;
  }
  const body = event.request.method === "HEAD" || !meta.size
    ? null
    : streamFrom(owner, { t: "stream", uid, start, end, dl: download, cached });
  return new Response(body, { status: range ? 206 : 200, headers });
}

self.addEventListener("notificationclick", event => {
  if (!event.notification.data?.transfers) return;
  event.notification.close();
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const vault = windows.find(client => client.url.startsWith(self.registration.scope));
    if (vault) {
      await vault.focus();
      vault.postMessage({ t: "show-transfers" });
    } else {
      await self.clients.openWindow(self.registration.scope);
    }
  })());
});

async function receiveShare(request, scope) {
  const saved = [];
  const target = new URL("./", scope);
  try {
    const body = await request.formData();
    const files = body.getAll("files").filter(file => file instanceof File && file.size);
    if (!files.length) throw new Error("No files");
    for (const file of files) {
      const id = crypto.randomUUID();
      await VaultStorage.put("inbox", id, { file, received: Date.now() });
      saved.push(id);
    }
    target.searchParams.set("share", "ready");
  } catch {
    await Promise.allSettled(saved.map(id => VaultStorage.remove("inbox", id)));
    target.searchParams.set("share", "failed");
  }
  return Response.redirect(target, 303);
}
