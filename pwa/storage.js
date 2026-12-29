/**
 * Local-first IndexedDB storage adapter for Quease-o-meter PWA.
 * Database: queaseometer_db (v1)
 *   - journeys:     { journey_id, ...metadata, summary, stream_stats }
 *   - timeline_1hz: { journey_id, points: [...] }
 *   - raw_chunks:   { key: [journey_id, stream, chunk_idx], journey_id, stream, chunk_idx, rows: [...] }
 *   - prefs:        { key, value }
 */

const DB_NAME = 'queaseometer_db';
const DB_VERSION = 2;

let dbPromise = null;

export function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('journeys')) {
        const s = db.createObjectStore('journeys', { keyPath: 'journey_id' });
        s.createIndex('started_at_iso', 'started_at_iso', { unique: false });
      }
      if (!db.objectStoreNames.contains('timeline_1hz')) {
        db.createObjectStore('timeline_1hz', { keyPath: 'journey_id' });
      }
      if (!db.objectStoreNames.contains('raw_chunks')) {
        const s = db.createObjectStore('raw_chunks', { keyPath: ['journey_id', 'stream', 'chunk_idx'] });
        s.createIndex('by_journey', 'journey_id', { unique: false });
        s.createIndex('by_journey_stream', ['journey_id', 'stream'], { unique: false });
      }
      if (!db.objectStoreNames.contains('prefs')) {
        db.createObjectStore('prefs', { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains('garage')) {
        db.createObjectStore('garage', { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
  });
}

function reqPromise(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function savePref(key, value) {
  const db = await openDb();
  const tx = db.transaction('prefs', 'readwrite');
  tx.objectStore('prefs').put({ key, value });
  await txDone(tx);
}

export async function getPref(key, fallback = null) {
  const db = await openDb();
  const tx = db.transaction('prefs', 'readonly');
  const res = await reqPromise(tx.objectStore('prefs').get(key));
  return res ? res.value : fallback;
}

export async function saveRawChunk(journeyId, stream, chunkIdx, rows) {
  if (!rows || rows.length === 0) return;
  const db = await openDb();
  const tx = db.transaction('raw_chunks', 'readwrite');
  tx.objectStore('raw_chunks').put({
    journey_id: journeyId,
    stream,
    chunk_idx: chunkIdx,
    rows
  });
  await txDone(tx);
}

export async function saveJourney(journey, timelinePoints = []) {
  const db = await openDb();
  const tx = db.transaction(['journeys', 'timeline_1hz'], 'readwrite');
  tx.objectStore('journeys').put(journey);
  tx.objectStore('timeline_1hz').put({
    journey_id: journey.journey_id,
    points: timelinePoints
  });
  await txDone(tx);
}

export async function updateJourneyFields(journeyId, patch) {
  const db = await openDb();
  const tx = db.transaction('journeys', 'readwrite');
  const store = tx.objectStore('journeys');
  const existing = await reqPromise(store.get(journeyId));
  if (existing) {
    store.put({ ...existing, ...patch });
  }
  await txDone(tx);
}

export async function listJourneys() {
  const db = await openDb();
  const tx = db.transaction('journeys', 'readonly');
  const all = await reqPromise(tx.objectStore('journeys').getAll());
  return (all || []).sort((a, b) => String(b.started_at_iso).localeCompare(String(a.started_at_iso)));
}

export async function getJourney(journeyId) {
  const db = await openDb();
  const tx = db.transaction(['journeys', 'timeline_1hz'], 'readonly');
  const [journey, tl] = await Promise.all([
    reqPromise(tx.objectStore('journeys').get(journeyId)),
    reqPromise(tx.objectStore('timeline_1hz').get(journeyId))
  ]);
  return { journey: journey || null, timeline: tl ? tl.points : [] };
}

export async function getRawStreamRows(journeyId, stream) {
  const db = await openDb();
  const tx = db.transaction('raw_chunks', 'readonly');
  const idx = tx.objectStore('raw_chunks').index('by_journey_stream');
  const chunks = await reqPromise(idx.getAll([journeyId, stream]));
  chunks.sort((a, b) => a.chunk_idx - b.chunk_idx);
  const rows = [];
  for (const ch of chunks) {
    for (const r of ch.rows) rows.push(r);
  }
  return rows;
}

export async function deleteJourney(journeyId) {
  const db = await openDb();
  const tx = db.transaction(['journeys', 'timeline_1hz', 'raw_chunks'], 'readwrite');
  tx.objectStore('journeys').delete(journeyId);
  tx.objectStore('timeline_1hz').delete(journeyId);
  const idx = tx.objectStore('raw_chunks').index('by_journey');
  const keys = await reqPromise(idx.getAllKeys(journeyId));
  const chunkStore = tx.objectStore('raw_chunks');
  for (const k of keys) chunkStore.delete(k);
  await txDone(tx);
}

export async function saveGarageState(state) {
  const db = await openDb();
  const tx = db.transaction('garage', 'readwrite');
  tx.objectStore('garage').put({ id: 'default', ...state });
  await txDone(tx);
}

export async function getGarageState() {
  const db = await openDb();
  const tx = db.transaction('garage', 'readonly');
  const res = await reqPromise(tx.objectStore('garage').get('default'));
  return res || {
    id: 'default',
    vehicle_name: 'BYD M6',
    tyre_size: '225/55 R17',
    tyre_pressure_kpa: 260,
    load_note: 'Solo',
    epochs: [
      { epoch_id: 'ep_default', label: 'Baseline Setup', started_at_iso: new Date().toISOString(), notes: 'Stock setup' }
    ],
    active_epoch_id: 'ep_default'
  };
}

export async function clearAllData() {
  const db = await openDb();
  const tx = db.transaction(['journeys', 'timeline_1hz', 'raw_chunks', 'garage', 'prefs'], 'readwrite');
  tx.objectStore('journeys').clear();
  tx.objectStore('timeline_1hz').clear();
  tx.objectStore('raw_chunks').clear();
  tx.objectStore('garage').clear();
  tx.objectStore('prefs').clear();
  await txDone(tx);
}

export async function requestPersistence() {
  if (!navigator.storage || !navigator.storage.persist) {
    return { supported: false, persisted: false };
  }
  try {
    const already = navigator.storage.persisted ? await navigator.storage.persisted() : false;
    const persisted = already || await navigator.storage.persist();
    return { supported: true, persisted };
  } catch {
    return { supported: true, persisted: false };
  }
}

export async function getStorageEstimate() {
  if (!navigator.storage || !navigator.storage.estimate) {
    return { supported: false, usageBytes: 0, quotaBytes: 0, persisted: false };
  }
  try {
    const est = await navigator.storage.estimate();
    const persisted = navigator.storage.persisted ? await navigator.storage.persisted() : false;
    return {
      supported: true,
      usageBytes: est.usage || 0,
      quotaBytes: est.quota || 0,
      persisted
    };
  } catch {
    return { supported: true, usageBytes: 0, quotaBytes: 0, persisted: false };
  }
}
