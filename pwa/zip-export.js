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

/**
 * Build a local ZIP export respecting sensor privacy toggles.
 * Missing mic/GPS readings are left empty — never filled with 0.
 */
export function buildSensorLoggerZip(journey, streams, annotations = [], options = { includeGps: true }) {
  const files = [];
  const meta = {
    source: 'quease-o-meter-pwa',
    schema_version: '1.0',
    recordingTime: journey.started_at_iso,
    recordingTimezone: journey.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone,
    mode: journey.mode,
    mount_confirmed: !!journey.mount_confirmed,
    sensors_enabled: journey.sensors_enabled,
    meter_config: journey.meter_config,
    passenger_rating: journey.passenger_rating || null,
    notes: journey.notes || '',
    stream_stats: journey.stream_stats,
    disclaimer: 'Phone dBFS is uncalibrated relative digital level (not dBA). Motion scores are uncalibrated proxies.'
  };
  files.push({ name: 'Metadata.json', content: JSON.stringify(meta, null, 2) });

  // Accelerometer.csv (linear acceleration)
  if (streams.accel && streams.accel.length > 0) {
    const lines = ['time,seconds_elapsed,z,y,x'];
    for (const r of streams.accel) {
      lines.push(csvRow([r.time_ns, r.t.toFixed(6), r.z, r.y, r.x]));
    }
    files.push({ name: 'Accelerometer.csv', content: lines.join('\n') + '\n' });
  }

  // Gravity.csv
  if (streams.gravity && streams.gravity.length > 0) {
    const lines = ['time,seconds_elapsed,z,y,x'];
    for (const r of streams.gravity) {
      lines.push(csvRow([r.time_ns, r.t.toFixed(6), r.z, r.y, r.x]));
    }
    files.push({ name: 'Gravity.csv', content: lines.join('\n') + '\n' });
  }

  // Gyroscope.csv
  if (streams.gyro && streams.gyro.length > 0) {
    const lines = ['time,seconds_elapsed,z,y,x'];
    for (const r of streams.gyro) {
      lines.push(csvRow([r.time_ns, r.t.toFixed(6), r.z, r.y, r.x]));
    }
    files.push({ name: 'Gyroscope.csv', content: lines.join('\n') + '\n' });
  }

  // Location.csv (strictly omitted if GPS disabled or stripped)
  if (options.includeGps && journey.sensors_enabled?.gps && streams.loc && streams.loc.length > 0) {
    const lines = ['time,seconds_elapsed,bearingAccuracy,speedAccuracy,verticalAccuracy,horizontalAccuracy,speed,bearing,altitude,longitude,latitude'];
    for (const r of streams.loc) {
      lines.push(csvRow([
        r.time_ns, r.t.toFixed(6), '', '', '',
        r.accuracy ?? '', r.speed ?? '', r.bearing ?? '', r.altitude ?? '',
        r.lon, r.lat
      ]));
    }
    files.push({ name: 'Location.csv', content: lines.join('\n') + '\n' });
  }

  // Microphone.csv (strictly omitted if Mic disabled; nulls stay empty)
  if (journey.sensors_enabled?.mic && streams.mic && streams.mic.length > 0) {
    const lines = ['time,seconds_elapsed,dBFS'];
    for (const r of streams.mic) {
      lines.push(csvRow([r.time_ns, r.t.toFixed(6), r.dbfs === null ? '' : r.dbfs.toFixed(2)]));
    }
    files.push({ name: 'Microphone.csv', content: lines.join('\n') + '\n' });
  }

  // Annotation.csv (marks + explicit pause/background gap events)
  const annLines = ['time,seconds_elapsed,text'];
  for (const a of annotations) {
    annLines.push(csvRow([a.time_ns ?? '', a.t.toFixed(3), a.text]));
  }
  files.push({ name: 'Annotation.csv', content: annLines.join('\n') + '\n' });

  return buildZipBlob(files);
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
