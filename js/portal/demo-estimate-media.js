// Demo drafts keep image bytes in IndexedDB and store only the path in the quote.
const open = () => new Promise((resolve, reject) => {
  const request = indexedDB.open('bp-demo-estimate-media', 1);
  request.onupgradeneeded = () => request.result.createObjectStore('images');
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
export async function mediaRequest(mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('images', mode);
    const request = fn(tx.objectStore('images'));
    tx.oncomplete = () => { db.close(); resolve(request.result); };
    tx.onabort = () => { db.close(); reject(tx.error); };
  });
}
