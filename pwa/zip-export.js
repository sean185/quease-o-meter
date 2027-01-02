/**
 * Zero-dependency ZIP (STORE / uncompressed) builder for local CSV/JSON exports.
 * Compatible with Python's zipfile module, Windows Explorer, and src/queaseometer/loader.py.
 */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function u16(view, off, val) { view.setUint16(off, val & 0xffff, true); }
function u32(view, off, val) { view.setUint32(off, val >>> 0, true); }

function dosDateTime(date = new Date()) {
  const year = Math.max(1980, date.getFullYear());
  const dosTime = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  const dosDate = ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  return { dosTime, dosDate };
}

async function deflateRaw(bytes) {
  if (typeof CompressionStream === 'undefined') return null;
  try {
    const cs = new CompressionStream('deflate-raw');
    const writer = cs.writable.getWriter();
    writer.write(bytes);
    writer.close();
    const chunks = [];
    const reader = cs.readable.getReader();
    let total = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.length;
    }
    const out = new Uint8Array(total);
    let off = 0;
    for (const c of chunks) {
      out.set(c, off);
      off += c.length;
    }
    return out;
  } catch {
    return null;
  }
}

export async function buildZipBlobAsync(files, { compress = true } = {}) {
  const enc = new TextEncoder();
  const { dosTime, dosDate } = dosDateTime();
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const f of files) {
    const nameBytes = enc.encode(f.name);
    const rawBytes = (f.content instanceof Uint8Array) ? f.content : enc.encode(String(f.content));
    const crc = crc32(rawBytes);

    let method = 0;
    let payload = rawBytes;
    if (compress && !f.storeOnly && rawBytes.length > 256) {
      const deflated = await deflateRaw(rawBytes);
      if (deflated && deflated.length < rawBytes.length) {
        method = 8; // DEFLATE
        payload = deflated;
      }
    }

    const lh = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(lh.buffer);
    u32(lv, 0, 0x04034b50);
    u16(lv, 4, 20);
    u16(lv, 6, 0x0800);
    u16(lv, 8, method);
    u16(lv, 10, dosTime);
    u16(lv, 12, dosDate);
    u32(lv, 14, crc);
    u32(lv, 18, payload.length);
    u32(lv, 22, rawBytes.length);
    u16(lv, 26, nameBytes.length);
    u16(lv, 28, 0);
    lh.set(nameBytes, 30);
    localParts.push(lh, payload);

    const ch = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(ch.buffer);
    u32(cv, 0, 0x02014b50);
    u16(cv, 4, 20);
    u16(cv, 6, 20);
    u16(cv, 8, 0x0800);
    u16(cv, 10, method);
    u16(cv, 12, dosTime);
    u16(cv, 14, dosDate);
    u32(cv, 16, crc);
    u32(cv, 20, payload.length);
    u32(cv, 24, rawBytes.length);
    u16(cv, 28, nameBytes.length);
    u16(cv, 30, 0);
    u16(cv, 32, 0);
    u16(cv, 34, 0);
    u16(cv, 36, 0);
    u32(cv, 38, 0);
    u32(cv, 42, offset);
    ch.set(nameBytes, 46);
    centralParts.push(ch);

    offset += lh.length + payload.length;
  }

  let centralSize = 0;
  for (const p of centralParts) centralSize += p.length;

  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  u32(ev, 0, 0x06054b50);
  u16(ev, 4, 0);
  u16(ev, 6, 0);
  u16(ev, 8, files.length);
  u16(ev, 10, files.length);
  u32(ev, 12, centralSize);
  u32(ev, 16, offset);
  u16(ev, 20, 0);

  return new Blob([...localParts, ...centralParts, eocd], { type: 'application/zip' });
}

export function buildZipBlob(files) {
  const enc = new TextEncoder();
  const { dosTime, dosDate } = dosDateTime();
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const f of files) {
    const nameBytes = enc.encode(f.name);
    const dataBytes = (f.content instanceof Uint8Array) ? f.content : enc.encode(String(f.content));
    const crc = crc32(dataBytes);

    // Local file header (30 bytes + name)
    const lh = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(lh.buffer);
    u32(lv, 0, 0x04034b50);
    u16(lv, 4, 20);
    u16(lv, 6, 0x0800); // UTF-8 filename flag
    u16(lv, 8, 0);      // STORE (no compression)
    u16(lv, 10, dosTime);
    u16(lv, 12, dosDate);
    u32(lv, 14, crc);
    u32(lv, 18, dataBytes.length);
    u32(lv, 22, dataBytes.length);
    u16(lv, 26, nameBytes.length);
    u16(lv, 28, 0);
    lh.set(nameBytes, 30);

    localParts.push(lh, dataBytes);

    // Central directory header (46 bytes + name)
    const ch = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(ch.buffer);
    u32(cv, 0, 0x02014b50);
    u16(cv, 4, 20);
    u16(cv, 6, 20);
    u16(cv, 8, 0x0800);
    u16(cv, 10, 0);
    u16(cv, 12, dosTime);
    u16(cv, 14, dosDate);
    u32(cv, 16, crc);
    u32(cv, 20, dataBytes.length);
    u32(cv, 24, dataBytes.length);
    u16(cv, 28, nameBytes.length);
    u16(cv, 30, 0);
    u16(cv, 32, 0);
    u16(cv, 34, 0);
    u16(cv, 36, 0);
    u32(cv, 38, 0);
    u32(cv, 42, offset);
    ch.set(nameBytes, 46);
    centralParts.push(ch);

    offset += lh.length + dataBytes.length;
  }

  let centralSize = 0;
  for (const p of centralParts) centralSize += p.length;

  // End of central directory (22 bytes)
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  u32(ev, 0, 0x06054b50);
  u16(ev, 4, 0);
  u16(ev, 6, 0);
  u16(ev, 8, files.length);
  u16(ev, 10, files.length);
  u32(ev, 12, centralSize);
  u32(ev, 16, offset);
  u16(ev, 20, 0);

  return new Blob([...localParts, ...centralParts, eocd], { type: 'application/zip' });
}

function csvRow(vals) {
  return vals.map((v) => {
    if (v === null || v === undefined || Number.isNaN(v)) return '';
    const s = String(v);
    if (s.includes(',') || s.includes('"') || s.includes('\n')) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  }).join(',');
}

function numCell(v) {
  return (v === null || v === undefined || Number.isNaN(v)) ? '' : v;
}

function buildXyzCsv(rows) {
  const n = rows.length;
  const lines = new Array(n + 1);
  lines[0] = 'time,seconds_elapsed,z,y,x';
  for (let i = 0; i < n; i++) {
    const r = rows[i];
    lines[i + 1] = `${r.time_ns ?? ''},${r.t.toFixed(6)},${numCell(r.z)},${numCell(r.y)},${numCell(r.x)}`;
  }
  return lines.join('\n') + '\n';
}

/**
 * Build a local ZIP export respecting granular stream & privacy toggles.
 * Missing mic/GPS readings are left empty — never filled with 0.
 *
 * options:
 *   includeImu: boolean (default true)
 *   gpsMode: 'full' | 'speed_only' | 'none' (falls back to includeGps boolean)
 *   includeMic: boolean (default true)
 *   includeAnnotations: boolean (default true)
 *   fingerprint: optional car fingerprint summary object
 */
function buildSensorLoggerZipFiles(journey, streams, annotations = [], options = {}) {
  const includeImu = options.includeImu !== false;
  const includeMic = options.includeMic !== false;
  const includeAnnotations = options.includeAnnotations !== false;
  const gpsMode = options.gpsMode || (options.includeGps === false ? 'none' : 'full');

  const files = [];
  const meta = {
    source: 'quease-o-meter-pwa',
    schema_version: '1.1',
    motion_source: includeImu && ['GenericSensor','DeviceMotion'].includes(journey.motion_source) ? journey.motion_source : undefined,
    recordingTime: journey.started_at_iso,
    recordingTimezone: journey.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone,
    mode: journey.mode,
    is_test_car: journey.is_test_car === true,
    vehicle_name: journey.vehicle_name || '',
    powertrain: journey.powertrain || '',
    mount_placement: journey.mount_placement || 'console_rigid',
    mount_confirmed: !!journey.mount_confirmed,
    mount_confirmation_source: journey.mount_confirmation_source,
    tyre_size: journey.tyre_size || '',
    tyre_pressure_kpa: journey.tyre_pressure_kpa ?? null,
    sensors_enabled: journey.sensors_enabled,
    export_options: { includeImu, gpsMode, includeMic, includeAnnotations },
    meter_config: journey.meter_config,
    passenger_rating: includeAnnotations ? journey.passenger_rating || null : null,
    passenger_recall: includeAnnotations ? journey.passenger_recall || null : null,
    notes: journey.notes || '',
    stream_stats: journey.stream_stats,
    car_fingerprint: options.fingerprint?.available ? options.fingerprint : null,
    disclaimer: 'Phone dBFS is uncalibrated relative digital level (not dBA). Motion scores are uncalibrated proxies.'
  };
  files.push({ name: 'Metadata.json', content: JSON.stringify(meta, null, 2) });

  // Accelerometer.csv (linear acceleration)
  if (includeImu && streams.accel && streams.accel.length > 0) {
    files.push({ name: 'Accelerometer.csv', content: buildXyzCsv(streams.accel) });
  }

  // Gravity.csv
  if (includeImu && streams.gravity && streams.gravity.length > 0) {
    files.push({ name: 'Gravity.csv', content: buildXyzCsv(streams.gravity) });
  }

  // Gyroscope.csv
  if (includeImu && streams.gyro && streams.gyro.length > 0) {
    files.push({ name: 'Gyroscope.csv', content: buildXyzCsv(streams.gyro) });
  }

  // Location.csv (full, speed-only without lat/lon, or strictly omitted)
  if (gpsMode !== 'none' && journey.sensors_enabled?.gps && streams.loc && streams.loc.length > 0) {
    const n = streams.loc.length;
    const lines = new Array(n + 1);
    lines[0] = 'time,seconds_elapsed,bearingAccuracy,speedAccuracy,verticalAccuracy,horizontalAccuracy,speed,bearing,altitude,longitude,latitude';
    const stripCoords = gpsMode === 'speed_only';
    for (let i = 0; i < n; i++) {
      const r = streams.loc[i];
      if (stripCoords) {
        lines[i + 1] = `${r.time_ns ?? ''},${r.t.toFixed(6)},,,,,${numCell(r.speed)},,,,`;
      } else {
        lines[i + 1] = `${r.time_ns ?? ''},${r.t.toFixed(6)},,,,${numCell(r.accuracy)},${numCell(r.speed)},${numCell(r.bearing)},${numCell(r.altitude)},${numCell(r.lon)},${numCell(r.lat)}`;
      }
    }
    files.push({ name: 'Location.csv', content: lines.join('\n') + '\n' });
  }

  // Microphone.csv (strictly omitted if Mic disabled or unchecked; nulls stay empty)
  if (includeMic && journey.sensors_enabled?.mic && streams.mic && streams.mic.length > 0) {
    const n = streams.mic.length;
    const lines = new Array(n + 1);
    lines[0] = 'time,seconds_elapsed,dBFS';
    for (let i = 0; i < n; i++) {
      const r = streams.mic[i];
      lines[i + 1] = `${r.time_ns ?? ''},${r.t.toFixed(6)},${r.dbfs === null || r.dbfs === undefined || Number.isNaN(r.dbfs) ? '' : r.dbfs.toFixed(2)}`;
    }
    files.push({ name: 'Microphone.csv', content: lines.join('\n') + '\n' });
  }

  // Annotation.csv (marks + explicit pause/background gap events)
  if (includeAnnotations) {
    const annLines = ['time,seconds_elapsed,text'];
    for (const a of annotations) {
      annLines.push(csvRow([a.time_ns ?? '', a.t.toFixed(3), a.text]));
    }
    files.push({ name: 'Annotation.csv', content: annLines.join('\n') + '\n' });
  }

  return files;
}

export function buildSensorLoggerZip(journey, streams, annotations = [], options = {}) {
  return buildZipBlob(buildSensorLoggerZipFiles(journey, streams, annotations, options));
}

export async function buildSensorLoggerZipAsync(journey, streams, annotations = [], options = {}) {
  return buildZipBlobAsync(buildSensorLoggerZipFiles(journey, streams, annotations, options), { compress: true });
}

/**
 * Bundle multiple already-built journey ZIP blobs + a summary manifest.json
 * into a single outer ZIP archive so mobile/desktop browsers trigger one clean download.
 */
export async function buildBulkJourneysZip(entries, options = {}) {
  const files = [];
  const manifest = {
    source: 'quease-o-meter-pwa',
    schema_version: '1.1',
    exported_at_iso: new Date().toISOString(),
    gps_mode: options.gpsMode || 'speed_only',
    count: entries.length,
    journeys: entries.map((e) => ({
      filename: e.filename,
      journey_id: e.journey.journey_id,
      started_at_iso: e.journey.started_at_iso,
      mode: e.journey.mode,
      duration_s: e.journey.duration_s,
      calm_pct: e.journey.summary?.calm_pct ?? null,
      p50_score: e.journey.summary?.p50_score ?? null,
      passenger_rating: options.includeAnnotations !== false ? e.journey.passenger_rating || null : null
    }))
  };
  files.push({ name: 'manifest.json', content: JSON.stringify(manifest, null, 2) });
  for (const e of entries) {
    const buf = new Uint8Array(await e.blob.arrayBuffer());
    files.push({ name: e.filename, content: buf, storeOnly: true });
  }
  return buildZipBlobAsync(files, { compress: true });
}

/**
 * Build a tiny privacy-safe JSON summary (zero GPS coordinates, zero raw CSV rows)
 * suitable for sharing car fingerprints & ride verdicts with friends.
 */
export function buildPrivacySafeSummary(journey, fingerprint, verdict) {
  return {
    schema: 'quease-o-meter-summary-v1',
    privacy_note: 'Zero GPS coordinates and zero raw sensor rows included.',
    disclaimer: 'Phone-derived IMU/dBFS proxies only (NOT seat/floor ISO 2631-1 or dBA).',
    recorded_at_date: (journey.started_at_iso || '').slice(0, 10),
    duration_s: journey.duration_s,
    mode: journey.mode,
    vehicle: {
      name: journey.vehicle_name || '',
      powertrain: journey.powertrain || '',
      mount_placement: journey.mount_placement || 'console_rigid',
      tyre_size: journey.tyre_size || '',
      tyre_pressure_kpa: journey.tyre_pressure_kpa ?? null
    },
    ride_summary: journey.summary,
    passenger_rating: journey.passenger_rating || null,
    verdict: verdict || null,
    car_fingerprint: fingerprint?.available ? fingerprint : null
  };
}

export function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 1500);
}

async function inflateRaw(bytes) {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('This browser does not support compressed ZIP import (DecompressionStream missing).');
  }
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  writer.write(bytes);
  writer.close();
  const chunks = [];
  const reader = ds.readable.getReader();
  let total = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.length;
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

/**
 * Zero-dependency ZIP reader supporting STORE (0) and DEFLATE (8) entries.
 * Returns a Map of lowercase basename -> UTF-8 string content.
 */
export async function readZipTextEntries(arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer);
  const dv = new DataView(arrayBuffer);
  const dec = new TextDecoder('utf-8');

  // Locate End of Central Directory (EOCD: 0x06054b50)
  let eocdOff = -1;
  const minOff = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= minOff; i--) {
    if (dv.getUint32(i, true) === 0x06054b50) {
      eocdOff = i;
      break;
    }
  }
  if (eocdOff < 0) throw new Error('Not a valid ZIP file (missing EOCD signature).');

  const totalEntries = dv.getUint16(eocdOff + 10, true);
  const cdOffset = dv.getUint32(eocdOff + 16, true);
  const entries = new Map();
  let ptr = cdOffset;

  for (let i = 0; i < totalEntries; i++) {
    if (ptr + 46 > bytes.length || dv.getUint32(ptr, true) !== 0x02014b50) break;
    const method = dv.getUint16(ptr + 10, true);
    const compSize = dv.getUint32(ptr + 20, true);
    const nameLen = dv.getUint16(ptr + 28, true);
    const extraLen = dv.getUint16(ptr + 30, true);
    const commentLen = dv.getUint16(ptr + 32, true);
    const localOff = dv.getUint32(ptr + 42, true);

    const fullName = dec.decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen));
    ptr += 46 + nameLen + extraLen + commentLen;

    if (fullName.endsWith('/')) continue;
    const base = fullName.split('/').pop().toLowerCase();
    if (!base.endsWith('.csv') && !base.endsWith('.json')) continue;

    if (localOff + 30 > bytes.length || dv.getUint32(localOff, true) !== 0x04034b50) continue;
    const lhNameLen = dv.getUint16(localOff + 26, true);
    const lhExtraLen = dv.getUint16(localOff + 28, true);
    const dataOff = localOff + 30 + lhNameLen + lhExtraLen;
    if (dataOff + compSize > bytes.length) continue;

    const rawSlice = bytes.subarray(dataOff, dataOff + compSize);
    let plain;
    if (method === 0) {
      plain = rawSlice;
    } else if (method === 8) {
      plain = await inflateRaw(rawSlice);
    } else {
      continue;
    }
    entries.set(base, dec.decode(plain));
  }
  return entries;
}

function parseCsvLine(line) {
  const out = [];
  let cur = '';
  let inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQ) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQ = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQ = true;
    } else if (ch === ',') {
      out.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}

function numOrNull(s) {
  if (s === undefined || s === null) return null;
  const trimmed = String(s).trim();
  if (!trimmed) return null;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : null;
}

function parseCsvTable(text) {
  if (!text) return { headers: [], rows: [] };
  const len = text.length;
  let pos = 0;
  let headers = null;
  const rows = [];
  while (pos < len) {
    let nl = text.indexOf('\n', pos);
    if (nl < 0) nl = len;
    let end = nl;
    if (end > pos && text.charCodeAt(end - 1) === 13) end--; // strip trailing \r
    if (end > pos) {
      const ln = text.slice(pos, end);
      if (ln.trim()) {
        const cols = ln.indexOf('"') >= 0 ? parseCsvLine(ln) : ln.split(',');
        if (!headers) {
          headers = cols.map((h) => h.trim().toLowerCase());
        } else {
          rows.push(cols);
        }
      }
    }
    pos = nl + 1;
  }
  return { headers: headers || [], rows };
}

function parseXyzCsv(text) {
  const { headers, rows } = parseCsvTable(text);
  const iTime = headers.indexOf('time');
  const iSec = headers.indexOf('seconds_elapsed');
  const iX = headers.indexOf('x');
  const iY = headers.indexOf('y');
  const iZ = headers.indexOf('z');
  if (iSec < 0 || iX < 0 || iY < 0 || iZ < 0) return [];
  const out = [];
  for (const r of rows) {
    const t = numOrNull(r[iSec]);
    const x = numOrNull(r[iX]);
    const y = numOrNull(r[iY]);
    const z = numOrNull(r[iZ]);
    if (t === null || x === null || y === null || z === null) continue;
    out.push({
      time_ns: iTime >= 0 ? (r[iTime] || '') : '',
      t,
      x,
      y,
      z
    });
  }
  return out;
}

function parseLocationCsv(text) {
  const { headers, rows } = parseCsvTable(text);
  const iTime = headers.indexOf('time');
  const iSec = headers.indexOf('seconds_elapsed');
  const iLat = headers.indexOf('latitude');
  const iLon = headers.indexOf('longitude');
  const iSpd = headers.indexOf('speed');
  const iBrg = headers.indexOf('bearing');
  const iAlt = headers.indexOf('altitude');
  const iAcc = headers.indexOf('horizontalaccuracy');
  if (iSec < 0 || iLat < 0 || iLon < 0) return [];
  const out = [];
  for (const r of rows) {
    const t = numOrNull(r[iSec]);
    const lat = numOrNull(r[iLat]);
    const lon = numOrNull(r[iLon]);
    if (t === null || lat === null || lon === null) continue;
    out.push({
      time_ns: iTime >= 0 ? (r[iTime] || '') : '',
      t,
      lat,
      lon,
      speed: iSpd >= 0 ? numOrNull(r[iSpd]) : null,
      bearing: iBrg >= 0 ? numOrNull(r[iBrg]) : null,
      altitude: iAlt >= 0 ? numOrNull(r[iAlt]) : null,
      accuracy: iAcc >= 0 ? numOrNull(r[iAcc]) : null
    });
  }
  return out;
}

function parseMicCsv(text) {
  const { headers, rows } = parseCsvTable(text);
  const iTime = headers.indexOf('time');
  const iSec = headers.indexOf('seconds_elapsed');
  const iDb = headers.indexOf('dbfs');
  if (iSec < 0 || iDb < 0) return [];
  const out = [];
  for (const r of rows) {
    const t = numOrNull(r[iSec]);
    if (t === null) continue;
    // Preserve missing readings as null — never coerce to 0.
    const dbfs = numOrNull(r[iDb]);
    out.push({
      time_ns: iTime >= 0 ? (r[iTime] || '') : '',
      t,
      dbfs
    });
  }
  return out;
}

function parseAnnotationCsv(text) {
  const { headers, rows } = parseCsvTable(text);
  const iTime = headers.indexOf('time');
  const iSec = headers.indexOf('seconds_elapsed');
  const iText = headers.indexOf('text');
  if (iSec < 0 || iText < 0) return [];
  const out = [];
  for (const r of rows) {
    const t = numOrNull(r[iSec]);
    const txt = (r[iText] || '').trim();
    if (t === null || !txt) continue;
    out.push({
      time_ns: iTime >= 0 ? (r[iTime] || '') : '',
      t,
      text: txt
    });
  }
  return out;
}

/**
 * Parse an exported Quease-o-meter ZIP back into metadata + raw streams + annotations.
 */
export async function parseJourneyZip(arrayBuffer, filename = '') {
  const entries = await readZipTextEntries(arrayBuffer);
  let meta = {};
  if (entries.has('metadata.json')) {
    try {
      meta = JSON.parse(entries.get('metadata.json')) || {};
    } catch {
      meta = {};
    }
  }

  const accel = parseXyzCsv(entries.get('accelerometer.csv') || entries.get('totalacceleration.csv') || '');
  const gravity = parseXyzCsv(entries.get('gravity.csv') || '');
  const gyro = parseXyzCsv(entries.get('gyroscope.csv') || '');
  const loc = parseLocationCsv(entries.get('location.csv') || '');
  const mic = parseMicCsv(entries.get('microphone.csv') || '');
  const annotations = parseAnnotationCsv(entries.get('annotation.csv') || '');

  if (accel.length < 10) {
    throw new Error(`No usable Accelerometer.csv found in ${filename || 'ZIP'}.`);
  }

  return {
    meta,
    streams: { accel, gravity, gyro, loc, mic },
    annotations
  };
}
