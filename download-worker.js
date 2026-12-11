"use strict";

let access;
self.onmessage = async ({ data }) => {
  try {
    if (data.type === "open") {
      const root = await navigator.storage.getDirectory();
      const file = await root.getFileHandle(data.name, { create: true });
      access = await file.createSyncAccessHandle();
      const size = access.getSize();
      const offset = size === data.size ? size : size > data.size ? 0 : Math.floor(size / data.block) * data.block;
      if (offset !== size) {
        access.truncate(offset);
        access.flush();
      }
      self.postMessage({ offset });
    } else if (data.type === "write") {
      const bytes = new Uint8Array(data.bytes);
      const written = access.write(bytes, { at: data.offset });
      if (written !== bytes.length) {
        access.truncate(data.offset);
        throw new Error("There is not enough device storage for this download.");
      }
      if (data.flush) access.flush();
      self.postMessage({});
    } else if (data.type === "close") {
      if (access) {
        try { access.flush(); }
        finally { access.close(); access = null; }
      }
      self.postMessage({});
    }
  } catch (error) {
    self.postMessage({ error: error.message, name: error.name });
  }
};
