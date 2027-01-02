import { needsTimelineUpdate } from './dsp.js';

/**
 * Local-first IndexedDB storage adapter for Quease-o-meter PWA.
 * Database: queaseometer_db (v1)
 *   - journeys:     { journey_id, ...metadata, summary, stream_stats }
 *   - timeline_1hz: { journey_id, points: [...] }
 *   - raw_chunks:   { key: [journey_id, stream, chunk_idx], journey_id, stream, chunk_idx, rows: [...] }
 *   - prefs:        { key, value }
 */

const DB_NAME = 'queaseometer_db';
const DEMO_DB_NAME = 'queaseometer_demo_db';
const DEMO_FLAG = 'qom_demo_mode';
const DB_VERSION = 2;

let dbPromise = null;

export function isDemoMode() {
  try {
    if (typeof window === 'undefined') return false;
    if (new URLSearchParams(window.location.search).get('demo') === '1') {
      sessionStorage.setItem(DEMO_FLAG, '1');
      return true;
    }
    return sessionStorage.getItem(DEMO_FLAG) === '1';
  } catch {
    return false;
  }
}

export function enterDemoMode(hash = '#journeys') {
  try { sessionStorage.setItem(DEMO_FLAG, '1'); } catch {}
  const url = new URL(window.location.href);
  url.searchParams.delete('demo');
  url.hash = hash;
  window.location.href = url.toString();
  window.location.reload();
}

export async function exitDemoMode() {
  try {
    if (dbPromise) {
      const db = await dbPromise;
      db.close();
      dbPromise = null;
    }
    await new Promise((resolve) => {
      const req = indexedDB.deleteDatabase(DEMO_DB_NAME);
      req.onsuccess = req.onerror = req.onblocked = () => resolve();
    });
  } catch {}
  try { sessionStorage.removeItem(DEMO_FLAG); } catch {}
  const url = new URL(window.location.href);
  url.searchParams.delete('demo');
  url.hash = '#garage';
  window.location.href = url.toString();
  window.location.reload();
}

export function openDb() {
  if (dbPromise) return dbPromise;
  const activeName = isDemoMode() ? DEMO_DB_NAME : DB_NAME;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(activeName, DB_VERSION);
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
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      dbPromise = null;
      reject(req.error);
    };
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

const XYZ_STREAMS = new Set(['accel', 'gravity', 'gyro']);

/**
 * Pack XYZ sensor rows into TypedArrays (~5x smaller in IndexedDB & 3-5x faster to deserialize).
 * Preserves exact timestamps (Float64) and reconstructs time_ns from t0_ns_base on read.
 */
export function packChunkRows(stream, rows) {
  if (!XYZ_STREAMS.has(stream) || !rows || rows.length === 0) {
    return { rows };
  }
  const n = rows.length;
  const t = new Float64Array(n);
  const x = new Float32Array(n);
  const y = new Float32Array(n);
  const z = new Float32Array(n);
  const firstNs = rows[0].time_ns;
  const hasNs = firstNs !== '' && firstNs !== null && firstNs !== undefined && Number.isFinite(Number(firstNs));
  const t0NsBase = hasNs ? Math.round(Number(firstNs) - rows[0].t * 1e9) : null;
  for (let i = 0; i < n; i++) {
    const r = rows[i];
    t[i] = r.t;
    x[i] = r.x;
    y[i] = r.y;
    z[i] = r.z;
  }
  return { packed: { fmt: 'xyz_f32_v1', n, t0_ns_base: t0NsBase, t, x, y, z } };
}

/**
 * Unpack either a packed TypedArray chunk or a legacy object-array chunk into standard rows.
 */
export function unpackChunkRows(ch, out) {
  if (ch.packed && ch.packed.fmt === 'xyz_f32_v1') {
    const { n, t0_ns_base: base, t, x, y, z } = ch.packed;
    const hasBase = base !== null && base !== undefined;
    for (let i = 0; i < n; i++) {
      const ti = t[i];
      out.push({
        time_ns: hasBase ? Math.round(base + ti * 1e9) : '',
        t: ti,
        x: Math.round(x[i] * 1e4) / 1e4,
        y: Math.round(y[i] * 1e4) / 1e4,
        z: Math.round(z[i] * 1e4) / 1e4
      });
    }
    return;
  }
  if (ch.rows) {
    for (let i = 0; i < ch.rows.length; i++) out.push(ch.rows[i]);
  }
}

export async function saveRawChunk(journeyId, stream, chunkIdx, rows) {
  if (!rows || rows.length === 0) return;
  const db = await openDb();
  const tx = db.transaction('raw_chunks', 'readwrite');
  tx.objectStore('raw_chunks').put({
    journey_id: journeyId,
    stream,
    chunk_idx: chunkIdx,
    ...packChunkRows(stream, rows)
  });
  await txDone(tx);
}

/**
 * Write multiple raw stream chunks in a single IndexedDB readwrite transaction
 * (cuts flash fsync/commit overhead by ~4-5x during live recording and ZIP import).
 */
export async function saveRawChunksBatch(items) {
  if (!items || items.length === 0) return;
  const nonEmpty = items.filter((it) => it && it.rows && it.rows.length > 0);
  if (nonEmpty.length === 0) return;
  const db = await openDb();
  const tx = db.transaction('raw_chunks', 'readwrite');
  const store = tx.objectStore('raw_chunks');
  for (const it of nonEmpty) {
    store.put({
      journey_id: it.journeyId,
      stream: it.stream,
      chunk_idx: it.chunkIdx,
      ...packChunkRows(it.stream, it.rows)
    });
  }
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

// Re-read inside the write transaction so edits survive and deleted rides stay deleted.
export async function commitTimelineUpdate(original, update, canWrite) {
  const db = await openDb();
  const tx = db.transaction(['journeys', 'timeline_1hz'], 'readwrite');
  const store = tx.objectStore('journeys');
  const request = store.get(original.journey_id);
  let changed = false;
  request.onsuccess = () => {
    const current = request.result;
    if (!canWrite() || !needsTimelineUpdate(current) ||
        current.started_at_iso !== original.started_at_iso ||
        JSON.stringify(current.meter_config) !== JSON.stringify(original.meter_config)) return;
    current.summary = { ...current.summary, ...update.summary };
    current.meter_config = update.cfg;
    store.put(current);
    tx.objectStore('timeline_1hz').put({ journey_id: current.journey_id, points: update.points });
    changed = true;
  };
  await txDone(tx);
  return changed;
}

export async function updateJourneyFields(journeyId, patch) {
  const db = await openDb();
  const tx = db.transaction('journeys', 'readwrite');
  const store = tx.objectStore('journeys');
  // Perform put() synchronously inside getReq.onsuccess so the IDB transaction
  // never auto-commits across a microtask boundary (prevents TransactionInactiveError).
  return new Promise((resolve, reject) => {
    let updated = null;
    tx.oncomplete = () => resolve(updated);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
    const getReq = store.get(journeyId);
    getReq.onsuccess = () => {
      const existing = getReq.result;
      if (existing) {
        updated = { ...existing, ...patch };
        if (patch.summary) updated.summary = { ...existing.summary, ...patch.summary };
        store.put(updated);
      }
    };
  });
}

// Older sample data put a motion band ("Watch") in the passenger field.
// Normalize read copies so prior installs stay compatible without rewriting history.
export function normalizeJourneyFeedback(journey) {
  if (!journey || journey.passenger_rating == null ||
      ['fine','queasy','puked'].includes(journey.passenger_rating)) return journey;
  return { ...journey, passenger_rating: null };
}

export async function listJourneys() {
  const db = await openDb();
  const tx = db.transaction('journeys', 'readonly');
  const all = await reqPromise(tx.objectStore('journeys').getAll());
  return (all || []).map(normalizeJourneyFeedback).sort((a, b) => String(b.started_at_iso).localeCompare(String(a.started_at_iso)));
}

export async function getJourney(journeyId) {
  const db = await openDb();
  const tx = db.transaction(['journeys', 'timeline_1hz'], 'readonly');
  const [journey, tl] = await Promise.all([
    reqPromise(tx.objectStore('journeys').get(journeyId)),
    reqPromise(tx.objectStore('timeline_1hz').get(journeyId))
  ]);
  return { journey: normalizeJourneyFeedback(journey) || null, timeline: tl ? tl.points : [] };
}

export async function getRawStreamRows(journeyId, stream) {
  const db = await openDb();
  const tx = db.transaction('raw_chunks', 'readonly');
  const idx = tx.objectStore('raw_chunks').index('by_journey_stream');
  const chunks = await reqPromise(idx.getAll([journeyId, stream]));
  chunks.sort((a, b) => a.chunk_idx - b.chunk_idx);
  const rows = [];
  for (const ch of chunks) {
    unpackChunkRows(ch, rows);
  }
  return rows;
}

/**
 * Strip raw IMU streams (accel, gravity, gyro) for a single journey while keeping
 * its 1 Hz timeline, GPS route, summary, and archived verdict/fingerprint (~95% space savings).
 */
export async function stripRawImuForJourney(journeyId, journeyPatch = {}) {
  const db = await openDb();
  const tx = db.transaction(['journeys', 'raw_chunks'], 'readwrite');
  const jStore = tx.objectStore('journeys');
  const chunkStore = tx.objectStore('raw_chunks');
  const idx = chunkStore.index('by_journey_stream');
  return new Promise((resolve, reject) => {
    let deleted = 0;
    tx.oncomplete = () => resolve(deleted);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
    const getReq = jStore.get(journeyId);
    getReq.onsuccess = () => {
      const existing = getReq.result;
      if (existing) {
        jStore.put({ ...existing, ...journeyPatch, raw_imu_archived: true });
      }
    };
    for (const stream of ['accel', 'gravity', 'gyro']) {
      const kReq = idx.getAllKeys([journeyId, stream]);
      kReq.onsuccess = () => {
        for (const k of (kReq.result || [])) {
          chunkStore.delete(k);
          deleted++;
        }
      };
    }
  });
}

export async function deleteJourney(journeyId) {
  const db = await openDb();
  const tx = db.transaction(['journeys', 'timeline_1hz', 'raw_chunks'], 'readwrite');
  const chunkStore = tx.objectStore('raw_chunks');
  const idx = chunkStore.index('by_journey');
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
    tx.objectStore('journeys').delete(journeyId);
    tx.objectStore('timeline_1hz').delete(journeyId);
    const kReq = idx.getAllKeys(journeyId);
    kReq.onsuccess = () => {
      for (const k of (kReq.result || [])) chunkStore.delete(k);
    };
  });
}

/**
 * Remove any orphaned raw_chunks (or timeline_1hz) entries whose journey_id no longer exists
 * in the journeys store (e.g. after an abrupt OS tab kill prior to checkpointing).
 */
export async function cleanupOrphanChunks() {
  const db = await openDb();
  const tx = db.transaction(['journeys', 'timeline_1hz', 'raw_chunks'], 'readwrite');
  const jStore = tx.objectStore('journeys');
  const tlStore = tx.objectStore('timeline_1hz');
  const chunkStore = tx.objectStore('raw_chunks');
  return new Promise((resolve, reject) => {
    let removed = 0;
    tx.oncomplete = () => resolve(removed);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
    const validReq = jStore.getAllKeys();
    validReq.onsuccess = () => {
      const validIds = new Set(validReq.result || []);
      const tlReq = tlStore.getAllKeys();
      tlReq.onsuccess = () => {
        for (const k of (tlReq.result || [])) {
          if (!validIds.has(k)) { tlStore.delete(k); removed++; }
        }
      };
      const chReq = chunkStore.getAllKeys();
      chReq.onsuccess = () => {
        for (const k of (chReq.result || [])) {
          const jid = Array.isArray(k) ? k[0] : null;
          if (jid && !validIds.has(jid)) { chunkStore.delete(k); removed++; }
        }
      };
    };
  });
}

export function normalizeGarageState(raw) {
  const nowIso = new Date().toISOString();
  const base = raw && typeof raw === 'object' ? raw : {};
  let cars = Array.isArray(base.cars) && base.cars.length ? base.cars.map((c, idx) => {
    const loadouts = Array.isArray(c.loadouts) && c.loadouts.length
      ? c.loadouts
      : (Array.isArray(c.epochs) && c.epochs.length
        ? c.epochs
        : [{ epoch_id: `lo_${idx}_default`, label: 'Stock Loadout', started_at_iso: nowIso, notes: 'Stock setup' }]);
    const activeLo = c.active_loadout_id || c.active_epoch_id || loadouts[0].epoch_id;
    return {
      car_id: c.car_id || `car_${idx}_${Date.now().toString(36)}`,
      vehicle_name: c.vehicle_name || '',
      brand: c.brand || '', model: c.model || '',
      powertrain: c.powertrain || 'EV',
      mount_placement: c.mount_placement || 'console_rigid',
      tyre_size: c.tyre_size || '',
      tyre_pressure_kpa: c.tyre_pressure_kpa ?? null,
      load_note: c.load_note || '',
      ...(c.avatar_source && c.avatar_crop && c.avatar_tile && c.avatar_data_url ? {
        avatar_source:c.avatar_source, avatar_crop:c.avatar_crop, avatar_tile:c.avatar_tile
      } : {}),
      avatar_data_url: c.avatar_data_url || null,
      loadouts,
      active_loadout_id: loadouts.some((l) => l.epoch_id === activeLo) ? activeLo : loadouts[0].epoch_id
    };
  }) : null;

  if (!cars) {
    const legacyLoadouts = Array.isArray(base.epochs) && base.epochs.length
      ? base.epochs
      : [{ epoch_id: 'ep_default', label: 'Baseline Loadout', started_at_iso: nowIso, notes: 'Stock setup' }];
    const activeLo = base.active_epoch_id || legacyLoadouts[0].epoch_id;
    cars = [{
      car_id: 'car_default',
      vehicle_name: base.vehicle_name || '',
      brand: base.brand || '', model: base.model || '',
      powertrain: base.powertrain || 'EV',
      mount_placement: base.mount_placement || 'console_rigid',
      tyre_size: base.tyre_size ?? '',
      tyre_pressure_kpa: base.tyre_pressure_kpa ?? null,
      load_note: base.load_note ?? '',
      avatar_data_url: base.avatar_data_url || null,
      loadouts: legacyLoadouts,
      active_loadout_id: legacyLoadouts.some((l) => l.epoch_id === activeLo) ? activeLo : legacyLoadouts[0].epoch_id
    }];
  }

  const activeCarId = cars.some((c) => c.car_id === base.active_car_id) ? base.active_car_id : cars[0].car_id;
  const active = cars.find((c) => c.car_id === activeCarId) || cars[0];

  return {
    id: 'default',
    active_car_id: active.car_id,
    cars,
    // Mirror active car fields at top level for backward compatibility
    vehicle_name: active.vehicle_name,
    powertrain: active.powertrain,
    mount_placement: active.mount_placement,
    tyre_size: active.tyre_size,
    tyre_pressure_kpa: active.tyre_pressure_kpa,
    load_note: active.load_note,
    avatar_data_url: active.avatar_data_url,
    epochs: active.loadouts,
    active_epoch_id: active.active_loadout_id
  };
}

export async function saveGarageState(state) {
  const normalized = normalizeGarageState(state);
  const db = await openDb();
  const tx = db.transaction('garage', 'readwrite');
  tx.objectStore('garage').put(normalized);
  await txDone(tx);
  return normalized;
}

export async function getGarageState() {
  const db = await openDb();
  const tx = db.transaction('garage', 'readonly');
  const res = await reqPromise(tx.objectStore('garage').get('default'));
  return normalizeGarageState(res);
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
