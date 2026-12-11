"use strict";

const VaultLibrary = (() => {
  const MiB = 1048576;
  const $ = id => document.getElementById(id);
  const store = VaultStorage;
  const hex = bytes => [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, "0")).join("");
  const blobHashes = new WeakMap();
  const pending = new Set();
  const transfers = new Set();
  const reserved = new Map();
  let api;
  let account;
  let view = "files";
  let albumKey;
  let cleanupRows = [];
  let verification;
  let loadingInbox = false;
  let reportLimit = 36;
  let catalog;
  let allFiles = [];
  let persistence = Promise.resolve();
  const emptyCatalog = () => ({ files: {}, albums: {}, history: [], downloads: {} });
  catalog = emptyCatalog();
  let lastSaved = emptyCatalog();

  function fileData(uid) {
    return Object.hasOwn(catalog.files, uid) ? catalog.files[uid] : null;
  }

  function editFile(uid, update) {
    const current = fileData(uid) || {};
    Object.defineProperty(catalog.files, uid, {
      value: { ...current, ...update }, enumerable: true, writable: true, configurable: true
    });
    return save();
  }

  function save() {
    if (!account) return Promise.resolve();
    const key = account;
    const data = structuredClone(catalog);
    persistence = persistence.catch(() => {}).then(async () => {
      await store.update("catalog", key, stored => mergeCatalog(stored || emptyCatalog(), lastSaved, data));
      lastSaved = data;
    });
    persistence.catch(error => api.message("Couldn't save local vault information: " + error.message, true));
    return persistence;
  }

  function mergeCatalog(stored, previous, next) {
    for (const field of ["files", "albums", "downloads"]) {
      const actual = stored[field] ||= {};
      const old = previous[field];
      const current = next[field];
      for (const key of new Set([...Object.keys(old), ...Object.keys(current)])) {
        const before = Object.hasOwn(old, key) ? old[key] : undefined;
        const after = Object.hasOwn(current, key) ? current[key] : undefined;
        if (JSON.stringify(before) === JSON.stringify(after)) continue;
        if (!after) {
          delete actual[key];
          continue;
        }
        const delta = Object.fromEntries(Object.entries(after).filter(([name,value]) =>
          JSON.stringify(value) !== JSON.stringify(before?.[name])));
        Object.defineProperty(actual,key,{
          value:{ ...(Object.hasOwn(actual,key) ? actual[key] : {}), ...delta },
          enumerable:true,configurable:true,writable:true
        });
      }
    }
    const previousIds = new Set(previous.history.map(entry => entry.id));
    const entries = new Map((stored.history || []).map(entry => [entry.id,entry]));
    for (const entry of next.history) if (!previousIds.has(entry.id)) entries.set(entry.id,entry);
    stored.history = [...entries.values()].sort((a,b)=>b.date-a.date).slice(0,80);
    return stored;
  }

  const revision = file => JSON.stringify([file.size, file.enc, Object.entries(file.parts).map(([index, message]) =>
    [index, message.id, String(message.media?.document?.id ?? "")])]);
  const available = file => !file.locked && !file.trashed && api.complete(file);
  const find = uid => allFiles.find(file => file.uid === uid);
  const bytesText = bytes => bytes < 1000 ? bytes + " B" : new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(bytes / (bytes >= 1e9 ? 1e9 : bytes >= 1e6 ? 1e6 : 1e3)) + (bytes >= 1e9 ? " GB" : bytes >= 1e6 ? " MB" : " KB");

  async function setAccount(id) {
    await persistence.catch(() => {});
    account = String(id);
    catalog = emptyCatalog();
    try { catalog = await store.get("catalog", account) || emptyCatalog(); }
    catch (error) { api.message("Local vault information is unavailable: " + error.message, true); }
    catalog.history = catalog.history.map(entry => ({ ...entry, id: entry.id || crypto.randomUUID() }));
    lastSaved = structuredClone(catalog);
    pending.clear();
    for (const [uid, record] of Object.entries(catalog.files)) {
      if (record.check === "pending") pending.add(uid);
    }
  }

  function status(file) {
    if (!api.complete(file)) return "Incomplete";
    const entry = fileData(file.uid);
    if (entry?.revision !== revision(file)) return entry?.check === "pending" ? "Waiting for verification" : "Unverified";
    return { matched: "Verified", readable: "Read back", mismatch: "Mismatch", failed: "Restore failed" }[entry.check] || "Unverified";
  }

  // Normalize browser/network chunk boundaries before building a bounded-memory SHA-256 fingerprint.
  async function fingerprint(chunks, expectedSize, progress = () => {}) {
    const block = new Uint8Array(4 * MiB);
    const leaves = new Uint8Array(Math.ceil(expectedSize / block.length) * 32);
    let next = 0;
    let filled = 0;
    let total = 0;
    async function commit() {
      leaves.set(new Uint8Array(await crypto.subtle.digest("SHA-256", block.subarray(0, filled))), next);
      next += 32;
      filled = 0;
    }
    for await (const chunk of chunks) {
      if (total + chunk.byteLength > expectedSize) throw new Error("The restored file is larger than expected");
      for (let offset = 0; offset < chunk.byteLength;) {
        const take = Math.min(block.length - filled, chunk.byteLength - offset);
        block.set(chunk.subarray(offset, offset + take), filled);
        filled += take;
        offset += take;
        total += take;
        if (filled === block.length) await commit();
      }
      progress(total);
    }
    if (total !== expectedSize) throw new Error("The restored file ended early");
    if (filled) await commit();
    return hex(await crypto.subtle.digest("SHA-256", leaves));
  }

  function digestFile(file) {
    if (!blobHashes.has(file)) blobHashes.set(file, fingerprint(file.stream(), file.size));
    return blobHashes.get(file);
  }

  async function reserve(task) {
    if (task.reserved) return true;
    const original = task.file;
    const candidates = allFiles.filter(file => available(file) && file.size === original.size &&
      ["Verified", "Read back"].includes(status(file)));
    const key = JSON.stringify([task.folder, original.name.replace(/[|/]/g, "_"), original.size, original.lastModified]);
    const other = reserved.get(key);
    if (other) throw new Error("A file with these details is already in the upload queue. Rename one of the files to upload both.");
    task.reserved = key;
    reserved.set(key, task);
    if (!candidates.length) return true;
    const digest = await digestFile(original);
    const duplicate = candidates.find(file => fileData(file.uid)?.readback === digest);
    if (!duplicate) return true;
    api.message("Already backed up: " + duplicate.name);
    return false;
  }

  function release(task) {
    if (reserved.get(task.reserved) === task) reserved.delete(task.reserved);
  }

  async function uploaded(uid, file) {
    try {
      const original = await digestFile(file);
      await editFile(uid, { original, size: file.size, check: "pending", revision: null });
      pending.add(uid);
    } catch (error) {
      api.message("Upload saved. Verification couldn't start: " + error.message, true);
    }
  }

  async function verify(file, automatic = false) {
    if (verification || !available(file)) return;
    const expected = fileData(file.uid)?.original;
    const current = revision(file);
    verification = { uid: file.uid, progress: 0, abort: new AbortController() };
    const check = verification;
    pending.delete(file.uid);
    refreshPanel();
    try {
      const readback = await fingerprint(api.chunks(file, { signal: check.abort.signal }), file.size, total => {
        const percent = Math.floor(total * 100 / file.size);
        if (percent !== check.progress) {
          check.progress = percent;
          if ($("verifyProgress")) $("verifyProgress").textContent = "Reading back " + percent + "%";
        }
      });
      const comparison = expected ? (expected === readback ? "matched" : "mismatch") : "readable";
      await editFile(file.uid, { readback, revision: current, check: comparison, checked: Date.now() });
      if (!automatic) api.message(comparison === "matched" ? "Restore test passed. Matches the original." :
        comparison === "readable" ? "Restore test read every byte. No original fingerprint is available." :
        "Restore test found a mismatch. Keep the original.", comparison === "mismatch");
    } catch (error) {
      if (!check.abort.signal.aborted) {
        await editFile(file.uid, { readback: null, revision: current, check: "failed", checked: Date.now() }).catch(() => {});
        if (!automatic) api.message("Restore test failed: " + error.message, true);
      }
    } finally {
      verification = null;
      api.render();
    }
  }

  async function verifyPending() {
    if (verification || !navigator.onLine || api.busy()) return;
    for (const uid of pending) {
      const file = find(uid);
      if (file && available(file)) {
        await verify(file, true);
        if (api.busy() || !navigator.onLine) break;
      }
    }
  }

  function loadFiles(files) {
    allFiles = files;
    queueMicrotask(() => verifyPending().catch(error => api.message(error.message, true)));
  }

  function record(task, result) {
    if (!account) return;
    catalog.history.unshift({ id: crypto.randomUUID(), uid: task.f?.uid || task.uid || null, kind: task.kind, result,
      date: Date.now(), name: task.enc || task.f?.enc || api.encrypted() ? null : task.name, size: task.size });
    catalog.history.length = Math.min(80, catalog.history.length);
    save().catch(() => {});
    if (view === "history") refreshPanel();
  }

  async function cacheName(file) {
    return "tv-download-" + hex(await crypto.subtle.digest("SHA-256",
      new TextEncoder().encode(JSON.stringify([account, file.uid, revision(file)]))));
  }

  function writer(worker) {
    return (message, transferable = []) => new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Local download storage did not respond")), 15000);
      worker.onmessage = ({ data }) => {
        clearTimeout(timer);
        if (data.error) reject(Object.assign(new Error(data.error), { name: data.name }));
        else resolve(data);
      };
      worker.onerror = event => {
        clearTimeout(timer);
        reject(new Error(event.message || "Download storage is unavailable"));
      };
      try { worker.postMessage(message, transferable); }
      catch (error) { clearTimeout(timer); reject(error); }
    });
  }

  async function stageDownload(file, task) {
    if (transfers.has(file.uid)) throw new Error("This file is already downloading");
    const block = api.blockSize(file);
    const rawSize = file.size + (file.enc ? Math.ceil(file.size / block) * 16 : 0);
    const name = await cacheName(file);
    if (transfers.has(file.uid)) throw new Error("This file is already downloading");
    const worker = new Worker("./download-worker.js?v=17");
    const send = writer(worker);
    transfers.add(file.uid);
    try {
      const { offset } = await send({ type: "open", name, size: rawSize, block: MiB });
      catalog.downloads[file.uid] = { name, revision: revision(file), size: file.size, ready: false };
      await save();
      let written = offset;
      let index = offset === rawSize ? Math.ceil(rawSize / MiB) : Math.floor(offset / MiB);
      task.phase = offset === rawSize ? "Saving file" : offset ? "Resuming" : "Connecting to Telegram";
      task.sent = Math.min(file.size, index * block);
      api.progress(task, true);
      for await (const bytes of api.chunks(file, { index, raw: true, cancelled: () => task.cancel, signal: task.abort.signal })) {
        const length = bytes.byteLength;
        const copy = new Uint8Array(bytes);
        await send({ type: "write", bytes: copy.buffer, offset: written, flush: index % 8 === 7 }, [copy.buffer]);
        written += length;
        index++;
        task.sent = Math.min(file.size, index * block);
        task.phase = "Downloading";
        api.progress(task);
      }
      if (written !== rawSize) throw new Error("Download ended before all bytes arrived");
      await send({ type: "close" });
      catalog.downloads[file.uid].ready = true;
      await save();
      return await localBlob(name);
    } finally {
      await send({ type: "close" }).catch(() => {});
      worker.terminate();
      transfers.delete(file.uid);
    }
  }

  async function localBlob(name) {
    const root = await navigator.storage.getDirectory();
    return (await root.getFileHandle(name)).getFile();
  }

  async function clearDownload(uid) {
    if (transfers.has(uid)) throw new Error("Wait until this download stops.");
    const cached = catalog.downloads[uid];
    if (!cached) return;
    const root = await navigator.storage.getDirectory();
    await root.removeEntry(cached.name).catch(error => {
      if (error.name !== "NotFoundError") throw error;
    });
    delete catalog.downloads[uid];
    await save();
    refreshPanel();
  }

  function protect(action) {
    return async event => {
      const button = event?.currentTarget;
      if (button) button.disabled = true;
      try { await action(); }
      catch (error) { api.message(error.message, true); }
      finally { if (button?.isConnected) button.disabled = false; }
    };
  }

  function node(tag, text, className) {
    const element = document.createElement(tag);
    if (text) element.textContent = text;
    if (className) element.className = className;
    return element;
  }

  function button(label, action, style = "ghost") {
    const element = node("button", label, style + " sm");
    element.type = "button";
    element.onclick = protect(action);
    return element;
  }

  function row(parent, title, detail, actions = []) {
    const element = node("article", "", "library-row");
    element.append(node("strong", title), node("p", detail, "hint"));
    if (actions.length) {
      const controls = node("div", "", "library-actions");
      controls.append(...actions);
      element.append(controls);
    }
    parent.append(element);
    return element;
  }

  const thumbQueue = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      thumbQueue.unobserve(entry.target);
      entry.target.loadThumb();
    }
  }, { root: $("libraryContent"), rootMargin: "120px" });

  function reportRow(panel,file,detail,actions) {
    const item = row(panel,file.name,detail,actions);
    item.classList.add("library-file");
    const head = node("div","","library-file-head");
    const caption = node("div");
    caption.append(item.querySelector("strong"),item.querySelector("p"));
    const extension = file.name.split(".").at(-1);
    const thumb = node("div",file.locked ? "LOCK" : (extension.length <= 5 ? extension.toUpperCase() : "FILE"),"library-thumb");
    thumb.setAttribute("aria-hidden","true");
    head.append(thumb,caption);
    item.prepend(head);

    if (!file.locked && ["image","video"].includes(api.kind(file.name)) && (file.thumb || file.size < 8e6)) {
      thumb.loadThumb=async()=>{
        try {
          const url=await api.thumb(file);
          if(!url||!thumb.isConnected)return;
          const image=new Image();
          image.alt="";
          image.src=url;
          await image.decode();
          if(thumb.isConnected)thumb.replaceChildren(image);
        } catch {}
      };
      thumbQueue.observe(thumb);
    }
  }

  function showPanel(tab = "report") {
    const panel=$("libraryContent");
    if(view!==tab) {
      panel.scrollTop=0;
      if(tab==="report")reportLimit=36;
    }
    view = tab;
    refreshPanel();
    api.show($("libraryPanel"));
  }

  function refreshPanel() {
    if (view === "files") return;
    const panel = $("libraryContent");
    if (!panel) return;
    thumbQueue.disconnect();
    panel.replaceChildren();
    for (const tab of $("libraryTabs").querySelectorAll("button")) {
      tab.classList.toggle("on", tab.dataset.panel === view);
      tab.setAttribute("aria-pressed", String(tab.dataset.panel === view));
    }
    const visible = allFiles.filter(file => !file.trashed);
    if (view === "report") {
      const counts = {};
      for (const file of visible) {
        const key = status(file);
        counts[key] = (counts[key] || 0) + 1;
      }
      row(panel, "Backup report", Object.entries(counts).map(([key, count]) => count + " " + key.toLowerCase()).join(" · ") || "No files yet.");
      if (verification) {
        const check = verification;
        const item = row(panel, "Testing restore", "Reading back " + check.progress + "%",
          [button("Stop", () => check.abort.abort())]);
        item.querySelector("p").id = "verifyProgress";
      }
      for (const file of visible.slice(0,reportLimit)) {
        const test = button("Test restore", () => verify(file));
        test.disabled = !available(file) || Boolean(verification);
        const detail = api.complete(file) ? status(file) : `Incomplete · ${Object.keys(file.parts).length} of ${file.n} parts`;
        const open = button("Open", () => { closePanel(true); api.open(file); });
        const data = fileData(file.uid);
        reportRow(panel,file,detail + (data?.checked && data.revision === revision(file) ? " · " + new Date(data.checked).toLocaleDateString() : ""),[test,open]);
      }
      if(visible.length>reportLimit) panel.append(button("Show more files",()=>{
        reportLimit+=36;
        refreshPanel();
      }));
    } else if (view === "history") {
      for (const [uid, entry] of Object.entries(catalog.downloads)) {
        const file = find(uid);
        const current = file && available(file) && revision(file) === entry.revision;
        const actions = [button("Clear local copy", () => clearDownload(uid))];
        if (current) actions.unshift(button(entry.ready ? "Save file" : "Resume", () => api.download(file)));
        row(panel, file?.name || "Cached file", entry.ready ? "Ready on this device" : "Partial download saved", actions);
      }
      for (const entry of catalog.history) {
        const file = entry.uid && find(entry.uid);
        row(panel, file?.name || entry.name || "Vault file",
          (entry.kind === "up" ? "Upload" : "Download") + " " + entry.result + " · " + new Date(entry.date).toLocaleString());
      }
      if (!panel.children.length) row(panel, "No transfers yet", "Download and upload results will appear here.");
    } else if (view === "trash") {
      for (const file of allFiles.filter(file => file.trashed)) {
        row(panel, file.name, new Date(file.trashed * 1000).toLocaleString(), [
          button("Restore", () => api.trash([file], false)),
          button("Delete permanently", () => api.purge(file), "danger")
        ]);
      }
      if (!panel.children.length) row(panel, "Trash is empty", "Files moved to trash can be restored here.");
    } else if (view === "albums") {
      renderAlbums(panel);
    } else if (view === "cleanup") {
      renderCleanup(panel);
    } else if (view === "inbox") {
      renderInbox(panel).catch(error => { if (view === "inbox") row(panel, "Shared files unavailable", error.message); });
    }
  }

  function addAlbum(name) {
    const id = crypto.randomUUID();
    catalog.albums[id] = { name, cover: null, files: [] };
    return id;
  }

  function renderAlbums(panel) {
    panel.append(button("New album", async () => {
      const name = prompt("Album name")?.trim();
      if (!name) return;
      albumKey = addAlbum(name);
      await save();
      refreshPanel();
    }));
    for (const [id, album] of Object.entries(catalog.albums)) {
      const files = album.files.map(find).filter(file => file && !file.trashed);
      const item = row(panel, album.name, files.length + (files.length === 1 ? " file" : " files"), [
        button(albumKey === id ? "Hide files" : "View files", () => {
          albumKey = albumKey === id ? null : id;
          refreshPanel();
        }),
        button("Rename", async () => {
          const name = prompt("Album name", album.name)?.trim();
          if (!name) return;
          album.name = name;
          await save();
          refreshPanel();
        }),
        button("Remove album", async () => {
          if (!confirm("Remove this album? Its files will stay in your vault.")) return;
          delete catalog.albums[id];
          await save();
          refreshPanel();
        })
      ]);
      const cover = files.find(file => file.uid === album.cover && !file.locked);
      if (cover) {
        api.thumb(cover).then(url => {
          if (!url || !item.isConnected) return;
          const image = node("img", "", "album-cover");
          image.alt = "";
          image.src = url;
          item.prepend(image);
        }).catch(() => {});
      }
      if (albumKey !== id) continue;
      for (const file of files) {
        const actions = [button("Open", () => { closePanel(true); api.open(file); }),
          button("Remove from album", async () => {
            album.files = album.files.filter(uid => uid !== file.uid);
            if (album.cover === file.uid) album.cover = null;
            await save();
            refreshPanel();
          })];
        if (["image", "video"].includes(api.kind(file.name))) actions.push(button("Use as cover", async () => {
          const url = await api.thumb(file);
          if (!url) throw new Error("A preview is unavailable for this file.");
          const image = new Image();
          image.src = url;
          try { await image.decode(); }
          catch { throw new Error("A preview is unavailable for this file."); }
          album.cover = file.uid;
          await save();
          refreshPanel();
        }));
        row(panel, file.name, "", actions).classList.add("album-entry");
      }
    }
  }

  async function addToAlbum(files) {
    if (!files.length || files.some(file => file.locked || file.trashed)) return;
    const choices = Object.values(catalog.albums).map(album => album.name);
    const name = prompt(choices.length ? "Album name. Existing albums: " + choices.join(", ") : "Album name")?.trim();
    if (!name) return;
    const id = Object.keys(catalog.albums).find(key => catalog.albums[key].name === name) || addAlbum(name);
    const album = catalog.albums[id];
    album.files = [...new Set([...album.files, ...files.map(file => file.uid)])];
    await save();
    api.message("Added to " + album.name);
  }

  function renderCleanup(panel) {
    row(panel, "Check files on this phone", "Choose local files to compare with copies that TeleVault has read back. Delete any reviewed originals in Android Gallery or Files.");
    const label = node("label", "", "field");
    label.append(node("span", "Choose local files"));
    const picker = node("input");
    picker.type = "file";
    picker.multiple = true;
    picker.onchange = async () => {
      picker.disabled = true;
      try {
        cleanupRows = [];
        for (const file of picker.files) {
          const candidates = allFiles.filter(remote => available(remote) && remote.size === file.size &&
            ["Verified", "Read back"].includes(status(remote)));
          const digest = candidates.length ? await digestFile(file) : null;
          const match = candidates.find(remote => fileData(remote.uid)?.readback === digest);
          cleanupRows.push({ name: file.name, size: file.size, uid: match?.uid, revision: match && revision(match) });
        }
        if (view === "cleanup") refreshPanel();
      } catch (error) {
        api.message(error.message, true);
        picker.disabled = false;
      }
    };
    label.append(picker);
    panel.append(label);
    if (!cleanupRows.length) return;
    const matched = new Set(cleanupRows.filter(row => {
      const file = row.uid && find(row.uid);
      return file && available(file) && revision(file) === row.revision && ["Read back","Verified"].includes(status(file));
    }));
    row(panel, matched.size ? bytesText([...matched].reduce((total, entry) => total + entry.size, 0)) + " in matched files" : "No verified matches", "Review each result below.");
    for (const entry of cleanupRows) row(panel, entry.name, matched.has(entry) ? "Matches the vault copy" : "No matching copy confirmed. Keep this file.");
  }

  async function renderInbox(panel) {
    const session = ++inboxRender;
    const inbox = await store.keys("inbox");
    if (view !== "inbox" || session !== inboxRender) return;
    for (const id of inbox) {
      const entry = await store.get("inbox", id);
      if (!entry || view !== "inbox" || session !== inboxRender) continue;
      const item = row(panel, entry.file.name, bytesText(entry.file.size));
      const label = node("label", "", "field");
      label.append(node("span", "Vault folder"));
      const folders = node("select");
      const names = new Set([""]);
      for (const file of allFiles) {
        if (file.locked || file.trashed) continue;
        const path = file.name.split("/").slice(0, -1);
        for (let length = 1; length <= path.length; length++) names.add(path.slice(0, length).join("/"));
      }
      for (const name of [...names].sort()) {
        const option = node("option", name || "Vault root");
        option.value = name;
        folders.append(option);
      }
      label.append(folders);
      item.append(label, button("Upload", async () => {
        if (loadingInbox) return;
        loadingInbox = true;
        try {
          api.enqueue([entry.file], folders.value);
          api.message("Added to uploads. The inbox copy stays here until you remove it.");
          closePanel();
        } finally { loadingInbox = false; }
      }), button("Remove from inbox", async () => {
        await store.remove("inbox", id);
        refreshPanel();
      }));
    }
    if (!inbox.length) row(panel, "No shared files", "On supported Android devices, share from Gallery or Files to your installed TeleVault app.");
  }

  function closePanel(immediate = false) {
    view = "files";
    thumbQueue.disconnect();
    if (immediate) {
      api.hide($("libraryPanel"), undefined, true);
    } else api.hide($("libraryPanel"));
  }

  let inboxRender = 0;
  function init(context) {
    api = context;
    $("libraryOpen").onclick = () => showPanel();
    $("libraryClose").onclick = () => closePanel();
    for (const tab of $("libraryTabs").querySelectorAll("button")) tab.onclick = () => showPanel(tab.dataset.panel);
    $("timeView").onclick = () => toggleFilter("timeView");
    $("favoriteView").onclick = () => toggleFilter("favoriteView");
    $("selAlbum").onclick = protect(() => addToAlbum(api.selection()));
    addEventListener("online", () => verifyPending().catch(error => api.message(error.message, true)));
  }

  function toggleFilter(id) {
    const button = $(id);
    const on = button.getAttribute("aria-pressed") !== "true";
    button.setAttribute("aria-pressed", String(on));
    button.classList.toggle("on", on);
    api.render();
  }

  function viewer(file) {
    $("vFavorite").textContent = fileData(file.uid)?.favorite ? "Unfavorite" : "Favorite";
    for (const id of ["vFavorite", "vAlbum", "vVerify"]) $(id).disabled = file.locked;
    $("vVerify").disabled ||= !available(file);
    $("vCheck").textContent = status(file);
    $("vFavorite").onclick = protect(async () => {
      const favorite = !fileData(file.uid)?.favorite;
      await editFile(file.uid, { favorite });
      $("vFavorite").textContent = favorite ? "Unfavorite" : "Favorite";
      api.render();
    });
    $("vAlbum").onclick = protect(() => addToAlbum([file]));
    $("vVerify").onclick = () => {
      api.closeViewer(true);
      showPanel("report");
      verify(file).catch(error => api.message(error.message, true));
    };
  }

  return { init, setAccount, loadFiles, verifyPending, uploaded, reserve, release, record, stageDownload, refreshPanel, viewer, showPanel,
    status, timeline: () => $("timeView").getAttribute("aria-pressed") === "true",
    favorites: () => $("favoriteView").getAttribute("aria-pressed") === "true",
    isFavorite: uid => fileData(uid)?.favorite };
})();
