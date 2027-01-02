import { createReplay } from './motion-replay.js';
import { normalizeJourneyFeedback } from './storage.js';
import { transitFields, transitLabel, transitMemory } from './transit.js';
import { loadExperience, visibility, comfortFeedback } from './experience.js';
import { matchLocalCar, eligibleCarRide, pressureValues } from './vehicle-match.js';
import { pressureGroup } from './analysis.js';
import { qSegments } from './discovery.js';
import { setupAvatar } from './avatar.js';
import { renderJourneySummary, rideCardFinding } from './journey-summary.js';
import { shareFields } from './share-fields.js';
import { drawVehicle } from './vehicle-png.js';
import { explorer } from './spectrum-view.js';
import { normalizeRecall, passengerReplay } from './passenger.js';
import {
  MAX_GPS_PLOT_ACCURACY_M,
  QSCORE_ANCHOR_BANDS,
  SCORE_EXPLAINERS,
  annotateEventsWithInfra,
  auditSampling,
  buildJourneyVerdict,
  buildupRatePerMin,
  classifyJourneyVerdict,
  compareJourneys,
  computeCarFingerprint,
  computeDriverStyle,
  computePersonalComfortCurve,
  computeRideIsolation,
  computeVehicleStatCard,
  computeVibBands,
  describeQScore,
  detectBuzzWindows,
  detectEvents,
  detectHandlingWindows,
  motionDistribution,
  iso2631WfGain,
  detectMicRouteShift,
  discoverSegments,
  filterAccurateGps,
  splitVertHoriz
} from './analysis.js';
import { DEFAULT_METER_CONFIG, TIMELINE_METRIC_VERSION, currentMeterConfig, needsTimelineUpdate, LiveMeter, SENSITIVITY_PRESETS, formatMmss, horizontalAccelMag, percentile, recomputeBuildup, replayTimelineFromRaw } from './dsp.js';
import {
  clearAllData,
  cleanupOrphanChunks,
  deleteJourney,
  enterDemoMode,
  exitDemoMode,
  getGarageState,
  getJourney,
  getPref,
  getRawStreamRows,
  getStorageEstimate,
  isDemoMode,
  listJourneys,
  commitTimelineUpdate,
  requestPersistence,
  saveGarageState,
  saveJourney,
  savePref,
  saveRawChunksBatch,
  stripRawImuForJourney,
  updateJourneyFields
} from './storage.js';
import { buildPrivacySafeSummary, buildSensorLoggerZipAsync, parseJourneyZip, triggerDownload } from './zip-export.js';

const CHUNK_INTERVAL_MS = 10000;
const round4 = (v) => Math.round(v * 1e4) / 1e4;
const round2 = (v) => Math.round(v * 1e2) / 1e2;
const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function maxOf(arr, floor = 0) {
  let m = floor;
  if (arr) {
    for (let i = 0; i < arr.length; i++) if (arr[i] > m) m = arr[i];
  }
  return m;
}

const PLACEMENT_LABELS = {
  console_rigid: 'Center Console / Flatbed (Rigid)',
  dash_vent: 'Dashboard / Vent Mount',
  front_seat_cushion: 'Front Passenger Seat (Cushion)',
  rear_seat_cushion: 'Rear Seat (Cushion)',
  handheld: 'Handheld / Pocket'
};

const PLACEMENT_HINTS = {
  console_rigid: 'Flat, screen-up, top forward. Best for full 1–20 Hz suspension &amp; tyre comparison.',
  dash_vent: 'Vent clips can introduce vibration. Verify mount stability.',
  front_seat_cushion: 'Foam changes vibration transfer. Compare similar mounts.',
  rear_seat_cushion: 'Foam softens 10–20 Hz; rear-axle position amplifies vertical heave &amp; motion sickness.',
  handheld: 'Gravity sensor keeps vertical vs. horizontal aligned at any angle; hand movement adds noise.'
};

const MOUNT_HINTS = {
  car: PLACEMENT_HINTS.console_rigid,
  bus: '<strong>Bus passenger:</strong> Hold or place securely; IMU logs braking &amp; sway proxies.',
  train: '<strong>MRT passenger</strong> · GPS may drop underground. Keep the phone steady for motion readings.'
};

// Elements
const $ = (id) => document.getElementById(id);
const views = {
  setup: $('view-setup'),
  calibrate: $('view-calibrate'),
  journeys: $('view-journeys'),
  hud: $('view-hud'),
  review: $('view-review'),
  compare: $('view-compare'),
  segments: $('view-segments'),
  lab: $('view-lab'),
  garage: $('view-garage'),
  settings: $('view-settings')
};

// App state
let selectedMode = 'car';
let meterConfig = { ...DEFAULT_METER_CONFIG };
let defaultMapProvider = 'onemap';
let savedCalibration = null;
let setupCalibrations = {};
const temporaryCalibrations = {};
function calibrationKey() {
  if (selectedMode !== 'car') return null;
  const id = !skipCar && garageState?.vehicle_name && getActiveCar()?.car_id;
  return JSON.stringify([id || null, $('selPlacement').value]);
}

function calibrationStore(key) {
  return key && JSON.parse(key)[0] ? setupCalibrations : temporaryCalibrations;
}

async function setSetupCalibration(key, result) {
  const profiles = calibrationStore(key);
  const next = { ...profiles };
  if (result) next[key] = result;
  else delete next[key];
  if (profiles === setupCalibrations) {
    await savePref('setupCalibrations', next);
    setupCalibrations = next;
  } else if (result) profiles[key] = result;
  else delete profiles[key];
  updateHomeCalibBadge();
}
let driverStyleEnabled = true;
let garageState = null;
let skipCar = false;
let wakeLockSentinel = null;
let wakeWanted = true;
let activeSession = null;
const EXPERIMENT_KEY = 'quease.experimental';
let experimental = false;
try { experimental = localStorage.getItem(EXPERIMENT_KEY) === 'on'; } catch { /* default to standard */ }
function rideText(text) {
  return text.replaceAll('Ride Isolation', 'Ride Refinement');
}
let activeReviewId = null;
let lastReviewData = null;
let sgInfraCache = null;
const tileImgCache = new Map();
let pbState = { time: 0, playing: false, idx: 0, speed: 5, follow: true, camLat: null, camLon: null, camZ: null, tlWinS: 0, tlOverlay: 'speed', showTrimmed: true, fsOpen: false, timer: null, buildup: [] };
let segMapState = { segs: [], withLoc: [], selectedId: null, camLat: null, camLon: null, camZ: null, names: {} };
let calState = { running: false, result: null };
let stopArmed = false;
let cancelArmed = false;
let cancelArmTimer = null;
let autoDimPref = 'never';
let hudDimTimer = null;
let hudDimmed = false;

function normalizeAutoDimPref(val) {
  if (val === 'immediate') return 'immediate';
  if (val === '10' || val === 10 || val === '15' || val === 15) return '10';
  if (val === '30' || val === 30) return '30';
  if (val === '60' || val === 60) return '60';
  return 'never';
}

function resolveGpsMode(speedOn, coordsOn) {
  if (coordsOn) return 'full';
  if (speedOn) return 'speed_only';
  return 'none';
}
let hudDialPref = 'logo';
const cssVarCache = new Map();
const TILE_CACHE_MAX = 240;
const TILE_RETRY_COOLDOWN_MS = 15000;
let reviewReqId = 0;
let compareReqId = 0;
let labReqId = 0;
const tlCacheMap = new WeakMap();

// Lazy ES-module Web Worker for offloading heavy post-ride analysis & ZIP I/O
let appWorker = null;
let workerDisabled = false;
let workerReqSeq = 0;
const workerPending = new Map();

function getAppWorker() {
  if (workerDisabled || typeof Worker === 'undefined') return null;
  if (appWorker) return appWorker;
  try {
    appWorker = new Worker('./worker.js?v102', { type: 'module' });
    appWorker.onmessage = (ev) => {
      const { id, ok, result, error } = ev.data || {};
      const entry = workerPending.get(id);
      if (!entry) return;
      workerPending.delete(id);
      if (ok) entry.resolve(result);
      else entry.reject(new Error(error || 'Worker error'));
    };
    appWorker.onerror = () => {
      workerDisabled = true;
      for (const [, entry] of workerPending) entry.reject(new Error('Worker unavailable'));
      workerPending.clear();
      appWorker = null;
    };
    return appWorker;
  } catch {
    workerDisabled = true;
    return null;
  }
}

function runWorkerTask(type, payload, transfer = []) {
  const w = getAppWorker();
  if (!w) return Promise.reject(new Error('Worker unavailable'));
  const id = ++workerReqSeq;
  return new Promise((resolve, reject) => {
    workerPending.set(id, { resolve, reject });
    try {
      w.postMessage({ id, type, payload }, transfer);
    } catch (err) {
      workerPending.delete(id);
      reject(err);
    }
  });
}
function setPlaybackRate(speed) {
  pbState.speed = speed;
  $('pbSpeedSel').value = String(speed);
  motionReplay.speed(speed);
}
const motionReplay = createReplay($('motionReplay'), runWorkerTask, {
  rate: $('pbSpeedSel'), speed: setPlaybackRate, toggle: togglePlayback,
  pause: stopPlayback, seek: seekPlaybackToTime, event: jumpPlaybackEvent
});
const reviewSpectrum = explorer($('reviewSpectrum'),runWorkerTask,formatDuration,t=>{
  stopPlayback();
  seekPlaybackToTime(t);
});
const compareSpectrum = explorer($('compareSpectrum'),runWorkerTask,formatDuration);
let deleteArmed = false;
let deleteArmTimer = null;
let selectMode = false;
let selectedIds = new Set();
let multiDelArmed = false;
let multiDelTimer = null;
let journeyFilterMode = 'all';
let journeyFilterVehicle = 'all';
let journeysPageLimit = 30;

async function loadSgInfra() {
  if (sgInfraCache) return sgInfraCache;
  try {
    const resp = await fetch('./sg-infra.json');
    if (resp.ok) sgInfraCache = await resp.json();
  } catch { /* stay resilient if missing */ }
  return sgInfraCache;
}

function latLonToTile(lat, lon, z) {
  const n = 2 ** z;
  const x = ((lon + 180) / 360) * n;
  const rad = (lat * Math.PI) / 180;
  const y = ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n;
  return { x, y };
}

function qScoreColor(q) {
  if (q === null || q === undefined) return cssVar('--accent');
  if (q < 30) return '#34d399';
  if (q < 60) return '#fbbf24';
  return '#f87171';
}

function mapTileUrl(provider, z, x, y, theme) {
  if (provider === 'osm') return `https://tile.openstreetmap.org/${z}/${x}/${y}.png`;
  if (provider === 'onemap') {
    const style = theme === 'light' ? 'Default' : 'Night';
    return `https://www.onemap.gov.sg/maps/tiles/${style}/${z}/${x}/${y}.png`;
  }
  if (provider === 'carto') {
    const style = theme === 'light' ? 'light_all' : 'dark_all';
    return `https://basemaps.cartocdn.com/${style}/${z}/${x}/${y}.png`;
  }
  return null;
}

function tileToLatLon(x, y, z) {
  const n = 2 ** z;
  const lon = (x / n) * 360 - 180;
  const latRad = Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n)));
  return { lat: (latRad * 180) / Math.PI, lon };
}

function fitCameraForLocs(locRows, W = 640, H = 360) {
  let latMin = Infinity, latMax = -Infinity, lonMin = Infinity, lonMax = -Infinity;
  for (const r of locRows) {
    if (r.lat < latMin) latMin = r.lat;
    if (r.lat > latMax) latMax = r.lat;
    if (r.lon < lonMin) lonMin = r.lon;
    if (r.lon > lonMax) lonMax = r.lon;
  }
  const padLat = Math.max(0.0012, (latMax - latMin) * 0.18);
  const padLon = Math.max(0.0018, (lonMax - lonMin) * 0.18);
  latMin -= padLat; latMax += padLat; lonMin -= padLon; lonMax += padLon;
  let z = 17;
  while (z > 11) {
    const p1 = latLonToTile(latMax, lonMin, z);
    const p2 = latLonToTile(latMin, lonMax, z);
    if ((p2.x - p1.x) * 256 <= W * 0.92 && (p2.y - p1.y) * 256 <= H * 0.92) break;
    z--;
  }
  return { lat: (latMin + latMax) * 0.5, lon: (lonMin + lonMax) * 0.5, z, latMin, latMax, lonMin, lonMax };
}

function drawMapTiles(ctx, { provider, z, centerTile, ox, oy, tilePx, W, H, alpha = 0.78, onTileReady }) {
  const minTx = Math.floor(centerTile.x - ox / tilePx) - 1;
  const maxTx = Math.ceil(centerTile.x + (W - ox) / tilePx) + 1;
  const minTy = Math.floor(centerTile.y - oy / tilePx) - 1;
  const maxTy = Math.ceil(centerTile.y + (H - oy) / tilePx) + 1;
  const n = 2 ** z;
  const now = Date.now();
  let rafScheduled = false;
  const scheduleRedraw = () => {
    if (rafScheduled || !onTileReady) return;
    rafScheduled = true;
    requestAnimationFrame(() => {
      rafScheduled = false;
      onTileReady();
    });
  };

  ctx.globalAlpha = alpha;
  for (let tx = minTx; tx <= maxTx; tx++) {
    for (let ty = minTy; ty <= maxTy; ty++) {
      if (ty < 0 || ty >= n) continue;
      const wrappedX = ((tx % n) + n) % n;
      const url = mapTileUrl(provider, z, wrappedX, ty, currentTheme);
      const dx = ox + (tx - centerTile.x) * tilePx;
      const dy = oy + (ty - centerTile.y) * tilePx;
      let entry = tileImgCache.get(url);
      if (entry && entry.loaded) {
        // LRU touch
        tileImgCache.delete(url);
        tileImgCache.set(url, entry);
        ctx.drawImage(entry.img, dx, dy, tilePx + 0.5, tilePx + 0.5);
      } else if (!entry || (entry.failed && now - entry.failedAt > TILE_RETRY_COOLDOWN_MS)) {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        entry = { img, loaded: false, failed: false, failedAt: 0 };
        tileImgCache.delete(url);
        tileImgCache.set(url, entry);
        if (tileImgCache.size > TILE_CACHE_MAX) {
          const oldest = tileImgCache.keys().next().value;
          tileImgCache.delete(oldest);
        }
        img.onload = () => {
          entry.loaded = true;
          entry.failed = false;
          scheduleRedraw();
        };
        img.onerror = () => {
          entry.failed = true;
          entry.failedAt = Date.now();
        };
        img.src = url;
      }
    }
  }
  ctx.globalAlpha = 1.0;
}

function renderReviewMap(locRows, timeline, events, infra, provider = 'onemap', playheadFix = null, precomputed = null) {
  const canvas = $('revMapCanvas');
  const toolbar = $('revMapToolbar');
  const note = $('revMapNote');
  if (!canvas) return;

  const cleanLoc = precomputed?.cleanLoc || filterAccurateGps(locRows);
  if (!cleanLoc || cleanLoc.length < 2) {
    canvas.classList.add('hidden');
    if (toolbar) toolbar.classList.add('hidden');
    note.textContent = locRows && locRows.length >= 2
      ? `Only coarse GPS fixes (>${MAX_GPS_PLOT_ACCURACY_M} m) recorded — route omitted.`
      : 'GPS was off or had fewer than 2 fixes — no route coordinates stored.';
    return;
  }
  locRows = cleanLoc;

  canvas.classList.remove('hidden');
  if (toolbar) toolbar.classList.remove('hidden');
  const ctx = canvas.getContext('2d');
  const W = canvas.width;
  const H = canvas.height;
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = cssVar('--canvas-bg');
  ctx.fillRect(0, 0, W, H);

  const fit = precomputed?.fit || fitCameraForLocs(locRows, W, H);
  const { latMin, latMax, lonMin, lonMax } = fit;

  if (pbState.camZ === null) {
    pbState.camZ = pbState.follow ? Math.max(fit.z, 16) : fit.z;
  }
  if (pbState.follow && playheadFix) {
    pbState.camLat = playheadFix.lat;
    pbState.camLon = playheadFix.lon;
  } else if (pbState.camLat === null || pbState.camLon === null) {
    pbState.camLat = fit.lat;
    pbState.camLon = fit.lon;
  }

  const floatZ = Math.max(11, Math.min(18.5, pbState.camZ));
  const z = Math.max(11, Math.min(18, Math.round(floatZ)));
  const fracScale = Math.pow(2, floatZ - z);
  const tilePx = 256 * fracScale;

  const centerTile = latLonToTile(pbState.camLat, pbState.camLon, z);
  const useTiles = provider && provider !== 'offline';
  const ox = W / 2;
  const oy = H / 2;
  const toXY = (lat, lon) => {
    const pt = latLonToTile(lat, lon, z);
    return [ox + (pt.x - centerTile.x) * tilePx, oy + (pt.y - centerTile.y) * tilePx];
  };

  const drawOverlay = () => {
    if (!useTiles) {
      ctx.strokeStyle = 'rgba(142, 160, 181, 0.14)';
      ctx.lineWidth = 1;
      for (let x = 40; x < W; x += 64) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
      for (let y = 40; y < H; y += 64) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
    }

    if (infra?.layers) {
      ctx.fillStyle = 'rgba(251, 191, 36, 0.72)';
      for (const [lat, lon] of (infra.layers.RoadHump || [])) {
        if (lat < latMin || lat > latMax || lon < lonMin || lon > lonMax) continue;
        const [x, y] = toXY(lat, lon);
        ctx.beginPath(); ctx.arc(x, y, 4, 0, Math.PI * 2); ctx.fill();
      }
      ctx.fillStyle = cssVar('--accent');
      for (const [lat, lon] of (infra.layers.SpeedRegulatingStrip || [])) {
        if (lat < latMin || lat > latMax || lon < lonMin || lon > lonMax) continue;
        const [x, y] = toXY(lat, lon);
        ctx.fillRect(x - 3, y - 3, 6, 6);
      }
    }

    // Fast two-pointer walk across timeline to color GPS segments cleanly
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    let ti = 0;
    const tLen = timeline ? timeline.length : 0;
    for (let i = 1; i < locRows.length; i++) {
      const a = locRows[i - 1], b = locRows[i];
      if ((b.t - a.t) > 5.0) continue;
      const tMid = (a.t + b.t) * 0.5;
      while (ti + 1 < tLen && Math.abs(timeline[ti + 1].t - tMid) <= Math.abs(timeline[ti].t - tMid)) {
        ti++;
      }
      const tlPt = (tLen > 0 && Math.abs(timeline[ti].t - tMid) <= 1.5) ? timeline[ti] : null;
      ctx.strokeStyle = qScoreColor(tlPt ? tlPt.nausea_proxy : null);
      const [x1, y1] = toXY(a.lat, a.lon);
      const [x2, y2] = toXY(b.lat, b.lon);
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    }

    const [sx, sy] = toXY(locRows[0].lat, locRows[0].lon);
    const [ex, ey] = toXY(locRows[locRows.length - 1].lat, locRows[locRows.length - 1].lon);
    ctx.fillStyle = '#34d399';
    ctx.beginPath(); ctx.arc(sx, sy, 6, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#f87171';
    ctx.beginPath(); ctx.arc(ex, ey, 6, 0, Math.PI * 2); ctx.fill();

    for (const ev of (events || [])) {
      if (ev.type !== 'bump' || !ev.lat) continue;
      const [x, y] = toXY(ev.lat, ev.lon);
      ctx.fillStyle = ev.infra === 'unmapped_bump' ? '#f87171' : '#fbbf24';
      ctx.strokeStyle = '#0b1117';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(x, y, 7, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    }

    // Live animated playhead marker
    if (playheadFix) {
      const [px, py] = toXY(playheadFix.lat, playheadFix.lon);
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#0284c7';
      ctx.lineWidth = 4;
      ctx.beginPath(); ctx.arc(px, py, 9, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    }
  };

  if (useTiles) {
    const label = provider === 'onemap' ? 'OneMap © SLA' : (provider === 'carto' ? 'CartoDB' : 'OpenStreetMap');
    note.textContent = `Online tiles (${label}) — reveals map area viewed.`;
    drawMapTiles(ctx, {
      provider, z, centerTile, ox, oy, tilePx, W, H, alpha: 0.78,
      onTileReady: () => { if (currentView === 'review' && !pbState.playing) renderPlaybackFrame(); }
    });
    drawOverlay();
  } else {
    note.textContent = 'Offline vector canvas — zero tile requests. Yellow dots: road humps · Cyan squares: strips.';
    drawOverlay();
  }
}
function clearHudDim() {
  clearTimeout(hudDimTimer);
  hudDimTimer = null;
  const wasDimmed = hudDimmed;
  hudDimmed = false;
  $('hudDimOverlay')?.classList.add('hidden');
  const dimTimerEl = $('hudDimTimer');
  if (dimTimerEl) dimTimerEl.style.transform = '';
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', cssVar('--bg'));
  if (wasDimmed && activeSession && currentView === 'hud') {
    if (activeSession.timeline.length) updateGaugeUi(activeSession.timeline[activeSession.timeline.length - 1]);
    if (activeSession.spark.length) updateSparkline(activeSession.spark);
    renderLiveHudMap(activeSession);
  }
}

function activateHudDim() {
  if (currentView !== 'hud' || !activeSession || activeSession.paused) return;
  hudDimmed = true;
  $('hudDimOverlay')?.classList.remove('hidden');
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', '#000000');
}

function resetHudDimTimer({ immediate = false } = {}) {
  clearHudDim();
  if (currentView !== 'hud' || !activeSession || activeSession.paused || autoDimPref === 'never') return;
  if (autoDimPref === 'immediate') {
    if (immediate) {
      activateHudDim();
      return;
    }
    // 5 s grace period after tap-to-wake so user can tap Pause/Stop/Feel cleanly
    hudDimTimer = setTimeout(activateHudDim, 5000);
    return;
  }
  const sec = Number(autoDimPref);
  if (sec > 0) {
    hudDimTimer = setTimeout(activateHudDim, sec * 1000);
  }
}

function renderLiveHudMap(s) {
  const card = $('hudMapCard');
  const canvas = $('hudMapCanvas');
  if (!card || !canvas || !s) return;
  if (!s.sensorsEnabled.gps) {
    card.classList.add('hidden');
    return;
  }
  card.classList.remove('hidden');
  if (hudDimmed || document.hidden) return;
  const ctx = canvas.getContext('2d');
  const W = canvas.width;
  const H = canvas.height;
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = cssVar('--canvas-bg');
  ctx.fillRect(0, 0, W, H);

  const pts = s.liveLoc || [];
  if (!pts.length) {
    ctx.fillStyle = cssVar('--muted');
    ctx.font = '600 18px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Waiting for GPS fix…', W / 2, H / 2);
    return;
  }

  const latest = pts[pts.length - 1];
  const z = 16;
  const tilePx = 256;
  const centerTile = latLonToTile(latest.lat, latest.lon, z);
  const ox = W * 0.5;
  const oy = H * 0.5;
  const project = (lat, lon) => {
    const t = latLonToTile(lat, lon, z);
    return [ox + (t.x - centerTile.x) * tilePx, oy + (t.y - centerTile.y) * tilePx];
  };

  const drawOverlay = () => {
    if (pts.length >= 2) {
      ctx.lineWidth = 4;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      let [x0, y0] = project(pts[0].lat, pts[0].lon);
      let activeCol = null;
      for (let i = 1; i < pts.length; i++) {
        const [x1, y1] = project(pts[i].lat, pts[i].lon);
        // Skip segments completely outside the canvas viewport
        const inView = !((x0 < -16 && x1 < -16) || (x0 > W + 16 && x1 > W + 16) || (y0 < -16 && y1 < -16) || (y0 > H + 16 && y1 > H + 16));
        if (inView) {
          const col = qScoreColor(pts[i].q ?? 0);
          if (col !== activeCol) {
            if (activeCol !== null) ctx.stroke();
            activeCol = col;
            ctx.strokeStyle = col;
            ctx.beginPath();
            ctx.moveTo(x0, y0);
          } else {
            ctx.moveTo(x0, y0);
          }
          ctx.lineTo(x1, y1);
        }
        x0 = x1;
        y0 = y1;
      }
      if (activeCol !== null) ctx.stroke();
    }
    const [px, py] = project(latest.lat, latest.lon);
    const metersPerPx = (156543.03392 * Math.cos((latest.lat * Math.PI) / 180)) / (2 ** z);
    const accR = Math.max(10, Math.min(44, (latest.accuracy || 10) / Math.max(0.1, metersPerPx)));
    ctx.fillStyle = 'rgba(56, 189, 248, 0.20)';
    ctx.beginPath();
    ctx.arc(px, py, accR, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#38bdf8';
    ctx.beginPath();
    ctx.arc(px, py, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.5;
    ctx.stroke();
  };

  const provider = defaultMapProvider || 'onemap';
  if (provider !== 'offline') {
    drawMapTiles(ctx, {
      provider, z, centerTile, ox, oy, tilePx, W, H, alpha: 0.82,
      onTileReady: () => { if (currentView === 'hud' && activeSession === s && !hudDimmed) renderLiveHudMap(s); }
    });
  }
  drawOverlay();
}

let stopArmTimer = null;

let currentView = 'garage';
let suppressHistory = false;
let palettePref = 'electric';
let themePref = 'system';
let currentTheme = 'dark';
let dateFmtPref = 'ymd_24';
let durFmtPref = 'short';
let reviewJourneyOrder = [];
const colorSchemeMq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: light)') : null;

function pad2(n) { return String(Math.floor(Math.max(0, n))).padStart(2, '0'); }

function formatDateTime(iso) {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return String(iso || '--');
  if (dateFmtPref === 'locale') return d.toLocaleString();
  const Y = d.getFullYear();
  const M = pad2(d.getMonth() + 1);
  const D = pad2(d.getDate());
  const h = pad2(d.getHours());
  const m = pad2(d.getMinutes());
  const s = pad2(d.getSeconds());
  if (dateFmtPref === 'ymd_short') return `${Y}/${M}/${D} ${h}:${m}`;
  if (dateFmtPref === 'dmy_24') return `${D}/${M}/${Y} ${h}:${m}:${s}`;
  if (dateFmtPref === 'dmy_12') {
    const mon = d.toLocaleString(undefined, { month: 'short' });
    const hr12 = d.getHours() % 12 || 12;
    const ampm = d.getHours() >= 12 ? 'PM' : 'AM';
    return `${D} ${mon} ${Y}, ${hr12}:${m} ${ampm}`;
  }
  return `${Y}/${M}/${D} ${h}:${m}:${s}`;
}

function formatDuration(sec) {
  const total = Math.max(0, Math.round(Number(sec) || 0));
  const mins = Math.floor(total / 60);
  const rem = total % 60;
  if (durFmtPref === 'mmss') return `${pad2(mins)}:${pad2(rem)}`;
  if (durFmtPref === 'long') {
    if (mins === 0) return `${rem} sec`;
    return `${mins} min ${pad2(rem)} sec`;
  }
  // default 'short': 19m 05s (no hours, ok to exceed 60m)
  if (mins === 0) return `${rem}s`;
  return `${mins}m ${pad2(rem)}s`;
}

function resolveTheme(pref) {
  if (pref === 'light') return 'light';
  if (pref === 'dark') return pref;
  return (colorSchemeMq && colorSchemeMq.matches) ? 'light' : 'dark';
}

function applyPalette(value) {
  const select = $('setPaletteSel');
  select.value = value;
  palettePref = select.value || 'electric';
  select.value = palettePref;
  document.documentElement.dataset.palette = palettePref;
  applyTheme(themePref);
}

function applyTheme(pref) {
  themePref = ['light', 'dark', 'system'].includes(pref) ? pref : 'system';
  currentTheme = resolveTheme(themePref);
  document.documentElement.setAttribute('data-theme', currentTheme);
  cssVarCache.clear();
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', hudDimmed ? '#000000' : cssVar('--bg'));
}

if (colorSchemeMq && colorSchemeMq.addEventListener) {
  colorSchemeMq.addEventListener('change', () => {
    if (themePref === 'system') applyTheme('system');
  });
}

const SUB_PAGES = new Set(['review', 'compare', 'segments', 'calibrate']);

function syncBottomNav(name, prevView = currentView) {
  const nav = $('bottomNav');
  if (!nav) return;
  nav.classList.toggle('hidden', name === 'hud');
  const activeKey = (name === 'review' || name === 'compare')
    ? 'journeys'
    : (name === 'calibrate' ? 'setup' : (name === 'segments' ? 'lab' : name));
  nav.querySelectorAll('.nav-btn').forEach((b) => b.classList.toggle('active', b.dataset.nav === activeKey));
  document.querySelectorAll('#navRail .rail-btn').forEach((b) => b.classList.toggle('active', b.dataset.rail === activeKey || b.dataset.rail === name));
  const isSub = SUB_PAGES.has(name);
  const brandIcon = $('topbarBrandIcon');
  if (brandIcon) brandIcon.classList.toggle('hidden', isSub);
  $('topBackBtn')?.classList.toggle('hidden', !isSub);
}

const LAST_VIEW_KEY = 'queaseometer_last_view_v1';

function saveLastView(name, journeyId = null) {
  if (name === 'hud' || isDemoMode()) return; // never reopen a dead live HUD or overwrite real state in demo mode
  try {
    localStorage.setItem(LAST_VIEW_KEY, JSON.stringify({ view: name, journeyId: journeyId || null }));
  } catch { /* ignore */ }
}

function loadLastView() {
  try {
    const raw = localStorage.getItem(LAST_VIEW_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function showView(name, { push = true, journeyId = null } = {}) {
  const prevView = currentView;
  if (name !== 'review') reviewReqId++;
  if (currentView === 'review' && name !== 'review') stopPlayback();
  Object.entries(views).forEach(([k, el]) => el.classList.toggle('hidden', k !== name));
  currentView = name;
  document.body.classList.toggle('is-hud', name === 'hud');
  syncBottomNav(name, prevView);
  saveLastView(name, journeyId || activeReviewId);
  if (push && !suppressHistory && window.history?.pushState) {
    const state = { view: name, journeyId: journeyId || activeReviewId };
    if (!window.history.state || window.history.state.view !== name || window.history.state.journeyId !== state.journeyId) {
      window.history.pushState(state, '', `#${name}`);
    }
  }
}

window.addEventListener('popstate', async (ev) => {
  if ($('rideRating').open) $('rideRating').close();
  if ($('journeyActions').open) $('journeyActions').close();
  if ($('photoEditor').open) $('photoEditor').close();
  if (pbState.fsOpen) {
    closeFsTimeline();
    return;
  }
  const target = ev.state?.view || 'garage';
  // Guard against accidentally backing out of an active recording
  if (currentView === 'hud' && activeSession) {
    window.history.pushState({ view: 'hud' }, '', '#hud');
    if (!stopArmed) {
      stopArmed = true;
      $('btnStop').textContent = 'Confirm Stop & Save?';
      $('btnStop').classList.add('armed');
      clearTimeout(stopArmTimer);
      stopArmTimer = setTimeout(() => {
        stopArmed = false;
        $('btnStop').textContent = 'Stop & Save Recording';
        $('btnStop').classList.remove('armed');
      }, 3000);
    }
    return;
  }
  suppressHistory = true;
  try {
    if (target === 'review' && ev.state?.journeyId) {
      await openReview(ev.state.journeyId);
      if (ev.state.journeyId === activeReviewId) seekPlaybackToTime(ev.state.playhead);
    } else if (target === 'compare') {
      await openCompareView();
    } else if (target === 'calibrate') {
      openCalibrateView(false);
    } else if (target === 'journeys') {
      showView('journeys', { push: false });
      await renderSavedList();
    } else if (target === 'segments') {
      showView('segments', { push: false });
      await renderSegmentsView();
    } else if (target === 'lab') {
      showView('lab', { push: false });
      await renderLabView();
    } else if (target === 'garage') {
      const car = garageState.cars.find(c => c.car_id === ev.state?.linked);
      if (car) showLinkedCar(car);
      else await openGarageView(false);
    } else if (target === 'settings') {
      await openSettingsView(false);
    } else {
      showView('setup', { push: false });
      await renderSavedList();
      await refreshStorageInfo();
    }
  } finally {
    suppressHistory = false;
  }
});

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

let swRegistration = null;
let pwaMeta = { version: null, cached_at_iso: null };
let pendingSwWorker = null;
let swReloadRequested = false;

let checkUpdateInFlight = false;

function renderUpdateAction() {
  const ready = !!pendingSwWorker;
  const btn = $('btnCheckUpdate');
  const blocked = activeSession ? 'Finish recording before updating.'
    : !swRegistration ? 'Updates are unavailable in this browser session.'
    : !ready && !navigator.onLine ? 'Connect to the internet to check for updates.' : '';
  $('btnVersion').classList.toggle('update-ready', ready);
  $('btnVersion').setAttribute('aria-label', $('connPill').textContent +
    (ready ? ', update ready' : ', version details and updates'));
  if (checkUpdateInFlight) return;
  btn.disabled = !!blocked;
  btn.textContent = ready ? 'Update and reload' : 'Check for updates';
  $('versionStatus').textContent = blocked || (ready ? 'An update is ready to install.'
    : 'If an update is available, the app will install it and reload.');
}

async function readPwaMeta() {
  if (!('caches' in window)) return pwaMeta;
  try {
    const resp = await caches.match('./__pwa_meta.json');
    if (resp && resp.ok) {
      const data = await resp.json();
      if (data?.version) {
        pwaMeta = data;
        return pwaMeta;
      }
    }
    const keys = await caches.keys();
    const match = keys.find((k) => k.startsWith('queaseometer-pwa-'));
    if (match) pwaMeta = { version: match.replace('queaseometer-pwa-', ''), cached_at_iso: pwaMeta.cached_at_iso };
  } catch { /* ignore */ }
  return pwaMeta;
}

function renderPwaStatus() {
  const pill = $('connPill');
  const ver = pwaMeta.version;
  const cachedStr = pwaMeta.cached_at_iso ? formatDateTime(pwaMeta.cached_at_iso) : null;
  if (pill) {
    if (!('serviceWorker' in navigator)) {
      pill.textContent = 'No cache';
      pill.className = 'pill pill-muted';
      pill.title = 'Service Worker unavailable';
    } else if (!navigator.onLine) {
      pill.textContent = ver ? `Offline · ${ver}` : 'Offline';
      pill.className = 'pill pill-warn';
      pill.title = cachedStr ? `Offline · PWA ${ver || ''} cached ${cachedStr}` : 'Offline mode';
    } else {
      pill.textContent = ver ? `PWA ${ver}` : 'PWA';
      pill.className = 'pill pill-muted';
      pill.title = cachedStr ? `PWA ${ver || ''} · Last cached ${cachedStr}` : 'PWA cached locally';
    }
  }
  renderUpdateAction();
  if ($('setPwaVersion')) $('setPwaVersion').textContent = ver || 'Uncached';
  if ($('setPwaCached')) $('setPwaCached').textContent = cachedStr || '--';
}

async function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) {
    renderPwaStatus();
    return;
  }
  try {
    swRegistration = await navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' });
    const refreshMeta = async () => { await readPwaMeta(); renderPwaStatus(); };
    const onWaiting = (w) => {
      if (!w) return;
      pendingSwWorker = w;
      renderUpdateAction();
    };
    const watchWorker = (w) => {
      if (!w) return;
      w.addEventListener('statechange', () => {
        if (w.state === 'installed' && navigator.serviceWorker.controller) {
          onWaiting(w);
        }
        if (w.state === 'installed' || w.state === 'activated') refreshMeta();
      });
    };
    if (swRegistration.waiting && navigator.serviceWorker.controller) {
      onWaiting(swRegistration.waiting);
    }
    watchWorker(swRegistration.installing);
    swRegistration.addEventListener('updatefound', () => watchWorker(swRegistration.installing));
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      pendingSwWorker = null;
      if (swReloadRequested && !activeSession) {
        window.location.reload();
        return;
      }
      refreshMeta();
    });
    await refreshMeta();
  } catch {
    if ($('connPill')) {
      $('connPill').textContent = 'No cache';
      $('connPill').title = 'Service Worker unavailable';
    }
  }
}

window.addEventListener('online', () => {
  renderPwaStatus();
  for (const [k, entry] of tileImgCache.entries()) {
    if (entry.failed) tileImgCache.delete(k);
  }
  if (currentView === 'review' && lastReviewData) renderPlaybackFrame();
  else if (currentView === 'segments') drawSegmentsMap();
  else if (currentView === 'hud' && activeSession) renderLiveHudMap(activeSession);
});
window.addEventListener('offline', renderPwaStatus);

// Wake Lock management (keeps screen awake & unlocked while recording in foreground)
function setWakeBadge(state) {
  const el = $('hudWake');
  if (!el) return;
  el.classList.remove('badge-ok', 'badge-warn', 'badge-muted');
  if (state === 'active') {
    el.textContent = 'AWAKE';
    el.classList.add('badge-ok');
  } else if (state === 'off') {
    el.textContent = 'SLEEP OK';
    el.classList.add('badge-muted');
  } else if (state === 'unsupported') {
    el.textContent = 'NO WAKELOCK';
    el.classList.add('badge-warn');
  } else {
    el.textContent = 'UNLOCKED';
    el.classList.add('badge-warn');
  }
}

async function acquireWakeLock() {
  if (!wakeWanted) {
    setWakeBadge('off');
    return;
  }
  if (!('wakeLock' in navigator)) {
    setWakeBadge('unsupported');
    return;
  }
  try {
    if (wakeLockSentinel) return;
    wakeLockSentinel = await navigator.wakeLock.request('screen');
    setWakeBadge('active');
    wakeLockSentinel.addEventListener('release', () => {
      wakeLockSentinel = null;
      if (activeSession && !activeSession.paused) setWakeBadge('released');
    });
  } catch {
    setWakeBadge('released');
  }
}

async function releaseWakeLock() {
  if (!wakeLockSentinel) return;
  try {
    await wakeLockSentinel.release();
  } catch { /* ignore */ }
  wakeLockSentinel = null;
  setWakeBadge('off');
}

// Inline preflight readiness inside each sensor card (strictly 2-line tiles)
function updatePreflight() {
  const hasGeneric = 'LinearAccelerationSensor' in window;
  const hasDeviceMotion = 'DeviceMotionEvent' in window;
  const imuOn = $('chkImu') ? $('chkImu').checked : true;
  const imuEl = $('pfImu');
  if (imuEl) {
    if (!imuOn) {
      imuEl.textContent = 'No motion scoring';
      imuEl.className = 'sensor-status status-muted';
    } else if (hasGeneric || hasDeviceMotion) {
      const hz = savedCalibration?.hz;
      imuEl.textContent = hz ? `${hz} Hz detected` : 'Ready';
      imuEl.className = 'sensor-status status-ok';
      imuEl.title = hasGeneric ? 'W3C Generic Sensor API' : 'DeviceMotion API';
    } else {
      imuEl.textContent = 'Simulator only';
      imuEl.className = 'sensor-status status-warn';
    }
  }

  const gpsEl = $('pfGps');
  const gpsOn = $('chkGps').checked;
  if (gpsEl) {
    gpsEl.textContent = gpsOn ? (('geolocation' in navigator) ? 'Ready' : 'Unsupported') : 'No coords stored';
    gpsEl.className = gpsOn ? (('geolocation' in navigator) ? 'sensor-status status-ok' : 'sensor-status status-warn') : 'sensor-status status-muted';
  }

  const micEl = $('pfMic');
  const micOn = $('chkMic').checked;
  const hasMic = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
  if (micEl) {
    micEl.textContent = micOn ? (hasMic ? 'Proxy ≠ dBA · BT' : 'Unsupported') : 'Off';
    micEl.className = micOn ? (hasMic ? 'sensor-status status-ok' : 'sensor-status status-warn') : 'sensor-status status-muted';
  }

  const wkEl = $('pfWake');
  const wkOn = $('chkWake').checked;
  const hasWk = 'wakeLock' in navigator;
  if (wkEl) {
    wkEl.textContent = wkOn ? (hasWk ? 'Ready' : 'Unsupported') : 'Screen may sleep';
    wkEl.className = wkOn ? (hasWk ? 'sensor-status status-ok' : 'sensor-status status-warn') : 'sensor-status status-muted';
  }
}

async function refreshStorageInfo() {
  const el = $('storageInfo');
  if (!el) return;
  const est = await getStorageEstimate();
  if (!est.supported) {
    el.textContent = 'Storage: estimate N/A';
    return;
  }
  const flag = est.persisted ? 'persisted' : 'temp';
  el.textContent = `${formatBytes(est.usageBytes)} / ${formatBytes(est.quotaBytes)} (${flag})`;
}

function resetDeleteArm() {
  deleteArmed = false;
  clearTimeout(deleteArmTimer);
  const btn = $('btnDeleteRide');
  if (btn) { btn.textContent = 'Delete Journey'; btn.classList.remove('armed'); }
}

function resetMultiDelArm() {
  multiDelArmed = false;
  clearTimeout(multiDelTimer);
  const count = selectedIds.size;
  const delBtn = $('btnDeleteSelected');
  if (delBtn) {
    delBtn.textContent = `Delete (${count})`;
    delBtn.classList.remove('armed');
    delBtn.disabled = count === 0;
  }
  const expBtn = $('btnExportSelected');
  if (expBtn) {
    expBtn.textContent = `Export (${count})`;
    expBtn.disabled = count === 0;
  }
}

function calmTone(pct) {
  const c = Number(pct);
  if (!Number.isFinite(c)) return 'muted';
  return c >= 55 ? 'calm' : (c >= 35 ? 'watch' : 'rough');
}

function p50Tone(q) {
  const v = Number(q);
  if (!Number.isFinite(v)) return 'muted';
  return v < 30 ? 'calm' : (v < 50 ? 'watch' : 'rough');
}

function isoTone(score) {
  if (score == null || !Number.isFinite(Number(score))) return 'muted';
  const v = Number(score);
  return v >= 60 ? 'calm' : (v >= 48 ? 'watch' : 'rough');
}

function applyKpiTone(el, tone) {
  if (!el) return;
  el.className = `kpi-val mono ${tone && tone !== 'muted' ? `text-${tone}` : 'muted'}`;
}

async function renderSavedList() {
  const list = await listJourneys();
  rememberedTransit = { bus: transitMemory('bus',list), train: transitMemory('train',list) };
  if (!transitDraft && selectedMode !== 'car') prepareTransit(selectedMode);
  const validIds = new Set(list.map((j) => j.journey_id));
  for (const id of Array.from(selectedIds)) {
    if (!validIds.has(id)) selectedIds.delete(id);
  }
  if (list.length === 0) selectMode = false;

  $('savedCount').textContent = String(list.length);
  $('btnOpenCompare').classList.toggle('hidden', selectMode || list.length < 2);
  $('btnToggleSelect').classList.toggle('hidden', list.length === 0);
  $('btnToggleSelect').textContent = selectMode ? 'Cancel' : 'Select';
  $('multiDeleteBar').classList.toggle('hidden', !selectMode);
  resetMultiDelArm();

  const box = $('savedList');
  const filterBar = $('journeysFilterBar');
  const loadMoreBtn = $('btnLoadMoreJourneys');
  if (list.length === 0) {
    if (filterBar) filterBar.classList.add('hidden');
    if (loadMoreBtn) loadMoreBtn.classList.add('hidden');
    box.innerHTML = '<p class="sub">No journeys saved on this device yet.</p>';
    return;
  }

  // Build compact mode & vehicle filter chips when multiple modes or vehicles exist
  const modes = Array.from(new Set(list.map((j) => j.mode).filter(Boolean)));
  const vehicles = Array.from(new Set(list.filter((j) => j.mode === 'car' && j.vehicle_name).map((j) => j.vehicle_name)));
  if (journeyFilterMode !== 'all' && !modes.includes(journeyFilterMode)) journeyFilterMode = 'all';
  if (journeyFilterVehicle !== 'all' && !vehicles.includes(journeyFilterVehicle)) journeyFilterVehicle = 'all';

  if (filterBar) {
    const showFilters = modes.length >= 2 || vehicles.length >= 2;
    filterBar.classList.toggle('hidden', !showFilters);
    if (showFilters) {
      filterBar.innerHTML = '';
      const addChip = (label, active, onClick) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `btn-mini${active ? ' active-pill' : ''}`;
        b.textContent = label;
        b.addEventListener('click', onClick);
        filterBar.appendChild(b);
      };
      addChip('All', journeyFilterMode === 'all' && journeyFilterVehicle === 'all', () => {
        journeyFilterMode = 'all'; journeyFilterVehicle = 'all'; journeysPageLimit = 30; renderSavedList();
      });
      if (modes.length >= 2) {
        for (const m of modes) {
          addChip(m[0].toUpperCase() + m.slice(1), journeyFilterMode === m && journeyFilterVehicle === 'all', () => {
            journeyFilterMode = m; journeyFilterVehicle = 'all'; journeysPageLimit = 30; renderSavedList();
          });
        }
      }
      if (vehicles.length >= 2) {
        for (const v of vehicles) {
          addChip(v, journeyFilterVehicle === v, () => {
            journeyFilterMode = 'car'; journeyFilterVehicle = v; journeysPageLimit = 30; renderSavedList();
          });
        }
      }
    }
  }

  const filtered = list.filter((j) => {
    if (journeyFilterMode !== 'all' && j.mode !== journeyFilterMode) return false;
    if (journeyFilterVehicle !== 'all' && j.vehicle_name !== journeyFilterVehicle) return false;
    return true;
  });
  const visible = filtered.slice(0, journeysPageLimit);
  if (loadMoreBtn) {
    const remaining = filtered.length - visible.length;
    loadMoreBtn.classList.toggle('hidden', remaining <= 0);
    if (remaining > 0) {
      loadMoreBtn.textContent = `Show more (${remaining} remaining)`;
      loadMoreBtn.onclick = () => { journeysPageLimit += 30; renderSavedList(); };
    }
  }

  box.innerHTML = '';
  if (visible.length === 0) {
    box.innerHTML = '<p class="sub">No journeys match this filter.</p>';
    return;
  }
  for (const j of visible) {
    const dt = formatDateTime(j.started_at_iso);
    const dur = formatDuration(j.duration_s);
    const noteText = (j.notes || '').trim();
    const calmPct = Math.round(j.summary?.calm_pct ?? 0);
    const p50Score = j.summary?.p50_score ?? 0;
    const isoScore = j.summary?.isolation_version === 2 ? j.summary.ride_iso_score :
      (j.archived_fingerprint?.metric_version === 2 ? j.archived_ride_iso?.score : null);
    const vInfo = j.archived_verdict?.badge
      ? { tone: j.archived_verdict.tone || 'calm', badge: j.archived_verdict.badge }
      : classifyJourneyVerdict(calmPct, j.summary?.peak_buildup ?? 0);
    const verdictPillCls = vInfo.tone === 'rough' ? 'pill-rough' : (vInfo.tone === 'watch' ? 'pill-watch' : 'pill-ok');
    const calmToneCls = `text-${calmTone(calmPct)}`;
    const p50ToneCls = `text-${p50Tone(p50Score)}`;
    const isoToneCls = isoScore == null ? 'muted' : `text-${isoTone(isoScore)}`;
    const inner = `
      <div class="saved-item-content">
        <div class="journey-top-row">
          <span class="journey-ts mono">${dt}</span>
          <div class="journey-chips-row">
            ${j.is_sample ? '<span class="journey-mode-tag">SAMPLE</span>' : ''}
            ${j.raw_imu_archived ? '<span class="journey-mode-tag">ARCHIVED</span>' : ''}
            ${j.mode === 'car' && j.vehicle_name
              ? `<span class="journey-veh-tag">${escapeHtml(j.vehicle_name)}</span>`
              : `<span class="journey-mode-tag">${escapeHtml(j.mode === 'car' ? 'CAR' : transitLabel(j))}</span>`}
            <span class="motion-only pill ${verdictPillCls}">${escapeHtml(vInfo.badge)}</span>
            ${j.passenger_rating ? `<span class="motion-only journey-mode-tag">Reported · ${escapeHtml(j.passenger_rating)}</span>` : ''}
          </div>
        </div>
        ${noteText ? `<div class="journey-note-line">${escapeHtml(noteText)}</div>` : ''}
        <div class="journey-stats-row">
          <div class="journey-stat"><span class="journey-stat-lbl">Duration</span><strong class="mono">${dur}</strong></div>
          <div class="journey-stat"><span class="journey-stat-lbl">Calm</span><strong class="mono ${calmToneCls}">${calmPct}%</strong></div>
          <div class="journey-stat"><span class="journey-stat-lbl">P50 Q</span><strong class="mono ${p50ToneCls}">${p50Score}</strong></div>
          <div class="journey-stat"><span class="journey-stat-lbl">Refinement</span><strong class="mono ${isoToneCls}">${isoScore != null ? isoScore : '--'}</strong></div>
        </div>
      </div>`;

    if (selectMode) {
      const lbl = document.createElement('label');
      lbl.className = 'saved-item saved-item-select';
      const checked = selectedIds.has(j.journey_id) ? 'checked' : '';
      lbl.innerHTML = `<input type="checkbox" ${checked} /><div class="saved-item-body">${inner}</div>`;
      const chk = lbl.querySelector('input');
      chk.addEventListener('change', () => {
        if (chk.checked) selectedIds.add(j.journey_id);
        else selectedIds.delete(j.journey_id);
        resetMultiDelArm();
      });
      box.appendChild(lbl);
    } else {
      const wrap = document.createElement('div');
      wrap.className = 'swipe-row';

      const bg = document.createElement('div');
      bg.className = 'swipe-bg';
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'swipe-del-btn';
      delBtn.setAttribute('aria-label', 'Delete journey');
      const trashSvg = '<svg viewBox="0 0 24 24"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6"/></svg>';
      delBtn.innerHTML = trashSvg;
      let rowDelArmed = false;
      let rowDelTimer = null;
      delBtn.addEventListener('click', async (ev) => {
        ev.stopPropagation();
        if (!rowDelArmed) {
          rowDelArmed = true;
          delBtn.classList.add('armed');
          delBtn.setAttribute('aria-label', 'Confirm delete');
          clearTimeout(rowDelTimer);
          rowDelTimer = setTimeout(() => {
            rowDelArmed = false;
            delBtn.classList.remove('armed');
            delBtn.setAttribute('aria-label', 'Delete journey');
          }, 3000);
          return;
        }
        await deleteJourney(j.journey_id);
        await renderSavedList();
        await refreshStorageInfo();
      });
      bg.appendChild(delBtn);

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'saved-item swipe-fg';
      btn.innerHTML = inner;

      let startX = 0;
      let deltaX = 0;
      let swiped = false;
      let pointerId = null;
      btn.addEventListener('pointerdown', (ev) => {
        pointerId = ev.pointerId;
        startX = ev.clientX;
        deltaX = 0;
        swiped = false;
        btn.classList.add('dragging');
        if (btn.setPointerCapture) {
          try { btn.setPointerCapture(pointerId); } catch { /* ignore */ }
        }
      });
      btn.addEventListener('pointermove', (ev) => {
        if (pointerId === null || ev.pointerId !== pointerId) return;
        const dx = ev.clientX - startX;
        if (Math.abs(dx) > 6) swiped = true;
        const base = wrap.classList.contains('open') ? -72 : 0;
        deltaX = Math.max(-92, Math.min(0, base + dx));
        btn.style.transform = `translateX(${deltaX}px)`;
      });
      const finishDrag = (ev) => {
        if (pointerId === null || (ev && ev.pointerId !== pointerId)) return;
        if (btn.releasePointerCapture) {
          try { btn.releasePointerCapture(pointerId); } catch { /* ignore */ }
        }
        pointerId = null;
        btn.classList.remove('dragging');
        btn.style.transform = '';
        if (!swiped) return;
        const openNow = deltaX < -32;
        if (openNow) {
          box.querySelectorAll('.swipe-row.open').forEach((r) => {
            if (r !== wrap) r.classList.remove('open');
          });
        }
        wrap.classList.toggle('open', openNow);
      };
      btn.addEventListener('pointerup', finishDrag);
      btn.addEventListener('pointercancel', finishDrag);

      btn.addEventListener('click', () => {
        if (swiped) return;
        if (wrap.classList.contains('open')) {
          wrap.classList.remove('open');
          return;
        }
        openReview(j.journey_id);
      });

      wrap.appendChild(bg);
      wrap.appendChild(btn);
      box.appendChild(wrap);
    }
  }
}

// O(1) running stream stats accumulator (avoids retaining ~1.3M timestamps over 2h drives)
function createStreamStatsAcc() {
  return { count: 0, firstT: 0, lastT: 0, maxGap: 0, g1: 0, g5: 0 };
}

function pushStreamTs(acc, t) {
  if (acc.count === 0) {
    acc.firstT = t;
    acc.lastT = t;
    acc.count = 1;
    return;
  }
  const dt = t - acc.lastT;
  if (dt > acc.maxGap) acc.maxGap = dt;
  if (dt > 1.0) acc.g1++;
  if (dt > 5.0) acc.g5++;
  acc.lastT = t;
  acc.count++;
}

function finalizeStreamStats(acc) {
  if (!acc || acc.count < 2) {
    return { rows: acc ? acc.count : 0, hz: 0, max_gap_s: 0, gaps_over_1s: 0, gaps_over_5s: 0 };
  }
  const span = Math.max(acc.lastT - acc.firstT, 0.001);
  return {
    rows: acc.count,
    hz: Number(((acc.count - 1) / span).toFixed(1)),
    max_gap_s: Number(acc.maxGap.toFixed(3)),
    gaps_over_1s: acc.g1,
    gaps_over_5s: acc.g5
  };
}

// Compute simple honest stream stats (used by ZIP import on array of timestamps)
function computeStreamStats(timestamps) {
  const acc = createStreamStatsAcc();
  for (let i = 0; i < timestamps.length; i++) pushStreamTs(acc, timestamps[i]);
  return finalizeStreamStats(acc);
}

// Active recording session lifecycle
function showHudError(msg) {
  const el = $('hudError');
  if (!msg) { el.classList.add('hidden'); return; }
  el.textContent = msg;
  el.classList.remove('hidden');
}

function applyHudDial(mode) {
  hudDialPref = mode === 'bubble' ? 'bubble' : 'logo';
  $('hudDialLogo')?.classList.toggle('hidden', hudDialPref !== 'logo');
  $('hudDialBubble')?.classList.toggle('hidden', hudDialPref !== 'bubble');
  if ($('setHudDial')) $('setHudDial').value = hudDialPref;
}

function scoreColor(val) {
  if (val < 30) return 'var(--calm)';
  if (val < 60) return 'var(--watch)';
  return 'var(--rough)';
}

function updateGaugeUi(snap) {
  const q = snap.nausea_proxy;
  const col = snap.band === 'calm' ? 'var(--calm)' : (snap.band === 'watch' ? 'var(--watch)' : 'var(--rough)');
  $('gaugeVal').textContent = Math.round(q);
  const bEl = $('gaugeBand');
  bEl.textContent = snap.band.toUpperCase();
  bEl.style.color = col;

  // Splash-Road living dial: needle angle (-95 deg Calm left -> 0 deg Watch top -> +95 deg Rough right)
  const angle = -95 + (Math.max(0, Math.min(100, q)) / 100) * 190;
  $('hudNeedle')?.setAttribute('transform', `rotate(${angle.toFixed(1)} 60 60)`);
  $('hudSegCalm')?.setAttribute('opacity', q < 30 ? '1' : '0.35');
  $('hudSegWatch')?.setAttribute('opacity', (q >= 30 && q < 60) ? '1' : '0.35');
  $('hudSegRough')?.setAttribute('opacity', q >= 60 ? '1' : '0.35');
  const splash = $('hudSplash');
  if (splash) {
    splash.setAttribute('opacity', q >= 60 ? '1' : (q >= 45 ? '0.35' : '0.08'));
    splash.style.transform = q >= 60 ? 'scale(1.06)' : 'scale(0.86)';
  }

  // Update sparkline & bubble colors to match live comfort band
  $('sparkLine')?.setAttribute('stroke', col);
  const areaEl = $('sparkArea');
  if (areaEl) areaEl.style.fill = col;
  $('hudBubbleDot')?.setAttribute('fill', col);
  $('hudBubbleHalo')?.setAttribute('fill', col);

  const jScore = Math.round(Math.min(100, Math.max(0, snap.fast_score)));
  const jCol = scoreColor(jScore);
  $('valJerk').textContent = String(jScore);
  const jBar = $('barJerk');
  jBar.style.transform = `scaleX(${(jScore / 100).toFixed(3)})`;
  jBar.style.background = jCol;
  jBar.style.borderBottomColor = jCol;

  const sScore = Math.round(Math.min(100, Math.max(0, snap.slow_score)));
  const sCol = scoreColor(sScore);
  $('valSway').textContent = String(sScore);
  const sBar = $('barSway');
  sBar.style.transform = `scaleX(${(sScore / 100).toFixed(3)})`;
  sBar.style.background = sCol;
  sBar.style.borderBottomColor = sCol;

  const bScore = Math.round(Math.min(100, Math.max(0, snap.puke_load_pct)));
  $('valBuild').textContent = `${bScore}%`;
  const bBar = $('barBuild');
  bBar.style.transform = `scaleX(${(bScore / 100).toFixed(3)})`;
  const bCol = bScore >= 60 ? 'var(--rough)' : 'var(--watch)';
  bBar.style.background = bCol;
  bBar.style.borderBottomColor = bCol;
}

function updateSparkline(sparkArr) {
  const n = Math.max(1, sparkArr.length - 1);
  const pts = sparkArr.map((v, i) => `${((i / n) * 240).toFixed(1)},${(50 - (Math.min(100, Math.max(0, v)) / 100) * 44).toFixed(1)}`).join(' ');
  $('sparkLine')?.setAttribute('points', pts);
  $('sparkArea')?.setAttribute('points', `0,54 ${pts} 240,54`);
}

function fmtVec3(v) {
  if (!v) return '--';
  return `${v.x.toFixed(2)}, ${v.y.toFixed(2)}, ${v.z.toFixed(2)}`;
}

function startRawDiagLoop(s) {
  let roadOffset = 0;
  let lastFrameMs = performance.now();
  let lastDiagUiMs = 0;
  let bx = 0;
  let by = 0;
  const roadEl = $('hudRoadDash');
  const bubbleDot = $('hudBubbleDot');
  const bubbleHalo = $('hudBubbleHalo');
  const rawDiagLine = $('rawDiagLine');
  const hudRawSamples = $('hudRawSamples');
  const diagAccel = $('diagAccel');
  const diagGrav = $('diagGrav');
  const diagGyro = $('diagGyro');
  const ptsBuf = new Array(120);

  const draw = (now) => {
    if (!activeSession || activeSession !== s) return;
    const dt = Math.min(0.1, Math.max(0, (now - lastFrameMs) / 1000));
    lastFrameMs = now;

    // Skip all HUD/SVG/DOM repaints while OLED-dimmed, paused, or backgrounded
    if (!hudDimmed && !s.paused && !document.hidden) {
      // Speed-proportional road dashes on Splash-Road dial (stops cleanly at 0 km/h)
      if (roadEl && hudDialPref === 'logo') {
        const spdMs = (s.latestSpeedMs !== null && Number.isFinite(s.latestSpeedMs) && s.latestSpeedMs > 0.3) ? s.latestSpeedMs : 0;
        if (spdMs > 0) {
          roadOffset = (roadOffset + spdMs * dt * 2.4) % 22;
          roadEl.setAttribute('stroke-dashoffset', (-roadOffset).toFixed(1));
        }
      }

      // Live 2D G-Bubble Spirit Level (gravity-projected horizontal X/Y, liquid-damped)
      if (hudDialPref === 'bubble' && s.hasAccel) {
        const a = s.latestAccel;
        let hx = a.x;
        let hy = a.y;
        if (s.hasGrav) {
          const g = s.latestGrav;
          const gn = Math.sqrt(g.x * g.x + g.y * g.y + g.z * g.z);
          if (gn > 1e-6) {
            const gux = g.x / gn, guy = g.y / gn, guz = g.z / gn;
            const av = a.x * gux + a.y * guy + a.z * guz;
            hx = a.x - av * gux;
            hy = a.y - av * guy;
          }
        }
        const tx = Math.max(-36, Math.min(36, (hx / 3.0) * 36));
        const ty = Math.max(-36, Math.min(36, (-hy / 3.0) * 36));
        bx += (tx - bx) * 0.25;
        by += (ty - by) * 0.25;
        const cx = (50 + bx).toFixed(1);
        const cy = (50 + by).toFixed(1);
        bubbleDot?.setAttribute('cx', cx);
        bubbleDot?.setAttribute('cy', cy);
        bubbleHalo?.setAttribute('cx', cx);
        bubbleHalo?.setAttribute('cy', cy);
      }

      // Throttle raw XYZ text & 120-pt SVG polyline to ~15 Hz (66ms) to save mobile CPU/battery
      if (now - lastDiagUiMs >= 66) {
        lastDiagUiMs = now;
        const count = s.rawDiagCount;
        if (count > 1) {
          const ring = s.rawDiag;
          const cap = ring.length;
          const start = count < cap ? 0 : s.rawDiagHead;
          let peak = 1.5;
          for (let i = 0; i < count; i++) {
            const v = ring[(start + i) % cap];
            if (v > peak) peak = v;
          }
          const scale = Math.min(peak, 8.0);
          const denom = count - 1;
          ptsBuf.length = count;
          for (let i = 0; i < count; i++) {
            const v = ring[(start + i) % cap];
            const x = ((i / denom) * 240).toFixed(1);
            const y = (50 - Math.min(1, v / scale) * 44).toFixed(1);
            ptsBuf[i] = `${x},${y}`;
          }
          rawDiagLine?.setAttribute('points', ptsBuf.join(' '));
          if (hudRawSamples) hudRawSamples.textContent = `${s.streamStats.accel.count} smp`;
        }
        if (diagAccel) diagAccel.textContent = s.sensorsEnabled.imu ? (s.hasAccel ? fmtVec3(s.latestAccel) : '--') : 'OFF';
        if (diagGrav) diagGrav.textContent = s.sensorsEnabled.imu ? (s.hasGrav ? fmtVec3(s.latestGrav) : '--') : 'OFF';
        if (diagGyro) diagGyro.textContent = s.sensorsEnabled.imu ? (s.hasGyro ? fmtVec3(s.latestGyro) : '--') : 'OFF';
      }
    }
    s.diagRafId = requestAnimationFrame(draw);
  };
  s.diagRafId = requestAnimationFrame(draw);
}

function pushRawDiag(s, val) {
  const ring = s.rawDiag;
  ring[s.rawDiagHead] = val;
  s.rawDiagHead = (s.rawDiagHead + 1) % ring.length;
  if (s.rawDiagCount < ring.length) s.rawDiagCount++;
}

async function flushBuffers(s) {
  // Serialize concurrent flushes (e.g. flushTimer vs pauseRecording/finishRecording)
  if (s.flushPromise) {
    await s.flushPromise.catch(() => {});
  }
  const batch = [];
  for (const stream of ['accel', 'gravity', 'gyro', 'loc', 'mic']) {
    const buf = s.buffers[stream];
    if (buf.length > 0) {
      const idx = s.chunkIdx[stream]++;
      const copy = buf.splice(0, buf.length);
      batch.push({ journeyId: s.journeyId, stream, chunkIdx: idx, rows: copy });
    }
  }
  if (batch.length === 0) return;
  const p = saveRawChunksBatch(batch).catch((err) => {
    // Restore unsaved rows at the front of each buffer so transient IDB errors don't silently drop data
    for (const item of batch) {
      s.buffers[item.stream].unshift(...item.rows);
      s.chunkIdx[item.stream] = Math.min(s.chunkIdx[item.stream], item.chunkIdx);
    }
    throw err;
  });
  s.flushPromise = p;
  try {
    await p;
  } finally {
    if (s.flushPromise === p) s.flushPromise = null;
  }
}

function stopSensors(s) {
  for (const sensor of s.sensors) {
    try { sensor.stop(); } catch { /* ignore */ }
  }
  s.sensors = [];
  if (s.deviceMotionHandler) {
    window.removeEventListener('devicemotion', s.deviceMotionHandler);
    s.deviceMotionHandler = null;
  }
  if (s.gpsWatchId !== null) {
    navigator.geolocation.clearWatch(s.gpsWatchId);
    s.gpsWatchId = null;
  }
  if (s.micTimer) {
    clearInterval(s.micTimer);
    s.micTimer = null;
  }
  if (s.micStream) {
    s.micStream.getTracks().forEach((tr) => tr.stop());
    s.micStream = null;
  }
  if (s.audioCtx) {
    s.audioCtx.close().catch(() => {});
    s.audioCtx = null;
  }
  if (s.simTimer) {
    clearInterval(s.simTimer);
    s.simTimer = null;
  }
  if (s.diagRafId) {
    cancelAnimationFrame(s.diagRafId);
    s.diagRafId = null;
  }
}

function startSimStream(s) {
  s.source = 'simulator';
  let simT = 0;
  let simLat = 1.29430;
  let simLon = 103.85860;
  let lastGpsSec = -1;
  s.simTimer = setInterval(() => {
    if (s.paused) return;
    const t = (performance.now() - s.t0Perf) / 1000;
    const timeNs = Math.round((s.t0EpochMs + t * 1000) * 1e6);
    simT += 0.02;
    const bump = (Math.sin(simT * 0.3) > 0.94) ? (Math.random() * 2.2) : 0;
    const ax = Math.sin(simT * 1.2) * 0.25 + (Math.random() - 0.5) * 0.15 + bump;
    const ay = Math.cos(simT * 0.9) * 0.18 + (Math.random() - 0.5) * 0.12;
    const az = (Math.random() - 0.5) * 0.2;
    s.latestAccel.x = ax; s.latestAccel.y = ay; s.latestAccel.z = az; s.hasAccel = true;
    s.latestGrav.x = 0; s.latestGrav.y = 0; s.latestGrav.z = 9.81; s.hasGrav = true;
    s.meter.pushSample(t, ax, ay, az, 0, 0, 9.81);
    pushRawDiag(s, Math.sqrt(ax * ax + ay * ay));
    s.buffers.accel.push({ time_ns: timeNs, t, x: round4(ax), y: round4(ay), z: round4(az) });
    s.buffers.gravity.push({ time_ns: timeNs, t, x: 0, y: 0, z: 9.81 });
    pushStreamTs(s.streamStats.accel, t);
    pushStreamTs(s.streamStats.gravity, t);
    s.recentAccelTs.push(t);
    if (s.sensorsEnabled.gps && Math.floor(t) !== lastGpsSec) {
      lastGpsSec = Math.floor(t);
      const spd = 11.5 + Math.sin(simT * 0.25) * 2.5;
      simLat += (spd * 0.72) / 111320;
      simLon += (spd * 0.69) / 111320;
      s.latestSpeedMs = spd;
      s.latestGps = { lat: simLat, lon: simLon, accuracy: 5, speed: spd };
      s.liveLoc.push({ lat: simLat, lon: simLon, q: s.latestQ ?? 0, accuracy: 5 });
      if (s.liveLoc.length > 1500) s.liveLoc.shift();
      s.buffers.loc.push({ time_ns: timeNs, t, lat: Math.round(simLat * 1e6) * 1e-6, lon: Math.round(simLon * 1e6) * 1e-6, altitude: null, accuracy: 5, speed: round2(spd), bearing: 44 });
      pushStreamTs(s.streamStats.loc, t);
      $('hudSpeed').textContent = `${(spd * 3.6).toFixed(1)} km/h`;
      renderLiveHudMap(s);
    }
    if (s.sensorsEnabled.mic && Math.floor(simT * 50) % 5 === 0) {
      const db = -43 + Math.random() * 6;
      s.latestDbfs = db;
      s.buffers.mic.push({ time_ns: timeNs, t, dbfs: round2(db) });
      pushStreamTs(s.streamStats.mic, t);
    }
  }, 20);
}

let iosMotionPermissionGranted = false;
async function requestIosMotionPermissionIfNeeded() {
  if (iosMotionPermissionGranted) return { ok: true };
  if (typeof DeviceMotionEvent === 'undefined' || typeof DeviceMotionEvent.requestPermission !== 'function') {
    return { ok: true };
  }
  try {
    const res = await DeviceMotionEvent.requestPermission();
    if (res === 'granted') {
      iosMotionPermissionGranted = true;
      return { ok: true };
    }
    return { ok: false, reason: 'Motion permission denied. Allow Motion & Orientation Access in Safari.' };
  } catch (err) {
    return { ok: false, reason: `Motion permission request failed (${err?.name || 'iOS'}).` };
  }
}

async function startImu(s) {
  if (!s.sensorsEnabled.imu) {
    s.source = 'none';
    return;
  }
  const onAccelReading = (ax, ay, az) => {
    if (s.paused) return;
    const t = (performance.now() - s.t0Perf) / 1000;
    const timeNs = Math.round((s.t0EpochMs + t * 1000) * 1e6);
    s.latestAccel.x = ax; s.latestAccel.y = ay; s.latestAccel.z = az; s.hasAccel = true;
    const g = s.hasGrav ? s.latestGrav : null;
    s.meter.pushSample(t, ax, ay, az, g ? g.x : null, g ? g.y : null, g ? g.z : null);
    pushRawDiag(s, Math.sqrt(ax * ax + ay * ay + az * az));
    s.buffers.accel.push({ time_ns: timeNs, t, x: round4(ax), y: round4(ay), z: round4(az) });
    pushStreamTs(s.streamStats.accel, t);
    s.recentAccelTs.push(t);
  };

  const attachDeviceMotionFallback = async () => {
    if (s.deviceMotionHandler || !('DeviceMotionEvent' in window)) return false;
    if (!iosMotionPermissionGranted && typeof DeviceMotionEvent.requestPermission === 'function') {
      const perm = await requestIosMotionPermissionIfNeeded();
      if (!perm.ok) {
        showHudError(perm.reason);
        return false;
      }
    }
    const DEG2RAD = Math.PI / 180;
    const handler = (ev) => {
      if (s.paused) return;
      const t = (performance.now() - s.t0Perf) / 1000;
      const timeNs = Math.round((s.t0EpochMs + t * 1000) * 1e6);
      const acc = ev.acceleration;
      const accG = ev.accelerationIncludingGravity;
      if (acc && acc.x !== null) {
        if (accG && accG.x !== null) {
          const gx = accG.x - acc.x;
          const gy = accG.y - acc.y;
          const gz = accG.z - acc.z;
          s.latestGrav.x = gx; s.latestGrav.y = gy; s.latestGrav.z = gz; s.hasGrav = true;
          s.buffers.gravity.push({ time_ns: timeNs, t, x: round4(gx), y: round4(gy), z: round4(gz) });
          pushStreamTs(s.streamStats.gravity, t);
        }
        onAccelReading(acc.x, acc.y || 0, acc.z || 0);
      } else if (accG && accG.x !== null) {
        onAccelReading(accG.x, accG.y || 0, accG.z || 0);
      }
      if (ev.rotationRate && ev.rotationRate.alpha !== null) {
        const rx = (ev.rotationRate.alpha || 0) * DEG2RAD;
        const ry = (ev.rotationRate.beta || 0) * DEG2RAD;
        const rz = (ev.rotationRate.gamma || 0) * DEG2RAD;
        s.latestGyro.x = rx; s.latestGyro.y = ry; s.latestGyro.z = rz; s.hasGyro = true;
        s.buffers.gyro.push({ time_ns: timeNs, t, x: round4(rx), y: round4(ry), z: round4(rz) });
        pushStreamTs(s.streamStats.gyro, t);
      }
    };
    window.addEventListener('devicemotion', handler);
    s.deviceMotionHandler = handler;
    s.source = 'DeviceMotion';
    return true;
  };

  if ('LinearAccelerationSensor' in window) {
    try {
      const la = new LinearAccelerationSensor({ frequency: 60 });
      la.addEventListener('reading', () => onAccelReading(la.x || 0, la.y || 0, la.z || 0));
      la.addEventListener('error', (e) => {
        const errName = e.error?.name || 'blocked';
        if ((errName === 'NotReadableError' || errName === 'NotAllowedError') && !s.deviceMotionHandler) {
          attachDeviceMotionFallback().then((ok) => {
            if (!ok) showHudError(`IMU error: ${errName}`);
          });
        } else {
          showHudError(`IMU error: ${errName}`);
        }
      });
      la.start();
      s.sensors.push(la);
      s.source = 'GenericSensor';

      if ('GravitySensor' in window) {
        const gs = new GravitySensor({ frequency: 30 });
        gs.addEventListener('reading', () => {
          if (s.paused) return;
          const t = (performance.now() - s.t0Perf) / 1000;
          const timeNs = Math.round((s.t0EpochMs + t * 1000) * 1e6);
          const gx = gs.x || 0, gy = gs.y || 0, gz = gs.z || 0;
          s.latestGrav.x = gx; s.latestGrav.y = gy; s.latestGrav.z = gz; s.hasGrav = true;
          s.buffers.gravity.push({ time_ns: timeNs, t, x: round4(gx), y: round4(gy), z: round4(gz) });
          pushStreamTs(s.streamStats.gravity, t);
        });
        gs.addEventListener('error', () => { /* gravity optional; linear accel still logs */ });
        gs.start();
        s.sensors.push(gs);
      }

      if ('Gyroscope' in window) {
        const gy = new Gyroscope({ frequency: 30 });
        gy.addEventListener('reading', () => {
          if (s.paused) return;
          const t = (performance.now() - s.t0Perf) / 1000;
          const timeNs = Math.round((s.t0EpochMs + t * 1000) * 1e6);
          const rx = gy.x || 0, ry = gy.y || 0, rz = gy.z || 0;
          s.latestGyro.x = rx; s.latestGyro.y = ry; s.latestGyro.z = rz; s.hasGyro = true;
          s.buffers.gyro.push({ time_ns: timeNs, t, x: round4(rx), y: round4(ry), z: round4(rz) });
          pushStreamTs(s.streamStats.gyro, t);
        });
        gy.addEventListener('error', () => { /* gyro optional */ });
        gy.start();
        s.sensors.push(gy);
      }
      return;
    } catch {
      // fall through to DeviceMotionEvent
    }
  }

  if (await attachDeviceMotionFallback()) return;

  showHudError('No motion sensors available on this browser. Try the desk simulator.');
  s.source = 'unavailable';
}

function startGps(s) {
  if (!s.sensorsEnabled.gps || !('geolocation' in navigator)) {
    $('hudGps').textContent = 'GPS OFF';
    $('hudGps').className = 'badge badge-muted';
    return;
  }
  $('hudGps').textContent = 'GPS…';
  $('hudGps').className = 'badge badge-warn';
  s.gpsWatchId = navigator.geolocation.watchPosition(
    (pos) => {
      if (s.paused) return;
      const t = (performance.now() - s.t0Perf) / 1000;
      const timeNs = Math.round((s.t0EpochMs + t * 1000) * 1e6);
      const c = pos.coords;
      const isCoarse = Number.isFinite(c.accuracy) && c.accuracy > MAX_GPS_PLOT_ACCURACY_M;
      s.latestSpeedMs = isCoarse ? null : c.speed;
      if (!isCoarse) {
        s.latestGps = { lat: c.latitude, lon: c.longitude, accuracy: c.accuracy, speed: c.speed };
        s.liveLoc.push({ lat: c.latitude, lon: c.longitude, q: s.latestQ ?? 0, accuracy: c.accuracy });
        if (s.liveLoc.length > 1500) s.liveLoc.shift();
      }
      s.buffers.loc.push({
        time_ns: timeNs, t,
        lat: c.latitude, lon: c.longitude,
        altitude: c.altitude, accuracy: c.accuracy,
        speed: c.speed, bearing: c.heading
      });
      pushStreamTs(s.streamStats.loc, t);
      $('hudGps').textContent = isCoarse ? `±${Math.round(c.accuracy)}m coarse` : `±${Math.round(c.accuracy || 0)}m`;
      $('hudGps').className = isCoarse ? 'badge badge-warn' : 'badge badge-ok';
      if (!isCoarse && c.speed !== null && Number.isFinite(c.speed)) {
        $('hudSpeed').textContent = `${(c.speed * 3.6).toFixed(1)} km/h`;
      }
      renderLiveHudMap(s);
    },
    (err) => {
      $('hudGps').textContent = 'GPS GAP';
      $('hudGps').className = 'badge badge-warn';
      if (err.code === 1) showHudError('GPS denied. Motion can still record, but route and speed-based scores need GPS.');
    },
    { enableHighAccuracy: true, maximumAge: 0, timeout: 10000 }
  );
}

async function startMic(s) {
  if (!s.sensorsEnabled.mic || !navigator.mediaDevices?.getUserMedia) {
    $('hudMic').textContent = 'MIC OFF';
    $('hudMic').className = 'badge badge-muted';
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false
      }
    });
    s.micStream = stream;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    const ctx = new AudioCtx();
    if (ctx.state === 'suspended') {
      try { await ctx.resume(); } catch { /* ignore */ }
    }
    s.audioCtx = ctx;
    const src = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    src.connect(analyser);
    const pcm = new Float32Array(analyser.fftSize);

    s.micTimer = setInterval(() => {
      if (s.paused) return;
      const t = (performance.now() - s.t0Perf) / 1000;
      const timeNs = Math.round((s.t0EpochMs + t * 1000) * 1e6);
      analyser.getFloatTimeDomainData(pcm);
      let sumSq = 0;
      for (let i = 0; i < pcm.length; i++) sumSq += pcm[i] * pcm[i];
      const rms = Math.sqrt(sumSq / pcm.length);
      const dbfs = rms > 1e-6 ? Math.max(-96, 20 * Math.log10(rms)) : null; // never fabricate silence
      s.latestDbfs = dbfs;
      s.buffers.mic.push({ time_ns: timeNs, t, dbfs: dbfs === null ? null : round2(dbfs) });
      pushStreamTs(s.streamStats.mic, t);
    }, 100);
    $('hudMic').className = 'badge badge-ok';
  } catch {
    $('hudMic').textContent = 'MIC GAP';
    $('hudMic').className = 'badge badge-warn';
    showHudError('Microphone permission denied or unavailable.');
  }
}

async function beginRecording({ simulator = false } = {}) {
  if (calState.running) {
    $('setupWarning').textContent = 'Wait for calibration to finish before recording.';
    $('setupWarning').classList.remove('hidden');
    return;
  }
  updateHomeCalibBadge();
  const recordingConfig = { ...meterConfig };
  if (!simulator && savedCalibration) recordingConfig.noise_deadband_ms2 = savedCalibration.suggested_deadband;
  if (selectedMode === 'car' && !$('quickPressureRow').classList.contains('hidden') &&
      (!$('quickPressure').reportValidity() || ($('quickPressure').value && Number($('quickPressure').value) <= 0))) {
    $('setupWarning').textContent = 'Enter a positive tyre pressure or leave it blank.';
    $('setupWarning').classList.remove('hidden');
    return;
  }
  showHudError('');
  wakeWanted = $('chkWake').checked;
  const sensorsEnabled = {
    imu: $('chkImu').checked,
    gps: simulator ? false : $('chkGps').checked,
    mic: $('chkMic').checked
  };
  // iOS Safari requires DeviceMotionEvent.requestPermission() synchronously inside the user tap
  // BEFORE any other await (requestPersistence / acquireWakeLock) breaks the gesture stack.
  let iosPermErr = null;
  if (!simulator && sensorsEnabled.imu && !('LinearAccelerationSensor' in window)) {
    const perm = await requestIosMotionPermissionIfNeeded();
    if (!perm.ok) iosPermErr = perm.reason;
  }
  if (iosPermErr) {
    $('setupWarning').textContent = iosPermErr + ' Disable motion to record other selected sensors.';
    $('setupWarning').classList.remove('hidden');
    return;
  }
  if (sensorsEnabled.gps && navigator.permissions?.query) {
    const permission = await navigator.permissions.query({name:'geolocation'}).catch(() => null);
    if (permission?.state === 'denied') {
      $('setupWarning').textContent = 'GPS is blocked. Turn GPS off below to record motion without a route or speed-based scores.';
      $('setupWarning').classList.remove('hidden');
      $('setupWarning').scrollIntoView({block:'center'});
      return;
    }
  }
  $('setupWarning').classList.add('hidden');
  if (!experience.onboardingComplete && !simulator) await setExperience({onboardingComplete:true});
  await requestPersistence();

  const now = new Date();
  const journeyId = `pwa_${now.toISOString().replace(/[:.]/g, '-')}`;
  const s = {
    journeyId,
    mode: selectedMode,
    transit: selectedMode === 'car' ? null : readTransit(),
    car: selectedMode === 'car' && !skipCar && garageState?.vehicle_name ? {
      ...getActiveCar(), tyre_pressure_kpa: Number($('quickPressure').value) || null
    } : null,
    mountConfirmed: selectedMode === 'car' && !$('chkMount').disabled && $('chkMount').checked,
    sensorsEnabled,
    startedAtIso: now.toISOString(),
    t0EpochMs: now.getTime(),
    t0Perf: performance.now(),
    meter: new LiveMeter(recordingConfig, 60.0),
    placement: $('selPlacement').value,
    paused: false,
    gaps: 0,
    marks: [],
    timeline: [],
    spark: [],
    rawDiag: new Float32Array(120),
    rawDiagHead: 0,
    rawDiagCount: 0,
    diagRafId: null,
    flushPromise: null,
    chunkIdx: { accel: 0, gravity: 0, gyro: 0, loc: 0, mic: 0 },
    buffers: { accel: [], gravity: [], gyro: [], loc: [], mic: [] },
    streamStats: {
      accel: createStreamStatsAcc(),
      gravity: createStreamStatsAcc(),
      gyro: createStreamStatsAcc(),
      loc: createStreamStatsAcc(),
      mic: createStreamStatsAcc()
    },
    recentAccelTs: [],
    recentAccelHead: 0,
    latestAccel: { x: 0, y: 0, z: 0 },
    latestGrav: { x: 0, y: 0, z: 0 },
    latestGyro: { x: 0, y: 0, z: 0 },
    hasAccel: false,
    hasGrav: false,
    hasGyro: false,
    latestGps: null,
    latestSpeedMs: null,
    latestDbfs: null,
    sensors: [],
    deviceMotionHandler: null,
    gpsWatchId: null,
    micStream: null,
    audioCtx: null,
    micTimer: null,
    simTimer: null,
    uiTimer: null,
    flushTimer: null,
    liveLoc: [],
    latestQ: 0,
    source: simulator ? 'simulator' : 'live'
  };
  if (s.mode !== 'car') prepareTransit(s.mode);
  activeSession = s;
  if (!simulator && selectedMode === 'car') {
    for (const key of Object.keys(temporaryCalibrations)) delete temporaryCalibrations[key];
  }
  skipCar = false;
  updateGarageSummaries();
  $('chkMount').checked = false;
  stopArmed = false;
  cancelArmed = false;
  $('btnStop').textContent = 'Stop & Save Recording';
  $('btnStop').classList.remove('armed');
  $('btnCancel').textContent = 'Cancel';
  $('btnCancel').classList.remove('armed');
  $('btnPause').textContent = 'Pause';
  $('recDot').classList.remove('paused');
  $('gapBanner').classList.add('hidden');
  $('hudMode').textContent = s.mode === 'train' ? 'MRT' : s.mode[0].toUpperCase() + s.mode.slice(1);
  $('hudTimer').textContent = '00:00';
  $('hudDimTimer').textContent = '00:00';
  $('hudSpeed').textContent = '-- km/h';
  $('hudRawSamples').textContent = '0 smp';
  $('rawDiagLine')?.setAttribute('points', '0,50 240,50');
  $('sparkLine')?.setAttribute('points', '0,50 240,50');
  $('sparkArea')?.setAttribute('points', '0,54 240,54');
  $('hudMic').classList.toggle('hidden', !sensorsEnabled.mic);
  applyHudDial(hudDialPref);

  showView('hud');
  renderLiveHudMap(s);
  resetHudDimTimer({ immediate: true });
  await acquireWakeLock();
  startRawDiagLoop(s);

  if (simulator) {
    startSimStream(s);
    $('hudGps').textContent = sensorsEnabled.gps ? 'GPS SIM' : 'GPS OFF';
    $('hudGps').className = sensorsEnabled.gps ? 'badge badge-ok' : 'badge badge-muted';
    if (sensorsEnabled.mic) $('hudMic').className = 'badge badge-ok';
  } else {
    await startImu(s);
    startGps(s);
    await startMic(s);
  }

  s.uiTimer = setInterval(() => {
    const t = (performance.now() - s.t0Perf) / 1000;
    const mmss = formatMmss(t);
    $('hudTimer').textContent = mmss;
    const dimTimerEl = $('hudDimTimer');
    if (dimTimerEl) {
      dimTimerEl.textContent = mmss;
      if (hudDimmed) {
        // Gentle ±4 px OLED burn-in pixel shift once per minute while dimmed
        const minTick = Math.floor(t / 60);
        const ox = ((minTick * 3) % 9) - 4;
        const oy = ((minTick * 5) % 9) - 4;
        dimTimerEl.style.transform = `translate(${ox}px, ${oy}px)`;
      }
    }
    const cutoff = t - 2.0;
    while (s.recentAccelHead < s.recentAccelTs.length && s.recentAccelTs[s.recentAccelHead] < cutoff) {
      s.recentAccelHead++;
    }
    if (s.recentAccelHead > 256) {
      s.recentAccelTs = s.recentAccelTs.slice(s.recentAccelHead);
      s.recentAccelHead = 0;
    }
    const recentCount = s.recentAccelTs.length - s.recentAccelHead;
    const hz = s.paused ? 0 : Math.round(recentCount / 2.0);
    if (!hudDimmed && !document.hidden) {
      const hzEl = $('hudHz');
      hzEl.textContent = `${hz} Hz`;
      hzEl.className = hz >= 35 ? 'badge badge-ok' : 'badge badge-warn';
    }

    if (s.paused) {
      if (s.sensorsEnabled.mic) $('hudMic').textContent = 'MIC GAP';
      return;
    }

    if (hz >= 20) s.meter.reconfigureRate(hz);
    if (s.sensorsEnabled.mic && !hudDimmed && !document.hidden) {
      $('hudMic').textContent = s.latestDbfs === null ? 'MIC GAP' : `${s.latestDbfs.toFixed(0)} dBFS`;
    }

    const snap = s.meter.snapshot(t, 1.0);
    s.latestQ = snap.nausea_proxy;
    snap.speed_kmh = s.latestSpeedMs !== null ? Number((s.latestSpeedMs * 3.6).toFixed(1)) : null;
    snap.dbfs = s.latestDbfs !== null ? Number(s.latestDbfs.toFixed(2)) : null;
    s.timeline.push(snap);
    s.spark.push(snap.nausea_proxy);
    if (s.spark.length > 60) s.spark.shift();
    if (!hudDimmed && !document.hidden) {
      updateGaugeUi(snap);
      updateSparkline(s.spark);
    }
  }, 1000);

  let flushTickCount = 0;
  s.flushTimer = setInterval(() => {
    flushTickCount++;
    flushBuffers(s).then(() => {
      // Every 30s (3rd 10s flush), checkpoint an in_progress journey so OS tab-kills don't lose the ride
      if (flushTickCount % 3 === 0 && activeSession === s) {
        checkpointRecording(s).catch(() => {});
      }
    }).catch(() => {});
  }, CHUNK_INTERVAL_MS);
}

function buildJourneyRecord(s, { inProgress = false } = {}) {
  const durationS = Math.round((performance.now() - s.t0Perf) / 1000);
  const scores = s.timeline.map((p) => p.nausea_proxy);
  const calmCount = s.timeline.filter((p) => p.band === 'calm').length;
  const calmPct = s.timeline.length ? Math.round((calmCount / s.timeline.length) * 100) : 0;
  return {
    journey_id: s.journeyId,
    in_progress: inProgress,
    motion_source: s.source,
    source: s.source === 'simulator' ? 'pwa_simulator' : 'pwa_live',
    mode: s.mode,
    transit: s.transit,
    started_at_iso: s.startedAtIso,
    ended_at_iso: new Date().toISOString(),
    duration_s: durationS,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    mount_confirmed: s.mountConfirmed,
    mount_confirmation_source: 'manual',
    mount_placement: s.mode === 'car' ? s.placement : 'unknown',
    powertrain: s.car?.powertrain || '',
    tyre_size: s.car?.tyre_size || '',
    tyre_pressure_kpa: s.car?.tyre_pressure_kpa ?? null,
    sensors_enabled: s.sensorsEnabled,
    meter_config: { ...s.meter.cfg },
    loadout_epoch_id: s.car?.active_loadout_id || '',
    vehicle_name: s.car?.vehicle_name || (s.mode === 'car' ? 'Test Car' : ''),
    is_test_car: s.mode === 'car' && !s.car,
    car_id: s.car?.car_id || null,
    stream_stats: {
      accel: finalizeStreamStats(s.streamStats.accel),
      gravity: finalizeStreamStats(s.streamStats.gravity),
      gyro: finalizeStreamStats(s.streamStats.gyro),
      loc: finalizeStreamStats(s.streamStats.loc),
      mic: finalizeStreamStats(s.streamStats.mic)
    },
    summary: {
      samples_emitted: s.timeline.length,
      calm_pct: calmPct,
      p50_score: Number((percentile(scores, 50) ?? 0).toFixed(1)),
      p95_score: Number((percentile(scores, 95) ?? 0).toFixed(1)),
      max_score: Number(maxOf(scores, 0).toFixed(1)),
      peak_buildup: Math.round(maxOf(s.timeline.map((p) => p.puke_load_pct || 0), 0)),
      gaps_logged: s.gaps,
      timeline_metric_version: TIMELINE_METRIC_VERSION
    },
    annotations: s.marks,
    passenger_rating: null,
    notes: ''
  };
}

async function checkpointRecording(s) {
  if (!s || s.timeline.length < 3) return;
  await saveJourney(buildJourneyRecord(s, { inProgress: true }), s.timeline);
}

function logAnnotation(s, text) {
  const t = (performance.now() - s.t0Perf) / 1000;
  const timeNs = Math.round((s.t0EpochMs + t * 1000) * 1e6);
  const entry = { time_ns: timeNs, t: Number(t.toFixed(3)), text };
  if (typeof text === 'string' && text.startsWith('feel_') && Array.isArray(s.timeline) && s.timeline.length) {
    const meanWin = (winS) => {
      let sum = 0, cnt = 0;
      const t0 = t - winS;
      for (let i = s.timeline.length - 1; i >= 0; i--) {
        const p = s.timeline[i];
        if (p.t < t0) break;
        if (Number.isFinite(p.nausea_proxy)) { sum += p.nausea_proxy; cnt++; }
      }
      return cnt > 0 ? Number((sum / cnt).toFixed(1)) : null;
    };
    const last = s.timeline[s.timeline.length - 1];
    entry.q_now = Number.isFinite(last?.nausea_proxy) ? Number(last.nausea_proxy.toFixed(1)) : null;
    entry.q_30s = meanWin(30);
    entry.q_120s = meanWin(120);
  }
  s.marks.push(entry);
}

async function pauseRecording(reason = 'paused_manual') {
  const s = activeSession;
  if (!s || s.paused) return;
  s.paused = true;
  clearHudDim();
  if (s.audioCtx && s.audioCtx.state === 'running') {
    s.audioCtx.suspend().catch(() => {});
  }
  // Stop GPS watchPosition while paused to save battery (restarts on resume)
  if (s.gpsWatchId !== null) {
    navigator.geolocation.clearWatch(s.gpsWatchId);
    s.gpsWatchId = null;
    if (s.sensorsEnabled.gps) {
      $('hudGps').textContent = 'GPS PAUSED';
      $('hudGps').className = 'badge badge-muted';
    }
  }
  s.gaps += 1;
  logAnnotation(s, reason);
  await flushBuffers(s).catch(() => {});
  await checkpointRecording(s).catch(() => {});
  $('recDot').classList.add('paused');
  $('btnPause').textContent = 'Resume';
  $('gapBannerText').textContent = reason === 'paused_background' ? 'Paused in background — gap logged' : 'Paused — gap logged';
  $('gapCountBadge').textContent = `${s.gaps} gap${s.gaps === 1 ? '' : 's'}`;
  $('gapBanner').classList.remove('hidden');
}

async function resumeRecording() {
  const s = activeSession;
  if (!s || !s.paused) return;
  s.paused = false;
  if (s.audioCtx && s.audioCtx.state === 'suspended') {
    s.audioCtx.resume().catch(() => {});
  }
  if (s.sensorsEnabled.gps && s.source !== 'simulator' && s.gpsWatchId === null) {
    startGps(s);
  }
  logAnnotation(s, 'resumed');
  $('recDot').classList.remove('paused');
  $('btnPause').textContent = 'Pause';
  resetHudDimTimer({ immediate: true });
  await acquireWakeLock();
}

async function cancelRecording() {
  const s = activeSession;
  if (!s) return;
  clearInterval(s.uiTimer);
  clearInterval(s.flushTimer);
  clearTimeout(stopArmTimer);
  clearTimeout(cancelArmTimer);
  stopArmed = false;
  cancelArmed = false;
  clearHudDim();
  stopSensors(s);
  await releaseWakeLock();
  activeSession = null;
  try {
    await deleteJourney(s.journeyId);
  } catch { /* ignore */ }
  showView('setup');
  renderUpdateAction();
  await refreshStorageInfo();
  await renderSavedList();
}

async function finishRecording() {
  const s = activeSession;
  if (!s) return;
  clearInterval(s.uiTimer);
  clearInterval(s.flushTimer);
  clearTimeout(stopArmTimer);
  clearTimeout(cancelArmTimer);
  stopArmed = false;
  cancelArmed = false;
  clearHudDim();
  stopSensors(s);
  await releaseWakeLock();
  await flushBuffers(s);

  const journey = buildJourneyRecord(s, { inProgress: false });
  await saveJourney(journey, s.timeline);
  activeSession = null;
  renderUpdateAction();
  if (window.history?.replaceState) {
    window.history.replaceState({ view: 'journeys' }, '', '#journeys');
  }
  await openReview(journey.journey_id, { feedbackFirst: true });
  await refreshStorageInfo();
  await renderSavedList();
}

function localFilenameStamp(isoStr) {
  const d = new Date(isoStr);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
}

function cssVar(name) {
  let val = cssVarCache.get(name);
  if (val === undefined) {
    val = getComputedStyle(document.documentElement).getPropertyValue(name).trim() || '#8ea0b5';
    cssVarCache.set(name, val);
  }
  return val;
}

function computeTimelineZoom(spanT, isFs = false) {
  const winS = isFs ? (pbState.tlWinS > 0 ? pbState.tlWinS : 300) : (pbState.tlWinS || 0);
  if (!winS || winS <= 0) return 1;
  return Math.max(1, Math.min(20, spanT / winS));
}

function drawTimelineOnCanvas(c, vp, timeline, annotations, events, durationS, playheadT, handlingWindows = [], isFs = false) {
  if (!c || !vp) return;
  const minT0 = (timeline && timeline.length) ? (timeline[0].t || 0) : 0;
  const maxT0 = Math.max(durationS || 1, (timeline && timeline.length) ? (timeline[timeline.length - 1].t || 1) : 1, minT0 + 1);
  const spanT0 = Math.max(1, maxT0 - minT0);
  const zFactor = computeTimelineZoom(spanT0, isFs);
  const baseW = Math.max(280, (vp.clientWidth || 320) - 2);
  const W = Math.round(baseW * zFactor);
  const H = isFs ? Math.max(110, (vp.clientHeight || 260) - 2) : 124;
  const dpr = window.devicePixelRatio || 1;
  const targetW = Math.round(W * dpr);
  const targetH = Math.round(H * dpr);
  if (c.width !== targetW || c.height !== targetH) {
    c.style.width = `${W}px`;
    c.style.height = `${H}px`;
    c.width = targetW;
    c.height = targetH;
  }
  const mainCtx = c.getContext('2d');
  mainCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  mainCtx.clearRect(0, 0, W, H);

  if (!timeline || timeline.length < 2) {
    mainCtx.fillStyle = cssVar('--muted');
    mainCtx.font = '12px system-ui, sans-serif';
    mainCtx.textAlign = 'center';
    mainCtx.fillText('Not enough timeline samples', W / 2, H / 2);
    return;
  }

  const pad = { l: 30, r: 34, t: 18, b: 22 };
  const pw = W - pad.l - pad.r;
  const ph = H - pad.t - pad.b;
  const minT = timeline[0].t || 0;
  const maxT = Math.max(durationS || 1, timeline[timeline.length - 1].t || 1, minT + 1);
  const spanT = Math.max(1, maxT - minT);
  const xOf = (t) => pad.l + ((t - minT) / spanT) * pw;
  if (c.dataset.range !== [W,minT,spanT].join()) {
    c.dataset.range = [W,minT,spanT].join();
    // Use the exact plot transform, including zoom and axis padding.
    c.eventX = xOf;
    scheduleLinks();
  }
  const yScore = (s) => pad.t + ph - (Math.max(0, Math.min(100, s)) / 100) * ph;
  const ySpd = (k) => pad.t + ph - (Math.max(0, Math.min(110, k)) / 110) * ph;
  const yMic = (db) => pad.t + ph - ((Math.max(-70, Math.min(-10, db)) + 70) / 60) * ph;

  // Offscreen static-layer cache: scrubbing & playback blit cached curves and draw ONLY the playhead
  const cacheKey = `${activeReviewId || ''}|${W}x${H}@${dpr}|${pbState.tlOverlay}|${pbState.showTrimmed}|${currentTheme}|${palettePref}|${timeline.length}|${events?.length || 0}|${annotations?.length || 0}|${handlingWindows?.length || 0}|${pbState.buildup?.[pbState.buildup.length - 1] ?? ''}`;
  let cached = tlCacheMap.get(c);
  if (!cached || cached.key !== cacheKey) {
    const off = cached?.off || document.createElement('canvas');
    if (off.width !== targetW || off.height !== targetH) {
      off.width = targetW;
      off.height = targetH;
    }
    const ctx = off.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);

  // 1. Comfort zone bands (Calm 0-30, Watch 30-60, Rough 60-100)
  ctx.fillStyle = 'rgba(52, 211, 153, 0.06)';
  ctx.fillRect(pad.l, yScore(30), pw, yScore(0) - yScore(30));
  ctx.fillStyle = 'rgba(251, 191, 36, 0.06)';
  ctx.fillRect(pad.l, yScore(60), pw, yScore(30) - yScore(60));
  ctx.fillStyle = 'rgba(248, 113, 113, 0.06)';
  ctx.fillRect(pad.l, pad.t, pw, yScore(60) - pad.t);

  // 1b. Shaded phone pickup / handling windows (auto-trim indicator)
  if (handlingWindows && handlingWindows.length) {
    for (const w of handlingWindows) {
      const x0 = Math.max(pad.l, xOf(w.start_s));
      const x1 = Math.min(W - pad.r, xOf(w.end_s));
      if (x1 <= x0) continue;
      ctx.save();
      ctx.fillStyle = cssVar('--rough');
      ctx.globalAlpha = pbState.showTrimmed ? 0.20 : 0.10;
      ctx.fillRect(x0, pad.t, Math.max(2, x1 - x0), ph);
      ctx.globalAlpha = 0.7;
      ctx.strokeStyle = cssVar('--rough');
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.strokeRect(x0, pad.t, Math.max(2, x1 - x0), ph);
      ctx.restore();
    }
  }

  // 2. Grid lines & left Y-axis (QScore 0..100)
  ctx.strokeStyle = 'rgba(142, 160, 181, 0.16)';
  ctx.lineWidth = 1;
  ctx.font = '10px ui-monospace, monospace';
  [0, 30, 60, 100].forEach((v) => {
    const y = yScore(v);
    ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(W - pad.r, y); ctx.stroke();
    ctx.fillStyle = cssVar('--muted');
    ctx.textAlign = 'right';
    ctx.fillText(String(v), pad.l - 4, y + 3);
  });

  // 3. Right Y-axis for active secondary metric
  const ov = pbState.tlOverlay;
  if (ov === 'speed') {
    [0, 50, 100].forEach((v) => {
      ctx.fillStyle = cssVar('--accent');
      ctx.textAlign = 'left';
      ctx.fillText(`${v}k`, W - pad.r + 4, ySpd(v) + 3);
    });
  } else if (ov === 'jerk') {
    [0, 50, 100].forEach((v) => {
      ctx.fillStyle = cssVar('--watch');
      ctx.textAlign = 'left';
      ctx.fillText(String(v), W - pad.r + 4, yScore(v) + 3);
    });
  } else if (ov === 'mic') {
    [-70, -40, -10].forEach((v) => {
      ctx.fillStyle = '#c084fc';
      ctx.textAlign = 'left';
      ctx.fillText(String(v), W - pad.r + 4, yMic(v) + 3);
    });
  }

  // 4. Time axis ticks adapted to visible window scale
  const visibleWinS = spanT / zFactor;
  ctx.fillStyle = cssVar('--muted');
  ctx.textAlign = 'center';
  if (visibleWinS <= 90) {
    for (let s = Math.ceil(minT / 15) * 15; s <= maxT; s += 15) {
      ctx.fillText(formatMmss(s), xOf(s), H - 6);
    }
  } else {
    const totalM = Math.max(1, Math.ceil(maxT / 60));
    const stepM = visibleWinS <= 360 ? 1 : (totalM > 15 ? 5 : (totalM > 6 ? 2 : 1));
    for (let m = Math.ceil(minT / 60); m <= totalM; m += stepM) {
      if (m * 60 >= minT && m * 60 <= maxT) ctx.fillText(`${m}m`, xOf(m * 60), H - 6);
    }
  }

  // 5. Secondary metric overlay line (Speed / Jerk / Mic)
  if (ov === 'speed') {
    ctx.strokeStyle = cssVar('--accent');
    ctx.lineWidth = 1.4;
    ctx.globalAlpha = 0.8;
    ctx.beginPath();
    let pen = false;
    timeline.forEach((p) => {
      if (p.speed_kmh === null || p.speed_kmh === undefined) { pen = false; return; }
      const x = xOf(p.t), y = ySpd(p.speed_kmh);
      if (!pen) { ctx.moveTo(x, y); pen = true; } else ctx.lineTo(x, y);
    });
    ctx.stroke();
    ctx.globalAlpha = 1;
  } else if (ov === 'jerk') {
    ctx.strokeStyle = cssVar('--watch');
    ctx.lineWidth = 1.4;
    ctx.globalAlpha = 0.8;
    ctx.beginPath();
    timeline.forEach((p, i) => {
      const x = xOf(p.t), y = yScore(p.fast_score ?? 0);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.stroke();
    ctx.globalAlpha = 1;
  } else if (ov === 'mic') {
    ctx.strokeStyle = '#c084fc';
    ctx.lineWidth = 1.4;
    ctx.globalAlpha = 0.8;
    ctx.beginPath();
    let pen = false;
    timeline.forEach((p) => {
      if (p.dbfs === null || p.dbfs === undefined) { pen = false; return; }
      const x = xOf(p.t), y = yMic(p.dbfs);
      if (!pen) { ctx.moveTo(x, y); pen = true; } else ctx.lineTo(x, y);
    });
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  // Draw each continuous series independently so gaps stay blank.
  ctx.strokeStyle = cssVar('--calm');
  ctx.lineWidth = 2.1;
  const grad = ctx.createLinearGradient(0, pad.t, 0, pad.t + ph);
  grad.addColorStop(0, currentTheme === 'light' ? 'rgba(5, 150, 105, 0.20)' : 'rgba(52, 211, 153, 0.24)');
  grad.addColorStop(1, 'rgba(52, 211, 153, 0.0)');
  ctx.fillStyle = grad;
  for (const segment of qSegments(timeline)) {
    ctx.beginPath();
    ctx.moveTo(xOf(segment[0].t), yScore(segment[0].nausea_proxy));
    for (const p of segment) ctx.lineTo(xOf(p.t),yScore(p.nausea_proxy));
    ctx.stroke();
    ctx.lineTo(xOf(segment.at(-1).t), pad.t + ph);
    ctx.lineTo(xOf(segment[0].t), pad.t + ph);
    ctx.closePath();
    ctx.fill();
  }

  // 7. P50 reference dashed line
  const median = percentile(timeline.map(p=>p.nausea_proxy).filter(Number.isFinite),50);
  if (median != null) {
    const p50 = Number(median.toFixed(1));
    const yp50 = yScore(p50);
    ctx.save();
    ctx.strokeStyle = cssVar('--fg');
    ctx.globalAlpha = 0.5;
    ctx.lineWidth = 1.1;
    ctx.setLineDash([4, 4]);
    ctx.beginPath(); ctx.moveTo(pad.l, yp50); ctx.lineTo(W - pad.r, yp50); ctx.stroke();
    ctx.fillStyle = cssVar('--fg');
    ctx.font = 'bold 9px ui-monospace, monospace';
    ctx.textAlign = 'left';
    ctx.fillText(`P50 ${p50}`, pad.l + 4, Math.max(pad.t + 9, yp50 - 3));
    ctx.restore();
  }

  // 8. Dashed cumulative Buildup % curve (recomputed with active sensitivity)
  if (experience?.motionFocus) {
    const loads = pbState.buildup && pbState.buildup.length === timeline.length
      ? pbState.buildup
      : timeline.map((p) => p.puke_load_pct || 0);
    const peakLoad = maxOf(loads, 100);
    const yLoad = (v) => pad.t + ph - (Math.min(peakLoad, v) / peakLoad) * ph;
    ctx.save();
    ctx.strokeStyle = cssVar('--rough');
    ctx.lineWidth = 1.6;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    timeline.forEach((p, i) => {
      const x = xOf(p.t), y = yLoad(loads[i] || 0);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.stroke();
    ctx.restore();
  }

  // 9. ALL detected event markers (bump ▲, surge ◆, qpeak ▼) + user marks ●
  for (const e of (events || [])) {
    const x = xOf(e.t);
    if (e.type === 'bump') {
      ctx.fillStyle = e.infra === 'road_hump' ? cssVar('--watch') : cssVar('--rough');
      ctx.beginPath();
      ctx.moveTo(x, pad.t - 10);
      ctx.lineTo(x - 4, pad.t - 2);
      ctx.lineTo(x + 4, pad.t - 2);
      ctx.closePath();
      ctx.fill();
    } else if (e.type === 'surge') {
      ctx.fillStyle = cssVar('--accent');
      ctx.beginPath();
      ctx.moveTo(x, pad.t - 10);
      ctx.lineTo(x + 4, pad.t - 6);
      ctx.lineTo(x, pad.t - 2);
      ctx.lineTo(x - 4, pad.t - 6);
      ctx.closePath();
      ctx.fill();
    } else if (e.type === 'qpeak') {
      ctx.fillStyle = e.value >= 60 ? cssVar('--rough') : cssVar('--watch');
      ctx.beginPath();
      ctx.moveTo(x, pad.t - 2);
      ctx.lineTo(x - 4, pad.t - 10);
      ctx.lineTo(x + 4, pad.t - 10);
      ctx.closePath();
      ctx.fill();
    }
  }
  for (const a of (annotations || [])) {
    if (String(a.text).startsWith('paused_') || a.text === 'resumed') continue;
    const x = xOf(a.t);
    ctx.fillStyle = cssVar('--fg');
    ctx.beginPath();
    ctx.arc(x, pad.t - 6, 3.2, 0, Math.PI * 2);
    ctx.fill();
  }
    cached = { key: cacheKey, off };
    tlCacheMap.set(c, cached);
  }

  // Blit cached static timeline layer in 1 drawImage call
  mainCtx.drawImage(cached.off, 0, 0, W, H);

  if (highlight) {
    mainCtx.save();
    mainCtx.fillStyle = cssVar('--accent');
    for (const moment of highlight.moments) {
      const selected = moment === highlight.moments[highlight.index];
      const x = xOf(moment.start), width = Math.max(4, xOf(moment.end)-x);
      mainCtx.globalAlpha = selected ? 0.23 : 0.09;
      mainCtx.fillRect(x, pad.t, width, ph);
      mainCtx.globalAlpha = selected ? 1 : 0.45;
      mainCtx.fillRect(x, pad.t, width, 4);
    }
    mainCtx.restore();
  }

  // 10. Live playhead line + dot on QScore curve
  if (playheadT !== null && Number.isFinite(playheadT)) {
    const px = xOf(playheadT);
    const curPt = timeline[pbState.idx] || timeline[0];
    const py = Math.abs(curPt.t-playheadT) <= 1.6 && Number.isFinite(curPt.nausea_proxy) ? yScore(curPt.nausea_proxy) : null;
    mainCtx.strokeStyle = cssVar('--fg');
    mainCtx.lineWidth = 1.8;
    mainCtx.beginPath(); mainCtx.moveTo(px, pad.t); mainCtx.lineTo(px, pad.t + ph); mainCtx.stroke();
    mainCtx.fillStyle = cssVar('--accent');
    mainCtx.strokeStyle = cssVar('--bg');
    mainCtx.lineWidth = 2;
    if (py != null) { mainCtx.beginPath(); mainCtx.arc(px, py, 5, 0, Math.PI * 2); mainCtx.fill(); mainCtx.stroke(); }

    // Auto-scroll zoomed viewport gently during active playback
    if (zFactor > 1 && (pbState.playing || px < vp.scrollLeft || px > vp.scrollLeft + vp.clientWidth)) {
      const targetScroll = Math.max(0, px - vp.clientWidth * 0.5);
      if (Math.abs(vp.scrollLeft - targetScroll) > vp.clientWidth * 0.35) {
        vp.scrollLeft = targetScroll;
      }
    }
  }
  c.style.touchAction = zFactor > 1 ? 'pan-x' : 'none';
}

function renderReviewTimeline(timeline, annotations, events, durationS, playheadT = null, handlingWindows = []) {
  drawTimelineOnCanvas($('revTimelineCanvas'), $('revTlViewport'), timeline, annotations, events, durationS, playheadT, handlingWindows, false);
  if (pbState.fsOpen) {
    drawTimelineOnCanvas($('fsTimelineCanvas'), $('fsTlViewport'), timeline, annotations, events, durationS, playheadT, handlingWindows, true);
  }
}

function openFsTimeline() {
  if (!lastReviewData) return;
  pbState.fsOpen = true;
  $('tlFsModal').classList.remove('hidden');
  focusEvent(pbState.time, true);
  if (window.history?.pushState) {
    window.history.pushState({ view: 'review', journeyId: activeReviewId, fs: true }, '', '#review-fs');
  }
  renderPlaybackFrame();
}

function closeFsTimeline() {
  rotatedTimeline = false;
  pbState.fsOpen = false;
  $('tlFsModal').classList.add('hidden');
}

function stopPlayback() {
  motionReplay.playing(false);
  pbState.playing = false;
  if (pbState.timer) {
    cancelAnimationFrame(pbState.timer);
    pbState.timer = null;
  }
  const btn = $('pbPlayBtn');
  if (btn) btn.textContent = '▶ Play';
  const fsBtn = $('fsPlayBtn');
  if (fsBtn) fsBtn.textContent = '▶ Play';
}

function findLocNearTime(cleanLoc, tSec) {
  const n = cleanLoc ? cleanLoc.length : 0;
  if (!n) return null;
  let lo = 0, hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (cleanLoc[mid].t < tSec) lo = mid + 1;
    else hi = mid;
  }
  let best = cleanLoc[lo];
  let bestDt = Math.abs(best.t - tSec);
  if (lo > 0) {
    const prevDt = Math.abs(cleanLoc[lo - 1].t - tSec);
    if (prevDt < bestDt) { best = cleanLoc[lo - 1]; bestDt = prevDt; }
  }
  return bestDt <= 10 ? best : null;
}

function renderPlaybackFrame() {
  if (!lastReviewData) return;
  const { journey, loc, cleanLoc, mapFit, timeline, events, infra, handlingWindows } = lastReviewData;
  const maxIdx = Math.max(0, timeline.length - 1);
  pbState.idx = Math.max(0, Math.min(maxIdx, pbState.idx));
  const pt = timeline[pbState.idx] || null;
  const tNow = pbState.time;
  const totalT = journey?.duration_s || (timeline.length ? timeline[timeline.length - 1].t : 0);

  motionReplay.follow(tNow, totalT);
  reviewSpectrum.follow(tNow);
  const timeTxt = `${formatMmss(tNow)} / ${formatMmss(totalT)}`;
  $('pbTimeRead').textContent = timeTxt;
  if ($('fsTimeRead')) $('fsTimeRead').textContent = timeTxt;

  if (pt) {
    const q = Math.abs(pt.t-tNow) <= 1.6 ? pt.nausea_proxy : null;
    const col = Number.isFinite(q) ? qScoreColor(q) : cssVar('--muted');
    const qTxt = Number.isFinite(q) ? q.toFixed(0) : '—';
    const jTxt = pt.jerk_ema !== undefined ? pt.jerk_ema.toFixed(2) : `${pt.fast_score ?? '--'}`;
    const sTxt = pt.sway_rms !== undefined ? pt.sway_rms.toFixed(3) : `${pt.slow_score ?? '--'}`;
    const lTxt = `${Math.round(pbState.buildup[pbState.idx] ?? pt.puke_load_pct ?? 0)}%`;
    const spTxt = pt.speed_kmh !== null && pt.speed_kmh !== undefined ? `${pt.speed_kmh.toFixed(0)}` : '--';
    const mTxt = pt.dbfs !== null && pt.dbfs !== undefined ? `${pt.dbfs.toFixed(0)}` : '--';

    $('pbQ').textContent = qTxt; $('pbQ').style.color = col;
    $('pbJerk').textContent = jTxt; $('pbSway').textContent = sTxt;
    $('pbLoad').textContent = lTxt; $('pbSpd').textContent = spTxt; $('pbMic').textContent = mTxt;
    if (pbState.fsOpen) {
      $('fsQ').textContent = qTxt; $('fsQ').style.color = col;
      $('fsJerk').textContent = jTxt; $('fsSway').textContent = sTxt;
      $('fsLoad').textContent = lTxt; $('fsSpd').textContent = spTxt; $('fsMic').textContent = mTxt;
    }
  }

  $('routeTime').textContent = formatMmss(tNow);
  focusEvent(tNow);
  renderReviewTimeline(timeline, journey?.annotations, events, totalT, tNow, handlingWindows || []);
  if ($('tripRoute').hidden) return;
  const fix = findLocNearTime(cleanLoc, tNow);
  const blind = $('view-review').classList.contains('feedback-first');
  renderReviewMap(loc, blind ? [] : timeline, blind ? [] : events, infra, $('revMapProvider').value, fix, { cleanLoc, fit: mapFit });
}

function togglePlayback() {
  if (!lastReviewData || !lastReviewData.timeline.length) return;
  if (pbState.playing) {
    stopPlayback();
    return;
  }
  const total = lastReviewData.journey.duration_s || lastReviewData.timeline.at(-1).t;
  if (pbState.time >= total) seekPlaybackToTime(0);
  motionReplay.playing(true);
  pbState.playing = true;
  $('pbPlayBtn').textContent = '⏸ Pause';
  if ($('fsPlayBtn')) $('fsPlayBtn').textContent = '⏸ Pause';

  let lastMs = performance.now();
  const tick = (now) => {
    if (!lastReviewData || !pbState.playing) { stopPlayback(); return; }
    const dtS = Math.min(0.25, Math.max(0, (now - lastMs) / 1000));
    lastMs = now;
    const time = motionReplay.wrap(pbState.time + dtS * pbState.speed);
    seekPlaybackToTime(time, true);
    if (time >= total) {
      stopPlayback();
      return;
    }
    pbState.timer = requestAnimationFrame(tick);
  };
  pbState.timer = requestAnimationFrame(tick);
}

function seekPlaybackToTime(targetT, ticking = false) {
  if (!lastReviewData?.timeline.length || !Number.isFinite(targetT)) return;
  const tl = lastReviewData.timeline;
  const total = lastReviewData.journey.duration_s || tl.at(-1).t;
  pbState.time = Math.max(0, Math.min(total, targetT));
  let lo = 0, hi = tl.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (tl[mid].t < pbState.time) lo = mid + 1;
    else hi = mid;
  }
  if (lo && pbState.time - tl[lo-1].t < tl[lo].t - pbState.time) lo--;
  if (ticking && lo === pbState.idx && pbState.time < total) {
    motionReplay.frame(pbState.time);
    return;
  }
  pbState.idx = lo;
  renderPlaybackFrame();
}

let highlight = null;
function clearHighlight() {
  highlight = null;
  $('findingNav').hidden = true;
}
function stepHighlight(delta) {
  if (!highlight) return;
  stopPlayback();
  const {moments} = highlight;
  highlight.index = (highlight.index + delta + moments.length) % moments.length;
  const {start,end,lead = 3} = moments[highlight.index];
  $('findingNav').hidden = false;
  $('findingPrev').hidden = $('findingNext').hidden = moments.length < 2;
  $('findingTime').textContent = (moments.length > 1 ? (highlight.index+1) + '/' + moments.length + ' · ' : '')
    + formatMmss(start) + (end > start ? '–' + formatMmss(end) : '');
  seekPlaybackToTime(Math.max(0,start-lead));
}
$('findingPrev').onclick = () => stepHighlight(-1);
$('findingNext').onclick = () => stepHighlight(1);
$('findingBack').onclick = () => {
  const target = highlight?.button;
  stopPlayback();
  clearHighlight();
  renderPlaybackFrame();
  target?.focus({preventScroll:true});
  $('tripSummary').scrollIntoView({block:'center'});
};

let railEvents = [];
let focusedEvent = -1;
const eventRails = [$('revEvents'), $('fsEvents')];

let linksFrame;
function scheduleLinks() {
  if (linksFrame) return;
  linksFrame = requestAnimationFrame(() => {
    linksFrame = null;
    for (const prefix of ['rev','fs']) {
      const svg = $(prefix + 'Links');
      if (!svg.clientWidth) continue;
      const canvas = $(prefix + 'TimelineCanvas');
      const rail = $(prefix + 'Events');
      const left = svg.getBoundingClientRect().left;
      const origin = canvas.getBoundingClientRect().left - left;
      const width = svg.clientWidth;
      const height = svg.clientHeight;
      svg.replaceChildren();
      if (!canvas.eventX || !lastReviewData?.timeline.length) continue;
      for (const button of rail.children) {
        const rect = button.getBoundingClientRect();
        const x = origin + canvas.eventX(railEvents[button.dataset.index].t);
        const end = rect.left - left + rect.width / 2;
        if (x < 0 || x > width || end < 0 || end > width) continue;
        const path = document.createElementNS(svg.namespaceURI,'path');
        const mid = height / 2;
        path.setAttribute('d', 'M'+x+',0 C'+x+','+mid+' '+end+','+mid+' '+end+','+height);
        if (button.classList.contains('ev-active')) path.classList.add('nearest');
        svg.append(path);
      }
    }
  });
}
const linkObserver = new ResizeObserver(scheduleLinks);
for (const el of [...eventRails, $('revTlViewport'), $('fsTlViewport')]) {
  linkObserver.observe(el);
  el.addEventListener('scroll', scheduleLinks, {passive:true});
}

function selectEvent(index) {
  const event = railEvents[index];
  if (!event || !lastReviewData?.timeline.length) return;
  focusedEvent = index;
  seekPlaybackToTime(event.t);
  focusEvent(pbState.time, true);
}

function jumpPlaybackEvent(dir) {
  const n = railEvents.length;
  if (!n) return;
  const t = pbState.time;
  if (railEvents[focusedEvent]?.t === t) {
    selectEvent((focusedEvent + dir + n) % n);
    return;
  }
  const next = dir > 0 ? railEvents.findIndex(e => e.t > t) : railEvents.findLastIndex(e => e.t < t);
  selectEvent(next < 0 ? (dir > 0 ? 0 : n - 1) : next);
}

function focusEvent(t, force = false) {
  if (!railEvents.length) return;
  let nearest = Math.max(0, focusedEvent);
  railEvents.forEach((e, i) => {
    if (Math.abs(e.t - t) < Math.abs(railEvents[nearest].t - t)) nearest = i;
  });
  if (!force && nearest === focusedEvent) return;
  scheduleLinks();
  focusedEvent = nearest;
  for (const rail of eventRails) {
    rail.querySelector('.ev-active')?.classList.remove('ev-active');
    const button = rail.children[nearest];
    button.classList.add('ev-active');
    if (rail.clientWidth) rail.scrollLeft = button.offsetLeft + (button.offsetWidth - rail.clientWidth) / 2;
  }
}

for (const rail of eventRails) {
  rail.addEventListener('click', ev => {
    const button = ev.target.closest('button');
    if (!button) return;
    stopPlayback();
    selectEvent(Number(button.dataset.index));
  });
}

function renderReviewEvents(events) {
  scheduleLinks();
  railEvents = events.filter(e => Number.isFinite(e.t)).sort((a,b) => a.t - b.t);
  focusedEvent = -1;
  $('eventCount').textContent = !railEvents.length ? '' : railEvents.length === 1 ? '1 event' : railEvents.length + ' events';
  for (const id of ['pbPrevEv','pbNextEv','fsPrevEv','fsNextEv']) $(id).disabled = !railEvents.length;
  for (const rail of eventRails) {
    rail.replaceChildren();
    rail.hidden = !railEvents.length;
    rail.previousElementSibling.classList.toggle('hidden',!railEvents.length);
    railEvents.forEach((e, i) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.index = i;
      button.className = 'ev-item ev-item-tap';
      const label = document.createElement('span');
      label.className = 'ev-tag ' + (e.type === 'qpeak' ? (e.value >= 60 ? 'qrough' : 'qwatch') : e.type);
      label.textContent = e.label;
      const info = document.createElement('span');
      info.className = 'mono';
      info.textContent = (e.mmss || formatMmss(e.t)) + ' · ' + e.value + ' ' + e.unit;
      button.append(label, info);
      const nearby = e.infra === 'road_hump' ? 'Hump' : e.infra === 'speed_strip' ? 'Strip' : '';
      if (nearby) {
        label.textContent += ' · ' + nearby + (e.infra_dist_m == null ? ' nearby' : ' ' + e.infra_dist_m + ' m away');
      }
      rail.append(button);
    });
  }
  focusEvent(pbState.time, true);
}

function renderVibrationBands(vib, meta = $('revFftMeta'), box = $('revVibList')) {
  if (!vib || !vib.available) {
    meta.textContent = 'N/A';
    box.innerHTML = `<div class="sub">${vib?.reason || 'Not enough IMU samples.'}</div>`;
    return;
  }
  meta.textContent = `${vib.fs_hz} Hz · ${vib.windows} win`;
  const maxRms = Math.max(0.05, ...vib.bands.filter((b) => b.available).map((b) => b.rms_ms2));
  box.innerHTML = vib.bands.map((b) => {
    if (!b.available) {
      return `
        <div class="vib-row">
          <div class="row-between"><span>${b.label} <span class="muted">· ${b.desc}</span></span><span class="mono muted">${b.note}</span></div>
        </div>`;
    }
    const pct = Math.min(100, (b.rms_ms2 / maxRms) * 100).toFixed(1);
    return `
      <div class="vib-row">
        <div class="row-between"><span>${b.label} <span class="muted">· ${b.desc}</span></span><span class="mono">${b.rms_ms2.toFixed(4)} m/s²</span></div>
        <div class="vib-track"><div class="vib-fill" style="width:${pct}%"></div></div>
      </div>`;
  }).join('');
}

function syncReviewPager() {
  const pager = $('revPager');
  if (!pager) return;
  const idx = reviewJourneyOrder.indexOf(activeReviewId);
  if (reviewJourneyOrder.length < 2 || idx === -1) {
    pager.classList.add('hidden');
    return;
  }
  pager.classList.remove('hidden');
  const prevBtn = $('btnRevPrev');
  const nextBtn = $('btnRevNext');
  const posEl = $('revPagerPos');
  if (prevBtn) prevBtn.disabled = idx <= 0;
  if (nextBtn) nextBtn.disabled = idx >= reviewJourneyOrder.length - 1;
  if (posEl) posEl.innerHTML = `<span class="mono">${idx + 1} / ${reviewJourneyOrder.length}</span> · Swipe`;
}

let reviewStepping = false;

async function stepReviewJourney(delta) {
  if (reviewStepping || !activeReviewId || reviewJourneyOrder.length < 2) return;
  const idx = reviewJourneyOrder.indexOf(activeReviewId);
  const targetIdx = idx + delta;
  if (idx === -1 || targetIdx < 0 || targetIdx >= reviewJourneyOrder.length) return;
  reviewStepping = true;
  const revEl = $('view-review');
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  try {
    stopPlayback();
    if (revEl && !reduced) {
      revEl.style.transition = '';
      revEl.style.transform = '';
      revEl.style.opacity = '';
      revEl.classList.remove('swipe-anim', 'swipe-out-left', 'swipe-out-right');
      revEl.classList.add(delta > 0 ? 'swipe-out-left' : 'swipe-out-right');
      await new Promise((r) => setTimeout(r, 135));
    }
    await openReview(reviewJourneyOrder[targetIdx], { push: false });
    if (revEl && !reduced) {
      revEl.classList.remove('swipe-out-left', 'swipe-out-right', 'swipe-anim');
      revEl.style.transition = 'none';
      revEl.style.transform = delta > 0 ? 'translateX(24%)' : 'translateX(-24%)';
      revEl.style.opacity = '0';
      void revEl.offsetWidth; // force reflow before spring-in
      revEl.style.transition = '';
      revEl.classList.add('swipe-anim');
      revEl.style.transform = 'translateX(0)';
      revEl.style.opacity = '1';
      await new Promise((r) => setTimeout(r, 230));
      revEl.classList.remove('swipe-anim');
      revEl.style.transform = '';
      revEl.style.opacity = '';
    }
  } finally {
    reviewStepping = false;
  }
}

async function openReview(journeyId, { push = true, feedbackFirst = false } = {}) {
  const reqId = ++reviewReqId;
  $('tripSummary').textContent = 'Checking this journey…';
  $('view-review').classList.add('loading-trip');
  const { journey, timeline } = await getJourney(journeyId);
  if (reqId !== reviewReqId) return;
  if (!journey) { showView('journeys', {push:false}); await renderSavedList(); return; }
  const allList = await listJourneys();
  if (reqId !== reviewReqId) return;
  reviewJourneyOrder = allList.map((j) => j.journey_id);
  lastReviewData = null;
  activeReviewId = journeyId;
  const legacy = journey.raw_imu_archived && journey.archived_fingerprint?.metric_version !== 2;
  if (legacy) {
    journey.archived_fingerprint = {available:false, reason:'Legacy archive · raw data needed to recalculate scores.'};
    journey.archived_ride_iso = journey.archived_verdict = null;
  }
  clearHighlight();
  $('revDriverStyle').textContent = '—';
  $('revDriverJerk').textContent = '—';
  renderReviewEvents([]);
  motionReplay.reset(journey);
  $('reviewSpectrum').open = false;
  reviewSpectrum.set([journeyId],['Journey']);
  setRecall(journey);
  showComfort(journey);
  $('skipRecall').textContent = 'Skip & show scores';
  $('revVehicleSel').closest('label').hidden = journey.mode !== 'car';
  $('view-review').classList.toggle('feedback-first',feedbackFirst);
  syncReviewPager();
  $('revSub').textContent = `${formatDateTime(journey.started_at_iso)} · ${journey.source}`;
  $('view-review').classList.toggle('public-transport',journey.mode !== 'car');
  $('revModePill').textContent = journey.mode === 'train' ? 'MRT' : journey.mode.toUpperCase();
  showTransitReview(journey);
  const previous = !journey.is_sample && (journey.summary?.timeline_metric_version ?? 1) < TIMELINE_METRIC_VERSION;
  $('revRecalcBanner').classList.toggle('hidden', !previous);
  $('revRecalcBanner').textContent = previous
    ? (journey.raw_imu_archived ? 'Earlier calculation retained. Motion data was archived.' : 'Showing results from an earlier calculation.')
    : '';
  showReviewMode('tripRoute');
  drawReviewHistogram(timeline);
  drawReviewNoiseChart(timeline);
  showPassengerReplay(journey, timeline);

  const st = journey.stream_stats || {};
  showRideMount(journey);
  $('revImuStat').textContent = st.accel?.rows ? `${st.accel.hz} Hz · max gap ${st.accel.max_gap_s} s` : 'OFF';
  $('revGpsStat').textContent = journey.sensors_enabled?.gps ? `${st.loc?.rows || 0} pts · ${st.loc?.gaps_over_5s || 0} gaps >5 s` : 'OFF (not stored)';
  $('revMicStat').textContent = journey.sensors_enabled?.mic ? `${st.mic?.hz || 0} Hz · max gap ${st.mic?.max_gap_s || 0} s` : 'OFF (not stored)';
  const userMarks = (journey.annotations || []).filter((a) => !String(a.text).startsWith('paused_') && a.text !== 'resumed').length;
  $('revMarksStat').textContent = `${userMarks} marks · ${journey.summary?.gaps_logged || 0} gaps`;

  document.querySelectorAll('.rate-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.rate === journey.passenger_rating);
  });
  $('revNote').value = journey.notes || '';
  const vehSel = $('revVehicleSel');
  if (vehSel) {
    const cars = garageState.cars;
    const linked = matchLocalCar(journey,cars);
    vehSel.replaceChildren(new Option('Unassigned',''),new Option('Test Car','__test__'));
    if (!linked && !journey.is_test_car && journey.vehicle_name) vehSel.add(new Option(journey.vehicle_name + ' · unlinked','__legacy__'));
    for (const car of cars) if (car.vehicle_name) vehSel.add(new Option(carLabel(car),car.car_id));
    vehSel.add(new Option('+ Custom vehicle…','__custom__'));
    vehSel.value = journey.is_test_car ? '__test__' : linked?.car_id || (journey.vehicle_name ? '__legacy__' : '');
  }
  $('exportMsg').classList.add('hidden');
  $('shareCardMsg')?.classList.add('hidden');
  resetDeleteArm();

  // Show screen immediately, then run two-phase load:
  // Phase 1 (~20ms): GPS + infra so Route Map, Timeline & Playback work instantaneously.
  // Phase 2 (async Worker): raw IMU streams for FFT, Events, Fingerprint & Verdict.
  renderReviewTimeline(timeline, journey.annotations, [], journey.duration_s);
  showView('review', { push, journeyId });
  if (feedbackFirst) $('rideRating').showModal();

  const archBtn = $('btnArchiveImu');
  if (archBtn) archBtn.classList.toggle('hidden', !!journey.raw_imu_archived);

  const [loc, infra] = await Promise.all([
    getRawStreamRows(journeyId, 'loc'),
    loadSgInfra()
  ]);
  if (reqId !== reviewReqId) return;

  const cleanLoc = filterAccurateGps(loc);
  const mapCanvas = $('revMapCanvas');
  const mapFit = cleanLoc.length >= 2
    ? fitCameraForLocs(cleanLoc, mapCanvas?.width || 640, mapCanvas?.height || 360)
    : null;
  const ep = (garageState?.epochs || []).find((e) => e.epoch_id === journey.loadout_epoch_id);
  $('revEpoch').textContent = ep ? ep.label : (journey.loadout_epoch_id || 'Baseline');
  stopPlayback();
  pbState.time = 0;
  pbState.idx = 0;
  pbState.camLat = null;
  pbState.camLon = null;
  pbState.camZ = null;
  pbState.follow = true;
  pbState.buildup = recomputeBuildup(timeline, meterConfig);
  $('pbFollowBtn').classList.add('active-pill');
  $('revMapProvider').value = defaultMapProvider;

  const coarseGpsCount = loc.length - cleanLoc.length;
  if (journey.sensors_enabled?.gps && coarseGpsCount > 0) {
    $('revGpsStat').textContent = `${st.loc?.rows || loc.length} pts · ${coarseGpsCount} coarse (>${MAX_GPS_PLOT_ACCURACY_M} m) filtered`;
  }
  // Instant Phase-1 playback & map paint
  lastReviewData = {
    journey, loc, cleanLoc, mapFit, timeline,
    events: journey.archived_events || [],
    allEvents: journey.archived_events || [],
    infra, handlingWindows: journey.archived_handling || [],
    fingerprint: journey.archived_fingerprint || null,
    verdict: journey.archived_verdict || null,
    rideIso: journey.archived_ride_iso || null
  };
  renderPlaybackFrame();

  // If raw IMU was archived to save space, render stored summaries & finish immediately
  if (journey.raw_imu_archived) {
    const verdict = journey.archived_verdict || buildJourneyVerdict(journey, timeline, journey.archived_events || [], journey.archived_fingerprint || null, null, pbState.buildup);
    renderReviewFingerprint(journey.archived_fingerprint || { available: false, reason: 'Raw IMU archived to save space.' });
    const rideIso = journey.archived_ride_iso || computeRideIsolation(journey.archived_fingerprint);
    if (lastReviewData) {
      lastReviewData.rideIso = rideIso;
      lastReviewData.verdict = verdict;
      lastReviewData.buildup = pbState.buildup;
    }
    refreshTripSummary();
    renderReviewEvents(journey.archived_events || []);
    renderVibrationBands({ available: false, reason: 'Raw IMU archived to save space (1 Hz timeline & map preserved).' });
    return;
  }

  // Phase 2: Load raw IMU streams and offload heavy DSP/FFT/fingerprint analysis to Web Worker
  const [accel, gravity, gyro] = await Promise.all([
    getRawStreamRows(journeyId, 'accel'),
    getRawStreamRows(journeyId, 'gravity'),
    getRawStreamRows(journeyId, 'gyro')
  ]);
  if (reqId !== reviewReqId) return;

  let analysisRes = null;
  try {
    analysisRes = await runWorkerTask('analyzeReview', {
      journey,
      timeline,
      accel,
      gravity,
      gyro,
      loc,
      infra,
      meterConfig,
      driverStyleEnabled,
      showTrimmed: pbState.showTrimmed
    });
  } catch {
    const activeTimeline = timeline;
  const precomputed = accel.length >= 10
      ? { ...splitVertHoriz(accel, gravity), sampling: auditSampling(accel) }
      : null;
    const pickupWindows = detectHandlingWindows(gravity, gyro).map((w) => ({ ...w, kind: 'handling' }));
    const buzzWindows = detectBuzzWindows(accel, gravity, gyro, cleanLoc, { precomputed });
    const handlingWindows = [...pickupWindows, ...buzzWindows].sort((a, b) => a.start_s - b.start_s);
    const isHandled = (t) => handlingWindows.some((w) => t >= w.start_s && t <= w.end_s);
    const rawEvents = detectEvents(accel, gravity, activeTimeline, { precomputed });
    const allEvents = annotateEventsWithInfra(rawEvents, cleanLoc, infra, 35);
    const events = pbState.showTrimmed && handlingWindows.length
      ? allEvents.filter((e) => !isHandled(e.t))
      : allEvents;
    const vib = computeVibBands(accel, gravity, { precomputed });
    const ds = driverStyleEnabled ? computeDriverStyle(accel, gravity, { precomputed }) : { available: false, label: 'OFF' };
    const buildup = recomputeBuildup(activeTimeline, meterConfig);
    const placement = journey.mount_placement || 'console_rigid';
    const fingerprint = computeCarFingerprint(accel, gravity, gyro, loc, { mountPlacement: placement, precomputed, infra, buzzWindows });
    const verdict = buildJourneyVerdict(journey, activeTimeline, events, fingerprint, ds, buildup);
    const rideIso = computeRideIsolation(fingerprint);
    const micShift = detectMicRouteShift(activeTimeline);
    analysisRes = {
      activeTimeline, handlingWindows, allEvents, events,
      vib, ds, buildup, fingerprint, verdict, rideIso, cleanLoc, coarseGpsCount, micShift
    };
  }
  if (reqId !== reviewReqId) return;

  const {
    activeTimeline, handlingWindows, allEvents, events,
    vib, ds, buildup, fingerprint, verdict, rideIso, micShift
  } = analysisRes;

  // Cache Ride Refinement score on journey.summary so Journeys list shows it without re-running FFTs
  if (journey.summary?.isolation_version !== 2 || journey.summary?.ride_iso_score !== rideIso?.score) {
    journey.summary = { ...(journey.summary || {}), isolation_version: 2, ride_iso_score: rideIso?.score ?? null };
    updateJourneyFields(journey.journey_id, { summary: { isolation_version: 2, ride_iso_score: rideIso?.score ?? null } }).catch(() => {});
  }

  const trimBtn = $('btnTrimToggle');
  if (trimBtn) {
    trimBtn.classList.toggle('hidden', handlingWindows.length === 0);
    trimBtn.textContent = pbState.showTrimmed ? `Trimmed (${handlingWindows.length})` : `Raw (${handlingWindows.length})`;
    trimBtn.classList.toggle('active-pill', pbState.showTrimmed);
  }
  if (driverStyleEnabled) {
    $('revDriverStyle').textContent = ds.available
      ? ({Gentle:'Low jerk', Balanced:'Moderate jerk', Brisk:'Elevated jerk', Aggressive:'High jerk'}[ds.label] || 'Measured')
      : 'Insufficient data';
    $('revDriverJerk').textContent = ds.available ? `${ds.p50_jerk.toFixed(2)} / ${ds.p95_jerk.toFixed(2)} m/s³` : '--';
  } else {
    $('revDriverStyle').textContent = 'OFF';
    $('revDriverJerk').textContent = 'Disabled in Settings';
  }
  pbState.buildup = buildup;
  if (journey.sensors_enabled?.mic && micShift.shifted) {
    $('revMicStat').textContent = `${st.mic?.hz || 0} Hz · route flip ${micShift.step_db > 0 ? '+' : ''}${micShift.step_db} dB @ ${micShift.at_mmss} (not comparable)`;
  }
  renderReviewFingerprint(fingerprint);

  lastReviewData = { journey, loc, cleanLoc, mapFit, timeline: activeTimeline, events, allEvents, infra, handlingWindows, fingerprint, verdict, rideIso, driverStyle: ds, buildup };
  renderPlaybackFrame();
  refreshTripSummary();
  drawReviewHistogram(activeTimeline);
  drawReviewNoiseChart(activeTimeline);
  showPassengerReplay(journey, activeTimeline);
  renderReviewEvents(events);
  renderVibrationBands(vib);
}

$('reviewModes').addEventListener('click', ev => {
  const button = ev.target.closest('button');
  if (button) showReviewMode(button.getAttribute('aria-controls'));
});

function showReviewMode(id) {
  for (const button of $('reviewModes').children) {
    button.setAttribute('aria-pressed', String(button.getAttribute('aria-controls') === id));
  }
  $('tripRoute').hidden = id !== 'tripRoute';
  motionReplay.show(id === 'motionReplay');
  if (lastReviewData) renderPlaybackFrame();
}

function renderReviewFingerprint(fp) {
  const box = $('revFpBox');
  if (!box) return;
  if (!fp || !fp.available) {
    if ($('revFpTitle')) $('revFpTitle').textContent = 'Car Fingerprint (proxy)';
    $('revFpQuality').textContent = 'Unavailable';
    $('revFpTraits').innerHTML = '';
    $('revFpRoll').textContent = '--';
    $('revFpRide').textContent = '--';
    $('revFpHwy').textContent = '--';
    $('revFpIdle').textContent = '--';
    $('revFpMeta').textContent = fp?.reason || '--';
    $('revFpNote').classList.add('hidden');
    return;
  }
  const q = fp.quality;
  if ($('revFpTitle')) $('revFpTitle').textContent = `Car Fingerprint (${fp.mode_label || 'proxy'})`;
  $('revFpQuality').textContent = `${q.grade} · ${q.mean_hz} Hz (${q.frame_drop_pct}% drop)`;
  const traitsEl = $('revFpTraits');
  traitsEl.innerHTML = '';
  for (const t of fp.traits || []) {
    const span = document.createElement('span');
    span.className = 'trait-chip';
    span.textContent = t;
    traitsEl.appendChild(span);
  }
  const roll = fp.body_compliance?.corner_roll_dps_per_ms2;
  $('revFpRoll').textContent = roll != null ? `${roll} °/s per m/s² · ${fp.body_compliance.manoeuvres} candidate bends` : 'Need corners ≥15 km/h';
  const urb = fp.psd?.urban || fp.psd?.all;
  const hwy = fp.psd?.highway;
  const r1224 = urb?.ratio_1_2_to_2_4 != null ? `${urb.ratio_1_2_to_2_4}` : '--';
  const hwyPk = hwy?.sprung_peak_hz != null ? `${hwy.sprung_peak_hz} Hz` : (urb?.sprung_peak_hz != null ? `${urb.sprung_peak_hz} Hz (urb)` : '--');
  $('revFpRide').textContent = `${r1224} · ${hwyPk}`;
  $('revFpHwy').textContent = hwy?.rms_10_20 != null ? `${hwy.rms_10_20} m/s²` : (urb?.rms_10_20 != null ? `${urb.rms_10_20} m/s² (urb)` : '--');
  const stp = fp.psd?.stopped;
  $('revFpIdle').textContent = stp?.rms_10_20 != null ? `${stp.rms_10_20} m/s²` : 'No stopped windows';
  const plLabel = PLACEMENT_LABELS[fp.mount_placement] || fp.mount_placement;
  $('revFpMeta').textContent = `${plLabel.split(' (')[0]} · ±${q.quantization_step_ms2 ?? '?'} m/s²`;
  const notes = [fp.placement_note, fp.aliasing_note].filter(Boolean);
  const noteEl = $('revFpNote');
  if (notes.length) {
    noteEl.textContent = notes.join(' ');
    noteEl.classList.remove('hidden');
  } else {
    noteEl.classList.add('hidden');
  }
}

// Stationary Noise-Floor Calibration Panel
function updateHomeCalibBadge() {
  const key = calibrationKey();
  savedCalibration = calibrationStore(key)[key] || null;
  const el = $('calBadgeHome');
  const setLbl = $('settingsCalibLabel');
  const txt = savedCalibration ? 'Calibrated · ' + savedCalibration.suggested_deadband.toFixed(2) + ' m/s²' : 'Calibrate phone';
  const col = savedCalibration ? 'var(--calm)' : 'var(--muted)';
  if (el) { el.textContent = txt; el.style.color = col; }
  if (setLbl) { setLbl.textContent = txt; setLbl.style.color = col; }
  updatePreflight();
}

function updateGarageSummaries() {
  if (!garageState) return;
  updateHomeCalibBadge();
  const veh = garageState.vehicle_name || 'Add a vehicle';
  applyExperience();
  const ep = (garageState.epochs || []).find((e) => e.epoch_id === garageState.active_epoch_id);
  const epLbl = ep ? ep.label : 'Baseline Setup';
  const kpa = garageState.tyre_pressure_kpa ? ` · ${garageState.tyre_pressure_kpa} kPa` : '';
  const summary = garageState.vehicle_name ? `${veh} · ${epLbl}${kpa}` : veh;
  const chosen = !skipCar && garageState.vehicle_name;
  $('quickPressureRow').classList.toggle('hidden', !chosen || selectedMode !== 'car');
  $('quickPressure').value = chosen ? (getActiveCar()?.tyre_pressure_kpa ?? '') : '';
  $('recordVehicleName').textContent = chosen ? carLabel(getActiveCar()) : 'Test Car';
  $('setupGarageLabel').textContent = chosen ? epLbl + kpa + ' · Change' : 'This ride only · Change';
  if ($('settingsGarageLabel')) $('settingsGarageLabel').textContent = selectedMode === 'car' ? summary : 'Car, bus and MRT';
}

function renderCalibrationResult(res) {
  if (!res) {
    $('calGradePill').textContent = 'Not run';
    $('calGradePill').className = 'pill pill-muted';
    $('calImuStep').textContent = '--';
    if ($('calImuDrops')) $('calImuDrops').textContent = '--';
    $('calImuFloor').textContent = '--';
    $('calGravStd').textContent = '--';
    $('calMicFloor').textContent = '--';
    $('calGpsAcc').textContent = '--';
    $('calSuggestedDb').textContent = '--';
    return;
  }
  $('calGradePill').textContent = res.grade;
  $('calGradePill').className = res.grade === 'High Precision' ? 'pill pill-ok' : 'pill pill-warn';
  $('calImuStep').textContent = `${res.hz} Hz · step ${res.min_step} m/s²${res.dm_step ? ` (DM ${res.dm_step})` : ''}`;
  if ($('calImuDrops')) {
    $('calImuDrops').textContent = res.drop_pct != null
      ? `${res.drop_pct.toFixed(1)}% · max ${res.max_gap_ms} ms`
      : '--';
  }
  $('calImuFloor').textContent = `${res.ah_p50} / ${res.ah_p90} m/s²`;
  $('calGravStd').textContent = res.grav_std !== null ? `${res.grav_std} m/s²` : 'N/A';
  $('calMicFloor').textContent = res.mic_p50 !== null ? `${res.mic_p50} dBFS` : 'OFF / unavailable';
  $('calGpsAcc').textContent = res.gps_acc !== null ? `±${Math.round(res.gps_acc)} m` : 'No fix';
  $('calSuggestedDb').textContent = `${res.suggested_deadband.toFixed(2)} m/s²`;
}

async function renderDeviceSpecs() {
  const hasLin = 'LinearAccelerationSensor' in window;
  const hasGrav = 'GravitySensor' in window;
  const hasGyro = 'Gyroscope' in window;
  const hasDm = 'DeviceMotionEvent' in window;
  const hasGps = 'geolocation' in navigator;
  const hasMic = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
  const hasWake = 'wakeLock' in navigator;
  const isStandalone = window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true;

  const ctxPill = $('sysContextPill');
  if (ctxPill) {
    ctxPill.textContent = window.isSecureContext ? 'Secure' : 'Insecure';
    ctxPill.className = window.isSecureContext ? 'pill pill-ok' : 'pill pill-warn';
  }
  if ($('sysImuApi')) {
    $('sysImuApi').textContent = hasLin ? 'Generic Sensor API' : (hasDm ? 'DeviceMotion API' : 'Unavailable');
  }
  if ($('sysMotionStreams')) {
    const parts = [];
    if (hasLin) parts.push('LinearAccel');
    if (hasGrav) parts.push('Gravity');
    if (hasGyro) parts.push('Gyro');
    if (!parts.length && hasDm) parts.push('DeviceMotion fallback');
    $('sysMotionStreams').textContent = parts.length ? parts.join(' · ') : 'None detected';
  }
  if ($('sysGps')) $('sysGps').textContent = hasGps ? 'Supported' : 'Unavailable';
  if ($('sysMic')) $('sysMic').textContent = hasMic ? 'Supported (uncalibrated dBFS)' : 'Unavailable';
  if ($('sysWake')) $('sysWake').textContent = hasWake ? 'Supported' : 'Unavailable';

  if ($('sysDisplayMode')) $('sysDisplayMode').textContent = isStandalone ? 'Installed PWA (standalone)' : 'Browser tab';
  if ($('sysViewport')) {
    const dpr = Number(window.devicePixelRatio || 1).toFixed(2).replace(/\.00$/, '');
    $('sysViewport').textContent = `${window.innerWidth}×${window.innerHeight} · ${dpr}× DPR`;
  }
  if ($('sysHardware')) {
    const cores = navigator.hardwareConcurrency ? `${navigator.hardwareConcurrency} cores` : '? cores';
    const ram = navigator.deviceMemory ? ` · ${navigator.deviceMemory} GB RAM` : '';
    $('sysHardware').textContent = `${cores}${ram}`;
  }
  const est = await getStorageEstimate();
  if ($('sysStorage')) {
    $('sysStorage').textContent = est.supported
      ? `${formatBytes(est.usageBytes)} / ${formatBytes(est.quotaBytes)} (${est.persisted ? 'persisted' : 'temp'})`
      : 'Unavailable';
  }
  await readPwaMeta();
  if ($('sysPwaCache')) {
    const ver = pwaMeta.version || 'uncached';
    const ts = pwaMeta.cached_at_iso ? ` · ${formatDateTime(pwaMeta.cached_at_iso)}` : '';
    $('sysPwaCache').textContent = `${ver}${ts}`;
  }
}

function openCalibrateView(push = true) {
  updateHomeCalibBadge();
  const key = calibrationKey();
  $('calSetup').textContent = !key ? 'Choose Car in Record to calibrate a mount.' :
    (calibrationStore(key) === setupCalibrations ? carLabel(getActiveCar()) : 'Test Car · next ride only') +
    ' · ' + $('selPlacement').selectedOptions[0].textContent;
  $('btnRunCalibrate').disabled = !key || calState.running || !!activeSession;
  $('btnClearCalib').disabled = !savedCalibration || calState.running;
  $('calProgressBar').style.width = '0%';
  $('calStatusMsg').classList.add('hidden');
  renderCalibrationResult(savedCalibration);
  renderDeviceSpecs();
  showView('calibrate', { push });
}

function calcMinStep(vals) {
  const uniq = Array.from(new Set(vals.map((v) => Number(v.toFixed(4))))).sort((a, b) => a - b);
  let minD = Infinity;
  for (let i = 1; i < uniq.length; i++) {
    const d = Number((uniq[i] - uniq[i - 1]).toFixed(5));
    if (d > 1e-6 && d < minD) minD = d;
  }
  return Number.isFinite(minD) ? minD.toFixed(4) : '0.0000';
}

async function runStationaryCalibration() {
  const key = calibrationKey();
  if (!key || calState.running || activeSession) return;
  $('btnClearCalib').disabled = true;
  calState.running = true;
  const btn = $('btnRunCalibrate');
  btn.disabled = true;
  btn.textContent = 'Measuring… keep phone still';
  $('calStatusMsg').classList.add('hidden');

  // iOS Safari: request motion permission synchronously before any await
  if (!('LinearAccelerationSensor' in window)) {
    const perm = await requestIosMotionPermissionIfNeeded();
    if (!perm.ok) {
      calState.running = false;
      btn.disabled = false;
      btn.textContent = 'Calibrate for 15 seconds';
      $('btnClearCalib').disabled = !savedCalibration;
      $('calStatusMsg').textContent = perm.reason;
      $('calStatusMsg').classList.remove('hidden', 'text-calm');
      $('calStatusMsg').classList.add('text-rough');
      return;
    }
  }

  const durationMs = 15000;
  let t0 = performance.now();

  const accelAx = [];
  const accelTs = [];
  const ahSamples = [];
  const gravZ = [];
  const dmAx = [];
  const micSamples = [];
  let gpsAcc = null;
  let latestG = null;
  const sensors = [];

  if ('LinearAccelerationSensor' in window) {
    try {
      const la = new LinearAccelerationSensor({ frequency: 60 });
      la.addEventListener('reading', () => {
        const ax = la.x || 0, ay = la.y || 0, az = la.z || 0;
        accelAx.push(ax);
        accelTs.push(performance.now());
        ahSamples.push(horizontalAccelMag(ax, ay, az, latestG?.x ?? null, latestG?.y ?? null, latestG?.z ?? null));
      });
      la.start();
      sensors.push(la);
      if ('GravitySensor' in window) {
        const gs = new GravitySensor({ frequency: 30 });
        gs.addEventListener('reading', () => {
          latestG = { x: gs.x || 0, y: gs.y || 0, z: gs.z || 0 };
          gravZ.push(gs.z || 0);
        });
        gs.start();
        sensors.push(gs);
      }
    } catch { /* fallback to DeviceMotion */ }
  }

  const dmHandler = (ev) => {
    const acc = ev.acceleration;
    if (acc && acc.x !== null) {
      dmAx.push(acc.x);
      if (sensors.length === 0) {
        accelAx.push(acc.x);
        accelTs.push(performance.now());
        ahSamples.push(Math.sqrt(acc.x * acc.x + (acc.y || 0) ** 2 + (acc.z || 0) ** 2));
      }
    }
  };
  if ('DeviceMotionEvent' in window) window.addEventListener('devicemotion', dmHandler);

  let gpsWatch = null;
  if ($('chkGps').checked && 'geolocation' in navigator) {
    gpsWatch = navigator.geolocation.watchPosition(
      (p) => { gpsAcc = p.coords.accuracy; },
      () => {},
      { enableHighAccuracy: true, maximumAge: 0, timeout: 6000 }
    );
  }

  let micStream = null, audioCtx = null, micTimer = null;
  if ($('chkMic').checked && navigator.mediaDevices?.getUserMedia) {
    try {
      micStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      audioCtx = new AudioCtx();
      if (audioCtx.state === 'suspended') {
        try { await audioCtx.resume(); } catch { /* ignore */ }
      }
      const src = audioCtx.createMediaStreamSource(micStream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 1024;
      src.connect(analyser);
      const pcm = new Float32Array(analyser.fftSize);
      micTimer = setInterval(() => {
        analyser.getFloatTimeDomainData(pcm);
        let sq = 0;
        for (let i = 0; i < pcm.length; i++) sq += pcm[i] * pcm[i];
        const rms = Math.sqrt(sq / pcm.length);
        if (rms > 1e-6) micSamples.push(Math.max(-96, 20 * Math.log10(rms)));
      }, 100);
    } catch { /* mic optional */ }
  }

  // Start the full measurement window after any permission prompts.
  t0 = performance.now();
  for (const series of [accelAx, accelTs, ahSamples, gravZ, dmAx, micSamples]) series.length = 0;
  await new Promise((resolve) => {
    const iv = setInterval(() => {
      const pct = Math.min(100, ((performance.now() - t0) / durationMs) * 100);
      $('calProgressBar').style.width = `${pct.toFixed(0)}%`;
      if (pct >= 100) { clearInterval(iv); resolve(); }
    }, 100);
  });

  for (const sn of sensors) { try { sn.stop(); } catch { /* ignore */ } }
  window.removeEventListener('devicemotion', dmHandler);
  if (gpsWatch !== null) navigator.geolocation.clearWatch(gpsWatch);
  if (micTimer) clearInterval(micTimer);
  if (micStream) micStream.getTracks().forEach((t) => t.stop());
  if (audioCtx) audioCtx.close().catch(() => {});

  const hz = Number((accelAx.length / (durationMs / 1000)).toFixed(1));
  let dropPct = null;
  let maxGapMs = null;
  if (accelTs.length >= 10) {
    const dts = [];
    for (let i = 1; i < accelTs.length; i++) {
      const dt = accelTs[i] - accelTs[i - 1];
      if (dt > 0) dts.push(dt);
    }
    if (dts.length >= 5) {
      const medDt = percentile(dts, 50) || 0;
      const drops = medDt > 0 ? dts.filter((dt) => dt > medDt * 1.5).length : 0;
      dropPct = Number(((drops / dts.length) * 100).toFixed(1));
      maxGapMs = Math.round(maxOf(dts, 0));
    }
  }
  const minStep = calcMinStep(accelAx);
  const dmStep = dmAx.length > 10 ? calcMinStep(dmAx) : null;
  const ahP50 = Number((percentile(ahSamples, 50) ?? 0).toFixed(4));
  const ahP90 = Number((percentile(ahSamples, 90) ?? 0).toFixed(4));
  let gravStd = null;
  if (gravZ.length > 5) {
    const mean = gravZ.reduce((a, b) => a + b, 0) / gravZ.length;
    const v = gravZ.reduce((a, b) => a + (b - mean) ** 2, 0) / gravZ.length;
    gravStd = Number(Math.sqrt(v).toFixed(4));
  }
  const micP50 = micSamples.length ? Number((percentile(micSamples, 50) ?? 0).toFixed(1)) : null;

  let grade = 'High Precision';
  if (Number(minStep) >= 0.05) grade = 'Browser-Quantized';
  else if (ahP90 > 0.25) grade = 'Noisy Mount';
  if (accelAx.length < 20) grade = 'No IMU Signal';

  const suggested = Number(Math.min(0.25, Math.max(0.0, ahP90)).toFixed(2));
  const result = {
    measured_at: new Date().toISOString(),
    hz,
    drop_pct: dropPct,
    max_gap_ms: maxGapMs,
    min_step: minStep,
    dm_step: dmStep,
    ah_p50: ahP50,
    ah_p90: ahP90,
    grav_std: gravStd,
    mic_p50: micP50,
    gps_acc: gpsAcc,
    grade,
    suggested_deadband: suggested
  };
  const msg = $('calStatusMsg');
  let applied = false;
  try {
    if (key !== calibrationKey() || currentView !== 'calibrate') return;
    renderCalibrationResult(result);
    if (hz < 10 || maxGapMs == null || maxGapMs > 1000 || !Number.isFinite(ahP90) || ahP90 > 0.25) {
      msg.textContent = 'Signal missing, interrupted or too noisy. Check the mount and retry while parked. No changes saved.';
    } else {
      await setSetupCalibration(key, result);
      applied = true;
      msg.textContent = 'Calibration applied · ' + suggested.toFixed(2) + ' m/s² for ' + $('calSetup').textContent;
    }
  } catch {
    msg.textContent = 'Could not save calibration. Please retry.';
  } finally {
    calState.running = false;
    btn.disabled = !calibrationKey();
    btn.textContent = 'Calibrate for 15 seconds';
    $('btnClearCalib').disabled = !savedCalibration;
    msg.classList.toggle('text-calm', applied);
    msg.classList.toggle('text-rough', !applied);
    msg.classList.remove('hidden');
  }
}

async function openCompareView() {
  const list = await listJourneys();
  if (list.length < 2) return;
  const selA = $('cmpSelA');
  const selB = $('cmpSelB');
  const optHtml = list.map((j) => {
    const veh = j.mode === 'car' && j.vehicle_name ? ` · ${escapeHtml(j.vehicle_name)}` : '';
    return `<option value="${j.journey_id}">${formatDateTime(j.started_at_iso)}${veh} · ${escapeHtml(j.mode === 'car' ? 'CAR' : transitLabel(j))} (${formatDuration(j.duration_s)})</option>`;
  }).join('');
  selA.innerHTML = optHtml;
  selB.innerHTML = optHtml;
  selA.value = list[1].journey_id;
  selB.value = list[0].journey_id;
  await renderCompare();
  showView('compare');
}

async function renderCompare() {
  const reqId = ++compareReqId;
  const idA = $('cmpSelA').value;
  const idB = $('cmpSelB').value;
  compareSpectrum.set([idA,idB],['Ride A','Ride B']);
  const [resA, resB, accA, grvA, gyrA, locA, accB, grvB, gyrB, locB] = await Promise.all([
    getJourney(idA),
    getJourney(idB),
    getRawStreamRows(idA, 'accel'),
    getRawStreamRows(idA, 'gravity'),
    getRawStreamRows(idA, 'gyro'),
    getRawStreamRows(idA, 'loc'),
    getRawStreamRows(idB, 'accel'),
    getRawStreamRows(idB, 'gravity'),
    getRawStreamRows(idB, 'gyro'),
    getRawStreamRows(idB, 'loc')
  ]);
  if (reqId !== compareReqId || !resA.journey || !resB.journey) return;

  // Forced shared 40 Hz uniform grid + Layer 1 steady-cruise & hump gating for cross-car parity (offloaded to Worker)
  const infra = await loadSgInfra();
  if (reqId !== compareReqId) return;
  let cmp;
  try {
    ({ cmp } = await runWorkerTask('analyzeCompare', {
      journeyA: resA.journey, journeyB: resB.journey,
      accA, grvA, gyrA, locA, accB, grvB, gyrB, locB, meterConfig, infra
    }));
  } catch {
    const fpA = accA.length >= 256 ? computeCarFingerprint(accA, grvA, gyrA, locA, { targetFs: 40, mountPlacement: resA.journey.mount_placement || 'console_rigid', infra }) : null;
    const fpB = accB.length >= 256 ? computeCarFingerprint(accB, grvB, gyrB, locB, { targetFs: 40, mountPlacement: resB.journey.mount_placement || 'console_rigid', infra }) : null;
    cmp = compareJourneys(resA.journey, resB.journey, { fpA, fpB, cfg: meterConfig });
  }
  if (reqId !== compareReqId) return;
  const sumEl = $('cmpSummary');
  if (sumEl) {
    const lines = [cmp.q_delta?.summary, cmp.ride_note].filter(Boolean);
    if (lines.length) {
      const tone = cmp.q_delta?.direction === 'calmer' ? 'calm' : (cmp.q_delta?.direction === 'rougher' ? 'watch' : 'calm');
      sumEl.className = `verdict-card verdict-${tone}`;
      sumEl.innerHTML = lines.map((l) => `<div style="font-size:13px; line-height:1.45;">${l}</div>`).join('');
    } else {
      sumEl.classList.add('hidden');
    }
  }

  const hdr = '<div class="cmp-row cmp-hdr"><span>Metric</span><span>A</span><span>B</span><span>Delta</span></div>';
  const body = cmp.rows.map((r) => `
    <div class="cmp-row">
      <span>${rideText(r.label)}</span>
      <span class="mono ${r.better === 'a' ? 'cmp-better' : ''}">${r.a}</span>
      <span class="mono ${r.better === 'b' ? 'cmp-better' : ''}">${r.b}</span>
      <span class="mono muted">${r.delta}</span>
    </div>`).join('');
  $('cmpTable').innerHTML = hdr + body;
  $('cmpNotes').textContent = cmp.notes.join(' ');

  const maxT = Math.max(
    resA.timeline.length ? resA.timeline[resA.timeline.length - 1].t : 1,
    resB.timeline.length ? resB.timeline[resB.timeline.length - 1].t : 1,
    1
  );
  const toPts = (tl) => tl.map((p) => `${((p.t / maxT) * 320).toFixed(1)},${(76 - (Math.min(100, Math.max(0, p.nausea_proxy)) / 100) * 68).toFixed(1)}`).join(' ');
  const parts = ['<line x1="0" y1="56" x2="320" y2="56" stroke="rgba(52,211,153,0.25)" stroke-dasharray="3,3" stroke-width="1"/>'];
  if (resA.timeline.length > 1) parts.push(`<polyline fill="none" stroke="var(--accent)" stroke-width="2" points="${toPts(resA.timeline)}"/>`);
  if (resB.timeline.length > 1) parts.push(`<polyline fill="none" stroke="var(--watch)" stroke-width="2" stroke-opacity="0.9" points="${toPts(resB.timeline)}"/>`);
  $('cmpSvg').innerHTML = parts.join('');
}

function drawSegmentsMap() {
  const canvas = $('segMapCanvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = cssVar('--canvas-bg');
  ctx.fillRect(0, 0, W, H);

  const allPts = [];
  for (const item of segMapState.withLoc) {
    const clean = item.cleanLoc || item.loc;
    for (let i = 0; i < clean.length; i += 3) allPts.push(clean[i]);
  }
  if (allPts.length < 2) {
    ctx.fillStyle = cssVar('--muted');
    ctx.font = '16px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Record 2+ GPS journeys to visualize shared corridors', W / 2, H / 2);
    return;
  }

  if (segMapState.camZ === null || segMapState.camLat === null) {
    const fit = fitCameraForLocs(allPts, W, H);
    segMapState.camLat = fit.lat;
    segMapState.camLon = fit.lon;
    segMapState.camZ = fit.z;
  }

  const floatZ = Math.max(11, Math.min(18.5, segMapState.camZ));
  const z = Math.max(11, Math.min(18, Math.round(floatZ)));
  const tilePx = 256 * Math.pow(2, floatZ - z);
  const centerTile = latLonToTile(segMapState.camLat, segMapState.camLon, z);
  const ox = W / 2, oy = H / 2;
  const toXY = (lat, lon) => {
    const pt = latLonToTile(lat, lon, z);
    return [ox + (pt.x - centerTile.x) * tilePx, oy + (pt.y - centerTile.y) * tilePx];
  };

  const provider = defaultMapProvider || 'onemap';
  if (provider !== 'offline') {
    drawMapTiles(ctx, {
      provider, z, centerTile, ox, oy, tilePx, W, H, alpha: 0.76,
      onTileReady: () => { if (currentView === 'segments') drawSegmentsMap(); }
    });
  }

  // Faint background paths for all GPS journeys
  ctx.strokeStyle = 'rgba(142, 160, 181, 0.35)';
  ctx.lineWidth = 2;
  for (const item of segMapState.withLoc) {
    const clean = item.cleanLoc || item.loc;
    ctx.beginPath();
    let pen = false;
    for (let i = 0; i < clean.length; i++) {
      const p = clean[i];
      if (i > 0 && (p.t - clean[i - 1].t) > 5) { pen = false; }
      const [x, y] = toXY(p.lat, p.lon);
      if (!pen) { ctx.moveTo(x, y); pen = true; } else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  // Draw discovered shared corridors
  for (const sg of segMapState.segs) {
    const isSel = sg.id === segMapState.selectedId;
    ctx.fillStyle = isSel ? cssVar('--accent') : 'rgba(52, 211, 153, 0.65)';
    for (const [lat, lon] of (sg.cell_coords || [])) {
      const [x, y] = toXY(lat, lon);
      ctx.beginPath();
      ctx.arc(x, y, isSel ? 7 : 5, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

async function renderSegmentsView() {
  const list = await listJourneys();
  const box = $('segList');
  segMapState.names = (await getPref('segNames', {})) || {};
  const locLists = await Promise.all(list.map((j) => getRawStreamRows(j.journey_id, 'loc')));
  const withLoc = [];
  for (let i = 0; i < list.length; i++) {
    const loc = locLists[i];
    if (loc && loc.length >= 2) {
      withLoc.push({ journey_id: list[i].journey_id, loc, cleanLoc: filterAccurateGps(loc) });
    }
  }
  segMapState.withLoc = withLoc;
  const emptyEl = $('segEmptyState');
  const emptyTxt = $('segEmptyText');
  const mapEl = $('segMapCanvas');
  const noteEl = $('segMapNote');
  const tbEl = $('segToolbar');
  if (withLoc.length < 2) {
    segMapState.segs = [];
    if (emptyEl) emptyEl.classList.remove('hidden');
    if (emptyTxt) emptyTxt.textContent = `Found ${withLoc.length} journey(s) with GPS. Record at least 2 journeys with GPS enabled to auto-discover recurring corridors.`;
    if (mapEl) mapEl.classList.add('hidden');
    if (noteEl) noteEl.classList.add('hidden');
    if (tbEl) tbEl.classList.add('hidden');
    box.innerHTML = '';
    return;
  }
  if (emptyEl) emptyEl.classList.add('hidden');
  if (mapEl) mapEl.classList.remove('hidden');
  if (noteEl) noteEl.classList.remove('hidden');
  if (tbEl) tbEl.classList.remove('hidden');
  const segs = discoverSegments(withLoc);
  segMapState.segs = segs;
  segMapState.camLat = null; segMapState.camLon = null; segMapState.camZ = null;
  drawSegmentsMap();
  if (!segs.length) {
    box.innerHTML = '<p class="sub">No shared corridors (~120 m+) overlap yet across your GPS journeys.</p>';
    return;
  }
  box.innerHTML = '';
  for (const sg of segs) {
    const displayName = segMapState.names[sg.id] || sg.id;
    const card = document.createElement('div');
    card.className = `saved-item seg-card ${segMapState.selectedId === sg.id ? 'selected' : ''}`;
    card.innerHTML = `
      <div class="row-between">
        <strong style="white-space:nowrap;">${escapeHtml(displayName)} · ~${sg.approx_length_m}m</strong>
        <button type="button" class="btn-mini seg-ren-btn">Rename</button>
      </div>
      <div class="row-between saved-meta" style="margin-top:2px;">
        <span>${sg.n_trips} journeys · ${sg.cells} cells</span>
        <span class="pill pill-ok">${sg.label}</span>
      </div>`;
    card.addEventListener('click', () => {
      segMapState.selectedId = sg.id;
      if (sg.bounds) {
        const [latMin, latMax, lonMin, lonMax] = sg.bounds;
        const fit = fitCameraForLocs([{ lat: latMin, lon: lonMin }, { lat: latMax, lon: lonMax }], $('segMapCanvas').width, $('segMapCanvas').height);
        segMapState.camLat = fit.lat; segMapState.camLon = fit.lon; segMapState.camZ = Math.min(17.5, fit.z);
      }
      box.querySelectorAll('.seg-card').forEach((c) => c.classList.toggle('selected', c === card));
      drawSegmentsMap();
    });
    card.querySelector('.seg-ren-btn').addEventListener('click', async (ev) => {
      ev.stopPropagation();
      const next = window.prompt(`Rename ${sg.id} locally (e.g. CTE, Home Corridor):`, segMapState.names[sg.id] || '');
      if (next === null) return;
      if (next.trim()) segMapState.names[sg.id] = next.trim();
      else delete segMapState.names[sg.id];
      await savePref('segNames', segMapState.names);
      await renderSegmentsView();
    });
    box.appendChild(card);
  }
}

function drawLabWfCurve() {
  const x = f => 100 * Math.log(f / .05) / Math.log(40);
  const points = Array.from({length:201}, (_, i) => {
    const f = .05 * 40 ** (i / 200);
    return [x(f), 100 - (100 / 1.2) * iso2631WfGain(f)];
  });
  $('labWf').innerHTML = `
    <div class="chart-meta">Weight · 0 to 1.2</div>
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label="Weight is highest around 0.2 Hz and falls toward zero above 1 Hz">
      <polyline points="${points.join(' ')}" stroke="currentColor" vector-effect="non-scaling-stroke" stroke-width="3" fill="none"/>
    </svg>
    <div class="lab-ticks">${[.05,.1,.2,.5,1,2].map(f => `<span style="left:${x(f)}%">${f}</span>`).join('')}</div>
    <div class="chart-meta">Frequency (Hz) · logarithmic scale</div>`;
}

function drawReviewHistogram(timeline) {
  const host = $('revHistogram');
  if (!host) return;
  const {scores, counts} = motionDistribution(timeline);
  if (scores.length < 3) {
    host.textContent = 'Too few motion readings for a distribution.';
    return;
  }
  const peak = Math.max(...counts);
  const pct = n => Math.round(n * 100 / scores.length) + '%';
  const groups = [counts.slice(0,3), counts.slice(3,6), counts.slice(6)];
  host.innerHTML = `
    <div class="lab-key">${groups.map((values,i) =>
      `<span>${['Calm','Watch','Rough'][i]} <b>${pct(values.reduce((a,b)=>a+b))}</b></span>`).join('')}</div>
    <div class="lab-bars" tabindex="0" role="slider" aria-label="Inspect motion score intervals" aria-valuemin="0" aria-valuemax="9">
      ${counts.map((n,i) => `<div><i style="height:${n*100/peak}%"></i><span>${10*i}</span></div>`).join('')}
    </div>
    <output></output>
    <div class="chart-meta">Median Q ${percentile(scores,50).toFixed(1)} · P95 Q ${percentile(scores,95).toFixed(1)}</div>
    <p class="sub optional-tip">Tap a bar to inspect readings. Watch means noticeable motion (30 to under 60 Q). Only passengers can report symptoms.</p>`;
  const bars = host.querySelector('.lab-bars');
  let index;
  function select(i) {
    index = Math.max(0,Math.min(9,i));
    const range = index === 9 ? '90–100' : index*10 + ' to under ' + (index+1)*10;
    const label = 'Q ' + range + ' · ' + counts[index] + ' of ' + scores.length + ' (' + pct(counts[index]) + ')';
    bars.setAttribute('aria-valuenow',index);
    bars.setAttribute('aria-valuetext',label);
    host.querySelector('output').textContent = label;
    Array.from(bars.children).forEach((el,j)=>el.classList.toggle('selected',j===index));
  }
  bars.onclick = event => select(Math.floor((event.clientX-bars.getBoundingClientRect().left)*10/bars.clientWidth));
  bars.onkeydown = event => {
    const next = {Home:0,End:9,ArrowLeft:index-1,ArrowDown:index-1,ArrowRight:index+1,ArrowUp:index+1}[event.key];
    if (Number.isInteger(next)) { event.preventDefault(); select(next); }
  };
  select(counts.indexOf(peak));
}

function drawReviewNoiseChart(timeline) {
  const host = $('revNoise');
  if (!host) return;
  const shift = detectMicRouteShift(timeline);
  if (shift.shifted) {
    host.textContent = 'Microphone levels changed during this ride. Speed groups cannot be compared. ' + shift.note;
    return;
  }
  const edges = [0,2,20,40,60,80,Infinity];
  const pairs = timeline.filter(p => Number.isFinite(p.speed_kmh) && p.speed_kmh >= 0 && Number.isFinite(p.dbfs));
  if (pairs.length < 5) {
    host.textContent = 'Too few paired speed and microphone readings. Recording both GPS and microphone levels enables this chart.';
    return;
  }
  host.innerHTML = 'Median microphone level · uncalibrated dBFS (≠ dBA)' +
    edges.slice(0,-1).map((lo,i) => {
      const hi = edges[i+1];
      const vals = pairs.filter(p=>p.speed_kmh>=lo && p.speed_kmh<hi).map(p=>p.dbfs);
      const med = vals.length >= 2 ? percentile(vals,50) : null;
      const speed = hi === Infinity ? '80+' : lo + '–' + hi;
      return `<div class="lab-level"><span>${speed} km/h</span>
        <div class="vib-track">${med === null ? '' : `<i style="left:${Math.max(0,Math.min(100,100+med))}%"></i>`}</div>
        <span>${med === null ? '—' : med.toFixed(1)}</span></div>`;
    }).join('') + 'Scale −100 to 0 dBFS · — fewer than two readings';
}

function renderQScaleList(container, highlightQ = null) {
  if (!container) return;
  const activeDesc = highlightQ != null ? describeQScore(highlightQ, meterConfig) : null;
  container.innerHTML = QSCORE_ANCHOR_BANDS.map((b) => {
    const isCur = activeDesc && activeDesc.id === b.id;
    const midRate = buildupRatePerMin((b.min + b.max) * 0.5, meterConfig);
    const rateTxt = midRate > 0 ? `~${midRate}%/min` : (b.min === 0 ? 'Recovers' : '0%/min');
    return `
      <div class="q-anchor-row${isCur ? ' active' : ''}">
        <div class="q-anchor-head">
          <span class="mono q-anchor-range text-${b.tone}">${b.min}–${b.max}</span>
          <strong>${b.label}${isCur ? ' · This ride' : ''}</strong>
          <span class="mono muted q-anchor-rate">${rateTxt}</span>
        </div>
        <div class="q-anchor-desc">${b.feel} <span class="muted">· e.g. ${b.anchor}</span></div>
      </div>`;
  }).join('');
}

async function renderPersonalComfortCurve(list) {
  const badge = $('labCalibBadge');
  const body = $('labCalibBody');
  if (!body) return;
  const items = await Promise.all((list || []).filter(j=>!j.is_sample).slice(0, 40).map((j) => getJourney(j.journey_id)));
  const curve = computePersonalComfortCurve(items);
  if (badge) {
    badge.textContent = `${curve.rated_total} rated · ${items.length-curve.rated_total} unrated`;
  }
  if (!curve.has_data && !items.some(x=>x.journey?.passenger_recall)) {
    body.textContent = 'No feedback yet. After a ride, rate the passenger experience in Review. You can recall an approximate onset later.';
    return;
  }
  const tapRows = curve.tap_stats.filter((t) => t.count > 0).map((t) => `
    <div class="calib-row">
      <span>Live tap: <strong>${t.label}</strong> <span class="muted">(n=${t.count})</span></span>
      <span class="mono">30s Q ${t.med_q30 ?? '--'} · 2m Q ${t.med_q120 ?? '--'}</span>
    </div>`).join('');
  const rateRows = curve.rating_stats.filter((r) => r.count > 0).map((r) => `
    <div class="calib-row">
      <span>Post-ride: <strong>${r.label}</strong> <span class="muted">(n=${r.count})</span></span>
      <span class="mono">P50 Q ${r.med_p50 ?? '--'} · P95 ${r.med_p95 ?? '--'}</span>
    </div>`).join('');
  const insightList = curve.insights.length
    ? `<ul class="verdict-list" style="margin-top:8px;">${curve.insights.map((s) => `<li>${s}</li>`).join('')}</ul>`
    : '';
  const recalled = items.filter(x=>Number.isFinite(x.journey?.passenger_recall?.from));
  const pre = recalled.map(x=>passengerReplay(x.journey,x.timeline).q120).filter(Number.isFinite);
  body.innerHTML = `<div class="calib-list">${tapRows}${rateRows}</div>${insightList}
    <p class="sub">${recalled.length} recalled times or intervals · ${pre.length} with two minutes of prior motion${pre.length ? ' · Median ' + percentile(pre,50).toFixed(1) + ' Q' : ''}. Descriptive only. No personal threshold established.</p>`;
}

let pressureList = [];
let pressureRequest = 0;

function resetPressureResult() {
  pressureRequest++;
  $('pressureResults').replaceChildren();
  const ready = $('pressureA').value && $('pressureB').value && $('pressureA').value !== $('pressureB').value;
  $('runPressure').disabled = !ready;
  $('pressureHint').textContent = ready ? 'Uses up to 20 recent confirmed journeys per pressure on this mount.'
    : !$('pressureCar').value ? 'Add a car in Vehicles to compare its journeys.'
    : 'Choose two different recorded pressures. Enter pressure in Record before each drive.';
}

function selectPressureCar() {
  const carId = $('pressureCar').value;
  const rides = pressureList.filter(j => matchLocalCar(j, garageState.cars)?.car_id === carId &&
    !j.in_progress && !j.interrupted && j.source !== 'pwa_simulator');
  const values = pressureValues(rides);
  const mount = $('pressureMount');
  mount.replaceChildren(new Option('Console', 'console_rigid'), new Option('Dash / vent', 'dash_vent'));
  const counts = Array.from(mount.options, option => pressureValues(rides.filter(j =>
    j.mount_confirmed && j.mount_placement === option.value)).length);
  mount.selectedIndex = counts[1] > counts[0] ? 1 : 0;
  for (const field of [$('pressureA'), $('pressureB')]) {
    field.replaceChildren(...values.map(n => new Option(n + ' kPa', String(n))));
    if (!values.length) field.add(new Option('No data',''));
  }
  if (values.length > 1) $('pressureB').selectedIndex = values.length - 1;
  const pending = rides.filter(j => !j.mount_confirmed && Number.isFinite(j.tyre_pressure_kpa));
  $('pressureExcluded').hidden = !pending.length;
  $('pressureExcluded').open = false;
  $('pressureExcluded').querySelector('div').replaceChildren(...pending.map(j => {
    const button = recentRideButton(j);
    button.prepend(j.tyre_pressure_kpa + ' kPa · ');
    return button;
  }));
  resetPressureResult();
}

function initPressureComparison(list) {
  pressureList = list;
  const cars = garageState.cars.filter(car => car.vehicle_name);
  $('pressureCar').replaceChildren(...cars.map(car => new Option(carLabel(car), car.car_id)));
  if (cars.some(car => car.car_id === garageState.active_car_id)) $('pressureCar').value = garageState.active_car_id;
  selectPressureCar();
}

function showPressureComparison(groups, values) {
  const counts = groups.map(g => g.rides.length);
  const [a, b] = groups.map(g => g.card);
  const results = $('pressureResults');
  const hint = $('pressureHint');
  hint.textContent = values.map((v,i) => v + ' kPa · ' + counts[i] + (counts[i] === 1 ? ' journey' : ' journeys')).join('  /  ');
  if (!a.available || !b.available) {
    hint.textContent += '. No comparable pair. Check the mount, try another speed band or record more steady stretches.';
  } else {
    const table = document.createElement('table');
    table.setAttribute('aria-label', 'Scores by tyre pressure in kPa');
    const header = table.createTHead().insertRow();
    for (const value of ['Metric', ...values, 'Change']) {
      const th = document.createElement('th');
      th.scope = 'col';
      th.textContent = value;
      header.append(th);
    }
    const body = table.createTBody();
    function addMetric(label, left, right, samples) {
      const row = body.insertRow();
      const title = document.createElement('th');
      title.scope = 'row';
      title.textContent = label;
      row.append(title);
      [left, right].forEach((value,i) => {
        const cell = row.insertCell();
        cell.textContent = value ?? '—';
        if (samples) {
          const note = document.createElement('small');
          note.textContent = samples[i] + (samples[i] === 1 ? ' ride' : ' rides');
          cell.append(note);
        }
      });
      const delta = right - left;
      row.insertCell().textContent = left == null || right == null ? '—' : (delta > 0 ? '+' : '') + delta;
    }
    for (let i = 0; i < 3; i++) {
      addMetric(a.stats[i].label, a.stats[i].score, b.stats[i].score,
        [a.stats[i].evidence.count, b.stats[i].evidence.count]);
    }
    const full = [a,b].every(c => c.stats.slice(0,3).every(s => s.score != null));
    addMetric('Overall', full ? a.overall : null, full ? b.overall : null);
    results.append(table);
    const note = document.createElement('p');
    note.className = 'sub';
    note.textContent = ([a,b].every(c => c.confidence.tier === 'pooled')
      ? 'Repeated evidence. ' : 'Provisional. Aim for two qualifying rides per metric at each pressure. ') +
      (full ? '' : 'Overall needs all three metrics on both sides. ') +
      'Cornering uses bends across each journey. Routes, loads and tyres may differ. These changes cannot isolate the effect of pressure.';
    results.append(note);
  }
  groups.forEach((group,i) => {
    if (!group.rides.length) return;
    const details = document.createElement('details');
    const summary = document.createElement('summary');
    summary.className = 'acc-summary';
    summary.textContent = values[i] + ' kPa · Contributing journeys';
    details.append(summary, ...group.rides.map(recentRideButton));
    results.append(details);
  });
}

$('pressureCar').onchange = selectPressureCar;
for (const id of ['pressureMount','pressureBand','pressureA','pressureB']) $(id).onchange = resetPressureResult;
$('compareFromCar').onclick = async () => {
  showView('lab');
  await renderLabView();
  $('setupCompare').open = true;
  $('setupCompare').scrollIntoView({ block: 'start' });
};
$('runPressure').onclick = async () => {
  const request = ++pressureRequest;
  const mount = $('pressureMount').value, band = $('pressureBand').value;
  const values = [$('pressureA'), $('pressureB')].map(el => Number(el.value));
  const eligible = pressureList.filter(j => eligibleCarRide(j, garageState.cars, $('pressureCar').value) &&
    j.mount_placement === mount);
  $('runPressure').disabled = true;
  $('pressureResults').replaceChildren();
  $('pressureHint').textContent = 'Checking saved journeys…';
  try {
    const infra = await loadSgInfra();
    const groups = [];
    for (const kpa of values) {
      const entries = [];
      for (const journey of eligible.filter(j => j.tyre_pressure_kpa === kpa).slice(0,20)) {
        if (request !== pressureRequest || currentView !== 'lab') return;
        const fp = await garageFingerprint(journey, infra);
        entries.push({ journey, fp });
      }
      groups.push(pressureGroup(entries, mount, band));
    }
    if (request === pressureRequest) showPressureComparison(groups, values);
  } catch {
    if (request === pressureRequest) $('pressureHint').textContent = 'Could not read saved journeys. Please retry.';
  } finally {
    if (request === pressureRequest) $('runPressure').disabled = false;
  }
};

async function renderLabView(returnJourneyId = null) {
  drawLabWfCurve();
  renderQScaleList($('labQScaleList'), null);
  $('labReturnToTrip')?.classList.toggle('hidden', !returnJourneyId);
  const list = await listJourneys();
  initPressureComparison(list);
  const cmpBtn = $('labCompare');
  const cmpSub = $('labCompareSub');
  if (cmpBtn && cmpSub) {
    cmpBtn.disabled = list.length < 2;
    cmpSub.textContent = list.length < 2
      ? 'Record at least 2 journeys to compare side by side.'
      : `${list.length} saved journeys · Overlay QScore, vibration, and ride metrics`;
  }
  const segSub = $('labSegmentsSub');
  if (segSub) {
    const gpsCount = list.filter((j) => j.sensors_enabled?.gps && (j.stream_stats?.loc?.rows || 0) > 10).length;
    segSub.textContent = gpsCount < 2
      ? 'Record at least 2 GPS journeys to discover recurring corridors.'
      : `${gpsCount} GPS journeys available · Auto-discovered recurring corridors (~60 m cells)`;
  }
  await renderPersonalComfortCurve(list);
}

let garageCardReqId = 0;
let deleteCarArmed = false;
let deleteCarTimer = null;

function getActiveCar() {
  if (!garageState || !Array.isArray(garageState.cars) || !garageState.cars.length) return null;
  return garageState.cars.find((c) => c.car_id === garageState.active_car_id) || garageState.cars[0];
}

function populateGarageForm(car) {
  if (!car) return;
  $('garBrand').value = car.brand || '';
  $('garModel').value = car.model || '';
  $('garVehicle').value = car.vehicle_name || '';
  if ($('garPowertrain')) $('garPowertrain').value = car.powertrain || 'EV';
  if ($('garPlacement')) $('garPlacement').value = car.mount_placement || 'console_rigid';
  $('garTyreSize').value = car.tyre_size || '';
  $('garPressure').value = car.tyre_pressure_kpa ?? '';
  $('garLoad').value = car.load_note || '';
  $('garAvatarBox').setAttribute('aria-label',car.avatar_data_url ? 'Adjust car photo' : 'Upload car photo');
  $('garAvatarBox').classList.toggle('framed',!!car.avatar_crop);
  const img = $('garAvatarImg');
  const ph = $('garAvatarPlaceholder');
  const rmBtn = $('btnRemoveAvatar');
  if (img && ph) {
    if (car.avatar_data_url) {
      img.src = car.avatar_data_url;
      img.classList.remove('hidden');
      ph.classList.add('hidden');
      rmBtn?.classList.remove('hidden');
    } else {
      img.removeAttribute('src');
      img.classList.add('hidden');
      ph.classList.remove('hidden');
      rmBtn?.classList.add('hidden');
    }
  }
  const delBtn = $('btnDeleteCar');
  if (delBtn) {
    delBtn.classList.toggle('hidden', (garageState?.cars?.length || 0) <= 1);
    deleteCarArmed = false;
    delBtn.textContent = 'Delete Car';
  }
}

let collectionMode = 'car';

function collectionTile(mode, name, count, active, car = null) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'ride-tile';
  btn.dataset.ride = mode;
  btn.classList.toggle('active',active);
  btn.setAttribute('aria-pressed',String(active));
  if (car?.avatar_data_url) {
    const photo = document.createElement('img');
    photo.src = car.avatar_tile || car.avatar_data_url;
    photo.classList.toggle('framed',!!car.avatar_tile);
    photo.alt = '';
    btn.append(photo);
  } else {
    const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
    const use = document.createElementNS(svg.namespaceURI,'use');
    svg.setAttribute('aria-hidden','true');
    use.setAttribute('href','#ride-' + mode);
    svg.append(use);
    btn.append(svg);
  }
  const title = document.createElement('strong');
  title.textContent = name;
  const total = document.createElement('small');
  total.textContent = count + (count === 1 ? ' journey' : ' journeys');
  btn.append(title,total);
  btn.title = name;
  return btn;
}

function renderGarageCarChips(allJourneys = []) {
  const box = $('garCarChips');
  const cars = garageState.cars;
  const rides = allJourneys.filter(j => !j.is_sample && !j.in_progress && j.source !== 'pwa_simulator');
  const counts = new Map();
  for (const j of rides) {
    const id = matchLocalCar(j,cars)?.car_id;
    if (id) counts.set(id,(counts.get(id) || 0) + 1);
  }
  const total = cars.filter(c => c.vehicle_name).length;
  $('collectionCount').textContent = total + (total === 1 ? ' saved car' : ' saved cars') +
    ' · ' + rides.length + (rides.length === 1 ? ' journey' : ' journeys');
  box.replaceChildren();
  $('ridesModes').replaceChildren(box);
  for (const car of cars) {
    const current = car.car_id === garageState.active_car_id;
    const btn = collectionTile('car',car.vehicle_name ? carLabel(car) : 'My cars',
      counts.get(car.car_id) || 0,current && collectionMode === 'car',car);
    btn.onclick = async () => {
      collectionMode = 'car';
      if (!current) {
        await selectRecordingCar(car);
        await openGarageView(false);
      } else renderTransitHome(allJourneys);
    };
    box.append(btn);
  }
  for (const mode of ['bus','train']) {
    const btn = collectionTile(mode,mode === 'bus' ? 'Bus' : 'MRT',
      rides.filter(j => j.mode === mode).length,collectionMode === mode);
    btn.onclick = () => {
      collectionMode = mode;
      renderTransitHome(allJourneys);
    };
    $('ridesModes').append(btn);
  }

  // Offer 1-tap add for any vehicle_name tagged on rides that isn't in Garage yet
  const discBox = $('garDiscoveredRow');
  if (discBox) {
    const known = new Set(garageState.cars.map((c) => (c.vehicle_name || '').trim().toLowerCase()));
    const missing = [];
    for (const j of allJourneys) {
      if (j.is_sample || j.is_test_car || j.mode !== 'car' || j.car_id) continue;
      const vn = (j.vehicle_name || '').trim();
      if (vn && !known.has(vn.toLowerCase()) && !missing.some((m) => m.toLowerCase() === vn.toLowerCase())) {
        missing.push(vn);
      }
    }
    if (missing.length) {
      discBox.classList.remove('hidden');
      discBox.innerHTML = '';
      for (const name of missing.slice(0, 4)) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'car-chip car-chip-add';
        b.textContent = `+ Add "${name}" from rides`;
        b.addEventListener('click', async () => {
          const id = `car_${Date.now().toString(36)}`;
          garageState.cars.push({
            car_id: id,
            vehicle_name: name,
            powertrain: 'EV',
            mount_placement: 'console_rigid',
            tyre_size: '',
            tyre_pressure_kpa: null,
            load_note: '',
            avatar_data_url: null,
            loadouts: [{ epoch_id: `lo_${Date.now().toString(36)}`, label: 'Stock Loadout', started_at_iso: new Date().toISOString() }],
            active_loadout_id: null
          });
          garageState.active_car_id = id;
          garageState = await saveGarageState(garageState);
          await openGarageView(false);
        });
        discBox.appendChild(b);
      }
    } else {
      discBox.classList.add('hidden');
    }
  }
}

let garageCardCacheMem = null;
let lastGarageCard = null;

function paintGarageStatCard(card) {
  lastGarageCard = card;
  $('previewVehicle').disabled = !card.available;
  $('garStatCard').classList.toggle('no-evidence',!card.available);
  $('garCardConf').textContent = card.confidence.label;
  $('garCardConf').className = `pill pill-tap ${card.confidence.tier === 'pooled' ? 'pill-ok' : (card.confidence.tier === 'none' ? '' : 'pill-watch')}`;
  $('garCardOverall').textContent = card.overall != null ? `${card.overall}` : '--';
  $('garCardClass').textContent = card.available
    ? (card.confidence.tier === 'pooled' ? 'Pooled ride comfort' : 'Provisional · limited evidence')
    : (card.n_excluded_loose > 0
      ? `${card.n_excluded_loose} ride${card.n_excluded_loose === 1 ? '' : 's'} excluded (loose/handheld mount) — record on a rigid console to unlock.`
      : 'Scores need a confirmed rigid mount and enough moving data.');

  if (card.available && card.confidence.tier !== 'pooled') {
    const gaps = card.stats.filter(st => st.evidence && st.evidence.count < 2);
    $('garCardClass').textContent += gaps.length
      ? ' · Needs repeat evidence for ' + gaps.map(st => st.label).join(' and ')
      : ' · Metrics cover different mounts or speed bands';
    if (experience.showTips) $('garCardClass').textContent += ' · Use the same mount on comparable drives.';
  }
  if (card.legacyMount && card.available) $('garCardClass').textContent += ' · Some mount settings may have been preselected';
  if (card.legacyCount) $('garCardClass').textContent += ' · ' + card.legacyCount + ' incompatible archives excluded';
  const stationary = card.stats.find(st => st.id === 'idle');
  $('idleDetail').textContent = stationary?.score != null ? 'Idle Serenity · ' + stationary.score + ' / 100' : 'Idle Serenity · needs stopped windows';
  $('idleDetail').hidden = !card.available;
  if (card.stats.length) {
    $('garCardBars').innerHTML = card.stats.filter(st => ['composure','corner','isolation'].includes(st.id)).map((st) => {
      if (st.locked) {
        return `
          <button type="button" class="stat-bar-row stat-bar-tap stat-bar-locked" data-gar-info="${st.id}">
            <div class="stat-bar-top">
              <span>${st.label} <span class="kpi-info-dot" aria-hidden="true">ⓘ</span></span>
              <span class="mono muted">🔒 Locked</span>
            </div>
            <div class="stat-bar-track"><div class="stat-bar-fill stat-fill-locked" style="width:0%"></div></div>
            <div class="stat-bar-sub">${escapeHtml(st.detail.replace('1 rides','1 ride'))}</div>
          </button>`;
      }
      const w = st.score != null ? Math.max(0, Math.min(100, st.score)) : 0;
      return `
        <button type="button" class="stat-bar-row stat-bar-tap" data-gar-info="${st.id}">
          <div class="stat-bar-top">
            <span>${st.label} <span class="kpi-info-dot" aria-hidden="true">ⓘ</span></span>
            <span class="mono stat-bar-num text-${st.tone}">${st.score != null ? st.score : '--'}</span>
          </div>
          <div class="sub metric-evidence">${st.evidence.label} · ${st.evidence.count} comparable ${st.evidence.count === 1 ? "ride" : "rides"}</div>
          <div class="stat-bar-track"><div class="stat-bar-fill stat-fill-${st.tone}" style="width:${w}%"></div></div>
          <div class="stat-bar-sub">${escapeHtml(st.detail.replace('1 rides','1 ride'))}</div>
        </button>`;
    }).join('');
  } else {
    $('garCardBars').innerHTML = '';
  }

  const regBox = $('garRegimes');
  if (regBox) {
    if (card.regimes?.length) {
      regBox.innerHTML = `
        <div class="regime-hdr">
          <span>Speed-Band Composure</span>
          <span class="regime-arch">${escapeHtml(card.archetype || 'Building Speed Profile')}</span>
        </div>
        <div class="regime-strip">
          ${card.regimes.map((rg) => `
            <button type="button" class="regime-cell" data-gar-info="regimes" data-regime-id="${rg.id}" aria-label="${escapeHtml(rg.label)} ${escapeHtml(rg.speed_band)} ${escapeHtml(rg.status)}">
              <div class="regime-top">
                <span class="regime-lbl">${escapeHtml(rg.label)}</span>
                <strong class="mono regime-score text-${rg.tone}">${rg.score != null ? rg.score : '--'}</strong>
              </div>
              <div class="regime-status text-${rg.tone}">${escapeHtml(rg.status)}</div>
              <div class="mono regime-sub">${escapeHtml(rg.detail)}</div>
            </button>`).join('')}
        </div>`;
      regBox.classList.remove('hidden');
    } else {
      regBox.innerHTML = '';
      regBox.classList.add('hidden');
    }
  }

  const readyBox = $('garReadiness');
  if (readyBox) {
    if (card.readiness?.bands?.length) {
      readyBox.innerHTML = card.readiness.bands.map((b) => `
        <button type="button" class="readiness-cell" data-gar-info="confidence">
          <span>${escapeHtml(b.label)}</span>
          <strong class="mono">${b.actual}</strong>
        </button>`).join('');
      readyBox.classList.remove('hidden');
    } else {
      readyBox.innerHTML = '';
      readyBox.classList.add('hidden');
    }
  }

  const exclNote = card.n_excluded_loose > 0 ? ` · ${card.n_excluded_loose} loose-mount excluded` : '';
  $('garCardFooter').textContent = `Quease-o-meter · 40 Hz chassis proxy · ${card.n_rigid} rigid ride${card.n_rigid === 1 ? '' : 's'}${exclNote}`;
}

for (const link of document.querySelectorAll('[data-guide]')) {
  link.onclick = async () => {
    const fromReview = currentView === 'review' && activeReviewId;
    const journeyId = fromReview ? activeReviewId : null;
    if (fromReview) {
      const playhead = pbState.time;
      history.replaceState({ view: 'review', journeyId: activeReviewId, playhead }, '', '#review');
    }
    closeScoreExplainer();
    showView('lab');
    $('labGuide').open = true;
    const target = $('guide-' + link.dataset.guide);
    for (const section of $('labGuide').querySelectorAll('details')) section.open = section === target;
    target.querySelector('summary').focus({preventScroll:true});
    await renderLabView(journeyId);
    if (currentView === 'lab' && target.open) target.scrollIntoView({block:'start'});
  };
}

function closeScoreExplainer() {
  $('scoreInfoModal')?.classList.add('hidden');
}

function openScoreExplainer(metricId, { score = null, unit = '', detail = '', card = null } = {}) {
  const modal = $('scoreInfoModal');
  if (!modal) return;
  $('scoreGuide').dataset.guide = ['composure','corner','isolation','overall','confidence'].includes(metricId)
    ? metricId : ['calm','p50q'].includes(metricId) ? 'motion' : 'confidence';
  const titleEl = $('scoreInfoTitle');
  const curEl = $('scoreInfoCurrent');
  const sumEl = $('scoreInfoSummary');
  const bandsEl = $('scoreInfoBands');
  const cavEl = $('scoreInfoCaveat');

  if (metricId === 'confidence') {
    const r = card?.readiness;
    titleEl.textContent='Evidence coverage';
    curEl.textContent=card?.confidence.label||'No data';
    curEl.classList.remove('hidden');
    sumEl.textContent='Each metric shows its largest comparable group. Pooled requires two rides per metric on one mount, with steady data in one speed band for Composure and Refinement. Scores still include all eligible measurements.';
    bandsEl.innerHTML=(r?.bands||[]).map(b=>`<div class="calib-row"><strong>${b.label}</strong><span>${b.actual} ${b.unit}</span></div>`).join('');
    const impact = r?.newestRide;
    if (impact) {
      const intro = impact.sameMetrics
        ? 'Comfort ' + impact.without + ' → ' + impact.withRide
        : 'Available metrics changed, so the overall scores use different weights.';
      const rows = impact.changes.map(row => row.label + ' ' + (row.without ?? 'missing') + ' → ' + (row.withRide ?? 'missing'));
      const note = document.createElement('p');
      note.textContent = 'Without → with newest eligible ride · ' + [intro, ...rows].join(' · ') +
        '. This compares the current rides only.';
      bandsEl.append(note);
    }
    cavEl.textContent='Cornering · '+(r?.cornerRides||0)+' journeys with candidate bends. '+
      (r?.cornerRange?'Leaving one scored ride out gives '+r.cornerRange.join('–')+' points. ':'')+
      'Isolation sources · '+(r?.sources?.join(', ')||'none');
    modal.classList.remove('hidden');
    return;
  }

  const info = SCORE_EXPLAINERS[metricId];
  if (!info) return;
  titleEl.textContent = rideText(info.title);
  sumEl.textContent = info.summary;
  cavEl.textContent = rideText(info.caveat);

  const numScore = score != null && Number.isFinite(Number(score)) ? Number(score) : null;
  if (numScore != null) {
    const activeBand = info.bands.find((b) => numScore >= b.min && numScore <= b.max);
    const bandLbl = activeBand ? activeBand.label : '';
    const extraDetail = detail && detail.trim().toLowerCase() !== bandLbl.trim().toLowerCase() ? detail : '';
    curEl.innerHTML = `
      <div>
        <div class="kpi-lbl">Current Score</div>
        <div class="mono" style="font-size:22px; font-weight:700;">${Math.round(numScore)}${escapeHtml(unit)}</div>
      </div>
      <div class="sub" style="margin:0; text-align:right;">
        <strong>${escapeHtml(bandLbl)}</strong>${extraDetail ? `<br/>${escapeHtml(extraDetail)}` : ''}
      </div>`;
    curEl.classList.remove('hidden');
  } else {
    curEl.innerHTML = '';
    curEl.classList.add('hidden');
  }

  bandsEl.innerHTML = info.bands.map((b) => {
    const isCur = numScore != null && numScore >= b.min && numScore <= b.max;
    return `
      <div class="score-band-row${isCur ? ' active' : ''}">
        <div class="row-between">
          <strong>${escapeHtml(b.label)}${isCur ? ' · Current' : ''}</strong>
          <span class="mono">${escapeHtml(b.range)}</span>
        </div>
        <div class="row-between" style="margin-top:2px; font-size:11px; color:var(--muted);">
          <span>${escapeHtml(b.feel)}</span>
          ${b.ref ? `<span class="mono">${escapeHtml(b.ref)}</span>` : ''}
        </div>
      </div>`;
  }).join('');

  modal.classList.remove('hidden');
}

async function garageFingerprint(j, infra) {
  if (j.raw_imu_archived) {
    const stored = j.archived_garage || j.archived_fingerprint;
    return stored?.metric_version === 2 && stored.target_fs_hz === 40 &&
      stored.mount_placement === j.mount_placement ? stored : null;
  }
  const [acc, grv, gyr, loc] = await Promise.all(['accel','gravity','gyro','loc'].map(
    stream => getRawStreamRows(j.journey_id, stream)));
  if (acc.length < 256) return null;
  return computeCarFingerprint(acc, grv, gyr, loc, { targetFs: 40, mountPlacement: j.mount_placement, infra });
}

async function renderGarageStatCard(car, allJourneys = null) {
  if (!car) return;
  const reqId = ++garageCardReqId;
  $('garCardName').textContent = carLabel(car);
  lastGarageCard = null;
  $('idleDetail').hidden = true;
  $('previewVehicle').disabled = true;
  $('garStatCard').classList.remove('no-evidence');
  $('garCardBars').replaceChildren();
  $('garCardOverall').textContent = '—';
  $('garCardClass').textContent = 'Checking eligible rides…';
  $('garCardConf').textContent = 'Loading';
  $('garCardFooter').textContent = '';
  $('garRegimes').classList.add('hidden');
  $('garReadiness').classList.add('hidden');
  const identity = [car.brand,car.model].filter(Boolean).join(' ');
  $('garCardSpec').textContent = identity && identity !== car.vehicle_name ? identity : 'Ride comfort · phone estimates';

  const list = allJourneys || await listJourneys();
  if (reqId !== garageCardReqId) return;
  const targetName = 'local:' + car.car_id;
  const matching = list.filter(j => eligibleCarRide(j, garageState.cars, car.car_id)).slice(0, 20);
  const sig = `fixed-v7|${experimental}|` + matching.map(j => [j.journey_id,j.mount_placement,j.mount_confirmation_source,j.raw_imu_archived,j.summary?.timeline_metric_version].join(':')).join('|');

  if (!garageCardCacheMem) {
    garageCardCacheMem = (await getPref('garageStatCardCache_v10', {})) || {};
  }
  if (reqId !== garageCardReqId) return;
  const cached = garageCardCacheMem[targetName];
  if (cached && cached.sig === sig && cached.card) {
    paintGarageStatCard(cached.card);
    return;
  }

  $('garCardConf').textContent = 'Analyzing…';
  $('garCardOverall').textContent = '--';
  $('garCardClass').textContent = 'Pooling rigid-mount steady-cruise rides…';
  $('garCardBars').innerHTML = '';
  $('garRegimes')?.classList.add('hidden');
  $('garReadiness')?.classList.add('hidden');

  const infra = await loadSgInfra();
  const fps = [];
  let legacyCount=0;
  for (const j of matching) {
    if (reqId !== garageCardReqId) return;
    const fp = await garageFingerprint(j, infra);
    if (fp) fps.push(fp);
    else if (j.raw_imu_archived) legacyCount++;
  }
  if (reqId !== garageCardReqId) return;

  const card = computeVehicleStatCard(fps, { newestFirst: true });
  card.legacyMount = matching.some(j => !['manual','post_trip'].includes(j.mount_confirmation_source));
  card.legacyCount=legacyCount;
  garageCardCacheMem[targetName] = { sig, card };
  savePref('garageStatCardCache_v10', garageCardCacheMem).catch(() => {});
  paintGarageStatCard(card);
}

let readTransit = () => null;
let rememberedTransit = {};
let transitDraft = false;
function prepareTransit(mode) {
  const {latest,previous} = rememberedTransit[mode] || {latest:null,previous:[]};
  const select = $('previousRide');
  select.replaceChildren(new Option('Start blank',''));
  previous.forEach((transit,i) => {
    const label = transitLabel({mode,transit});
    select.add(new Option((transit === latest ? 'Last ride · ' : '') + label,String(i)));
  });
  $('transitMemory').classList.toggle('hidden',!previous.length);
  function fill(details) {
    readTransit = transitFields($('transitFields'),mode,details);
    $('transitReminder').classList.toggle('hidden',!details);
  }
  select.value = latest ? '0' : '';
  fill(latest);
  transitDraft = false;
  select.onchange = () => {
    fill(select.value === '' ? null : previous[Number(select.value)]);
    transitDraft = true;
  };
  $('transitFields').oninput = () => {
    transitDraft = true;
    select.selectedIndex = -1;
    $('transitReminder').classList.add('hidden');
  };
}

function renderTransitHome(journeys) {
  const transit = collectionMode !== 'car';
  $('view-garage').classList.toggle('transit',transit);
  $('transitHome').classList.toggle('hidden',!transit);
  for (const btn of $('ridesModes').querySelectorAll('[data-ride]')) {
    const active = btn.dataset.ride === collectionMode && (transit ||
      btn === $('garCarChips').children[garageState.cars.indexOf(getActiveCar())]);
    btn.classList.toggle('active',active);
    btn.setAttribute('aria-pressed',String(active));
    if (active && currentView === 'garage') btn.scrollIntoView({block:'nearest',inline:'nearest'});
  }
  if (!transit) return;
  const bus = collectionMode === 'bus';
  $('transitHeading').textContent = bus ? 'Bus collection' : 'MRT collection';
  $('recordTransit').textContent = bus ? 'Record a bus journey' : 'Record an MRT journey';
  const list = $('recentTransit');
  list.replaceChildren();
  const groups = new Map();
  for (const j of journeys) {
    if (j.mode !== collectionMode || j.is_sample || j.in_progress || j.source === 'pwa_simulator') continue;
    const label = transitLabel(j);
    if (!groups.has(label)) groups.set(label,[]);
    groups.get(label).push(j);
  }
  $('transitHint').textContent = groups.size
    ? 'Open a ride to review its journeys and passenger feedback.'
    : bus ? 'Your bus journeys will appear here by service and vehicle details.'
      : 'Your train journeys will appear here by line and train details.';
  for (const [label,rides] of groups) {
    const item = document.createElement('details');
    const title = document.createElement('summary');
    title.textContent = label + ' · ' + rides.length + (rides.length === 1 ? ' journey' : ' journeys');
    item.append(title);
    for (const ride of rides) item.append(recentRideButton(ride));
    list.append(item);
  }
}

function recentRideButton(ride) {
  const button = document.createElement('button');
  button.className = 'btn-secondary';
  button.textContent = formatDateTime(ride.started_at_iso) + ' · ' + formatDuration(ride.duration_s);
  const rating = ride.comfort_feedback?.value;
  if (rating || (experience.motionFocus && ride.passenger_rating)) {
    const feedback = document.createElement('small');
    feedback.textContent = [rating ? 'Comfort ' + rating + '/5' : '',
      experience.motionFocus && ride.passenger_rating ? 'Reported · ' + ride.passenger_rating : ''].filter(Boolean).join(' · ');
    button.append(feedback);
  }
  button.onclick = () => openReview(ride.journey_id);
  return button;
}

// One ride per worker task. Failed or interrupted updates stay eligible on next launch.
async function updateSavedTimelines() {
  let changed = 0;
  for (const item of (await listJourneys()).filter(needsTimelineUpdate)) {
    if (activeSession) break;
    const id = item.journey_id;
    try {
      const { journey, timeline } = await getJourney(id);
      if (!needsTimelineUpdate(journey)) continue;
      const [accel, gravity] = await Promise.all([
        getRawStreamRows(id, 'accel'), getRawStreamRows(id, 'gravity')
      ]);
      if (activeSession) break;
      const update = await runWorkerTask('updateTimeline', { journey, timeline, accel, gravity });
      if (activeSession) break;
      if (update && await commitTimelineUpdate(journey, update, () => !activeSession)) changed++;
    } catch {
      console.warn('Saved ride update deferred. Original results retained.');
    }
  }
  if (changed && !activeSession) {
    garageCardCacheMem = null;
    await renderSavedList();
    $('timelineUpdateNotice').textContent = changed === 1
      ? 'Updated motion calculations for one saved journey.'
      : `Updated motion calculations for ${changed} saved journeys.`;
  }
}


function showTransitReview(journey) {
  const panel = $('transitReview');
  panel.open = false;
  panel.classList.toggle('hidden',journey.mode === 'car');
  if (journey.mode === 'car') return;
  const read = transitFields($('editTransitFields'),journey.mode,journey.transit);
  const label = () => { $('transitName').textContent = transitLabel(journey) + ' · Edit details'; };
  label();
  $('transitStatus').textContent = '';
  $('saveTransit').onclick = async () => {
    await storeFeedback({transit:read()});
    if (journey !== feedbackJourney) return;
    label();
    $('transitStatus').textContent = 'Saved on this device';
  };
}

function renderGarageHome(car, journeys) {
  const empty = !car.vehicle_name;
  const rides = journeys.filter(j => j.source !== 'pwa_simulator' && !j.in_progress &&
    matchLocalCar(j, garageState.cars)?.car_id === car.car_id);
  $('firstSetup').classList.toggle('hidden',!empty);
  $('btnAddCar').classList.toggle('hidden',empty);
  $('garageRecord').disabled = empty;
  $('garageRecord').classList.toggle('hidden',empty);
  $('garageRecord').querySelector('span').textContent = rides.length ? 'Record a journey' : 'Record your first journey';
  $('garageLearn').open = false;
  $('garStatCard').classList.toggle('hidden',empty);
  $('compareFromCar').classList.toggle('hidden', empty);
  const pressures = pressureValues(rides);
  $('carPressures').textContent = pressures.length ? pressures.join(' · ') + ' kPa recorded' : 'Tyre pressure by journey';
  $('garageEdit').open = false;
  $('garageEdit').classList.toggle('hidden',empty && garageState.cars.length === 1);
  const recent = $('garageRecent');
  recent.replaceChildren();
  recent.classList.toggle('hidden', !rides.length);
  if (!rides.length) return;
  const title = document.createElement('h2');
  title.textContent = 'Recent journeys';
  recent.append(title);
  for (const ride of rides.slice(0,3)) recent.append(recentRideButton(ride));
}

async function selectRecordingCar(car) {
  garageState.active_car_id = car.car_id;
  garageState = await saveGarageState(garageState);
  skipCar = false;
  $('selPlacement').value = car.mount_placement;
  $('chkMount').checked = false;
  $('chkMount').disabled = !['console_rigid','dash_vent'].includes(car.mount_placement);
  if (selectedMode === 'car') $('mountTip').innerHTML = PLACEMENT_HINTS[car.mount_placement] || MOUNT_HINTS.car;
  updateGarageSummaries();
}

function startFromGarage(skip) {
  skipCar = skip;
  document.querySelector('[data-mode="car"]').click();
  updateGarageSummaries();
  showView('setup');
  window.scrollTo(0,0);
}
$('garageRecord').onclick = () => startFromGarage(false);
$('skipVehicle').onclick = () => startFromGarage(true);

async function openGarageView(push = true) {
  garageState = await getGarageState();
  const car = getActiveCar();
  skipCar = false;
  updateGarageSummaries();
  $('view-garage').classList.remove('linked-car');
  $('garAvatarBox').disabled = false;
  $('selPlacement').value = car.mount_placement;
  $('chkMount').checked = false;
  $('chkMount').disabled = !['console_rigid','dash_vent'].includes(car.mount_placement);
  if (selectedMode === 'car' && PLACEMENT_HINTS[car.mount_placement]) $('mountTip').innerHTML = PLACEMENT_HINTS[car.mount_placement];
  populateGarageForm(car);
  $('garMsg').classList.add('hidden');
  const allJourneys = await listJourneys();
  renderGarageCarChips(allJourneys);
  renderGarageEpochs();
  renderTransitHome(allJourneys);
  renderGarageHome(car,allJourneys);
  showView('garage', { push });
  $('ridesModes').querySelector('.active')?.scrollIntoView({block:'nearest',inline:'nearest'});
  window.scrollTo(0,0);
  await renderGarageStatCard(car, allJourneys);
}

function renderGarageEpochs() {
  const box = $('garEpochList');
  const car = getActiveCar();
  const loadouts = car?.loadouts || garageState?.epochs || [];
  const activeId = car?.active_loadout_id || garageState?.active_epoch_id;
  const activeEp = loadouts.find((e) => e.epoch_id === activeId);
  $('garActivePill').textContent = activeEp ? activeEp.label : 'None';
  box.innerHTML = '';
  for (const ep of loadouts) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `epoch-item ${ep.epoch_id === activeId ? 'active' : ''}`;
    btn.innerHTML = `
      <div class="row-between">
        <strong>${escapeHtml(ep.label)}</strong>
        <span class="${ep.epoch_id === activeId ? 'pill pill-ok' : 'sub'}" style="margin:0;">${ep.epoch_id === activeId ? 'Active' : 'Select'}</span>
      </div>
      <div class="saved-meta">Started <span class="mono">${formatDateTime(ep.started_at_iso)}</span></div>`;
    btn.addEventListener('click', async () => {
      if (car) car.active_loadout_id = ep.epoch_id;
      garageState.active_epoch_id = ep.epoch_id;
      garageState = await saveGarageState(garageState);
      renderGarageEpochs();
      updateGarageSummaries();
      const curCar = getActiveCar();
      if (curCar) $('garCardLoadout').textContent = `Loadout: ${ep.label}`;
    });
    box.appendChild(btn);
  }
}

function detectSensitivityPreset(cfg) {
  for (const [key, p] of Object.entries(SENSITIVITY_PRESETS)) {
    if (Math.abs((cfg.puke_threshold ?? 38) - p.puke_threshold) < 0.5 &&
        Math.abs((cfg.puke_rate_per_s ?? 0.35) - p.puke_rate_per_s) < 0.02 &&
        Math.abs((cfg.puke_recovery_tau_s ?? 900) - p.puke_recovery_tau_s) < 30) {
      return key;
    }
  }
  return 'custom';
}

function syncSensitivitySliderLabels() {
  $('lblThrVal').textContent = `${$('setPukeThr').value} Q`;
  $('lblRateVal').textContent = `${Number($('setPukeRate').value).toFixed(2)} /s`;
  $('lblTauVal').textContent = `${$('setPukeTau').value} min`;
}

async function openSettingsView(push = true) {
  $('setSensitivity').value = detectSensitivityPreset(meterConfig);
  $('setPukeThr').value = Math.round(meterConfig.puke_threshold ?? 38);
  $('setPukeRate').value = (meterConfig.puke_rate_per_s ?? 0.35).toFixed(2);
  $('setPukeTau').value = Math.round((meterConfig.puke_recovery_tau_s ?? 900) / 60);
  syncSensitivitySliderLabels();

  $('setMapProvider').value = defaultMapProvider;
  $('setThemeSel').value = themePref;
  if ($('setDateFmt')) $('setDateFmt').value = dateFmtPref;
  if ($('setDurFmt')) $('setDurFmt').value = durFmtPref;
  if ($('setHudDial')) $('setHudDial').value = hudDialPref;
  if ($('setAutoDim')) $('setAutoDim').value = autoDimPref;
  updateGarageSummaries();
  updateHomeCalibBadge();
  await readPwaMeta();
  renderPwaStatus();
  $('setDriverStyle').checked = driverStyleEnabled;
  $('setFastEma').value = meterConfig.fast_ema_s;
  $('setSlowEma').value = meterConfig.slow_ema_s;
  $('setJerkScale').value = meterConfig.jerk_scale_ms3;
  $('setSwayScale').value = meterConfig.sway_scale_ms2;
  $('setDeadband').value = (meterConfig.noise_deadband_ms2 ?? 0).toFixed(2);
  $('setMsg').classList.add('hidden');
  const est = await getStorageEstimate();
  $('setQuota').textContent = est.supported
    ? `${formatBytes(est.usageBytes)} / ${formatBytes(est.quotaBytes)} (${est.persisted ? 'persisted' : 'temp'})`
    : 'N/A';
  showView('settings', { push });
}

async function exportActiveReviewZip(opts = {}) {
  if (!activeReviewId) return;
  const { journey } = await getJourney(activeReviewId);
  if (!journey) return;
  const includeImu = opts.includeImu !== false;
  const gpsMode = opts.gpsMode || (opts.includeGps === false ? 'none' : 'full');
  const includeMic = opts.includeMic !== false;
  const includeAnnotations = opts.includeAnnotations !== false;

  const [accel, gravity, gyro, loc, mic] = await Promise.all([
    includeImu ? getRawStreamRows(activeReviewId, 'accel') : Promise.resolve([]),
    includeImu ? getRawStreamRows(activeReviewId, 'gravity') : Promise.resolve([]),
    includeImu ? getRawStreamRows(activeReviewId, 'gyro') : Promise.resolve([]),
    gpsMode !== 'none' ? getRawStreamRows(activeReviewId, 'loc') : Promise.resolve([]),
    includeMic ? getRawStreamRows(activeReviewId, 'mic') : Promise.resolve([])
  ]);
  const zipOpts = {
    includeImu,
    gpsMode,
    includeMic,
    includeAnnotations,
    fingerprint: lastReviewData?.fingerprint || null
  };
  let blob;
  try {
    ({ blob } = await runWorkerTask('exportZip', {
      journey,
      streams: { accel, gravity, gyro, loc, mic },
      annotations: journey.annotations || [],
      options: zipOpts
    }));
  } catch {
    blob = await buildSensorLoggerZipAsync(
      journey,
      { accel, gravity, gyro, loc, mic },
      journey.annotations || [],
      zipOpts
    );
  }
  const stamp = localFilenameStamp(journey.started_at_iso);
  const suffix = gpsMode === 'none' ? '_no-gps' : (gpsMode === 'speed_only' ? '_speed-only' : '');
  const filename = `queaseometer_${stamp}${suffix}.zip`;
  triggerDownload(blob, filename);
  const msg = $('exportMsg');
  msg.textContent = `Exported ${filename} (${formatBytes(blob.size)})`;
  msg.classList.remove('hidden');
}

function wrapCanvasLines(ctx, text, maxW) {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width > maxW && line) {
      lines.push(line);
      line = w;
    } else {
      line = test;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

async function renderRideShareCardBlob(data) {
  const { journey, timeline, fingerprint, rideIso } = data;
  const verdict = rideCardFinding(data);
  const W = 1080;
  const H = 1350;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  // Branded dark midnight-blue background
  const bgGrad = ctx.createLinearGradient(0, 0, 0, H);
  bgGrad.addColorStop(0, '#061d35');
  bgGrad.addColorStop(1, '#0b1829');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, W, H);

  // Subtle top accent bar
  ctx.fillStyle = '#38bdf8';
  ctx.fillRect(0, 0, W, 10);

  const pad = 64;
  const innerW = W - pad * 2;
  let y = 78;

  // Header brand + date
  ctx.fillStyle = '#38bdf8';
  ctx.font = '700 24px system-ui, -apple-system, sans-serif';
  ctx.fillText('QUEASE-O-METER', pad, y);
  ctx.fillStyle = '#94a3b8';
  ctx.font = '600 24px ui-monospace, SFMono-Regular, monospace';
  ctx.textAlign = 'right';
  ctx.fillText(formatDateTime(journey.started_at_iso), W - pad, y);
  ctx.textAlign = 'left';

  y += 52;
  const vehicle = journey.mode === 'car'
    ? (journey.vehicle_name || 'Car')
    : (journey.mode[0].toUpperCase() + journey.mode.slice(1));
  ctx.fillStyle = '#f8fafc';
  ctx.font = '800 48px system-ui, -apple-system, sans-serif';
  ctx.fillText(vehicle, pad, y);

  // Verdict badge pill on right
  const tone = verdict?.tone || 'calm';
  const toneCol = tone === 'rough' ? '#f87171' : (tone === 'watch' ? '#fbbf24' : '#34d399');
  const toneBg = tone === 'rough' ? 'rgba(248,113,113,0.16)' : (tone === 'watch' ? 'rgba(251,191,36,0.16)' : 'rgba(52,211,153,0.16)');
  const badgeText = verdict?.badge || 'Ride Summary';
  ctx.font = '700 24px system-ui, -apple-system, sans-serif';
  const badgeW = ctx.measureText(badgeText).width + 44;
  drawRoundedRect(ctx, W - pad - badgeW, y - 36, badgeW, 46, 23);
  ctx.fillStyle = toneBg;
  ctx.fill();
  ctx.strokeStyle = toneCol;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = toneCol;
  ctx.textAlign = 'center';
  ctx.fillText(badgeText, W - pad - badgeW / 2, y - 5);
  ctx.textAlign = 'left';

  // Verdict card
  y += 34;
  const headline = verdict?.headline || `${journey.summary?.calm_pct ?? 0}% calm ride`;
  const bullets = [verdict.description];
  const vBoxH = 190;
  drawRoundedRect(ctx, pad, y, innerW, vBoxH, 24);
  ctx.fillStyle = 'rgba(15, 36, 61, 0.85)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = '#f8fafc';
  ctx.font = '700 32px system-ui, -apple-system, sans-serif';
  ctx.fillText(headline.slice(0, 52), pad + 32, y + 52);
  let by = y + 92;
  ctx.fillStyle = '#cbd5e1';
  ctx.font = '500 22px system-ui, -apple-system, sans-serif';
  for (const b of bullets) {
    const lines = wrapCanvasLines(ctx, `• ${rideText(b)}`, innerW - 64).slice(0, 2);
    for (const ln of lines) {
      ctx.fillText(ln, pad + 32, by);
      by += 30;
    }
  }

  // 2x2 KPI grid
  y += vBoxH + 28;
  const gap = 24;
  const kpiW = (innerW - gap) / 2;
  const kpiH = 152;
  const p50Val = verdict.median;
  const isoText = verdict.eligible && rideIso?.available ? `${rideIso.score}/100` : '--';
  const isoSub = verdict.eligible && rideIso?.available ? `${rideIso.label} · 2–${rideIso.upper_hz.toFixed(1)} Hz` : 'Vertical proxy';
  const kpis = [
    { lbl: 'CALM READINGS', val: verdict.calm == null ? '—' : verdict.calm + '%', sub: 'Horizontal QScore < 30', col: '#34d399' },
    { lbl: 'MEDIAN QSCORE (P50)', val: p50Val == null ? '—' : p50Val.toFixed(1), sub: 'Horizontal motion', col: p50Val == null ? '#94a3b8' : qScoreColor(p50Val) },
    { lbl: 'RIDE REFINEMENT', val: isoText, sub: isoSub, col: '#38bdf8' },
    { lbl: 'DURATION', val: formatDuration(journey.duration_s), sub: `${journey.mode.toUpperCase()} · ${PLACEMENT_LABELS[journey.mount_placement]?.split(' ')[0] || 'Mount'}`, col: '#f8fafc' }
  ];
  for (let i = 0; i < 4; i++) {
    const colIdx = i % 2;
    const rowIdx = Math.floor(i / 2);
    const kx = pad + colIdx * (kpiW + gap);
    const ky = y + rowIdx * (kpiH + gap);
    drawRoundedRect(ctx, kx, ky, kpiW, kpiH, 22);
    ctx.fillStyle = 'rgba(15, 36, 61, 0.85)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.2)';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = '#94a3b8';
    ctx.font = '700 20px system-ui, -apple-system, sans-serif';
    ctx.fillText(kpis[i].lbl, kx + 28, ky + 40);
    ctx.fillStyle = kpis[i].col;
    ctx.font = '800 54px ui-monospace, SFMono-Regular, monospace';
    ctx.fillText(kpis[i].val, kx + 28, ky + 102);
    ctx.fillStyle = '#94a3b8';
    ctx.font = '500 20px system-ui, -apple-system, sans-serif';
    ctx.fillText(kpis[i].sub, kx + 28, ky + 134);
  }

  // QScore Timeline Sparkline Card
  y += (kpiH * 2 + gap) + 28;
  const chartH = 260;
  drawRoundedRect(ctx, pad, y, innerW, chartH, 24);
  ctx.fillStyle = 'rgba(15, 36, 61, 0.85)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.2)';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = '#94a3b8';
  ctx.font = '700 20px system-ui, -apple-system, sans-serif';
  ctx.fillText('QSCORE TIMELINE (0–100 PROXY)', pad + 28, y + 40);

  const cx0 = pad + 28;
  const cy0 = y + 60;
  const cw = innerW - 56;
  const ch = chartH - 86;
  // Band threshold guides (30 & 60)
  ctx.strokeStyle = 'rgba(52, 211, 153, 0.25)';
  ctx.setLineDash([8, 8]);
  ctx.lineWidth = 2;
  const y30 = cy0 + ch * 0.7;
  const y60 = cy0 + ch * 0.4;
  ctx.beginPath(); ctx.moveTo(cx0, y30); ctx.lineTo(cx0 + cw, y30); ctx.stroke();
  ctx.strokeStyle = 'rgba(248, 113, 113, 0.25)';
  ctx.beginPath(); ctx.moveTo(cx0, y60); ctx.lineTo(cx0 + cw, y60); ctx.stroke();
  ctx.setLineDash([]);

  if (timeline && timeline.length > 1) {
    const minT = timeline[0].t || 0;
    const spanT = Math.max(1, (timeline[timeline.length - 1].t || 1) - minT);
    ctx.lineWidth = 4;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#34d399';
    ctx.beginPath();
    for (const segment of qSegments(timeline)) {
      segment.forEach((point,i) => {
        const px = cx0 + ((point.t - minT) / spanT) * cw;
        const py = cy0 + ch - (Math.max(0, Math.min(100, point.nausea_proxy)) / 100) * ch;
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      });
    }
    ctx.stroke();
  }

  // Chassis & Fingerprint Traits strip
  y += chartH + 28;
  const fpH = 148;
  drawRoundedRect(ctx, pad, y, innerW, fpH, 22);
  ctx.fillStyle = 'rgba(15, 36, 61, 0.85)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.2)';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = '#94a3b8';
  ctx.font = '700 20px system-ui, -apple-system, sans-serif';
  ctx.fillText('CHASSIS & SUSPENSION HIGHLIGHTS (PROXY)', pad + 28, y + 40);

  if (verdict.eligible && fingerprint?.available) {
    const roll = fingerprint.body_compliance?.corner_roll_dps_per_ms2;
    const hwy1020 = fingerprint.psd?.highway?.rms_10_20 ?? fingerprint.psd?.urban?.rms_10_20;
    const traits = verdict.character ? verdict.character.label + (verdict.character.steady ? '' : ' · Tentative')
      : 'Recorded vehicle motion';
    ctx.fillStyle = '#f8fafc';
    ctx.font = '700 26px system-ui, -apple-system, sans-serif';
    ctx.fillText(traits.slice(0, 62), pad + 28, y + 84);
    const metaParts = [];
    if (roll != null) metaParts.push(`Experimental tilt ${roll} °/s per m/s²`);
    if (hwy1020 != null) metaParts.push(`10–20 Hz RMS ${hwy1020} m/s²`);
    if (journey.tyre_pressure_kpa) metaParts.push(`Tyres ${journey.tyre_pressure_kpa} kPa`);
    ctx.fillStyle = '#94a3b8';
    ctx.font = '500 22px ui-monospace, SFMono-Regular, monospace';
    ctx.fillText(metaParts.join('  ·  ') || 'Rigid-mount proxy metrics', pad + 28, y + 122);
  } else {
    ctx.fillStyle = '#94a3b8';
    ctx.font = '500 24px system-ui, -apple-system, sans-serif';
    ctx.fillText(fingerprint?.reason || 'Record a rigid-mount drive to unlock chassis traits.', pad + 28, y + 92);
  }

  // Honest privacy & proxy footer
  ctx.fillStyle = '#64748b';
  ctx.font = '500 20px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('Local-first · Zero GPS coordinates shared · Phone IMU proxies (not ISO 2631-1)', W / 2, H - 36);
  ctx.textAlign = 'left';

  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), 'image/png'));
}

async function shareActiveReviewCard() {
  if (!activeReviewId || !lastReviewData) return;
  const msg = $('shareCardMsg');
  const blob = await renderRideShareCardBlob(lastReviewData);
  if (!blob) return;
  const stamp = localFilenameStamp(lastReviewData.journey.started_at_iso);
  const filename = `queaseometer_card_${stamp}.png`;
  if (navigator.canShare && typeof File !== 'undefined') {
    const file = new File([blob], filename, { type: 'image/png' });
    if (navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({
          title: `Quease-o-meter · ${lastReviewData.journey.vehicle_name || lastReviewData.journey.mode}`,
          files: [file]
        });
        if (msg) { msg.textContent = 'Shared ride card (zero GPS coords)'; msg.classList.remove('hidden'); }
        return;
      } catch (err) {
        if (err?.name === 'AbortError') return;
      }
    }
  }
  triggerDownload(blob, filename);
  if (msg) {
    msg.textContent = `Saved ${filename} (${formatBytes(blob.size)}, zero GPS coords)`;
    msg.classList.remove('hidden');
  }
}

// Visibility / background interruption guard + Wake Lock re-acquire + tab-close protection
document.addEventListener('visibilitychange', () => {
  if (!activeSession) return;
  if (document.hidden) {
    if (!activeSession.paused) pauseRecording('paused_background');
  } else if (!activeSession.paused) {
    acquireWakeLock();
  }
});

window.addEventListener('beforeunload', (ev) => {
  if (activeSession) {
    ev.preventDefault();
    ev.returnValue = '';
  }
});

window.addEventListener('pagehide', () => {
  if (activeSession) {
    flushBuffers(activeSession).catch(() => {});
  }
});

// UI bindings
document.querySelectorAll('.mode-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    $('chkMount').checked = false;
    if (selectedMode !== btn.dataset.mode) prepareTransit(btn.dataset.mode);
    selectedMode = btn.dataset.mode;
    document.querySelectorAll('.mode-btn').forEach((b) => b.classList.toggle('active', b === btn));
    $('btnSetupGarage')?.classList.toggle('hidden', selectedMode !== 'car');
    const pl = $('selPlacement')?.value;
    $('mountTip').innerHTML = (selectedMode === 'car' && PLACEMENT_HINTS[pl])
      ? PLACEMENT_HINTS[pl]
      : (MOUNT_HINTS[selectedMode] || MOUNT_HINTS.car);
    updateGarageSummaries();
    collectionMode = selectedMode;
    savePref('mode', selectedMode).catch(() => {});
  });
});

$('recordTransit').onclick = () => {
  $('modeGroup').querySelector('[data-mode="' + collectionMode + '"]').click();
  showView('setup');
  window.scrollTo(0,0);
};

['chkImu', 'chkGps', 'chkMic', 'chkWake'].forEach((id) => {
  $(id).addEventListener('change', () => {
    updatePreflight();
    savePref('sensors', {
      imu: $('chkImu').checked,
      gps: $('chkGps').checked,
      mic: $('chkMic').checked,
      wake: $('chkWake').checked
    }).catch(() => {});
  });
});

$('btnStart').addEventListener('click', () => beginRecording({ simulator: false }));
$('btnStartSim').addEventListener('click', () => beginRecording({ simulator: true }));
document.querySelectorAll('#hudFeelRow .feel-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    if (!activeSession) return;
    logAnnotation(activeSession, btn.dataset.feel || 'user_mark');
    btn.classList.add('pulsed');
    setTimeout(() => btn.classList.remove('pulsed'), 260);
  });
});
$('hudDialToggle')?.addEventListener('click', async () => {
  applyHudDial(hudDialPref === 'logo' ? 'bubble' : 'logo');
  await savePref('hudDial', hudDialPref);
});
$('view-hud')?.addEventListener('pointerdown', () => {
  if (activeSession && !activeSession.paused) resetHudDimTimer();
});
$('hudDimOverlay')?.addEventListener('pointerdown', (ev) => {
  ev.preventDefault();
  ev.stopPropagation();
  resetHudDimTimer();
});
$('hudDimOverlay')?.addEventListener('keydown', () => resetHudDimTimer());
$('selPlacement')?.addEventListener('change', async () => {
  const pl = $('selPlacement').value;
  if (selectedMode === 'car' && PLACEMENT_HINTS[pl]) {
    $('mountTip').innerHTML = PLACEMENT_HINTS[pl];
  }
  const isRigid = pl === 'console_rigid' || pl === 'dash_vent';
  $('chkMount').checked = false;
  $('chkMount').disabled = !isRigid;
  updateHomeCalibBadge();
  if (skipCar || selectedMode !== 'car') return;
  if (!garageState) garageState = await getGarageState();
  getActiveCar().mount_placement = pl;
  garageState = await saveGarageState(garageState);
});
$('btnPause').addEventListener('click', () => {
  if (!activeSession) return;
  if (activeSession.paused) resumeRecording();
  else pauseRecording('paused_manual');
});
$('btnCancel')?.addEventListener('click', () => {
  if (!activeSession) return;
  if (!cancelArmed) {
    cancelArmed = true;
    $('btnCancel').textContent = 'Confirm Discard?';
    $('btnCancel').classList.add('armed');
    clearTimeout(cancelArmTimer);
    cancelArmTimer = setTimeout(() => {
      cancelArmed = false;
      $('btnCancel').textContent = 'Cancel';
      $('btnCancel').classList.remove('armed');
    }, 3000);
    return;
  }
  cancelArmed = false;
  cancelRecording();
});
$('btnStop').addEventListener('click', () => {
  if (!activeSession) return;
  if (!stopArmed) {
    stopArmed = true;
    $('btnStop').textContent = 'Confirm Stop & Save?';
    $('btnStop').classList.add('armed');
    clearTimeout(stopArmTimer);
    stopArmTimer = setTimeout(() => {
      stopArmed = false;
      $('btnStop').textContent = 'Stop & Save Recording';
      $('btnStop').classList.remove('armed');
    }, 3000);
    return;
  }
  stopArmed = false;
  finishRecording();
});

let feedbackJourney;
function showPassengerReplay(journey, timeline) {
  const result=passengerReplay(journey,timeline);
  const recall=journey.passenger_recall;
  const description=result.end==null ? 'Full journey' :
    'Before '+result.source+' · '+formatDuration(result.end)+(recall?.timing==='interval'?'–'+formatDuration(recall.to)+' (earliest bound)':'');
  $('passengerReplay').innerHTML=`<p class="sub">${description}${result.end==null?'':' · 30s Q '+(result.q30??'—')+' · 2m Q '+(result.q120??'—')}</p>`+
    (result.profiles.length ? result.profiles.map(p=>`<div class="calib-row"><strong>${p.label}</strong><span>Peak ${Math.round(p.peak)}% · ${p.first==null?'below 50%':'50% at '+formatDuration(p.first)}</span></div>`).join('')+
    '<p class="sub">Replays recorded Q with different buildup settings. 50% is a comparison marker, not a probability or medical warning.</p>' :
    '<p class="sub">Replay unavailable for incomplete or interrupted timelines.</p>');
}
$('rateRide').onclick = () => {
  stopPlayback();
  $('rideRating').showModal();
};
$('closeRating').onclick = () => $('rideRating').close();
$('rideRating').onclose = () => {
  if ($('view-review').classList.contains('feedback-first')) revealScores();
};
$('explainCalm').onclick = () => openScoreExplainer('calm');
function revealScores(){
  $('view-review').classList.remove('feedback-first');
  $('rideRating').close();
  if(lastReviewData?.journey.journey_id===activeReviewId) renderPlaybackFrame();
}
function updateRecallTimes(){
  const when=$('recTiming').value;
  $('recTimingLabel').hidden=!['queasy','puked'].includes(feedbackJourney?.passenger_rating);
  $('recTimes').hidden=$('recTimingLabel').hidden || !['around','interval'].includes(when);
  $('recEnd').hidden=when!=='interval';
  for(const key of ['From','To']) $('rec'+key+'Text').textContent=formatDuration(+$('rec'+key).value);
}
function setRecall(journey){
  feedbackJourney=journey;
  const r=journey.passenger_recall;
  $('recallBox').open=false;
  $('recStatus').textContent='';
  for(const key of ['Timing','Reporter','Seat','Activity']) $('rec'+key).value=r?.[key.toLowerCase()]||'unknown';
  for(const key of ['From','To']){
    const slider=$('rec'+key);
    slider.max=Math.floor(journey.duration_s);
    slider.value=r?.[key.toLowerCase()]??Math.floor(journey.duration_s/2);
  }
  updateRecallTimes();
}
$('skipRecall').onclick=revealScores;
$('recTiming').onchange=updateRecallTimes;
for(const key of ['From','To']) $('rec'+key).oninput=()=>{
  const value=+$('rec'+key).value;
  if(+$('recFrom').value>+$('recTo').value) $('rec'+(key==='From'?'To':'From')).value=value;
  updateRecallTimes();
  if(lastReviewData?.journey.journey_id===activeReviewId){stopPlayback();seekPlaybackToTime(value)}
};
async function storeFeedback(patch){
  const j=feedbackJourney;
  if(!j)return;
  await updateJourneyFields(j.journey_id,patch);
  Object.assign(j,patch);
  if(j!==feedbackJourney)return;
  if (!$('view-review').classList.contains('loading-trip')) {
    refreshTripSummary();
    if (lastReviewData?.journey === j) showPassengerReplay(j, lastReviewData.timeline);
  }
  const saved=j.passenger_recall;
  $('recStatus').textContent=Number.isFinite(saved?.from) ? 'Saved · '+formatDuration(saved.from)+(saved.timing==='interval'?' to '+formatDuration(saved.to):'') : 'Saved on this device.';
  reviewSpectrum.set([j.journey_id],['Journey']);
  updateRecallTimes();
  await renderSavedList();
}
$('saveRecall').onclick=async()=>{
  if (!feedbackJourney?.passenger_rating) {
    $('recStatus').textContent = 'Choose a rating first, or skip feedback.';
    return;
  }
  const timing=$('recTimingLabel').hidden?'unknown':$('recTiming').value;
  const from=+$('recFrom').value;
  await storeFeedback({passenger_recall:normalizeRecall({timing,from,to:timing==='interval'?+$('recTo').value:from,
    reporter:$('recReporter').value,seat:$('recSeat').value,activity:$('recActivity').value},feedbackJourney.duration_s)});
  revealScores();
};
$('clearRecall').onclick=async()=>{
  await storeFeedback({passenger_rating:null,passenger_recall:null});
  setRecall(feedbackJourney);
  document.querySelectorAll('.rate-btn').forEach(b=>b.classList.remove('active'));
  revealScores();
};
document.querySelectorAll('.rate-btn').forEach(btn=>{
  btn.onclick=async()=>{
    if(!feedbackJourney)return;
    const rate=btn.dataset.rate;
    document.querySelectorAll('.rate-btn').forEach(b=>b.classList.toggle('active',b===btn));
    const patch={passenger_rating:rate};
    if(rate==='fine'){
      $('recTiming').value='unknown';
      patch.passenger_recall=normalizeRecall({...feedbackJourney.passenger_recall,timing:'unknown'},feedbackJourney.duration_s);
      revealScores();
    }else $('recallBox').open=true;
    await storeFeedback(patch);
  };
});

function syncRideMountChoice() {
  const rigid = ['console_rigid', 'dash_vent'].includes($('ridePlacement').value);
  $('rideRigid').closest('label').hidden = !rigid;
  $('rideRigid').disabled = !rigid;
  if (!rigid) $('rideRigid').checked = false;
  $('rideMountHint').textContent = ($('ridePlacement').disabled
    ? 'Archived motion data fixes the original placement. '
    : 'This changes only this ride. ') + (rigid
      ? 'Leave unchecked if unsure. Only confirmed rigid mounts can contribute to vehicle scores.'
      : 'This placement is excluded from vehicle scores.');
}

function showRideMount(journey) {
  const panel = $('rideMount');
  panel.open = false;
  $('rideMountStatus').textContent = '';
  const editable = journey.mode === 'car' && !journey.is_sample && !journey.in_progress &&
    journey.source !== 'pwa_simulator';
  panel.classList.toggle('hidden', !editable);
  const status = !journey.mount_confirmed ? 'Unconfirmed'
    : journey.mount_confirmation_source === 'post_trip' ? 'Confirmed after ride'
    : journey.mount_confirmation_source === 'manual' ? 'Confirmed at recording' : 'May have been preselected';
  $('revMountSource').textContent = status;
  if (!editable) return;
  const select = $('ridePlacement');
  select.replaceChildren(new Option('Unknown', 'unknown'),
    ...Array.from($('selPlacement').options, option => new Option(option.text, option.value)));
  select.value = journey.mount_placement || 'unknown';
  if (!select.value) select.value = 'unknown';
  select.disabled = !!journey.raw_imu_archived;
  $('rideRigid').checked = journey.mount_confirmed === true &&
    ['manual', 'post_trip'].includes(journey.mount_confirmation_source);
  const pressure = Number(journey.tyre_pressure_kpa);
  $('rideMountSummary').textContent = 'Mount · ' + select.selectedOptions[0].text + ' · ' + status +
    (Number.isFinite(pressure) && pressure > 0 ? ' · ' + pressure + ' kPa' : '');
  syncRideMountChoice();
}

$('ridePlacement').addEventListener('change', () => {
  $('rideRigid').checked = false;
  syncRideMountChoice();
});

$('saveRideMount').addEventListener('click', async () => {
  const id = activeReviewId;
  if (!id || $('rideMount').classList.contains('hidden')) return;
  const placement = $('ridePlacement').value;
  const confirmed = ['console_rigid', 'dash_vent'].includes(placement) && $('rideRigid').checked;
  const button = $('saveRideMount');
  button.disabled = true;
  try {
    const { journey } = await getJourney(id);
    if (!journey || journey.mode !== 'car' || journey.is_sample || journey.in_progress ||
        journey.source === 'pwa_simulator' || (journey.raw_imu_archived && placement !== journey.mount_placement)) {
      throw new Error('This recording cannot be updated.');
    }
    const saved = await updateJourneyFields(id, {
      mount_placement: placement, mount_confirmed: confirmed, mount_confirmation_source: 'post_trip'
    });
    if (!saved) throw new Error('Ride no longer available.');
    garageCardCacheMem = null;
    await renderSavedList();
    if (activeReviewId !== id || currentView !== 'review') return;
    await openReview(id, { push: false });
    if (activeReviewId === id) $('rideMountStatus').textContent = confirmed
      ? 'Rigid mount confirmed for this ride only.' : 'Saved. This ride is excluded from vehicle scores.';
  } catch (err) {
    if (activeReviewId === id) $('rideMountStatus').textContent = err.message;
  } finally {
    button.disabled = false;
  }
});

$('revVehicleSel')?.addEventListener('change', async () => {
  if (!activeReviewId) return;
  const sel = $('revVehicleSel');
  const j = feedbackJourney;
  if (sel.value === '__legacy__') return;
  const car = garageState.cars.find(c => c.car_id === sel.value);
  const testCar = sel.value === '__test__';
  let v = testCar ? 'Test Car' : car?.vehicle_name || '';
  if (sel.value === '__custom__') {
    v = window.prompt('Enter vehicle name for this ride',j.vehicle_name || '')?.trim();
    if (!v) { sel.value = j.is_test_car ? '__test__' : matchLocalCar(j,garageState.cars)?.car_id || (j.vehicle_name ? '__legacy__' : ''); return; }
  }
  try {
    const patch = {vehicle_name:v,car_id:car?.car_id || null,is_test_car:testCar};
    await updateJourneyFields(j.journey_id,patch);
    if (j !== feedbackJourney) return;
    Object.assign(j,patch);
    sel.querySelector('[value="__legacy__"]')?.remove();
    if (!testCar && !car && v) sel.add(new Option(v + ' · unlinked','__legacy__'),1);
    sel.value = testCar ? '__test__' : car?.car_id || (v ? '__legacy__' : '');
    if (!$('view-review').classList.contains('loading-trip')) {
    refreshTripSummary();
    if (lastReviewData?.journey === j) showPassengerReplay(j, lastReviewData.timeline);
  }
    await renderSavedList();
    const msg = $('shareCardMsg');
    if (msg) {
      msg.textContent = `Tagged ride as ${v}`;
      msg.classList.remove('hidden');
      setTimeout(() => { if (msg.textContent === `Tagged ride as ${v}`) msg.classList.add('hidden'); }, 2200);
    }
  } catch (err) {
    const msg = $('shareCardMsg');
    if (msg) {
      msg.textContent = `Could not save vehicle: ${err?.message || 'storage error'}`;
      msg.classList.remove('hidden');
    }
  }
});

$('revNote').addEventListener('change', async () => {
  if (!activeReviewId) return;
  await updateJourneyFields(activeReviewId, { notes: $('revNote').value.trim() });
});

$('expChkGpsCoords')?.addEventListener('change', () => {
  if ($('expChkGpsCoords').checked && $('expChkGpsSpeed')) $('expChkGpsSpeed').checked = true;
});
$('expChkGpsSpeed')?.addEventListener('change', () => {
  if (!$('expChkGpsSpeed').checked && $('expChkGpsCoords')) $('expChkGpsCoords').checked = false;
});
$('bulkChkGpsCoords')?.addEventListener('change', () => {
  if ($('bulkChkGpsCoords').checked && $('bulkChkGpsSpeed')) $('bulkChkGpsSpeed').checked = true;
});
$('bulkChkGpsSpeed')?.addEventListener('change', () => {
  if (!$('bulkChkGpsSpeed').checked && $('bulkChkGpsCoords')) $('bulkChkGpsCoords').checked = false;
});

$('btnExportZip').addEventListener('click', () => exportActiveReviewZip({
  includeImu: $('expChkImu') ? $('expChkImu').checked : true,
  gpsMode: resolveGpsMode($('expChkGpsSpeed')?.checked !== false, !!$('expChkGpsCoords')?.checked),
  includeMic: $('expChkMic') ? $('expChkMic').checked : true,
  includeAnnotations: $('expChkAnn') ? $('expChkAnn').checked : true
}));
const actions = $('journeyActions');
$('journeyMore').onclick = () => actions.showModal();
$('closeActions').onclick = () => actions.close();
actions.onclose = resetDeleteArm;
$('btnShareRideCard').onclick = () => {
  actions.close();
  shareActiveReviewCard();
};
$('btnBackHome')?.addEventListener('click', () => { showView('journeys'); renderSavedList(); });
$('btnSetupGarage').onclick = () => openCarPicker(false);
$('btnSettingsGarage')?.addEventListener('click', () => openGarageView(true));
$('btnSegRecordGps')?.addEventListener('click', () => {
  if ($('chkGps')) $('chkGps').checked = true;
  updatePreflight();
  showView('setup');
  window.scrollTo({ top: 0, behavior: 'smooth' });
});
$('topBackBtn').addEventListener('click', () => {
  if (window.history.length > 1) window.history.back();
  else { showView('setup'); renderSavedList(); refreshStorageInfo(); }
});
$('btnOpenCompare').addEventListener('click', openCompareView);
document.querySelectorAll('#bottomNav .nav-btn').forEach((btn) => {
  btn.addEventListener('click', async () => {
    const target = btn.dataset.nav;
    if (target === 'segments') {
      showView('segments');
      await renderSegmentsView();
    } else if (target === 'lab') {
      showView('lab');
      await renderLabView();
    } else if (target === 'settings') {
      await openSettingsView(true);
    } else if (target === 'garage') {
      await openGarageView(true);
    } else if (target === 'calibrate') {
      openCalibrateView(false);
    } else if (target === 'journeys') {
      showView('journeys');
      await renderSavedList();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      showView('setup');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  });
});

$('btnRefreshSegs').addEventListener('click', renderSegmentsView);

const picker = $('carPicker');
function openCarPicker(add) {
  $('pickerList').replaceChildren();
  for (const car of garageState.cars.filter(c => c.vehicle_name)) {
    const option = document.createElement('button');
    const selected = !skipCar && car.car_id === garageState.active_car_id;
    option.className = 'btn-secondary';
    option.setAttribute('aria-pressed', String(selected));
    option.textContent = (selected ? '✓ ' : '') + carLabel(car);
    option.onclick = async () => {
      await selectRecordingCar(car);
      picker.close();
      if (currentView === 'garage') await openGarageView(false);
    };
    $('pickerList').append(option);
  }
  $('pickerAdd').classList.remove('hidden');
  $('pickerSkip').classList.toggle('hidden',currentView === 'garage');
  $('pickerGarage').classList.toggle('hidden',currentView === 'garage');
  picker.showModal();
  if (add || !$('pickerList').childElementCount) $('pickerAdd').click();
}
$('btnAddCar').onclick = () => openCarPicker(true);
$('pickerAdd').onclick = () => {
  $('pickerFields').append($('newVehicle'));
  $('pickerAdd').classList.add('hidden');
  $('newBrand').focus();
};
picker.onclose = () => {
  $('firstVehicleFields').append($('newVehicle'));
  $('newBrand').setCustomValidity('');
  $('newVehicle').reset();
};
$('pickerSkip').onclick = () => {
  skipCar = true;
  $('chkMount').checked = false;
  updateGarageSummaries();
  picker.close();
};
$('pickerClose').onclick = () => picker.close();
$('pickerGarage').onclick = () => {
  picker.close();
  openGarageView(true);
};
$('newBrand').oninput = $('newModel').oninput = () => $('newBrand').setCustomValidity('');
$('newVehicle').onsubmit = async event => {
  event.preventDefault();
  const brand = $('newBrand').value.trim();
  const model = $('newModel').value.trim();
  const name = [brand,model].filter(Boolean).join(' ');
  if (!name) {
    $('newBrand').setCustomValidity('Enter a brand or model, or use Test Car.');
    $('newBrand').reportValidity();
    return;
  }
  $('saveNewCar').disabled = true;
  try {
    let car = getActiveCar();
    if (car.vehicle_name) {
      car = {car_id:'car_' + Date.now().toString(36), mount_placement:'console_rigid'};
      garageState.cars.push(car);
    }
    Object.assign(car,{brand,model,vehicle_name:name});
    await selectRecordingCar(car);
    $('newVehicle').reset();
    if (picker.open) picker.close();
    if (currentView === 'garage') await openGarageView(false);
  } finally {
    $('saveNewCar').disabled = false;
  }
};

async function saveAvatar(carId, fields) {
  if (getActiveCar()?.car_id !== carId) return;
  const cars = garageState.cars.map(car => car.car_id === carId ? {...car,...fields} : car);
  garageState = await saveGarageState({...garageState,cars});
  populateGarageForm(getActiveCar());
  renderGarageCarChips(await listJourneys());
}
setupAvatar(getActiveCar,saveAvatar);
$('btnRemoveAvatar').onclick = () => saveAvatar(getActiveCar().car_id, {
  avatar_source:null, avatar_crop:null, avatar_tile:null, avatar_data_url:null
});

$('btnDeleteCar')?.addEventListener('click', async () => {
  if (!garageState || (garageState.cars?.length || 0) <= 1) return;
  const btn = $('btnDeleteCar');
  if (!deleteCarArmed) {
    deleteCarArmed = true;
    btn.textContent = 'Confirm Delete?';
    clearTimeout(deleteCarTimer);
    deleteCarTimer = setTimeout(() => {
      deleteCarArmed = false;
      btn.textContent = 'Delete Car';
    }, 3000);
    return;
  }
  deleteCarArmed = false;
  clearTimeout(deleteCarTimer);
  const curId = garageState.active_car_id;
  garageState.cars = garageState.cars.filter((c) => c.car_id !== curId);
  garageState.active_car_id = garageState.cars[0].car_id;
  garageState = await saveGarageState(garageState);
  await openGarageView(false);
});

$('btnSaveGarage').addEventListener('click', async () => {
  if (!garageState) garageState = await getGarageState();
  const car = getActiveCar();
  if (!car) return;
  const previous = [car.brand,car.model].filter(Boolean).join(' ');
  car.brand = $('garBrand').value.trim();
  car.model = $('garModel').value.trim();
  const nickname = $('garVehicle').value.trim();
  car.vehicle_name = nickname && nickname !== previous ? nickname : [car.brand,car.model].filter(Boolean).join(' ');
  $('garVehicle').value = car.vehicle_name;
  $('chkMount').checked = false;
  $('chkMount').disabled = !['console_rigid','dash_vent'].includes($('garPlacement').value);
  car.powertrain = $('garPowertrain')?.value || 'EV';
  car.mount_placement = $('garPlacement')?.value || 'console_rigid';
  car.tyre_size = $('garTyreSize').value.trim();
  car.tyre_pressure_kpa = Number($('garPressure').value) || null;
  car.load_note = $('garLoad').value.trim();
  garageState = await saveGarageState(garageState);
  updateGarageSummaries();
  if ($('selPlacement')) {
    $('selPlacement').value = car.mount_placement;
    if (selectedMode === 'car' && PLACEMENT_HINTS[car.mount_placement]) {
      $('mountTip').innerHTML = PLACEMENT_HINTS[car.mount_placement];
    }
  }
  const allJourneys = await listJourneys();
  renderGarageCarChips(allJourneys);
  renderGarageHome(getActiveCar(),allJourneys);
  $('garageEdit').open = true;
  await renderGarageStatCard(getActiveCar(), allJourneys);
  const m = $('garMsg');
  m.textContent = 'Vehicle profile saved locally.';
  m.classList.remove('hidden');
});

$('btnAddEpoch').addEventListener('click', async () => {
  const label = $('garNewEpoch').value.trim();
  if (!label) return;
  if (!garageState) garageState = await getGarageState();
  const car = getActiveCar();
  if (!car) return;
  const id = `lo_${Date.now().toString(36)}`;
  car.loadouts.unshift({ epoch_id: id, label, started_at_iso: new Date().toISOString() });
  car.active_loadout_id = id;
  garageState = await saveGarageState(garageState);
  $('garNewEpoch').value = '';
  renderGarageEpochs();
  updateGarageSummaries();
  $('garCardLoadout').textContent = `Loadout: ${label}`;
});

$('setSensitivity').addEventListener('change', () => {
  const p = SENSITIVITY_PRESETS[$('setSensitivity').value];
  if (!p) return;
  $('setPukeThr').value = p.puke_threshold;
  $('setPukeRate').value = p.puke_rate_per_s.toFixed(2);
  $('setPukeTau').value = Math.round(p.puke_recovery_tau_s / 60);
  syncSensitivitySliderLabels();
});

['setPukeThr', 'setPukeRate', 'setPukeTau'].forEach((id) => {
  $(id).addEventListener('input', () => {
    syncSensitivitySliderLabels();
    $('setSensitivity').value = 'custom';
  });
});

$('setPaletteSel').addEventListener('change', async () => {
  applyPalette($('setPaletteSel').value);
  await savePref('palette', palettePref);
});

function syncExperimentalMode() {
  $('setExperimental').checked = experimental;
}
syncExperimentalMode();
$('setExperimental').addEventListener('change', (event) => {
  const enabled = event.target.checked;
  try {
    localStorage.setItem(EXPERIMENT_KEY, enabled ? 'on' : 'off');
    experimental = enabled;
  } catch {
    window.alert('Could not save this setting. Check site storage permissions.');
  }
  syncExperimentalMode();
});

$('setThemeSel').addEventListener('change', async () => {
  applyTheme($('setThemeSel').value);
  await savePref('theme', themePref);
});

$('setMapProvider')?.addEventListener('change', async () => {
  defaultMapProvider = $('setMapProvider').value || 'onemap';
  await savePref('mapProvider', defaultMapProvider);
});

$('setDateFmt')?.addEventListener('change', async () => {
  dateFmtPref = $('setDateFmt').value || 'ymd_24';
  await savePref('dateFmt', dateFmtPref);
  await renderSavedList();
  renderPwaStatus();
});

$('setDurFmt')?.addEventListener('change', async () => {
  durFmtPref = $('setDurFmt').value || 'short';
  await savePref('durFmt', durFmtPref);
  await renderSavedList();
});

$('setHudDial')?.addEventListener('change', async () => {
  applyHudDial($('setHudDial').value);
  await savePref('hudDial', hudDialPref);
});

$('setAutoDim')?.addEventListener('change', async () => {
  autoDimPref = normalizeAutoDimPref($('setAutoDim').value);
  await savePref('autoDimSec', autoDimPref);
});

$('btnRevPrev')?.addEventListener('click', () => stepReviewJourney(-1));
$('btnRevNext')?.addEventListener('click', () => stepReviewJourney(1));

// Interactive finger-following swipe left/right on Review to switch between saved journeys
(() => {
  const revEl = $('view-review');
  if (!revEl) return;
  let sx = 0;
  let sy = 0;
  let tracking = false;
  let locked = false;
  let lastDx = 0;

  const snapBack = () => {
    revEl.classList.add('swipe-anim');
    revEl.style.transform = 'translateX(0)';
    revEl.style.opacity = '1';
    setTimeout(() => {
      revEl.classList.remove('swipe-anim');
      revEl.style.transform = '';
      revEl.style.opacity = '';
    }, 220);
  };

  revEl.addEventListener('touchstart', (ev) => {
    if (reviewStepping || ev.touches.length !== 1 || reviewJourneyOrder.length < 2) {
      tracking = false;
      return;
    }
    if (ev.target.closest('#motionReplay, .event-rail, .tl-viewport, .map-canvas, input, select, textarea, button, summary')) {
      tracking = false;
      return;
    }
    sx = ev.touches[0].clientX;
    sy = ev.touches[0].clientY;
    lastDx = 0;
    locked = false;
    tracking = true;
    revEl.classList.remove('swipe-anim', 'swipe-out-left', 'swipe-out-right');
  }, { passive: true });

  revEl.addEventListener('touchmove', (ev) => {
    if (!tracking || !ev.touches.length) return;
    const dx = ev.touches[0].clientX - sx;
    const dy = ev.touches[0].clientY - sy;
    if (!locked) {
      if (Math.abs(dy) > 12 && Math.abs(dy) >= Math.abs(dx)) {
        tracking = false;
        return;
      }
      if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.2) {
        locked = true;
      } else {
        return;
      }
    }
    lastDx = dx;
    const idx = reviewJourneyOrder.indexOf(activeReviewId);
    const atEdge = (dx > 0 && idx <= 0) || (dx < 0 && idx >= reviewJourneyOrder.length - 1);
    const clamped = atEdge ? dx * 0.25 : Math.max(-180, Math.min(180, dx * 0.72));
    revEl.style.transform = `translateX(${clamped.toFixed(1)}px)`;
    revEl.style.opacity = atEdge ? '1' : String(Math.max(0.55, 1 - Math.abs(clamped) / 360));
  }, { passive: true });

  revEl.addEventListener('touchend', () => {
    if (!tracking) return;
    tracking = false;
    if (!locked) return;
    const idx = reviewJourneyOrder.indexOf(activeReviewId);
    const delta = lastDx < 0 ? 1 : -1;
    const canStep = Math.abs(lastDx) >= 64 && (idx + delta >= 0) && (idx + delta < reviewJourneyOrder.length);
    if (canStep) {
      stepReviewJourney(delta);
    } else {
      snapBack();
    }
  }, { passive: true });

  revEl.addEventListener('touchcancel', () => {
    if (tracking && locked) snapBack();
    tracking = false;
    locked = false;
  }, { passive: true });
})();

window.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape') {
    if (!$('tlOptionsModal')?.classList.contains('hidden')) { closeTlOptions(); return; }
    if (!$('scoreInfoModal')?.classList.contains('hidden')) { closeScoreExplainer(); return; }
  }
  if (currentView !== 'review' || pbState.fsOpen || document.querySelector('dialog[open]') || ev.target.closest('[role=slider]')) return;
  if (['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement?.tagName)) return;
  if (ev.key === 'ArrowLeft') stepReviewJourney(-1);
  else if (ev.key === 'ArrowRight') stepReviewJourney(1);
});

// Score & Data Confidence Explainer Modal wiring
$('btnCloseScoreInfo')?.addEventListener('click', closeScoreExplainer);
$('scoreInfoModal')?.addEventListener('click', (ev) => {
  if (ev.target === $('scoreInfoModal')) closeScoreExplainer();
});

const closeTlOptions = () => $('tlOptionsModal')?.classList.add('hidden');
$('btnTlOptions')?.addEventListener('click', () => $('tlOptionsModal')?.classList.remove('hidden'));
$('btnCloseTlOptions')?.addEventListener('click', closeTlOptions);
$('tlOptionsModal')?.addEventListener('click', (ev) => {
  if (ev.target === $('tlOptionsModal')) closeTlOptions();
});

$('view-review')?.addEventListener('click', (ev) => {
  const btn = ev.target.closest('[data-score-info]');
  if (!btn) return;
  const id = btn.dataset.scoreInfo;
  const sum = lastReviewData?.journey?.summary || {};
  if (id === 'calm') {
    openScoreExplainer('calm', { score: sum.calm_pct, unit: '%', detail: `P50 ${sum.p50_score ?? '--'} Q` });
  } else if (id === 'p50q') {
    openScoreExplainer('p50q', { score: sum.p50_score, unit: ' Q', detail: `P95 ${sum.p95_score ?? '--'} Q` });
  } else if (id === 'isolation') {
    const iso = lastReviewData?.rideIso;
    const bucketTag = iso?.bucket ? ` (${iso.bucket})` : '';
    const detail = iso?.available ? `${iso.rms_2_20} m/s² · 2–${iso.upper_hz.toFixed(1)} Hz vertical RMS${bucketTag}` : 'Need rigid-mount steady clips';
    openScoreExplainer('isolation', { score: iso?.available ? iso.score : null, detail });
  }
});

$('garStatCard')?.addEventListener('click', (ev) => {
  const btn = ev.target.closest('[data-gar-info]');
  if (!btn) return;
  const id = btn.dataset.garInfo;
  if (id === 'confidence') {
    openScoreExplainer('confidence', { card: lastGarageCard });
    return;
  }
  if (id === 'overall') {
    const nR = lastGarageCard?.n_rigid ?? 0;
    const arch = lastGarageCard?.archetype ? ` · ${lastGarageCard.archetype}` : '';
    openScoreExplainer('overall', { score: lastGarageCard?.confidence.tier==='pooled' ? lastGarageCard.overall : null, detail: `${nR} rigid ride${nR === 1 ? '' : 's'}${arch}` });
    return;
  }
  if (id === 'regimes') {
    const rid = btn.dataset.regimeId;
    const rg = (lastGarageCard?.regimes || []).find((r) => r.id === rid);
    openScoreExplainer('regimes', {
      score: rg?.score ?? null,
      detail: rg ? `${rg.label} (${rg.speed_band}) · ${rg.detail}` : ''
    });
    return;
  }
  const st = (lastGarageCard?.stats || []).find((s) => s.id === id);
  openScoreExplainer(id, { score: st?.score ?? null, detail: st?.detail || '' });
});

$('btnSetOpenCalib').addEventListener('click', () => openCalibrateView(true));
$('btnOpenCalibrate').addEventListener('click', () => openCalibrateView(true));
$('btnRunCalibrate').addEventListener('click', runStationaryCalibration);

$('btnClearCalib').addEventListener('click', async () => {
  if (calState.running || !savedCalibration) return;
  await setSetupCalibration(calibrationKey(), null);
  openCalibrateView(false);
  $('calStatusMsg').textContent = 'Calibration cleared for this setup.';
  $('calStatusMsg').classList.remove('hidden');
});

$('btnSaveConfig').addEventListener('click', async () => {
  driverStyleEnabled = $('setDriverStyle').checked;
  defaultMapProvider = $('setMapProvider').value || 'onemap';
  meterConfig = {
    ...meterConfig,
    puke_threshold: Math.max(15, Math.min(60, Number($('setPukeThr').value) || DEFAULT_METER_CONFIG.puke_threshold)),
    puke_rate_per_s: Math.max(0.1, Math.min(2.0, Number($('setPukeRate').value) || DEFAULT_METER_CONFIG.puke_rate_per_s)),
    puke_recovery_tau_s: Math.max(300, Math.min(3600, (Number($('setPukeTau').value) || 15) * 60)),
    fast_ema_s: Math.max(0.5, Number($('setFastEma').value) || DEFAULT_METER_CONFIG.fast_ema_s),
    slow_ema_s: Math.max(10, Number($('setSlowEma').value) || DEFAULT_METER_CONFIG.slow_ema_s),
    jerk_scale_ms3: Math.max(0.5, Number($('setJerkScale').value) || DEFAULT_METER_CONFIG.jerk_scale_ms3),
    sway_scale_ms2: Math.max(0.05, Number($('setSwayScale').value) || DEFAULT_METER_CONFIG.sway_scale_ms2),
    noise_deadband_ms2: Math.max(0, Math.min(0.30, Number($('setDeadband').value) || 0))
  };
  await savePref('meterConfig', meterConfig);
  await savePref('driverStyleEnabled', driverStyleEnabled);
  await savePref('mapProvider', defaultMapProvider);
  updateHomeCalibBadge();
  const m = $('setMsg');
  m.textContent = 'Settings saved locally.';
  m.classList.remove('hidden');
});

$('btnResetConfig').addEventListener('click', async () => {
  meterConfig = { ...DEFAULT_METER_CONFIG };
  driverStyleEnabled = true;
  defaultMapProvider = 'onemap';
  await savePref('meterConfig', meterConfig);
  await savePref('driverStyleEnabled', true);
  await savePref('mapProvider', 'onemap');
  updateHomeCalibBadge();
  await openSettingsView(false);
  const m = $('setMsg');
  m.textContent = 'Reset to defaults.';
  m.classList.remove('hidden');
});

$('btnVersion').addEventListener('click', () => {
  renderPwaStatus();
  $('versionDialog').showModal();
});
$('btnCloseVersion').addEventListener('click', () => $('versionDialog').close());
$('versionDialog').addEventListener('click', (event) => {
  if (event.target === event.currentTarget) event.currentTarget.close();
});

$('btnCheckUpdate').addEventListener('click', async () => {
  if (checkUpdateInFlight || activeSession || !swRegistration) return;
  const btn = $('btnCheckUpdate');
  const status = $('versionStatus');
  checkUpdateInFlight = true;
  btn.disabled = true;
  btn.setAttribute('aria-busy', 'true');
  status.textContent = 'Checking for updates…';
  let result = '';
  try {
    if (!pendingSwWorker && !swRegistration.waiting) await swRegistration.update();
    const worker = swRegistration.installing;
    if (worker && worker.state === 'installing') {
      status.textContent = 'Downloading update…';
      await new Promise((resolve) => {
        const finish = () => {
          clearTimeout(timer);
          worker.removeEventListener('statechange', finish);
          resolve();
        };
        const timer = setTimeout(finish, 15000);
        worker.addEventListener('statechange', finish);
      });
      if (worker.state === 'redundant') throw new Error('Installation failed');
    }
    const waiting = swRegistration.waiting || pendingSwWorker;
    if (waiting && !activeSession) {
      status.textContent = 'Updating and reloading…';
      swReloadRequested = true;
      waiting.postMessage({ type: 'SKIP_WAITING' });
      setTimeout(() => {
        if (swReloadRequested && !activeSession) window.location.reload();
      }, 4000);
    } else if (!activeSession) {
      result = swRegistration.installing ? 'Still downloading. Check again shortly.' : 'Your app is up to date.';
    }
  } catch {
    swReloadRequested = false;
    result = 'Could not update. Check your connection and try again.';
  } finally {
    if (!swReloadRequested) {
      checkUpdateInFlight = false;
      btn.removeAttribute('aria-busy');
      renderUpdateAction();
      if (result && !activeSession && !pendingSwWorker) status.textContent = result;
    }
  }
});

$('btnPersist').addEventListener('click', async () => {
  const res = await requestPersistence();
  await openSettingsView(false);
  await refreshStorageInfo();
  const m = $('setMsg');
  m.textContent = res.persisted ? 'Persistent storage granted.' : 'Browser kept temporary storage.';
  m.classList.remove('hidden');
});

$('btnClearAll').addEventListener('click', async () => {
  if (!window.confirm('Delete ALL saved journeys, ride profiles, and settings on this device?')) return;
  await clearAllData();
  setupCalibrations = {};
  for (const key of Object.keys(temporaryCalibrations)) delete temporaryCalibrations[key];
  experience = await loadExperience();
  $('newVehicle').reset();
  collectionMode = 'car';
  rememberedTransit = {};
  prepareTransit(selectedMode);
  skipCar = false;
  $('chkMount').checked = false;
  $('chkMic').checked = false;
  garageCardCacheMem = null;
  garageState = await getGarageState();
  updateGarageSummaries();
  await refreshStorageInfo();
  await renderSavedList();
  showView('setup');
});
$('cmpSelA').addEventListener('change', renderCompare);
$('cmpSelB').addEventListener('change', renderCompare);

// Playback cockpit controls
$('pbPlayBtn').addEventListener('click', togglePlayback);
$('pbBack10').addEventListener('click', () => { seekPlaybackToTime(pbState.time - 10); });

$('pbFwd10').addEventListener('click', () => {
  if (!lastReviewData) return;
  seekPlaybackToTime(pbState.time + 10);
});
$('pbSpeedSel').addEventListener('change', () => { setPlaybackRate(Number($('pbSpeedSel').value) || 5); });
$('pbPrevEv').addEventListener('click', () => jumpPlaybackEvent(-1));
$('pbNextEv').addEventListener('click', () => jumpPlaybackEvent(1));

// Smart timeline interaction: drag-scrub at 1x; native smooth scroll + tap-to-seek when zoomed (>1x)
function attachSmartTimelineScrub(c, isFs = false) {
  if (!c) return;
  let downX = 0, downY = 0, moved = false, dragging1x = false;
  let pendingClientX = null, scrubRaf = 0;
  const seekAtClientX = (clientX) => {
    const tl = lastReviewData?.timeline;
    if (!tl || !tl.length) return;
    const rect = c.getBoundingClientRect();
    const pw = Math.max(1, rect.width - 64);
    const frac = Math.max(0, Math.min(1, (clientX - rect.left - 30) / pw));
    const minT = tl[0].t || 0;
    const maxT = Math.max(lastReviewData.journey?.duration_s || 1, tl[tl.length - 1].t || 1, minT + 1);
    const targetT = minT + frac * (maxT - minT);
    seekPlaybackToTime(targetT);
  };
  const scheduleSeek = (clientX) => {
    pendingClientX = clientX;
    if (scrubRaf) return;
    scrubRaf = requestAnimationFrame(() => {
      scrubRaf = 0;
      if (pendingClientX !== null) seekAtClientX(pendingClientX);
    });
  };
  const isZoomed = () => {
    const tl = lastReviewData?.timeline;
    const spanT = (tl && tl.length > 1) ? Math.max(1, tl[tl.length - 1].t - (tl[0].t || 0)) : 1;
    return computeTimelineZoom(spanT, isFs) > 1.05;
  };

  c.addEventListener('pointerdown', (ev) => {
    downX = ev.clientX;
    downY = ev.clientY;
    moved = false;
    if (!isZoomed()) {
      dragging1x = true;
      if (c.setPointerCapture) { try { c.setPointerCapture(ev.pointerId); } catch {} }
      seekAtClientX(ev.clientX);
    } else {
      dragging1x = false;
    }
  });
  c.addEventListener('pointermove', (ev) => {
    if (Math.hypot(ev.clientX - downX, ev.clientY - downY) > 8) moved = true;
    if (dragging1x) scheduleSeek(ev.clientX);
  });
  c.addEventListener('pointerup', (ev) => {
    if (!dragging1x && !moved) seekAtClientX(ev.clientX);
    dragging1x = false;
  });
  c.addEventListener('pointercancel', () => { dragging1x = false; });
}

attachSmartTimelineScrub($('revTimelineCanvas'), false);

$('tlOverlaySel').addEventListener('change', () => {
  pbState.tlOverlay = $('tlOverlaySel').value;
  const leg = $('tlOverlayLegend');
  if (pbState.tlOverlay === 'speed') { leg.textContent = '● Speed'; leg.style.color = 'var(--accent)'; }
  else if (pbState.tlOverlay === 'jerk') { leg.textContent = '● Jerk'; leg.style.color = 'var(--watch)'; }
  else if (pbState.tlOverlay === 'mic') { leg.textContent = '● Mic dBFS'; leg.style.color = '#c084fc'; }
  else { leg.textContent = ''; }
  renderPlaybackFrame();
});

document.querySelectorAll('.tl-zbtn').forEach((btn) => {
  btn.addEventListener('click', () => {
    pbState.tlWinS = Number(btn.dataset.tlwin) || 0;
    document.querySelectorAll('.tl-zbtn').forEach((b) => b.classList.toggle('active-pill', b === btn));
    renderPlaybackFrame();
  });
});

$('btnTrimToggle').addEventListener('click', () => {
  if (!lastReviewData) return;
  pbState.showTrimmed = !pbState.showTrimmed;
  const hw = lastReviewData.handlingWindows || [];
  const isHandled = (t) => hw.some((w) => t >= w.start_s && t <= w.end_s);
  lastReviewData.events = pbState.showTrimmed && hw.length
    ? (lastReviewData.allEvents || []).filter((e) => !isHandled(e.t))
    : (lastReviewData.allEvents || []);
  const btn = $('btnTrimToggle');
  btn.textContent = pbState.showTrimmed ? `Trimmed (${hw.length})` : `Raw (${hw.length})`;
  btn.classList.toggle('active-pill', pbState.showTrimmed);
  renderReviewEvents(lastReviewData.events);
  renderPlaybackFrame();
});

// Expand only when a phone turns while the chart is in view.
let chartInView = false;
let rotatedTimeline = false;
new IntersectionObserver(([entry]) => {
  chartInView = entry.intersectionRatio >= 0.5;
}, {threshold: 0.5}).observe($('revTlViewport'));
const landscape = matchMedia('(orientation: landscape)');
let wasWide = landscape.matches;
window.addEventListener('resize', () => {
  const wide = landscape.matches;
  if (wide !== wasWide) {
    wasWide = wide;
    if (!wide && rotatedTimeline && pbState.fsOpen) $('btnCloseFs').click();
    if (wide && innerHeight <= 550 && chartInView && currentView === 'review' &&
        !pbState.fsOpen && !actions.open && !$('rideRating').open && $('revTlViewport').offsetWidth && !document.querySelector('[role="dialog"]:not(.hidden):not([hidden])')) {
      rotatedTimeline = true;
      openFsTimeline();
    }
  }
  if (currentView === 'review' && lastReviewData) {
    renderPlaybackFrame();
    focusEvent(pbState.time, true);
  }
});
$('btnTlExpand').onclick = () => { closeTlOptions(); openFsTimeline(); };
$('btnCloseFs').addEventListener('click', () => {
  if (pbState.fsOpen && window.history.state?.fs) window.history.back();
  else closeFsTimeline();
});
$('fsPlayBtn').addEventListener('click', togglePlayback);
$('fsBack10').addEventListener('click', () => { seekPlaybackToTime(pbState.time - 10); });
$('fsFwd10').addEventListener('click', () => {
  if (!lastReviewData) return;
  seekPlaybackToTime(pbState.time + 10);
});
$('fsPrevEv').addEventListener('click', () => jumpPlaybackEvent(-1));
$('fsNextEv').addEventListener('click', () => jumpPlaybackEvent(1));

attachSmartTimelineScrub($('fsTimelineCanvas'), true);

$('segFitBtn').addEventListener('click', () => {
  segMapState.selectedId = null;
  segMapState.camLat = null; segMapState.camLon = null; segMapState.camZ = null;
  document.querySelectorAll('#segList .seg-card').forEach((c) => c.classList.remove('selected'));
  drawSegmentsMap();
});
$('segZoomIn').addEventListener('click', () => { segMapState.camZ = Math.min(18.5, (segMapState.camZ ?? 14) + 0.6); drawSegmentsMap(); });
$('segZoomOut').addEventListener('click', () => { segMapState.camZ = Math.max(11, (segMapState.camZ ?? 14) - 0.6); drawSegmentsMap(); });

// Pinch & pan on Segments map
(() => {
  const canvas = $('segMapCanvas');
  if (!canvas) return;
  const ptrs = new Map();
  let lastDist = null, lastPt = null, segRaf = 0;
  const scheduleSegDraw = () => {
    if (segRaf) return;
    segRaf = requestAnimationFrame(() => { segRaf = 0; drawSegmentsMap(); });
  };
  const pDist = () => {
    const a = Array.from(ptrs.values());
    return a.length >= 2 ? Math.hypot(a[1].x - a[0].x, a[1].y - a[0].y) : null;
  };
  canvas.addEventListener('pointerdown', (ev) => {
    ptrs.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (canvas.setPointerCapture) { try { canvas.setPointerCapture(ev.pointerId); } catch {} }
    if (ptrs.size === 1) { lastPt = { x: ev.clientX, y: ev.clientY }; lastDist = null; }
    else { lastDist = pDist(); lastPt = null; }
  });
  canvas.addEventListener('pointermove', (ev) => {
    if (!ptrs.has(ev.pointerId) || segMapState.camLat === null) return;
    ptrs.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    const rect = canvas.getBoundingClientRect();
    const sx = canvas.width / Math.max(1, rect.width);
    const sy = canvas.height / Math.max(1, rect.height);
    if (ptrs.size >= 2) {
      const d = pDist();
      if (d && lastDist && lastDist > 5) {
        segMapState.camZ = Math.max(11, Math.min(18.5, (segMapState.camZ ?? 14) + Math.log2(d / lastDist)));
        scheduleSegDraw();
      }
      lastDist = d;
    } else if (ptrs.size === 1 && lastPt) {
      const dx = (ev.clientX - lastPt.x) * sx;
      const dy = (ev.clientY - lastPt.y) * sy;
      if (Math.hypot(dx, dy) > 1) {
        const fz = Math.max(11, Math.min(18.5, segMapState.camZ ?? 14));
        const z = Math.max(11, Math.min(18, Math.round(fz)));
        const tilePx = 256 * Math.pow(2, fz - z);
        const cur = latLonToTile(segMapState.camLat, segMapState.camLon, z);
        const next = tileToLatLon(cur.x - dx / tilePx, cur.y - dy / tilePx, z);
        segMapState.camLat = next.lat; segMapState.camLon = next.lon;
        scheduleSegDraw();
      }
      lastPt = { x: ev.clientX, y: ev.clientY };
    }
  });
  const end = (ev) => {
    ptrs.delete(ev.pointerId);
    if (ptrs.size === 1) { const [p] = ptrs.values(); lastPt = { x: p.x, y: p.y }; lastDist = null; }
    else { lastPt = null; lastDist = null; }
  };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
})();
$('pbFollowBtn').addEventListener('click', () => {
  pbState.follow = !pbState.follow;
  if (pbState.follow && pbState.camZ !== null && pbState.camZ < 15.5) {
    pbState.camZ = 16;
  }
  $('pbFollowBtn').classList.toggle('active-pill', pbState.follow);
  renderPlaybackFrame();
});
$('pbFitBtn').addEventListener('click', () => {
  pbState.follow = false;
  const clean = lastReviewData?.cleanLoc;
  if (clean && clean.length >= 2) {
    const fit = lastReviewData.mapFit || fitCameraForLocs(clean, $('revMapCanvas').width, $('revMapCanvas').height);
    pbState.camLat = fit.lat;
    pbState.camLon = fit.lon;
    pbState.camZ = fit.z;
  } else {
    pbState.camLat = null; pbState.camLon = null; pbState.camZ = null;
  }
  $('pbFollowBtn').classList.remove('active-pill');
  renderPlaybackFrame();
});
$('pbZoomIn').addEventListener('click', () => {
  pbState.camZ = Math.min(18.5, (pbState.camZ ?? 15) + 0.6);
  renderPlaybackFrame();
});
$('pbZoomOut').addEventListener('click', () => {
  pbState.camZ = Math.max(11, (pbState.camZ ?? 15) - 0.6);
  renderPlaybackFrame();
});
$('revMapProvider').addEventListener('change', () => renderPlaybackFrame());

// Pinch-to-zoom, 1-finger drag pan, and desktop wheel zoom on Route Path map
(() => {
  const canvas = $('revMapCanvas');
  if (!canvas) return;
  const activePtrs = new Map();
  let lastPinchDist = null;
  let lastPanPt = null;
  let revMapRaf = 0;
  const scheduleRevMap = () => {
    if (revMapRaf) return;
    revMapRaf = requestAnimationFrame(() => { revMapRaf = 0; renderPlaybackFrame(); });
  };

  const pinchDist = () => {
    const pts = Array.from(activePtrs.values());
    if (pts.length < 2) return null;
    return Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
  };

  canvas.addEventListener('pointerdown', (ev) => {
    activePtrs.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (canvas.setPointerCapture) { try { canvas.setPointerCapture(ev.pointerId); } catch {} }
    if (activePtrs.size === 1) {
      lastPanPt = { x: ev.clientX, y: ev.clientY };
      lastPinchDist = null;
    } else if (activePtrs.size >= 2) {
      lastPinchDist = pinchDist();
      lastPanPt = null;
    }
  });

  canvas.addEventListener('pointermove', (ev) => {
    if (!activePtrs.has(ev.pointerId)) return;
    activePtrs.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / Math.max(1, rect.width);
    const scaleY = canvas.height / Math.max(1, rect.height);

    if (activePtrs.size >= 2) {
      const dist = pinchDist();
      if (dist && lastPinchDist && lastPinchDist > 5) {
        const ratio = dist / lastPinchDist;
        pbState.camZ = Math.max(11, Math.min(18.5, (pbState.camZ ?? 15) + Math.log2(ratio)));
        scheduleRevMap();
      }
      lastPinchDist = dist;
    } else if (activePtrs.size === 1 && lastPanPt && pbState.camLat !== null && pbState.camLon !== null) {
      const dx = (ev.clientX - lastPanPt.x) * scaleX;
      const dy = (ev.clientY - lastPanPt.y) * scaleY;
      if (Math.hypot(dx, dy) > 1) {
        if (pbState.follow) {
          pbState.follow = false;
          $('pbFollowBtn').classList.remove('active-pill');
        }
        // Shift camera cleanly in Web Mercator coordinates at current zoom (zero zoom/center snap!)
        const floatZ = Math.max(11, Math.min(18.5, pbState.camZ ?? 15));
        const z = Math.max(11, Math.min(18, Math.round(floatZ)));
        const tilePx = 256 * Math.pow(2, floatZ - z);
        const cur = latLonToTile(pbState.camLat, pbState.camLon, z);
        const next = tileToLatLon(cur.x - dx / tilePx, cur.y - dy / tilePx, z);
        pbState.camLat = next.lat;
        pbState.camLon = next.lon;
        scheduleRevMap();
      }
      lastPanPt = { x: ev.clientX, y: ev.clientY };
    }
  });

  const endPtr = (ev) => {
    activePtrs.delete(ev.pointerId);
    if (activePtrs.size === 1) {
      const [pt] = activePtrs.values();
      lastPanPt = { x: pt.x, y: pt.y };
      lastPinchDist = null;
    } else {
      lastPanPt = null;
      lastPinchDist = null;
    }
  };
  canvas.addEventListener('pointerup', endPtr);
  canvas.addEventListener('pointercancel', endPtr);

  canvas.addEventListener('wheel', (ev) => {
    ev.preventDefault();
    const dz = ev.deltaY < 0 ? 0.35 : -0.35;
    pbState.camZ = Math.max(11, Math.min(18.5, (pbState.camZ ?? 15) + dz));
    renderPlaybackFrame();
  }, { passive: false });
})();

// Desktop / Tablet Left Navigation Rail
document.querySelectorAll('#navRail .rail-btn').forEach((btn) => {
  btn.addEventListener('click', async () => {
    const target = btn.dataset.rail;
    if (target === 'journeys') { showView('journeys'); await renderSavedList(); }
    else if (target === 'segments') { showView('segments'); await renderSegmentsView(); }
    else if (target === 'lab') { showView('lab'); await renderLabView(); }
    else if (target === 'garage') { await openGarageView(true); }
    else if (target === 'settings') { await openSettingsView(true); }
    else { showView('setup'); }
  });
});

$('btnToggleSelect').addEventListener('click', async () => {
  selectMode = !selectMode;
  selectedIds.clear();
  resetMultiDelArm();
  await renderSavedList();
});

async function importSingleZip(file) {
  const buf = await file.arrayBuffer();
  let parsed;
  try {
    parsed = await runWorkerTask('importZip', { arrayBuffer: buf, filename: file.name, meterConfig }, [buf]);
  } catch {
    const freshBuf = buf.byteLength ? buf : await file.arrayBuffer();
    const { meta, streams, annotations } = await parseJourneyZip(freshBuf, file.name);
    const cfg = currentMeterConfig(meta.meter_config || meterConfig);
    const timeline = replayTimelineFromRaw(streams.accel, streams.gravity, [], cfg) || [];
    const loc = streams.loc || [];
    const mic = streams.mic || [];
    let li = 0, mi = 0;
    for (const pt of timeline) {
      if (loc.length > 0) {
        while (li + 1 < loc.length && Math.abs(loc[li + 1].t - pt.t) <= Math.abs(loc[li].t - pt.t)) li++;
        const l = loc[li];
        pt.speed_kmh = (Math.abs(l.t - pt.t) <= 5.0 && l.speed !== null && l.speed >= 0) ? Number((l.speed * 3.6).toFixed(1)) : null;
      } else pt.speed_kmh = null;
      if (mic.length > 0) {
        while (mi + 1 < mic.length && Math.abs(mic[mi + 1].t - pt.t) <= Math.abs(mic[mi].t - pt.t)) mi++;
        const m = mic[mi];
        pt.dbfs = (Math.abs(m.t - pt.t) <= 2.0 && m.dbfs !== null) ? Number(m.dbfs.toFixed(1)) : null;
      } else pt.dbfs = null;
    }
    const maxT = Math.max(streams.accel.length ? streams.accel[streams.accel.length - 1].t : 0, timeline.length ? timeline[timeline.length - 1].t : 0);
    const durationS = Math.max(1, Math.round(maxT));
    const scores = timeline.map((p) => p.nausea_proxy);
    const calmCount = timeline.filter((p) => p.band === 'calm').length;
    const calmPct = timeline.length ? Math.round((calmCount / timeline.length) * 100) : 0;
    const gapsLogged = annotations.filter((a) => /pause|background|gap/i.test(a.text)).length;
    parsed = {
      meta, streams, annotations, timeline, cfg, durationS,
      streamStats: {
        accel: computeStreamStats(streams.accel.map((r) => r.t)),
        gravity: computeStreamStats(streams.gravity.map((r) => r.t)),
        gyro: computeStreamStats(streams.gyro.map((r) => r.t)),
        loc: computeStreamStats(streams.loc.map((r) => r.t)),
        mic: computeStreamStats(streams.mic.map((r) => r.t))
      },
      summary: {
        samples_emitted: timeline.length,
        calm_pct: calmPct,
        p50_score: Number((percentile(scores, 50) ?? 0).toFixed(1)),
        p95_score: Number((percentile(scores, 95) ?? 0).toFixed(1)),
        max_score: Number(maxOf(scores, 0).toFixed(1)),
        gaps_logged: gapsLogged,
        timeline_metric_version: TIMELINE_METRIC_VERSION
      }
    };
  }
  const { meta, streams, annotations, timeline, cfg, durationS, streamStats, summary } = parsed;

  // Derive started_at_iso from Metadata.json or filename timestamp (queaseometer_YYYY-MM-DD_HH-MM-SS.zip)
  let startedAtIso = meta.recordingTime || null;
  if (!startedAtIso) {
    const m = file.name.match(/(\d{4}-\d{2}-\d{2})_(\d{2})-(\d{2})-(\d{2})/);
    if (m) {
      const dt = new Date(`${m[1]}T${m[2]}:${m[3]}:${m[4]}`);
      if (!Number.isNaN(dt.getTime())) startedAtIso = dt.toISOString();
    }
  }
  if (!startedAtIso) startedAtIso = new Date().toISOString();

  const startedMs = new Date(startedAtIso).getTime() || Date.now();
  const journeyId = `imp_${startedMs}_${durationS}`;

  // Persist raw streams in 500-row chunks batched per stream (cuts ~2,600 IDB commits down to ~5)
  const CHUNK_SIZE = 500;
  for (const name of ['accel', 'gravity', 'gyro', 'loc', 'mic']) {
    const arr = streams[name] || [];
    if (!arr.length) continue;
    const batch = [];
    for (let i = 0, cIdx = 0; i < arr.length; i += CHUNK_SIZE, cIdx++) {
      batch.push({ journeyId, stream: name, chunkIdx: cIdx, rows: arr.slice(i, i + CHUNK_SIZE) });
    }
    await saveRawChunksBatch(batch);
  }

  const journey = {
    journey_id: journeyId,
    source: 'pwa_import',
    motion_source: ['GenericSensor','DeviceMotion'].includes(meta.motion_source) ? meta.motion_source : undefined,
    mode: meta.mode || 'car',
    started_at_iso: startedAtIso,
    ended_at_iso: new Date(startedMs + durationS * 1000).toISOString(),
    duration_s: durationS,
    timezone: meta.recordingTimezone || Intl.DateTimeFormat().resolvedOptions().timeZone,
    mount_confirmed: meta.mount_confirmed === true && !!meta.mount_placement,
    mount_confirmation_source: ['manual','post_trip'].includes(meta.mount_confirmation_source)
      ? meta.mount_confirmation_source : 'unknown',
    mount_placement: meta.mount_placement || 'console_rigid',
    powertrain: meta.powertrain || '',
    tyre_size: meta.tyre_size || '',
    tyre_pressure_kpa: meta.tyre_pressure_kpa ?? null,
    sensors_enabled: meta.sensors_enabled || {
      imu: streams.accel.length > 0,
      gps: streams.loc.length > 0,
      mic: streams.mic.length > 0,
      wake: true
    },
    meter_config: cfg,
    loadout_epoch_id: garageState?.active_epoch_id || 'ep_default',
    is_test_car: meta.is_test_car === true,
    vehicle_name: typeof meta.vehicle_name === 'string' ? meta.vehicle_name.trim() : '',
    stream_stats: streamStats,
    summary,
    annotations,
    passenger_rating: ['fine','queasy','puked'].includes(meta.passenger_rating) ? meta.passenger_rating : null,
    passenger_recall: normalizeRecall(meta.passenger_recall,durationS),
    notes: meta.notes || ''
  };

  await saveJourney(journey, timeline);
  return journey;
}

$('btnImportZip').addEventListener('click', () => {
  $('importZipInput').value = '';
  $('importZipInput').click();
});

$('importZipInput').addEventListener('change', async (e) => {
  const files = Array.from(e.target.files || []);
  if (!files.length) return;
  const statusEl = $('importStatus');
  const btn = $('btnImportZip');
  btn.disabled = true;
  statusEl.classList.remove('hidden', 'text-calm', 'text-rough');
  let ok = 0;
  const errs = [];
  for (let i = 0; i < files.length; i++) {
    statusEl.textContent = `Importing ${i + 1}/${files.length}: ${files[i].name}…`;
    try {
      await importSingleZip(files[i]);
      ok++;
    } catch (err) {
      errs.push(`${files[i].name}: ${err.message || err}`);
    }
  }
  btn.disabled = false;
  await renderSavedList();
  await refreshStorageInfo();
  if (errs.length === 0) {
    statusEl.textContent = `Imported ${ok} journey${ok === 1 ? '' : 's'} into IndexedDB.`;
    statusEl.classList.add('text-calm');
  } else {
    statusEl.textContent = `Imported ${ok}/${files.length}. Failed: ${errs.join('; ')}`;
    statusEl.classList.add('text-rough');
  }
});

$('btnSelectAll').addEventListener('click', async () => {
  const list = await listJourneys();
  selectedIds = new Set(list.map((j) => j.journey_id));
  await renderSavedList();
});

$('btnSelectNone').addEventListener('click', async () => {
  selectedIds.clear();
  await renderSavedList();
});

function openBulkExportModal() {
  if (selectedIds.size === 0) return;
  const n = selectedIds.size;
  if ($('bulkExpSub')) $('bulkExpSub').textContent = `Choose export format for ${n} selected journey${n === 1 ? '' : 's'}`;
  if ($('btnConfirmBulkExp')) $('btnConfirmBulkExp').textContent = `Download (${n})`;
  syncBulkExportOpts();
  $('bulkExportModal')?.classList.remove('hidden');
}

function closeBulkExportModal() {
  $('bulkExportModal')?.classList.add('hidden');
}

function syncBulkExportOpts() {
  const fmt = document.querySelector('input[name="bulkExpFmt"]:checked')?.value || 'zip';
  $('bulkZipOpts')?.classList.toggle('hidden', fmt !== 'zip');
}

$('btnExportSelected')?.addEventListener('click', openBulkExportModal);
$('btnCloseBulkExp')?.addEventListener('click', closeBulkExportModal);
$('btnCancelBulkExp')?.addEventListener('click', closeBulkExportModal);
$('bulkExportModal')?.addEventListener('click', (ev) => {
  if (ev.target === $('bulkExportModal')) closeBulkExportModal();
});
document.querySelectorAll('input[name="bulkExpFmt"]').forEach((r) => {
  r.addEventListener('change', syncBulkExportOpts);
});
window.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape' && $('bulkExportModal') && !$('bulkExportModal').classList.contains('hidden')) {
    closeBulkExportModal();
  }
});

$('btnConfirmBulkExp')?.addEventListener('click', async () => {
  if (selectedIds.size === 0) return;
  const fmt = document.querySelector('input[name="bulkExpFmt"]:checked')?.value || 'zip';
  const includeImu = $('bulkChkImu') ? $('bulkChkImu').checked : true;
  const includeMic = $('bulkChkMic') ? $('bulkChkMic').checked : true;
  const includeAnnotations = $('bulkChkAnn') ? $('bulkChkAnn').checked : true;
  const gpsMode = resolveGpsMode($('bulkChkGpsSpeed')?.checked !== false, !!$('bulkChkGpsCoords')?.checked);
  const ids = Array.from(selectedIds);
  closeBulkExportModal();

  const expBtn = $('btnExportSelected');
  const statusEl = $('importStatus');
  if (expBtn) { expBtn.disabled = true; expBtn.textContent = 'Exporting…'; }
  if (statusEl) {
    statusEl.classList.remove('hidden', 'text-calm', 'text-rough');
    statusEl.textContent = `Exporting 0 / ${ids.length} journeys…`;
  }
  try {
    if (fmt === 'summary_json') {
      const summaries = [];
      for (let i = 0; i < ids.length; i++) {
        if (statusEl) statusEl.textContent = `Summarizing ${i + 1} / ${ids.length} journeys…`;
        const { journey } = await getJourney(ids[i]);
        if (!journey) continue;
        summaries.push(buildPrivacySafeSummary(includeAnnotations ? journey : { ...journey, passenger_rating: null }, null, null));
      }
      if (!summaries.length) throw new Error('No journeys found to export.');
      const payload = {
        schema: 'queaseometer_bulk_summary_v1',
        exported_at_iso: new Date().toISOString(),
        count: summaries.length,
        journeys: summaries
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const stamp = localFilenameStamp(new Date().toISOString());
      const fname = `queaseometer_summaries_${stamp}_${summaries.length}j.json`;
      triggerDownload(blob, fname);
      if (statusEl) {
        statusEl.textContent = `Exported ${summaries.length} summaries → ${fname} (${formatBytes(blob.size)})`;
        statusEl.classList.add('text-calm');
      }
      return;
    }

    const entries = [];
    const usedNames = new Set();
    for (let i = 0; i < ids.length; i++) {
      const id = ids[i];
      if (statusEl) statusEl.textContent = `Exporting ${i + 1} / ${ids.length} journeys…`;
      const { journey } = await getJourney(id);
      if (!journey) continue;
      const [accel, gravity, gyro, loc, mic] = await Promise.all([
        includeImu ? getRawStreamRows(id, 'accel') : Promise.resolve([]),
        includeImu ? getRawStreamRows(id, 'gravity') : Promise.resolve([]),
        includeImu ? getRawStreamRows(id, 'gyro') : Promise.resolve([]),
        gpsMode !== 'none' ? getRawStreamRows(id, 'loc') : Promise.resolve([]),
        includeMic ? getRawStreamRows(id, 'mic') : Promise.resolve([])
      ]);
      let blob;
      try {
        ({ blob } = await runWorkerTask('exportZip', {
          journey,
          streams: { accel, gravity, gyro, loc, mic },
          annotations: journey.annotations || [],
          options: { includeImu, gpsMode, includeMic, includeAnnotations }
        }));
      } catch {
        blob = await buildSensorLoggerZipAsync(
          journey,
          { accel, gravity, gyro, loc, mic },
          journey.annotations || [],
          { includeImu, gpsMode, includeMic, includeAnnotations }
        );
      }
      const stamp = localFilenameStamp(journey.started_at_iso);
      const suffix = gpsMode === 'none' ? '_no-gps' : (gpsMode === 'speed_only' ? '_speed-only' : '');
      let fname = `queaseometer_${stamp}${suffix}.zip`;
      let n = 2;
      while (usedNames.has(fname)) {
        fname = `queaseometer_${stamp}_${n}${suffix}.zip`;
        n++;
      }
      usedNames.add(fname);
      entries.push({ filename: fname, journey, blob });
    }
    if (!entries.length) throw new Error('No journeys found to export.');
    let totalBytes = 0;
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      totalBytes += entry.blob.size;
      if (statusEl && entries.length > 1) {
        statusEl.textContent = `Downloading ${i + 1} / ${entries.length}: ${entry.filename}…`;
      }
      triggerDownload(entry.blob, entry.filename);
      if (i + 1 < entries.length) {
        await new Promise((r) => setTimeout(r, 250));
      }
    }
    if (statusEl) {
      statusEl.textContent = entries.length === 1
        ? `Exported ${entries[0].filename} (${formatBytes(totalBytes)})`
        : `Exported ${entries.length} individual ZIPs (${formatBytes(totalBytes)} total)`;
      statusEl.classList.add('text-calm');
    }
  } catch (err) {
    if (statusEl) {
      statusEl.textContent = `Bulk export failed: ${err?.message || err}`;
      statusEl.classList.add('text-rough');
    }
  } finally {
    resetMultiDelArm();
  }
});

$('btnDeleteSelected').addEventListener('click', async () => {
  if (selectedIds.size === 0) return;
  if (!multiDelArmed) {
    multiDelArmed = true;
    const btn = $('btnDeleteSelected');
    btn.textContent = `Confirm? (${selectedIds.size})`;
    btn.classList.add('armed');
    clearTimeout(multiDelTimer);
    multiDelTimer = setTimeout(resetMultiDelArm, 3000);
    return;
  }
  const ids = Array.from(selectedIds);
  for (const id of ids) await deleteJourney(id);
  selectedIds.clear();
  selectMode = false;
  resetMultiDelArm();
  await renderSavedList();
  await refreshStorageInfo();
});

$('btnDeleteRide').addEventListener('click', async () => {
  if (!activeReviewId) return;
  if (!deleteArmed) {
    deleteArmed = true;
    const btn = $('btnDeleteRide');
    btn.textContent = 'Confirm Delete?';
    btn.classList.add('armed');
    clearTimeout(deleteArmTimer);
    deleteArmTimer = setTimeout(resetDeleteArm, 3000);
    return;
  }
  resetDeleteArm();
  actions.close();
  await deleteJourney(activeReviewId);
  activeReviewId = null;
  showView('journeys');
  await renderSavedList();
  await refreshStorageInfo();
});

async function seedSampleJourneyIfFirstInstall() {
  try {
    const alreadySeeded = await getPref('sample_seeded_v1', false);
    if (alreadySeeded) return;
    const existing = await listJourneys();
    if (existing.length > 0) {
      await savePref('sample_seeded_v1', true);
      return;
    }
    const resp = await fetch('./sample-journey.json');
    if (!resp.ok) return;
    const data = await resp.json();
    if (!data?.journey?.journey_id || !Array.isArray(data.timeline)) return;
    const jid = data.journey.journey_id;
    const unpackXyz = (arr) => (arr || []).map((r) => ({ time_ns: '', t: r[0], x: r[1], y: r[2], z: r[3] }));
    const unpackLoc = (arr) => (arr || []).map((r) => ({
      time_ns: '',
      t: r[0],
      lat: r[1],
      lon: r[2],
      speed: r[3],
      bearing: r[4],
      altitude: null,
      accuracy: r[5]
    }));
    const st = data.streams || {};
    await saveRawChunksBatch([
      { journeyId: jid, stream: 'accel', chunkIdx: 0, rows: unpackXyz(st.accel) },
      { journeyId: jid, stream: 'gravity', chunkIdx: 0, rows: unpackXyz(st.gravity) },
      { journeyId: jid, stream: 'gyro', chunkIdx: 0, rows: unpackXyz(st.gyro) },
      { journeyId: jid, stream: 'loc', chunkIdx: 0, rows: unpackLoc(st.loc) }
    ]);
    await saveJourney(normalizeJourneyFeedback(data.journey), data.timeline);
    await savePref('sample_seeded_v1', true);
  } catch {
    // Non-fatal: app boots normally even if sample asset cannot be fetched
  }
}

async function seedIsolatedDemoData() {
  if (!isDemoMode()) return;
  try {
    const svgUrl = (svg) => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg.trim());
    const sedanAvatar = svgUrl(`
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 240">
        <defs>
          <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#0b1b2b"/><stop offset="100%" stop-color="#12344d"/></linearGradient>
          <linearGradient id="car" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#e2f6ff"/><stop offset="55%" stop-color="#7ec4da"/><stop offset="100%" stop-color="#2c5973"/></linearGradient>
        </defs>
        <rect width="480" height="240" fill="url(#bg)"/>
        <ellipse cx="240" cy="186" rx="185" ry="14" fill="#040b12" opacity=".6"/>
        <path d="M58 158 L74 128 L138 118 L194 88 Q242 82 302 92 L364 120 L416 130 L424 156 L382 166 C380 128 326 128 324 166 L156 166 C154 128 100 128 98 166 Z" fill="url(#car)" stroke="#b6e5f5" stroke-width="2"/>
        <path d="M148 118 L198 94 Q242 89 294 97 L344 120 Z" fill="#0d2233"/>
        <path d="M396 134 L420 138 L412 146 L390 143 Z" fill="#38f2d8"/>
        <path d="M62 134 L86 136 L78 144 L60 142 Z" fill="#ff6b57"/>
        <circle cx="127" cy="164" r="24" fill="#0b1620" stroke="#9ad1e3" stroke-width="4"/><circle cx="127" cy="164" r="9" fill="#38f2d8"/>
        <circle cx="353" cy="164" r="24" fill="#0b1620" stroke="#9ad1e3" stroke-width="4"/><circle cx="353" cy="164" r="9" fill="#38f2d8"/>
      </svg>
    `);
    const mpvAvatar = svgUrl(`
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 240">
        <defs>
          <linearGradient id="bg2" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#1b1526"/><stop offset="100%" stop-color="#3a2938"/></linearGradient>
          <linearGradient id="mpv" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#fce9d2"/><stop offset="52%" stop-color="#d8a272"/><stop offset="100%" stop-color="#6b4832"/></linearGradient>
        </defs>
        <rect width="480" height="240" fill="url(#bg2)"/>
        <ellipse cx="240" cy="188" rx="188" ry="14" fill="#09060d" opacity=".6"/>
        <path d="M62 162 L66 106 Q70 76 104 72 L306 72 Q336 74 360 106 L414 118 L422 158 L380 166 C378 128 324 128 322 166 L158 166 C156 128 102 128 100 166 Z" fill="url(#mpv)" stroke="#fae0c3" stroke-width="2"/>
        <path d="M84 112 L88 84 Q96 79 162 79 L162 112 Z M174 79 L254 79 L254 112 L174 112 Z M266 79 L302 79 Q324 81 344 112 L266 112 Z" fill="#171324"/>
        <path d="M396 124 L418 128 L412 138 L392 134 Z" fill="#ffd266"/>
        <path d="M64 116 L80 118 L78 134 L63 132 Z" fill="#ff5a4e"/>
        <circle cx="129" cy="164" r="24" fill="#120f1a" stroke="#e8c39b" stroke-width="4"/><circle cx="129" cy="164" r="9" fill="#ffd266"/>
        <circle cx="351" cy="164" r="24" fill="#120f1a" stroke="#e8c39b" stroke-width="4"/><circle cx="351" cy="164" r="9" fill="#ffd266"/>
      </svg>
    `);
    const demoCars = {
      active_car_id: 'demo-car-sedan',
      cars: [
        {
          car_id: 'demo-car-sedan',
          brand: 'Demo',
          model: 'EV Sedan',
          vehicle_name: 'Demo EV Sedan',
          powertrain: 'EV',
          mount_placement: 'console_rigid',
          tyre_size: '235/45 R18',
          tyre_pressure_kpa: 260,
          avatar_data_url: sedanAvatar
        },
        {
          car_id: 'demo-car-mpv',
          brand: 'Demo',
          model: 'Family MPV',
          vehicle_name: 'Demo Family MPV',
          powertrain: 'EV',
          mount_placement: 'console_rigid',
          tyre_size: '225/55 R17',
          tyre_pressure_kpa: 250,
          avatar_data_url: mpvAvatar
        }
      ],
      epochs: [{ epoch_id: 'demo-baseline', label: 'Baseline', started_at_iso: '2026-01-01T00:00:00Z' }]
    };
    const existingSedan = garageState?.cars?.find((c) => c.car_id === 'demo-car-sedan');
    if (!existingSedan) {
      garageState = await saveGarageState(demoCars);
    } else if (!existingSedan.avatar_data_url) {
      for (const c of garageState.cars) {
        if (c.car_id === 'demo-car-sedan' && !c.avatar_data_url) c.avatar_data_url = sedanAvatar;
        if (c.car_id === 'demo-car-mpv' && !c.avatar_data_url) c.avatar_data_url = mpvAvatar;
      }
      garageState = await saveGarageState(garageState);
    }
    const existing = new Set((await listJourneys()).map((j) => j.journey_id));
    const mkTl = (n, fn) => Array.from({ length: n }, (_, t) => {
      const { q, fast, slow, spd } = fn(t);
      return {
        t,
        nausea_proxy: q,
        fast_score: fast,
        slow_score: slow,
        speed_kmh: spd,
        dbfs: null,
        band: q < 30 ? 'calm' : q < 60 ? 'watch' : 'rough'
      };
    });
    const calmFp = {
      available: true, metric_version: 2, target_fs_hz: 40, mount_placement: 'console_rigid',
      psd: { expressway: { windows: 14, steady_gated: true, rms_1_2: 0.08, rms_wf: 0.025, rms_2_20: 0.13, upper_hz: 19.2 } },
      body_compliance: { corner_roll_dps_per_ms2: 1.48, manoeuvres: 4, corner_n: 48 },
      quality: { grade: 'Good', mean_hz: 60, frame_drop_pct: 0.4 }
    };
    const swayFp = {
      available: true, metric_version: 2, target_fs_hz: 40, mount_placement: 'console_rigid',
      psd: { urban: { windows: 9, steady_gated: true, rms_1_2: 0.19, rms_wf: 0.085, rms_2_20: 0.25, upper_hz: 19.2 } },
      body_compliance: { corner_roll_dps_per_ms2: 2.15, manoeuvres: 3, corner_n: 36 },
      quality: { grade: 'Good', mean_hz: 60, frame_drop_pct: 1.1 }
    };
    const roughFp = {
      available: true, metric_version: 2, target_fs_hz: 40, mount_placement: 'console_rigid',
      psd: { urban: { windows: 8, steady_gated: true, rms_1_2: 0.14, rms_wf: 0.045, rms_2_20: 0.43, upper_hz: 19.2 } },
      body_compliance: null,
      quality: { grade: 'Good', mean_hz: 60, frame_drop_pct: 0.8 }
    };
    const demos = [
      {
        journey: {
          journey_id: 'demo-calm-cruise',
          started_at_iso: '2026-01-01T18:10:00Z',
          duration_s: 190,
          mode: 'car',
          source: 'demo_mode',
          car_id: 'demo-car-sedan',
          vehicle_name: 'Demo EV Sedan',
          is_sample: false,
          raw_imu_archived: true,
          mount_confirmed: true,
          mount_confirmation_source: 'manual',
          mount_placement: 'console_rigid',
          sensors_enabled: { gps: true, mic: false },
          summary: { calm_pct: 88, p50_score: 12.4, gaps_logged: 0, timeline_metric_version: TIMELINE_METRIC_VERSION },
          archived_events: [],
          archived_fingerprint: calmFp,
          archived_garage: calmFp
        },
        timeline: mkTl(190, (t) => ({ q: t % 35 === 0 ? 32 : 12 + (t % 7), fast: 10, slow: 11, spd: 78 }))
      },
      {
        journey: {
          journey_id: 'demo-sway-recall',
          started_at_iso: '2026-01-01T17:45:00Z',
          duration_s: 160,
          mode: 'car',
          source: 'demo_mode',
          car_id: 'demo-car-mpv',
          vehicle_name: 'Demo Family MPV',
          is_sample: false,
          raw_imu_archived: true,
          mount_confirmed: true,
          mount_confirmation_source: 'manual',
          mount_placement: 'console_rigid',
          sensors_enabled: { gps: true, mic: false },
          passenger_rating: 'queasy',
          passenger_recall: { timing: 'around', from: 135, to: 135, reporter: 'passenger', seat: 'rear', activity: 'screen' },
          summary: { calm_pct: 28, p50_score: 54.0, gaps_logged: 0, timeline_metric_version: TIMELINE_METRIC_VERSION },
          archived_events: [
            { type: 'surge', label: 'Surge', t: 48, value: 2.1, unit: 'm/s²', mmss: '00:48' },
            { type: 'surge', label: 'Surge', t: 96, value: 2.4, unit: 'm/s²', mmss: '01:36' }
          ],
          archived_fingerprint: swayFp,
          archived_garage: swayFp
        },
        timeline: mkTl(160, (t) => ({ q: t < 40 ? 24 : 52 + (t % 15), fast: 28, slow: 58, spd: 26 }))
      },
      {
        journey: {
          journey_id: 'demo-rough-road',
          started_at_iso: '2026-01-01T17:20:00Z',
          duration_s: 105,
          mode: 'car',
          source: 'demo_mode',
          car_id: 'demo-car-mpv',
          vehicle_name: 'Demo Family MPV',
          is_sample: false,
          raw_imu_archived: true,
          mount_confirmed: true,
          mount_confirmation_source: 'manual',
          mount_placement: 'console_rigid',
          sensors_enabled: { gps: true, mic: false },
          summary: { calm_pct: 44, p50_score: 36.2, gaps_logged: 0, timeline_metric_version: TIMELINE_METRIC_VERSION },
          archived_events: [
            { type: 'bump', label: 'Vertical bump', t: 22, value: 3.1, unit: 'm/s²', mmss: '00:22' },
            { type: 'bump', label: 'Vertical bump', t: 49, value: 3.5, unit: 'm/s²', mmss: '00:49' },
            { type: 'bump', label: 'Vertical bump', t: 71, value: 2.9, unit: 'm/s²', mmss: '01:11' },
            { type: 'bump', label: 'Vertical bump', t: 88, value: 3.2, unit: 'm/s²', mmss: '01:28' }
          ],
          archived_fingerprint: roughFp,
          archived_garage: roughFp
        },
        timeline: mkTl(105, (t) => ({ q: t % 2 === 0 ? 38 : 26, fast: 26, slow: 26, spd: 44 }))
      },
      {
        journey: {
          journey_id: 'demo-loose-short',
          started_at_iso: '2026-01-01T16:40:00Z',
          duration_s: 35,
          mode: 'car',
          source: 'demo_mode',
          vehicle_name: 'Loose Mount Clip (Demo)',
          is_sample: true,
          raw_imu_archived: true,
          mount_confirmed: false,
          mount_confirmation_source: 'default',
          mount_placement: 'handheld',
          sensors_enabled: { gps: false, mic: false },
          summary: { calm_pct: 49, p50_score: 31.5, gaps_logged: 0, timeline_metric_version: TIMELINE_METRIC_VERSION },
          archived_events: [{ type: 'surge', label: 'Surge', t: 18, value: 2.3, unit: 'm/s²', mmss: '00:18' }],
          archived_fingerprint: {
            available: true, metric_version: 2, target_fs_hz: 60, mount_placement: 'handheld',
            mount_stability: { likely_handheld: true, note: 'Phone movement or loose mount detected — motion readings may be inflated.' },
            psd: {}, body_compliance: null, quality: { grade: 'Fair', mean_hz: 58, frame_drop_pct: 3.0 }
          }
        },
        timeline: mkTl(35, (t) => ({ q: t % 2 === 0 ? 34 : 26, fast: 34, slow: 22, spd: null }))
      }
    ];
    for (const d of demos) {
      if (!existing.has(d.journey.journey_id)) {
        await saveJourney(normalizeJourneyFeedback(d.journey), d.timeline);
      }
    }
  } catch {
    // Non-fatal demo helper
  }
}

$('btnArchiveImu')?.addEventListener('click', async () => {
  if (!activeReviewId || !lastReviewData) return;
  const ok = window.confirm(rideText('Strip raw 60 Hz IMU chunks to free ~95% of this ride\'s storage? Keeps 1 Hz timeline, GPS map, verdict, and Ride Isolation summary.'));
  if (!ok) return;
  const id = activeReviewId;
  if (lastReviewData.journey.journey_id !== id || !lastReviewData.verdict) {
    $('exportMsg').textContent = 'Wait for ride analysis to finish before archiving.';
    $('exportMsg').classList.remove('hidden');
    return;
  }
  const [a,g,w,loc] = await Promise.all(['accel','gravity','gyro','loc'].map(stream=>getRawStreamRows(id,stream)));
  if (id !== activeReviewId) return;
  const archivedGarage = computeCarFingerprint(a,g,w,loc,{
    targetFs:40, mountPlacement:lastReviewData.journey.mount_placement, infra:lastReviewData.infra
  });
  const patch = {
    archived_garage: archivedGarage,
    archived_verdict: lastReviewData.verdict || null,
    archived_fingerprint: lastReviewData.fingerprint || null,
    archived_ride_iso: lastReviewData.rideIso || null,
    archived_handling: lastReviewData.handlingWindows || [],
    archived_events: lastReviewData.events || []
  };
  const freed = await stripRawImuForJourney(id, patch);
  if (id !== activeReviewId) return;
  motionReplay.reset({...lastReviewData.journey, raw_imu_archived:true});
  showReviewMode('tripRoute');
  reviewSpectrum.set([id],['Journey']);
  $('btnArchiveImu')?.classList.add('hidden');
  const msg = $('exportMsg');
  if (msg) {
    msg.textContent = `Archived raw IMU (${freed} chunks freed). 1 Hz timeline, map & summary preserved.`;
    msg.classList.remove('hidden');
  }
  await refreshStorageInfo();
  await renderSavedList();
});

async function checkInterruptedRidesAndOrphans() {
  cleanupOrphanChunks().catch(() => {});
  const list = await listJourneys();
  const interrupted = list.find((j) => j.in_progress === true);
  const banner = $('recoveryBanner');
  if (!interrupted || !banner) return;
  const txt = $('recoveryText');
  if (txt) {
    txt.textContent = `Interrupted ride from ${formatDateTime(interrupted.started_at_iso)} (${formatDuration(interrupted.duration_s)})`;
  }
  banner.classList.remove('hidden');
  $('btnRecoverRide').onclick = async () => {
    await updateJourneyFields(interrupted.journey_id, { in_progress: false, interrupted: true });
    banner.classList.add('hidden');
    await renderSavedList();
    await openReview(interrupted.journey_id);
  };
  $('btnDiscardRide').onclick = async () => {
    await deleteJourney(interrupted.journey_id);
    banner.classList.add('hidden');
    await refreshStorageInfo();
    await renderSavedList();
  };
}

let experience;
function applyExperience() {
  if (!experience) return;
  const {advanced, motion, car} = visibility(experience,selectedMode);
  document.body.classList.toggle('casual', !advanced);
  document.body.classList.toggle('motion-off', !motion);
  $('experienceDetail').value = experience.detail;
  $('motionFocus').checked = motion;
  $('rememberTab').checked = experience.rememberTab;
  $('showTips').checked = experience.showTips;
  document.body.classList.toggle('tips-off',!experience.showTips);
  $('transitSetup').classList.toggle('hidden',car);
  $('selPlacement').closest('.placement-row').classList.toggle('hidden',!car);
  $('transitTitle').textContent = selectedMode === 'bus' ? 'Which bus?' : 'Which train?';
  $('chkMount').closest('label').hidden = !car;
  $('btnSetupGarage').classList.toggle('hidden', !car);
  if (currentView === 'review') renderPlaybackFrame();
}

async function setExperience(patch) {
  experience = {...experience,...patch};
  applyExperience();
  await savePref('experience',experience);
}
$('showTips').onchange = e => setExperience({showTips:e.target.checked});
$('rememberTab').onchange = e => setExperience({rememberTab:e.target.checked});
$('experienceDetail').onchange = e => setExperience({detail:e.target.value});
$('motionFocus').onchange = e => setExperience({motionFocus:e.target.checked});
$('labCompare').onclick = () => openCompareView();
$('labReturnToTrip').onclick = () => history.back();
$('labSegments').onclick = async () => {
  showView('segments');
  await renderSegmentsView();
};

function carLabel(car) {
  const name = car.vehicle_name || 'Unnamed car';
  const cars = garageState.cars;
  const duplicate = cars.filter(c => (c.vehicle_name || '').trim().toLowerCase() === (car.vehicle_name || '').trim().toLowerCase()).length > 1;
  return duplicate ? name + ' · ' + (cars.findIndex(c => c.car_id === car.car_id) + 1) : name;
}

function showComfort(j) {
  const saved = j.comfort_feedback;
  $('comfortValue').value = saved?.value || '';
  $('comfortReporter').value = saved?.reporter || 'unknown';
  $('comfortStatus').textContent = saved ? 'Saved on this device' : '';
  $('clearComfort').hidden = !saved;
  $('rateRide').textContent = saved ? 'Comfort ' + saved.value + '/5 · Edit rating' : 'Rate this ride';
}
async function saveComfort(value) {
  const j = feedbackJourney;
  const rating = comfortFeedback(value,$('comfortReporter').value);
  await storeFeedback({comfort_feedback:rating});
  if (j !== feedbackJourney) return;
  showComfort(j);
  if (!rating) $('comfortStatus').textContent = 'Comfort cleared';
  if (rating && !experience.motionFocus) revealScores();
  if (rating) $('skipRecall').textContent = 'Show scores';
}
$('saveComfort').onclick = () => {
  if (!$('comfortValue').value) {
    $('comfortStatus').textContent = 'Choose a rating or skip.';
    return;
  }
  saveComfort(Number($('comfortValue').value));
};
$('clearComfort').onclick = () => saveComfort(null);

function refreshTripSummary() {
  const data = lastReviewData;
  if (!data || data.journey !== feedbackJourney) return;
  const car = matchLocalCar(data.journey,garageState.cars);
  $('view-review').classList.remove('loading-trip');
  if (highlight) { clearHighlight(); renderPlaybackFrame(); }
  renderJourneySummary($('tripSummary'), data, {
    breakdown() {
      const chart = $('revDistBox');
      chart.scrollIntoView({block:'center'});
      (chart.querySelector('.lab-bars') || $('explainCalm')).focus({preventScroll:true});
    },
    ...visibility(experience,data.journey.mode), format:formatDuration, explain:openScoreExplainer,
    audit() {
      $('revAuditBox').scrollIntoView({block:'center'});
      $('revAuditBox').focus({preventScroll:true});
    },
    showFinding(finding,button) {
      highlight = {moments:finding.moments, index:0, button};
      stepHighlight(0);
      $('findingBack').focus({preventScroll:true});
      $('revTlViewport').scrollIntoView({block:'center'});
    },
    garage:car ? () => {
      const playhead = pbState.time;
      history.replaceState({view:'review',journeyId:activeReviewId,playhead},'','#review');
      showLinkedCar(car);
    } : null
  });
}

function showLinkedCar(car) {
  $('view-garage').classList.add('linked-car');
  $('garStatCard').classList.remove('hidden');
  $('garAvatarBox').disabled = true;
  populateGarageForm(car);
  showView('garage');
  history.replaceState({...history.state,linked:car.car_id},'','#garage');
  renderGarageStatCard(car);
  window.scrollTo(0,0);
}
$('returnToTrip').onclick = () => history.back();
$('previewVehicle').onclick = () => {
  const projection = shareFields(lastGarageCard);
  if (projection.overall == null) return;
  drawVehicle($('vehicleCanvas'),projection);
  $('vehicleStatus').textContent = '';
  $('sendVehicle').hidden = !navigator.canShare;
  $('vehiclePreview').showModal();
};
$('closeVehicle').onclick = () => $('vehiclePreview').close();
function exportVehicle(download) {
  $('vehicleCanvas').toBlob(async blob => {
    if (!blob) { $('vehicleStatus').textContent = 'Image unavailable.'; return; }
    const name = 'ride-comfort.png';
    if (download) { triggerDownload(blob,name); return; }
    const files = [new File([blob],name,{type:'image/png'})];
    try {
      if (!navigator.canShare?.({files})) throw Error('unsupported');
      await navigator.share({files});
    } catch (err) {
      $('vehicleStatus').textContent = err.name === 'AbortError' ? 'Sharing cancelled.' : 'Sharing unavailable. Download the image instead.';
    }
  },'image/png');
}
$('sendVehicle').onclick = () => exportVehicle(false);
$('downloadVehicle').onclick = () => exportVehicle(true);

// Boot
(async function init() {
  experience = await loadExperience();
  applyExperience();
  await registerServiceWorker();
  const savedMode = await getPref('mode', 'car');
  if (['car', 'bus', 'train'].includes(savedMode)) {
    selectedMode = savedMode;
    collectionMode = savedMode;
    document.querySelectorAll('.mode-btn').forEach((b) => b.classList.toggle('active', b.dataset.mode === selectedMode));
    $('mountTip').innerHTML = MOUNT_HINTS[selectedMode];
  }
  $('btnSetupGarage')?.classList.toggle('hidden', selectedMode !== 'car');
  prepareTransit(selectedMode);
  const savedSensors = await getPref('sensors', null);
  if (savedSensors) {
    if (savedSensors.imu !== undefined) $('chkImu').checked = !!savedSensors.imu;
    $('chkGps').checked = !!savedSensors.gps;
    $('chkMic').checked = !!savedSensors.mic;
    $('chkWake').checked = savedSensors.wake !== false;
  }
  const savedCfg = await getPref('meterConfig', null);
  meterConfig = currentMeterConfig(savedCfg);
  const savedMp = await getPref('mapProvider', 'onemap');
  if (['offline', 'osm', 'onemap', 'carto'].includes(savedMp)) defaultMapProvider = savedMp;
  setupCalibrations = (await getPref('setupCalibrations', {})) || {};
  const legacyCalibration = await getPref('calibration', null);
  if (legacyCalibration && legacyCalibration.suggested_deadband === meterConfig.noise_deadband_ms2) {
    // An old global calibration has no vehicle identity. Keep old rides intact.
    meterConfig.noise_deadband_ms2 = 0;
    await savePref('meterConfig', meterConfig);
    await savePref('calibration', null);
  }
  updateHomeCalibBadge();
  const savedDs = await getPref('driverStyleEnabled', true);
  driverStyleEnabled = savedDs !== false;
  const savedTheme = await getPref('theme', 'system');
  // v53 stored Black as an appearance. Preserve its dark background on upgrade.
  if (savedTheme === 'black') {
    await savePref('palette', 'black');
    await savePref('theme', 'dark');
    themePref = 'dark';
    applyPalette('black');
  } else {
    themePref = ['light', 'dark', 'system'].includes(savedTheme) ? savedTheme : 'system';
    applyPalette(await getPref('palette', 'electric'));
  }
  dateFmtPref = await getPref('dateFmt', 'ymd_24');
  durFmtPref = await getPref('durFmt', 'short');
  applyHudDial(await getPref('hudDial', 'logo'));
  autoDimPref = normalizeAutoDimPref(await getPref('autoDimSec', 'never'));

  // Distinguish active local dev/test PWA from production GitHub Pages PWA
  const isDevHost = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname) || location.hostname.endsWith('.local');
  if (isDevHost) {
    document.title = 'Quease-o-meter (Test)';
    document.querySelectorAll('.brand-title').forEach((el) => {
      if (!el.textContent.includes('(Test)')) el.textContent = `${el.textContent.trim()} (Test)`;
    });
    const railBrand = document.querySelector('.rail-brand');
    if (railBrand) railBrand.title = 'Quease-o-meter (Test)';
  }

  garageState = await getGarageState();
  updateGarageSummaries();
  if ($('selPlacement') && garageState?.mount_placement) {
    $('selPlacement').value = garageState.mount_placement;
    updateHomeCalibBadge();
    if (selectedMode === 'car' && PLACEMENT_HINTS[garageState.mount_placement]) {
      $('mountTip').innerHTML = PLACEMENT_HINTS[garageState.mount_placement];
    }
    const isRigid = garageState.mount_placement === 'console_rigid' || garageState.mount_placement === 'dash_vent';
    $('chkMount').checked = false;
    $('chkMount').disabled = !isRigid;
  }
  applyExperience();
  updatePreflight();
  const demoActive = isDemoMode();
  $('demoBanner')?.classList.toggle('hidden', !demoActive);
  $('btnExitDemo')?.addEventListener('click', () => exitDemoMode());
  const demoBtn = $('btnToggleDemo');
  if (demoBtn) {
    demoBtn.textContent = demoActive ? 'Exit Demo Mode' : 'Enter Demo Mode (Sample Data)';
    demoBtn.addEventListener('click', () => demoActive ? exitDemoMode() : enterDemoMode('#journeys'));
  }
  await seedSampleJourneyIfFirstInstall();
  await seedIsolatedDemoData();
  await checkInterruptedRidesAndOrphans();
  await refreshStorageInfo();
  await renderSavedList();

  // Restore last viewed page on refresh (skip #hud)
  const hashView = (window.location.hash || '').replace('#', '').replace('-menu', '');
  const saved = loadLastView();
  const lastTab = {review:'journeys',compare:'journeys',calibrate:'setup',segments:'lab'}[saved?.view] || saved?.view;
  const home = experience.rememberTab && ['garage','setup','journeys','lab','settings'].includes(lastTab) ? lastTab : 'garage';
  const restoreView = hashView && hashView !== 'hud' && views[hashView] ? hashView : home;
  const restoreId = saved?.journeyId || null;

  suppressHistory = true;
  try {
    if (restoreView === 'journeys') {
      showView('journeys', { push: false });
    } else if (restoreView === 'segments') {
      showView('segments', { push: false });
      await renderSegmentsView();
    } else if (restoreView === 'lab') {
      showView('lab', { push: false });
      await renderLabView();
    } else if (restoreView === 'garage') {
      await openGarageView(false);
    } else if (restoreView === 'settings') {
      await openSettingsView(false);
    } else if (restoreView === 'compare') {
      await openCompareView();
    } else if (restoreView === 'review' && restoreId) {
      await openReview(restoreId);
    } else {
      showView('setup', { push: false });
    }
  } catch {
    showView('setup', { push: false });
  } finally {
    history.replaceState({view:currentView,journeyId:activeReviewId},'');
    suppressHistory = false;
  }
  updateSavedTimelines().catch(() => console.warn('Saved ride updates deferred.'));
})();
