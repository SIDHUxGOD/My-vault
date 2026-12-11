"use strict";

const VaultStorage = (() => {
  let database;
  function open() {
    database ||= new Promise((resolve, reject) => {
      const request = indexedDB.open("televault-library", 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore("catalog");
        request.result.createObjectStore("inbox");
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    }).catch(error => {
      database = null;
      throw error;
    });
    return database;
  }

  async function run(store, mode, operation) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, mode);
      const request = operation(tx.objectStore(store));
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error || request.error || new Error("Local storage operation failed"));
    });
  }

  async function update(store, key, change) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, "readwrite");
      const storage = tx.objectStore(store);
      const request = storage.get(key);
      let failure;
      request.onsuccess = () => {
        try { storage.put(change(request.result), key); }
        catch (error) { failure = error; tx.abort(); }
      };
      tx.oncomplete = resolve;
      tx.onabort = () => reject(failure || tx.error || new Error("Local storage update failed"));
    });
  }

  return {
    update,
    get: (store, key) => run(store, "readonly", data => data.get(key)),
    put: (store, key, value) => run(store, "readwrite", data => data.put(value, key)),
    remove: (store, key) => run(store, "readwrite", data => data.delete(key)),
    keys: store => run(store, "readonly", data => data.getAllKeys())
  };
})();
