const STUDIO = __STUDIO_DATA__;
const MAP_DATA = __MAP_DATA__;
const KEYS = Object.keys(STUDIO);
const MODE_META = {
  car: {
    label: 'Car', color: 'var(--mode-car)', styleLabel: 'Driver Style',
    infraLabel: 'Humps & Signals', hint: 'Flat, rigid mount · driver & vehicle response',
    icon: '<svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round"><path d="M5 11l1.6-4.4A2 2 0 018.5 5h7a2 2 0 011.9 1.6L19 11"/><path d="M3 14.5v-1a2.5 2.5 0 012.5-2.5h13a2.5 2.5 0 012.5 2.5v1a1.5 1.5 0 01-1.5 1.5H4.5A1.5 1.5 0 013 14.5z"/><path d="M5 16v2.5a1 1 0 001 1h1.5a1 1 0 001-1V16M15.5 16v2.5a1 1 0 001 1H18a1 1 0 001-1V16"/><circle cx="7.5" cy="13.5" r="0.9" fill="currentColor" stroke="none"/><circle cx="16.5" cy="13.5" r="0.9" fill="currentColor" stroke="none"/></svg>'
  },
  bus: {
    label: 'Bus', color: 'var(--mode-bus)', styleLabel: 'Ride Smoothness',
    infraLabel: 'Humps & Stops', hint: 'Passenger proxy · braking, sway & standing balance',
    icon: '<svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="3" width="16" height="14.5" rx="3.5"/><path d="M4 10.5h16M8 3v-0.2M16 3v-0.2"/><path d="M6.5 17.5V20a1 1 0 001 1h1a1 1 0 001-1v-2.5M14.5 17.5V20a1 1 0 001 1h1a1 1 0 001-1v-2.5"/><path d="M2.5 7.5v3M21.5 7.5v3"/><circle cx="8" cy="14" r="1" fill="currentColor" stroke="none"/><circle cx="16" cy="14" r="1" fill="currentColor" stroke="none"/></svg>'
  },
  train: {
    label: 'Train', color: 'var(--mode-train)', styleLabel: 'Rail Smoothness',
    infraLabel: 'Stations & Gaps', hint: 'Passenger proxy · tunnel GPS gaps expected underground',
    icon: '<svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="3" width="14" height="14" rx="4.5"/><path d="M5 10h14M12 3v7"/><path d="M8.5 17L6 21M15.5 17L18 21M7.5 19h9"/><circle cx="9" cy="13.5" r="1" fill="currentColor" stroke="none"/><circle cx="15" cy="13.5" r="1" fill="currentColor" stroke="none"/></svg>'
  }
};
const TITLES = {
  record: 'Record',
  replay: 'Journeys',
  map: 'Segment Map',
  lab: 'NVH Lab (Noise · Vibration · Harshness)',
  garage: 'Garage & Loadout',
  settings: 'Settings',
  disclosure: 'Methodology & Disclosure'
};
const MODES_STORAGE_KEY = 'queaseometer_modes_v1';
const UI_STORAGE_KEY = 'queaseometer_ui_v1';
const SEG_NAMES_STORAGE_KEY = 'queaseometer_seg_names_v1';
const MAP_PROVIDER_META = {
  onemap: { label: 'OneMap (Singapore)', attr: 'OneMap © SLA', privacy: 'Online OneMap tiles send tile-area requests to onemap.gov.sg.' },
  osm: { label: 'OpenStreetMap', attr: '© OpenStreetMap contributors', privacy: 'Online OSM tiles send tile-area requests to tile.openstreetmap.org.' },
  carto: { label: 'CartoDB', attr: '© CARTO · © OSM', privacy: 'Online CartoDB tiles send tile-area requests to basemaps.cartocdn.com.' },
  offline: { label: 'Offline', attr: 'Offline · No external tiles', privacy: 'Offline mode makes zero external tile requests.' }
};
const segNameOverrides = (() => {
  try { return JSON.parse(localStorage.getItem(SEG_NAMES_STORAGE_KEY) || '{}'); } catch (e) { return {}; }
})();
function segDisplayName(s) {
  if (!s) return '';
  return (segNameOverrides[s.id] && segNameOverrides[s.id].trim()) || s.display_name || s.id;
}
function saveSegName(segId, nextName) {
  const clean = (nextName || '').trim();
  if (clean) segNameOverrides[segId] = clean;
  else delete segNameOverrides[segId];
  try { localStorage.setItem(SEG_NAMES_STORAGE_KEY, JSON.stringify(segNameOverrides)); } catch (e) {}
}

const savedUi = (() => {
  try { return JSON.parse(localStorage.getItem(UI_STORAGE_KEY) || '{}'); } catch (e) { return {}; }
})();
let activeKey = (savedUi.activeKey && STUDIO[savedUi.activeKey]) ? savedUi.activeKey : KEYS[0];
let activeTab = TITLES[savedUi.activeTab] ? savedUi.activeTab : 'record';
let activeSubTab = (savedUi.activeSubTab === 'cockpit' || savedUi.activeSubTab === 'compare') ? savedUi.activeSubTab : 'cockpit';
let modeFilter = (savedUi.modeFilter === 'all' || MODE_META[savedUi.modeFilter]) ? savedUi.modeFilter : 'all';
let themeMode = (savedUi.themeMode === 'system' || savedUi.themeMode === 'dark' || savedUi.themeMode === 'light') ? savedUi.themeMode : (savedUi.theme === 'light' ? 'light' : 'system');
const sysLightMq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: light)') : null;
let theme = themeMode === 'system' ? ((sysLightMq && sysLightMq.matches) ? 'light' : 'dark') : themeMode;
let mapProvider = (['onemap', 'osm', 'carto', 'offline'].includes(savedUi.mapProvider)) ? savedUi.mapProvider : 'onemap';
let defaultSpeed = [1, 5, 15, 30].includes(Number(savedUi.defaultSpeed)) ? Number(savedUi.defaultSpeed) : 5;
const LOAD_PRESETS = {
  standard: { thr: 38, rate: 0.35, tau: 900 },
  sensitive: { thr: 28, rate: 0.60, tau: 1500 },
  toddler: { thr: 20, rate: 0.90, tau: 2100 }
};
let loadThr = Number.isFinite(Number(savedUi.loadThr)) ? Number(savedUi.loadThr) : 38;
let loadRate = Number.isFinite(Number(savedUi.loadRate)) ? Number(savedUi.loadRate) : 0.35;
let loadTau = Number.isFinite(Number(savedUi.loadTau)) ? Number(savedUi.loadTau) : 900;
let carryoverOn = savedUi.carryoverOn !== false;
let titleOrder = (savedUi.titleOrder === 'name_first') ? 'name_first' : 'time_first';
let durFmt = (savedUi.durFmt === 'clock') ? 'clock' : 'hms';
let cardMaxTags = [1, 2, 3, 99].includes(Number(savedUi.cardMaxTags)) ? Number(savedUi.cardMaxTags) : 2;

function parseTripStartMs(fileStr) {
  const m = /^(\d{4})-(\d{2})-(\d{2})_(\d{2})-(\d{2})-(\d{2})/.exec(fileStr || '');
  if (!m) return null;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6]));
}
function formatSgtTimestamp(fileStr, fallbackLabel) {
  const ms = parseTripStartMs(fileStr);
  if (ms === null) return (fallbackLabel || '').split(' (')[0];
  const sgt = new Date(ms + 8 * 3600 * 1000);
  const mon = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][sgt.getUTCMonth()];
  const day = sgt.getUTCDate();
  const hh = String(sgt.getUTCHours()).padStart(2, '0');
  const mm = String(sgt.getUTCMinutes()).padStart(2, '0');
  return `${mon} ${day}, ${hh}:${mm} SGT`;
}
function journeyDisplayLines(k) {
  const t = STUDIO[k], mode = getJourneyMode(k), mm = MODE_META[mode];
  const tsText = formatSgtTimestamp(t.file, t.label);
  const rawSub = t.label.includes('(') ? t.label.split('(')[1].replace(')', '') : '';
  const isPureTime = /^\d{2}:\d{2}\s*SGT$/i.test(rawSub.trim());
  const customName = (!rawSub || isPureTime) ? '' : rawSub;
  if (titleOrder === 'name_first') return { primary: customName || tsText, secondary: customName ? tsText : '' };
  return { primary: tsText, secondary: customName };
}
function fmtDur(sec) {
  const s = Math.max(0, Math.round(sec || 0));
  if (durFmt === 'clock') return mmss(s);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), rem = s % 60;
  if (h > 0) return `${h}h ${m}m ${rem}s`;
  return `${m}m ${String(rem).padStart(2, '0')}s`;
}

function recomputeAllLoads() {
  const ordered = [...KEYS].sort((a, b) => (parseTripStartMs(STUDIO[a].file) || 0) - (parseTripStartMs(STUDIO[b].file) || 0));
  let prevEndMs = null, prevFinalLoad = 0.0;
  ordered.forEach(k => {
    const d = STUDIO[k];
    if (!d || !Array.isArray(d.rows)) return;
    const startMs = parseTripStartMs(d.file);
    let load = 0.0, carryPct = 0.0, gapMin = null;
    if (carryoverOn && prevEndMs !== null && startMs !== null) {
      const gapS = (startMs - prevEndMs) / 1000.0;
      if (gapS >= 0 && gapS <= 4 * 3600 && prevFinalLoad > 0.5) {
        load = prevFinalLoad * Math.exp(-gapS / Math.max(60, loadTau));
        carryPct = Math.round(load * 10) / 10;
        gapMin = Math.round(gapS / 60);
      }
    }
    d.carryover_start_pct = carryPct;
    d.carryover_gap_min = gapMin;
    for (let i = 0; i < d.rows.length; i++) {
      const r = d.rows[i];
      const dt = i > 0 ? Math.max(0.1, Math.min(5.0, r[0] - d.rows[i - 1][0])) : 1.0;
      const q = r[2] || 0;
      if (q > loadThr) {
        const ex = (q - loadThr) / 25.0;
        load += ex * ex * loadRate * dt;
      } else if (q < 20.0 && load > 0.0) {
        load *= Math.exp(-dt / Math.max(60, loadTau));
      }
      r[8] = Math.round(load * 10) / 10;
    }
    const peak = d.rows.length ? Math.max(...d.rows.map(x => x[8] || 0)) : 0;
    if (d.summary) d.summary.peak_puke_load_pct = Math.round(peak * 10) / 10;
    prevFinalLoad = load;
    prevEndMs = startMs !== null ? (startMs + (d.duration_s || 0) * 1000) : null;
  });
}
let sensitivityProfile = (['standard', 'sensitive', 'toddler', 'custom'].includes(savedUi.sensitivityProfile)) ? savedUi.sensitivityProfile : 'standard';
let prefLayerHumps = savedUi.prefLayerHumps !== false;
let prefLayerLights = !!savedUi.prefLayerLights;
let prefLayerOthers = !!savedUi.prefLayerOthers;
let prefLayerFollow = savedUi.prefLayerFollow !== false;
let device = (savedUi.device === 'tablet' || savedUi.device === 'mobile') ? savedUi.device : 'tablet';
let idx = 0, playing = false, timer = null;
let tlZoom = 1, fsOpen = false, showRaw = savedUi.trimDefault === 'raw';
let showSpeech = savedUi.showSpeech !== false;
let showBands = savedUi.showBands !== false;
let showP50Line = !!savedUi.showP50Line;
let showLoadLine = savedUi.showLoadLine !== false;
let showMarkers = savedUi.showMarkers !== false;
let showKinLayer = savedUi.showKinLayer !== false;
let kinMode = (['speed', 'accel', 'jerk'].includes(savedUi.kinMode)) ? savedUi.kinMode : 'speed';
let pathsModeFilter = 'all', pathsSearchText = '';

function isHandlingSec(d, sec) {
  if (!d || !d.handling) return false;
  if (typeof d.handling.trim_start_s === 'number' && sec < d.handling.trim_start_s) return true;
  if (typeof d.handling.trim_end_s === 'number' && d.handling.trimmed_seconds_total > 0 && sec >= d.handling.trim_end_s) return true;
  if (Array.isArray(d.handling.handling_windows)) {
    return d.handling.handling_windows.some(w => sec >= w.start_s && sec <= w.end_s);
  }
  return false;
}
function effectiveStats(k) {
  const d = STUDIO[k];
  const hasHnd = d.handling && Array.isArray(d.handling.handling_windows) && d.handling.handling_windows.length > 0;
  if (showRaw || !hasHnd) {
    return {
      rows: d.rows,
      calm_pct: d.summary.band_pct.calm,
      p50: d.summary.p50_score,
      p95: d.summary.p95_score,
      peak_load: d.summary.peak_puke_load_pct ?? 0,
      top_moments: d.top_moments || [],
      is_trimmed: false
    };
  }
  const rows = d.rows.filter(r => !isHandlingSec(d, r[0]));
  if (!rows.length) {
    return {
      rows: d.rows,
      calm_pct: d.summary.band_pct.calm,
      p50: d.summary.p50_score,
      p95: d.summary.p95_score,
      peak_load: d.summary.peak_puke_load_pct ?? 0,
      top_moments: d.top_moments || [],
      is_trimmed: false
    };
  }
  const scores = rows.map(r => r[2]).sort((a, b) => a - b);
  const calm = Math.round(1000 * rows.filter(r => r[2] < 30).length / rows.length) / 10;
  const p50 = Math.round(scores[Math.floor(scores.length / 2)] * 10) / 10;
  const p95 = Math.round(scores[Math.min(scores.length - 1, Math.floor(scores.length * 0.95))] * 10) / 10;
  const peak_load = Math.round(Math.max(...rows.map(r => r[8] || 0)) * 10) / 10;
  // Recompute spaced >=20s top peaks from clean rows
  const ranked = [...rows].sort((a, b) => b[2] - a[2]);
  const top_moments = [];
  for (const r of ranked) {
    if (top_moments.some(m => Math.abs(r[0] - m.t) < 20)) continue;
    top_moments.push({ t: r[0], mmss: mmss(r[0]), nausea_proxy: Math.round(r[2] * 10) / 10 });
    if (top_moments.length >= 6) break;
  }
  return { rows, calm_pct: calm, p50, p95, peak_load, top_moments, is_trimmed: true };
}

function saveUiState() {
  try {
    localStorage.setItem(UI_STORAGE_KEY, JSON.stringify({
      activeKey, activeTab, activeSubTab, modeFilter, theme, themeMode,
      mapProvider, defaultSpeed, sensitivityProfile, trimDefault: showRaw ? 'raw' : 'trimmed', device,
      prefLayerHumps, prefLayerLights, prefLayerOthers, prefLayerFollow,
      showSpeech, showBands, showP50Line, showLoadLine, showMarkers,
      loadThr, loadRate, loadTau, carryoverOn, titleOrder, durFmt,
      showKinLayer, kinMode, cardMaxTags
    }));
  } catch (e) {}
}

// Load saved per-journey mode overrides
const modeOverrides = (() => {
  try { return JSON.parse(localStorage.getItem(MODES_STORAGE_KEY) || '{}'); } catch (e) { return {}; }
})();
function getJourneyMode(k) {
  const m = modeOverrides[k] || (STUDIO[k] && STUDIO[k].mode) || 'car';
  return MODE_META[m] ? m : 'car';
}
function setJourneyMode(k, mode) {
  if (!MODE_META[mode]) return;
  modeOverrides[k] = mode;
  try { localStorage.setItem(MODES_STORAGE_KEY, JSON.stringify(modeOverrides)); } catch (e) {}
  refreshTrip();
}

// Segment Map state (Segment-first: start with no noisy overlapping paths)
let zoom = 14, centerLat = 1.3521, centerLon = 103.8198, selectedSeg = null;
// Journey Path Map state (independent pan/zoom)
let pZoom = 14, pLat = 1.3521, pLon = 103.8198, followPlayhead = prefLayerFollow;
const FOLLOW_ZOOM = 16;
const tileCache = new Map();
const tripVisible = {};
MAP_DATA.trips.forEach(t => tripVisible[t.id] = false);

function css(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }
function mmss(s) { return String(Math.floor(s/60)).padStart(2,'0') + ':' + String(Math.floor(s%60)).padStart(2,'0'); }
function bandName(s) { return s < 30 ? 'calm' : (s < 60 ? 'watch' : 'rough'); }
function bandColor(b) { return b === 'rough' ? css('--rough') : (b === 'watch' ? css('--watch') : css('--calm')); }

function syncBrandIcons() {
  const src = theme === 'light' ? '../assets/queaseometer-icon-light.jpg' : '../assets/queaseometer-icon.jpg';
  document.querySelectorAll('.app-icon').forEach(img => { img.src = src; });
  const fav = document.getElementById('appFavicon');
  if (fav) fav.href = src;
}
function setTheme(next) {
  theme = next;
  document.documentElement.setAttribute('data-theme', theme);
  const tb = document.getElementById('themeBtn'); if (tb) tb.textContent = theme === 'dark' ? '☀' : '☾';
  const dtl = document.getElementById('drawerThemeLabel'); if (dtl) dtl.textContent = theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode';
  syncBrandIcons();
  saveUiState();
  drawAll();
}
function toggleDevice() {
  device = device === 'tablet' ? 'mobile' : 'tablet';
  document.documentElement.setAttribute('data-device', device);
  const db = document.getElementById('devBtn'); if (db) db.textContent = device === 'tablet' ? 'Dev: Tablet' : 'Dev: Mobile';
  const ddl = document.getElementById('drawerDevLabel'); if (ddl) ddl.textContent = device === 'tablet' ? 'Dev: Mobile Preview' : 'Dev: Tablet Preview';
  document.querySelector('#railDev span').textContent = device === 'tablet' ? 'Mobile' : 'Tablet';
  saveUiState();
  setTimeout(() => { fitPathForActive(); drawAll(); }, 80);
}
function syncTabChrome() {
  // Show Journeys sidebar / mobile switcher & inline mode switcher only where journey selection applies (Journeys & Lab)
  const showJ = (activeTab === 'replay' || activeTab === 'lab');
  const jp = document.querySelector('.journeys-pane');
  const mj = document.getElementById('mobJourneyBtn');
  const tm = document.getElementById('topbarJourneyMeta');
  if (jp) jp.style.display = showJ ? '' : 'none';
  if (mj) mj.style.display = 'inline-flex';
  const chev = mj ? mj.querySelector('.sub-chev') : null;
  if (chev) chev.style.display = showJ ? '' : 'none';
  if (tm) tm.style.display = showJ ? '' : 'none';
}
const navDrawer = document.getElementById('navDrawer');
const drawerScrim = document.getElementById('drawerScrim');
const menuBtn = document.getElementById('menuBtn');
const navRail = document.querySelector('.nav-rail');
function setDrawerOpen(open) {
  if (!navDrawer || !drawerScrim) return;
  const shellEl = document.querySelector('.shell');
  navDrawer.classList.toggle('open', open);
  drawerScrim.classList.toggle('open', open);
  if (shellEl) shellEl.classList.toggle('drawer-open', open);
  navDrawer.setAttribute('aria-hidden', open ? 'false' : 'true');
  if (menuBtn) {
    menuBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    menuBtn.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
    menuBtn.classList.toggle('docked', open);
    if (open) {
      const shift = Math.max(0, Math.round(navDrawer.getBoundingClientRect().width - 60));
      menuBtn.style.transform = `translate3d(${shift}px, 0, 0) scale(1.02)`;
    } else {
      menuBtn.style.transform = '';
    }
  }
}
function isDesktopRailViewport() {
  return device !== 'mobile' && window.innerWidth > 1100;
}
if (menuBtn) {
  menuBtn.onclick = () => {
    if (isDesktopRailViewport() && navRail) {
      navRail.classList.toggle('expanded');
      menuBtn.setAttribute('aria-expanded', navRail.classList.contains('expanded') ? 'true' : 'false');
    } else {
      setDrawerOpen(!navDrawer.classList.contains('open'));
    }
  };
}
if (drawerScrim) drawerScrim.onclick = () => setDrawerOpen(false);
const drawerCloseBtn = document.getElementById('drawerCloseBtn');
if (drawerCloseBtn) drawerCloseBtn.onclick = () => setDrawerOpen(false);
const drawerThemeBtn = document.getElementById('drawerThemeBtn');
if (drawerThemeBtn) drawerThemeBtn.onclick = () => {
  themeMode = theme === 'dark' ? 'light' : 'dark';
  const pm = document.getElementById('prefThemeMode'); if (pm) pm.value = themeMode;
  setTheme(themeMode);
  setDrawerOpen(false);
};
const drawerDevBtn = document.getElementById('drawerDevBtn');
if (drawerDevBtn) drawerDevBtn.onclick = () => { toggleDevice(); setDrawerOpen(false); };

const journeySheet = document.getElementById('journeySheet');
const mobJourneyBtn = document.getElementById('mobJourneyBtn');
const closeJourneySheet = document.getElementById('closeJourneySheet');
if (mobJourneyBtn && journeySheet) mobJourneyBtn.onclick = () => {
  if (activeTab === 'replay' || activeTab === 'lab') journeySheet.classList.add('open');
};
if (closeJourneySheet && journeySheet) closeJourneySheet.onclick = () => journeySheet.classList.remove('open');
if (journeySheet) journeySheet.addEventListener('click', e => { if (e.target === journeySheet) journeySheet.classList.remove('open'); });

let prevTab = 'record';
let _restoringHistory = false;
function _pushHistorySnapshot() {
  if (_restoringHistory || !window.history || !history.pushState) return;
  const st = { tab: activeTab, subTab: activeSubTab, key: activeKey };
  const cur = history.state;
  if (cur && cur.tab === st.tab && cur.subTab === st.subTab && cur.key === st.key) return;
  try { history.pushState(st, ''); } catch (e) {}
}
window.addEventListener('popstate', e => {
  // Close overlays first before stepping back views
  if (navDrawer && navDrawer.classList.contains('open')) { setDrawerOpen(false); return; }
  if (journeySheet && journeySheet.classList.contains('open')) { journeySheet.classList.remove('open'); return; }
  if (typeof fsOpen !== 'undefined' && fsOpen) { closeFsModal(); return; }
  const st = e.state;
  if (!st) return;
  _restoringHistory = true;
  try {
    if (st.key && STUDIO[st.key] && st.key !== activeKey) selectJourney(st.key);
    if (st.subTab && (st.subTab === 'cockpit' || st.subTab === 'compare')) activeSubTab = st.subTab;
    if (st.tab && TITLES[st.tab]) setTab(st.tab);
  } finally {
    _restoringHistory = false;
  }
});
function setTab(tab) {
  const isMeta = (tab === 'settings' || tab === 'disclosure');
  const curIsMeta = (activeTab === 'settings' || activeTab === 'disclosure');
  if (isMeta && !curIsMeta) prevTab = activeTab;
  if (!isMeta) prevTab = tab;
  activeTab = tab;
  setDrawerOpen(false);
  document.getElementById('viewTitle').textContent = TITLES[tab];
  document.querySelectorAll('[data-tab]').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  document.querySelectorAll('.pane').forEach(p => p.classList.toggle('active', p.id === 'pane-' + tab));
  document.getElementById('mainScroll').scrollTop = 0;
  syncTabChrome();
  saveUiState();
  _pushHistorySnapshot();
  if (tab === 'record') renderRecordRecent();
  if (tab === 'map') setTimeout(() => { buildMapSidebar(); drawMap(); }, 30);
  if (tab === 'lab') setTimeout(() => { drawNoiseCurves(); drawVibBands(); renderLabSegments(); }, 30);
  if (tab === 'replay') setTimeout(() => setSubTab(activeSubTab), 20);
}
function setSubTab(st) {
  activeSubTab = st;
  document.querySelectorAll('[data-subtab]').forEach(b => b.classList.toggle('active', b.dataset.subtab === st));
  document.querySelectorAll('.subpane').forEach(p => p.classList.toggle('active', p.id === 'subpane-' + st));
  saveUiState();
  if (st === 'cockpit') setTimeout(() => {
    drawTimelineCanvas('tlCanvas', tlZoom);
    if (playing && followPlayhead) snapPathToPlayhead(true);
    drawPathMap();
  }, 25);
  if (st === 'compare') renderComparison();
}

const _tbEl = document.getElementById('themeBtn'); if (_tbEl) _tbEl.onclick = () => { themeMode = theme === 'dark' ? 'light' : 'dark'; const pm = document.getElementById('prefThemeMode'); if (pm) pm.value = themeMode; setTheme(themeMode); };
const _dbEl = document.getElementById('devBtn'); if (_dbEl) _dbEl.onclick = toggleDevice;
document.getElementById('railDev').onclick = toggleDevice;
document.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => {
  const target = b.dataset.tab;
  if ((target === 'settings' || target === 'disclosure') && activeTab === target) setTab(prevTab || 'replay');
  else setTab(target);
});
const _goBack = () => {
  if (window.history && history.length > 1 && history.state) {
    history.back();
  } else {
    setTab(prevTab || 'record');
  }
};
document.getElementById('settingsBackBtn').onclick = _goBack;
const _discBack = document.getElementById('disclosureBackBtn');
if (_discBack) _discBack.onclick = _goBack;
document.querySelectorAll('[data-subtab]').forEach(b => b.onclick = () => setSubTab(b.dataset.subtab));

// Mode switcher buttons inside hero
document.querySelectorAll('.ms-btn').forEach(b => {
  const m = b.dataset.mode;
  b.innerHTML = MODE_META[m].icon + `<span>${MODE_META[m].label}</span>`;
  b.onclick = () => setJourneyMode(activeKey, m);
});

// Mode filters (tablet sidebar & mobile strip stay in sync)
function setModeFilter(f) {
  modeFilter = f;
  document.querySelectorAll('[data-filter]').forEach(b => b.classList.toggle('active', b.dataset.filter === f));
  saveUiState();
  renderJourneyLists();
}
document.querySelectorAll('[data-filter]').forEach(b => {
  const f = b.dataset.filter;
  if (MODE_META[f]) {
    b.innerHTML = MODE_META[f].icon;
    b.title = `${MODE_META[f].label} journeys`;
    b.setAttribute('aria-label', `${MODE_META[f].label} journeys`);
  }
  b.onclick = () => setModeFilter(f);
});

function filteredKeys() {
  const base = modeFilter === 'all' ? KEYS : KEYS.filter(k => getJourneyMode(k) === modeFilter);
  return [...base].sort((a, b) => {
    const fa = (STUDIO[a] && STUDIO[a].file) || '';
    const fb = (STUDIO[b] && STUDIO[b].file) || '';
    if (fa && fb && fa !== fb) return fb.localeCompare(fa);
    return KEYS.indexOf(b) - KEYS.indexOf(a);
  });
}

function renderJourneyLists() {
  const keys = filteredKeys();
  const box = document.getElementById('tripBtns'); box.innerHTML = '';
  const mob = document.getElementById('mobTripChips'); mob.innerHTML = '';
  document.getElementById('journeyCount').textContent = `${keys.length}/${KEYS.length}`;
  if (!keys.length) {
    box.innerHTML = `<div class="callout">No ${modeFilter} journeys yet. Switch any journey's mode inside the hero bar.</div>`;
    mob.innerHTML = `<span class="sub" style="padding:4px 6px;">No ${modeFilter} journeys — tap a mode on any journey</span>`;
    return;
  }
  keys.forEach(k => {
    const t = STUDIO[k], mode = getJourneyMode(k), mm = MODE_META[mode];
    const es = effectiveStats(k);
    const peak = es.peak_load;
    const calm = es.calm_pct;
    const { primary, secondary } = journeyDisplayLines(k);
    const loadCol = peak >= 100 ? 'var(--rough)' : (peak >= 50 ? 'var(--watch)' : 'var(--calm)');
    const p95Col = es.p95 >= 60 ? 'var(--rough)' : (es.p95 >= 30 ? 'var(--watch)' : 'var(--calm)');
    const tagList = [
      `<span class="dc-tag" style="color:${loadCol};">Buildup ${peak}%</span>`,
    ];
    if (carryoverOn && t.carryover_start_pct >= 5) {
      tagList.push(`<span class="dc-tag" style="color:var(--watch);" title="Residual motion buildup carried over after ${t.carryover_gap_min}m gap">+${t.carryover_start_pct}% carry</span>`);
    }
    tagList.push(`<span class="dc-tag" style="color:${p95Col};" title="Worst 5% QScore (P95)">P95 ${Math.round(es.p95)}</span>`);
    if (t.handling && t.handling.trimmed_seconds_total > 0) {
      tagList.push(`<span class="dc-tag" style="color:var(--watch);" title="Auto-trimmed phone pickup/handling (-${mmss(t.handling.trimmed_seconds_total)})">${showRaw ? 'Raw' : 'Trimmed'}</span>`);
    }
    const tagsHtml = tagList.slice(0, cardMaxTags).join('');
    const subLine = secondary ? `<div class="jc-name">${secondary}</div>` : '';
    const cardInner = `
      <div class="jc-top" style="gap:6px;">
        <span style="display:inline-flex; align-items:center; gap:5px; min-width:0; flex:1;">
          <span class="jc-mode-ico" style="color:${mm.color};" title="${mm.label}">${mm.icon}</span>
          <span style="white-space:nowrap; overflow:hidden; text-overflow:ellipsis; font-size:0.78rem;">${primary}</span>
        </span>
        <span class="jc-dur">⏱ ${fmtDur(t.duration_s)}</span>
      </div>
      ${subLine}
      <div class="jc-tags" style="margin-top:0; gap:4px;">${tagsHtml}</div>`;

    const card = document.createElement('button');
    card.className = 'journey-card' + (k === activeKey ? ' active' : '');
    card.innerHTML = cardInner;
    card.onclick = () => selectJourney(k);
    box.appendChild(card);

    const chip = document.createElement('button');
    chip.className = 'journey-card' + (k === activeKey ? ' active' : '');
    chip.innerHTML = cardInner;
    chip.onclick = () => {
      selectJourney(k);
      const js = document.getElementById('journeySheet'); if (js) js.classList.remove('open');
    };
    mob.appendChild(chip);
  });
  const activeMeta = STUDIO[activeKey];
  const subIco = document.getElementById('subModeIco');
  if (subIco) {
    const mmNow = MODE_META[getJourneyMode(activeKey)];
    subIco.innerHTML = mmNow.icon;
    subIco.style.color = mmNow.color;
  }
}

function selectJourney(k) {
  stopCamGlide();
  activeKey = k; idx = 0; stop();
  saveUiState();
  fitPathForActive();
  refreshTrip();
}

function updateHeroForMode() {
  const d = STUDIO[activeKey], mode = getJourneyMode(activeKey), mm = MODE_META[mode];
  document.getElementById('heroTitle').textContent = d.label;
  document.getElementById('heroDur').textContent = mmss(d.duration_s);
  document.getElementById('tripSubtitle').textContent = `${mm.label} · ${d.label} · ${mmss(d.duration_s)}`;
  const badge = document.getElementById('heroModeBadge');
  badge.className = `mode-pill ${mode}`;
  badge.innerHTML = mm.icon + `<span>${mm.label}</span>`;
  document.getElementById('heroModeHint').textContent = mm.hint;
  document.querySelectorAll('.ms-btn').forEach(b => b.classList.toggle('active', b.dataset.mode === mode));
  document.getElementById('styleRowLabel').textContent = 'Style';
  document.getElementById('yawRow').style.display = mode === 'car' ? 'flex' : 'none';
  document.getElementById('legendInfra').textContent = mode === 'train' ? '● Station / gap' : (mode === 'bus' ? '▲ Hump · ● Stop' : '▲ Hump · ● Signal');
  document.getElementById('fsTitle').textContent = `${mm.label}: ${d.label}`;
  // Garage is strictly for Car mode
  const isCar = mode === 'car';
  document.querySelectorAll('[data-tab="garage"]').forEach(b => { b.style.display = isCar ? '' : 'none'; });
  if (!isCar && activeTab === 'garage') setTab('replay');
}

function computeAccelSeries(rows) {
  const out = new Array(rows.length).fill(null);
  for (let i = 1; i < rows.length; i++) {
    const dt = rows[i][0] - rows[i - 1][0];
    if (rows[i][1] === null || rows[i - 1][1] === null || dt <= 0.2 || dt > 5.0) continue;
    out[i] = ((rows[i][1] - rows[i - 1][1]) / 3.6) / dt; // m/s^2 from GPS speed delta
  }
  return out;
}
function kinCardStats(rows) {
  if (kinMode === 'speed') {
    const spds = rows.map(r => r[1]).filter(v => v !== null && Number.isFinite(v));
    const maxS = spds.length ? Math.max(...spds) : 0;
    return {
      lbl: 'Max Speed',
      val: spds.length ? `${Math.round(maxS)} <small style="font-size:0.65rem;font-weight:600;">km/h</small>` : '—',
      col: css('--accent'),
      tip: '<strong>Max Speed (km/h):</strong> Peak GPS speed on the trimmed ride. <em>Tap card to toggle speed curve · tap ⇄ to cycle Speed / Δa / Jerk.</em>'
    };
  }
  if (kinMode === 'accel') {
    const accs = computeAccelSeries(rows).filter(v => v !== null);
    const maxA = accs.length ? Math.max(...accs.map(Math.abs)) : 0;
    return {
      lbl: 'Peak Δa',
      val: accs.length ? `${maxA.toFixed(2)} <small style="font-size:0.62rem;font-weight:600;">m/s²</small>` : '—',
      col: css('--watch'),
      tip: '<strong>Peak Longitudinal Δa (GPS dv/dt):</strong> Peak accel/decel estimate in m/s² from GPS speed changes (coarse 1 Hz proxy). <em>Tap card to toggle curve · tap ⇄ to cycle.</em>'
    };
  }
  const jks = rows.map(r => r[3] || 0);
  const maxJ = jks.length ? Math.max(...jks) : 0;
  return {
    lbl: 'Peak Jerk',
    val: `${maxJ.toFixed(0)} <small style="font-size:0.62rem;font-weight:600;">/100</small>`,
    col: css('--rough'),
    tip: '<strong>Peak Fast Jerk Score (0–100):</strong> Normalized IMU jerk proxy (<code>r[3]</code>, fast EMA τ = 2 s). <em>Tap card to toggle curve · tap ⇄ to cycle.</em>'
  };
}
function renderKPIs() {
  const d = STUDIO[activeKey], ds = d.driver_style || {};
  const es = effectiveStats(activeKey);
  const kin = kinCardStats(es.rows);
  const peak = es.peak_load;
  const mode = getJourneyMode(activeKey), mm = MODE_META[mode];
  const tb = document.getElementById('trimToggleBtn');
  const hasHnd = d.handling && Array.isArray(d.handling.handling_windows) && d.handling.handling_windows.length > 0;
  if (tb) {
    tb.style.display = hasHnd ? '' : 'none';
    tb.textContent = showRaw ? 'Raw (untrimmed)' : `Trimmed −${mmss(d.handling ? d.handling.trimmed_seconds_total : 0)}`;
    tb.style.borderColor = showRaw ? css('--rough') : css('--calm');
    tb.style.color = showRaw ? css('--rough') : css('--calm');
  }
  const trimNote = es.is_trimmed ? ' <em>(phone-handling tail excluded)</em>' : '';
  const items = [
    [showBands ? 'Calm Time' : 'Calm Time · plain', `${es.calm_pct}%`, css('--calm'),
      `<strong>Calm Time %:</strong> Share of the journey where QScore stayed below <code>30</code>.${trimNote} <em>Tap to toggle comfort zone shading on the timeline.</em>`,
      showBands, () => { showBands = !showBands; }],
    [showP50Line ? 'Median QScore · P50' : 'Median QScore', `${Math.round(es.p50)}`, css('--fg'),
      `<strong>Median QScore (P50):</strong> Middle Quease-o-meter score (0 = silky smooth, 100 = severe).${trimNote} <em>Tap to toggle dashed P50 line on the timeline.</em>`,
      showP50Line, () => { showP50Line = !showP50Line; }],
    [showLoadLine ? 'Peak Buildup' : 'Peak Buildup · hidden', `${peak}%`, showLoadLine ? (peak >= 100 ? css('--rough') : (peak >= 50 ? css('--watch') : css('--calm'))) : css('--muted'),
      `<strong>Peak Motion Buildup %:</strong> Cumulative nausea-style dose proxy (carries over between back-to-back drives when enabled).${trimNote} <em>Tap to toggle dashed red curve.</em>`,
      showLoadLine, () => { showLoadLine = !showLoadLine; }],
    [showMarkers ? mm.styleLabel : `${mm.styleLabel} · pins off`, `${ds.label ?? '—'}`, showMarkers ? (ds.label === 'Gentle' ? css('--calm') : css('--watch')) : css('--muted'),
      `<strong>${mm.styleLabel}:</strong> Summarizes acceleration, braking, and cornering jerk inputs (${mode === 'car' ? 'driver style' : 'passenger ride proxy'}). <em>Tap to toggle hump/bump/signal pins on the timeline.</em>`,
      showMarkers, () => { showMarkers = !showMarkers; }],
    [showSpeech ? 'Speech %' : 'Speech % · hidden', `${d.speech_pct}%`, showSpeech ? css('--speech') : css('--muted'),
      '<strong>Speech / Events Masked %:</strong> Share of microphone frames flagged as talking or transient sound. <em>Tap to toggle purple speech bands on charts.</em>',
      showSpeech, () => { showSpeech = !showSpeech; }],
    ['Idle dBFS(A)', `${d.idle_floor ?? '—'}`, css('--accent'),
      '<strong>Idle Floor dBFS(A):</strong> Quietest valid stopped baseline (dropouts excluded). Uncalibrated relative level — never true <code>dBA</code>. <em>Tap to jump to NVH Lab Noise.</em>',
      true, () => { setTab('lab'); setTimeout(() => { const n = document.getElementById('noiseTlCanvas'); if (n) n.scrollIntoView({ behavior: 'smooth', block: 'center' }); }, 120); }],
    [showKinLayer ? kin.lbl : `${kin.lbl} · off`, kin.val, showKinLayer ? kin.col : css('--muted'),
      kin.tip, showKinLayer, () => { showKinLayer = !showKinLayer; }],
  ];
  document.getElementById('kpiRow').innerHTML = items.map(([l, v, col, tip, isOn], i) => {
    const cycBtn = i === 6 ? `<button type="button" class="kpi-cyc" id="kinCycleBtn" title="Switch between Speed / Δa / Jerk">⇄</button>` : '';
    return `<div class="kpi kpi-tip-wrap" data-kpi-idx="${i}" role="button" aria-pressed="${isOn}" style="cursor:pointer;${isOn ? '' : 'opacity:0.62;'}" tabindex="0"><div class="lbl">${l}${cycBtn}</div><div class="val" style="color:${col}">${v}</div><div class="kpi-tip-pop">${tip}</div></div>`;
  }).join('');
  const cycEl = document.getElementById('kinCycleBtn');
  if (cycEl) {
    cycEl.onclick = ev => {
      ev.stopPropagation();
      const order = ['speed', 'accel', 'jerk'];
      kinMode = order[(order.indexOf(kinMode) + 1) % order.length];
      showKinLayer = true;
      saveUiState();
      renderKPIs();
      drawAll();
    };
  }
  document.querySelectorAll('#kpiRow [data-kpi-idx]').forEach(el => {
    el.onclick = () => {
      const fn = items[Number(el.dataset.kpiIdx)][5];
      if (fn) fn();
      saveUiState();
      renderKPIs();
      drawAll();
    };
  });
  const bt = document.getElementById('breatherTip');
  if (bt) {
    const hasCarry = carryoverOn && d.carryover_start_pct >= 5;
    if (hasCarry || peak >= 50) {
      const lead = hasCarry
        ? `<strong>Back-to-back carryover (+${d.carryover_start_pct}% after ${d.carryover_gap_min}m gap):</strong> `
        : `<strong>High Motion Buildup (${peak}%):</strong> `;
      bt.style.display = '';
      bt.innerHTML = `${lead}Give passengers a <strong>15–20 min breather</strong> before the next leg — step into fresh air, switch AC recirculation <em>off</em>, keep eyes on the horizon (no screens/books), take small cool-water sips, and seat sensitive passengers closer to the middle/front row.`;
    } else {
      bt.style.display = 'none';
    }
  }
}

function jumpToTime(sec) {
  const rows = STUDIO[activeKey].rows;
  let best = 0, bd = 1e9;
  rows.forEach((r, i) => { const dd = Math.abs(r[0] - sec); if (dd < bd) { bd = dd; best = i; } });
  idx = best; syncViews(true);
}
function skipStepSec() {
  const sp = Number(document.getElementById('speedSel').value) || 5;
  return sp <= 1 ? 5 : (sp <= 5 ? 10 : (sp <= 15 ? 30 : 60));
}
function updateNudgeLabels() {
  const step = skipStepSec();
  document.querySelectorAll('.nudge-scaled').forEach(b => {
    const dir = Number(b.dataset.dir) < 0 ? -1 : 1;
    b.textContent = dir < 0 ? `−${step}s` : `+${step}s`;
    b.title = `Skip ${dir < 0 ? 'back' : 'forward'} ${step}s (scales with playback speed)`;
  });
}
function nudgeSeconds(delta) {
  const rows = STUDIO[activeKey].rows; if (!rows.length) return;
  jumpToTime(Math.max(0, Math.min(rows[rows.length - 1][0], rows[idx][0] + delta)));
}
document.querySelectorAll('[data-nudge]').forEach(b => b.onclick = () => nudgeSeconds(Number(b.dataset.nudge)));
document.querySelectorAll('.nudge-scaled').forEach(b => b.onclick = () => nudgeSeconds(Number(b.dataset.dir) * skipStepSec()));

function updateGauge() {
  const d = STUDIO[activeKey], r = d.rows[idx] || [0, null, 0, 0, 0, null, null, 0, 0];
  const [sec, kmh, nausea, fast, slow, dba, low, sp, puke = 0] = r;
  const col = bandColor(bandName(nausea));
  const maxIdx = Math.max(0, d.rows.length - 1);
  ['scrubber', 'pathScrubber', 'tlScrubber', 'fsScrubber'].forEach(id => {
    const el = document.getElementById(id); if (el) { el.max = maxIdx; el.value = idx; }
  });
  ['timeRead', 'pathTimeRead', 'tlTimeRead', 'fsTimeRead'].forEach(id => {
    const el = document.getElementById(id); if (el) el.textContent = mmss(sec);
  });
  document.getElementById('gaugeVal').textContent = String(Math.round(nausea));
  const gb = document.getElementById('gaugeBand'); gb.textContent = bandName(nausea).toUpperCase(); gb.setAttribute('fill', col);
  const arc = document.getElementById('gaugeArc'); arc.setAttribute('stroke', col); arc.setAttribute('stroke-dashoffset', String(267 * (1 - nausea / 100)));
  document.getElementById('fastVal').textContent = fast.toFixed(1);
  document.getElementById('fastBar').style.width = fast + '%';
  document.getElementById('slowVal').textContent = slow.toFixed(1);
  document.getElementById('slowBar').style.width = slow + '%';
  const pCol = puke >= 100 ? css('--rough') : (puke >= 50 ? css('--watch') : css('--calm'));
  document.getElementById('pukeVal').textContent = puke.toFixed(1) + '%'; document.getElementById('pukeVal').style.color = pCol;
  document.getElementById('pukeBar').style.width = Math.min(100, (puke / 150) * 100) + '%'; document.getElementById('pukeBar').style.background = pCol;
  document.getElementById('spdVal').textContent = kmh === null ? 'GPS gap' : kmh.toFixed(1) + ' km/h';
  document.getElementById('dbVal').textContent = dba === null ? '—' : dba.toFixed(1) + ' dBFS(A)';
  const pbb = document.getElementById('pathBandBadge');
  pbb.textContent = `${bandName(nausea).toUpperCase()} · ${nausea.toFixed(0)}`;
  pbb.style.background = col; pbb.style.color = '#04101f';
  document.getElementById('fsReadout').textContent = `${mmss(sec)} · QScore ${nausea.toFixed(1)} · Buildup ${puke.toFixed(0)}% · ${kmh === null ? 'GPS gap' : kmh.toFixed(1) + ' km/h'}`;
  if (typeof renderNearestEvents === 'function') renderNearestEvents(sec);

  const spb = document.getElementById('spBadge');
  if (sp) { spb.textContent = 'speech/sound'; spb.style.background = css('--speech'); spb.style.color = '#fff'; }
  else { spb.textContent = 'steady cabin'; spb.style.background = css('--surface-2'); spb.style.color = css('--muted'); }
  const ds = d.driver_style || {}, db = document.getElementById('drvBadge');
  db.textContent = ds.label ? `${ds.label} (${ds.score_0_100})` : '—';
  db.style.background = ds.label === 'Gentle' ? css('--calm') : (ds.label === 'Moderate' ? css('--watch') : css('--rough')); db.style.color = '#04101f';
  const al = d.alignment || {};
  document.getElementById('yawVal').textContent = al.status ? `${al.yaw_offset_from_phone_top_deg}° · r=${al.gps_imu_correlation_r}` : '—';

  // Sync mobile docked 1-line Live Telemetry Strip
  const mlsScore = document.getElementById('mlsScore');
  if (mlsScore) {
    const bUp = bandName(nausea).toUpperCase();
    mlsScore.innerHTML = `● ${Math.round(nausea)} <small id="mlsBand">${bUp}</small>`;
    mlsScore.style.color = col;
    mlsScore.style.background = bUp === 'ROUGH' ? 'rgba(244,63,94,0.16)' : (bUp === 'WATCH' ? 'rgba(251,191,36,0.16)' : 'rgba(45,212,191,0.16)');
    document.getElementById('mlsFast').textContent = fast.toFixed(1);
    document.getElementById('mlsSlow').textContent = slow.toFixed(1);
    const ml = document.getElementById('mlsLoad'); ml.textContent = puke.toFixed(0) + '%'; ml.style.color = pCol;
    document.getElementById('mlsSpd').textContent = kmh === null ? 'Gap' : kmh.toFixed(0) + ' km/h';
    document.getElementById('mlsDb').textContent = dba === null ? '—' : dba.toFixed(1);
    document.getElementById('mlsStyle').textContent = ds.label || '—';
    document.getElementById('mlsAudio').textContent = sp ? 'speech' : 'steady';
  }
}
const _mlsBtn = document.getElementById('mobLiveStrip');
if (_mlsBtn) {
  _mlsBtn.onclick = () => {
    const exp = _mlsBtn.classList.toggle('expanded');
    _mlsBtn.setAttribute('aria-expanded', exp ? 'true' : 'false');
  };
}

function syncViews(snapMap = false) {
  updateGauge();
  if (activeSubTab === 'cockpit') {
    drawTimelineCanvas('tlCanvas', tlZoom);
    if (snapMap && followPlayhead) {
      glidePathToPlayhead(false);
    } else if (playing && followPlayhead) {
      glidePathToPlayhead(false);
    } else {
      drawPathMap();
    }
  }
  if (fsOpen) drawTimelineCanvas('fsCanvas', tlZoom);
}

// Reusable Timeline Renderer (supports zoom + touch/pointer scrub)
function drawTimelineCanvas(canvasId, zFactor = 1) {
  const c = document.getElementById(canvasId); if (!c) return;
  const vp = c.parentElement.parentElement;
  const baseW = Math.max(260, (vp && vp.clientWidth) ? vp.clientWidth - 2 : c.getBoundingClientRect().width);
  const W = Math.round(baseW * zFactor);
  const H = canvasId === 'fsCanvas' ? Math.max(190, (vp.clientHeight || 240)) : 104;
  const dpr = window.devicePixelRatio || 1;
  c.style.width = W + 'px';
  c.style.height = H + 'px';
  c.parentElement.style.width = W + 'px';
  c.width = W * dpr; c.height = H * dpr;
  const ctx = c.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
  const d = STUDIO[activeKey];
  const allRows = d.rows; if (!allRows.length) return;
  const rows = showRaw ? allRows : effectiveStats(activeKey).rows;
  if (!rows.length) return;
  const pad = { l: 34, r: 34, t: 18, b: 26 }, pw = W - pad.l - pad.r, ph = H - pad.t - pad.b;
  const minT = rows[0][0] || 0;
  const maxT = rows[rows.length - 1][0] || 1;
  const spanT = Math.max(1, maxT - minT);
  const xOf = t => pad.l + ((t - minT) / spanT) * pw, yScore = s => pad.t + ph - (s / 100) * ph, ySpd = k => pad.t + ph - (Math.min(110, k) / 110) * ph;

  if (showBands) {
    ctx.fillStyle = 'rgba(45, 212, 191, 0.06)';
    ctx.fillRect(pad.l, yScore(30), pw, yScore(0) - yScore(30));
    ctx.fillStyle = 'rgba(251, 191, 36, 0.06)';
    ctx.fillRect(pad.l, yScore(60), pw, yScore(30) - yScore(60));
    ctx.fillStyle = 'rgba(244, 63, 94, 0.06)';
    ctx.fillRect(pad.l, pad.t, pw, yScore(60) - pad.t);
  }
  ctx.strokeStyle = css('--grid-line'); ctx.lineWidth = 1; ctx.font = '11px ui-monospace, monospace';
  [0, 30, 60, 100].forEach(v => {
    const y = yScore(v); ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(W - pad.r, y); ctx.stroke();
    ctx.fillStyle = css('--muted'); ctx.textAlign = 'right'; ctx.fillText(String(v), pad.l - 5, y + 4);
  });
  if (kinMode === 'speed') {
    [0, 50, 100].forEach(v => { ctx.fillStyle = css('--accent'); ctx.textAlign = 'left'; ctx.fillText(v + 'k', W - pad.r + 4, ySpd(v) + 4); });
  } else if (kinMode === 'accel') {
    [-3, 0, 3].forEach(v => {
      const ya = pad.t + ph - ((v + 4) / 8) * ph;
      ctx.fillStyle = css('--watch'); ctx.textAlign = 'left'; ctx.fillText((v > 0 ? '+' : '') + v, W - pad.r + 4, ya + 4);
    });
  } else {
    [0, 50, 100].forEach(v => { ctx.fillStyle = css('--rough'); ctx.textAlign = 'left'; ctx.fillText(String(v), W - pad.r + 4, yScore(v) + 4); });
  }

  const totalM = Math.max(1, Math.ceil(maxT / 60));
  const stepM = zFactor >= 4 ? 1 : (totalM > 15 ? 5 : 2);
  ctx.fillStyle = css('--muted'); ctx.textAlign = 'center';
  for (let m = Math.ceil(minT / 60); m <= totalM; m += stepM) { if (m * 60 >= minT && m * 60 <= maxT) ctx.fillText(m + 'm', xOf(m * 60), H - 7); }

  // Shaded handling / auto-trimmed windows (only shown in Raw mode!)
  if (showRaw && d.handling && Array.isArray(d.handling.handling_windows)) {
    d.handling.handling_windows.forEach(w => {
      const x0 = xOf(w.start_s), x1 = xOf(w.end_s);
      ctx.save();
      ctx.fillStyle = css('--rough'); ctx.globalAlpha = 0.16;
      ctx.fillRect(x0, pad.t, Math.max(2, x1 - x0), ph);
      ctx.globalAlpha = 0.75; ctx.strokeStyle = css('--rough'); ctx.lineWidth = 1; ctx.setLineDash([3, 3]);
      ctx.strokeRect(x0, pad.t, Math.max(2, x1 - x0), ph);
      ctx.restore();
    });
  }

  if (showSpeech) {
    ctx.fillStyle = css('--speech'); ctx.globalAlpha = 0.2;
    rows.forEach(r => { if (r[7]) ctx.fillRect(xOf(r[0]) - 0.8, pad.t, Math.max(1.8, pw / rows.length), ph); });
    ctx.globalAlpha = 1;
  }

  if (showKinLayer) {
    if (kinMode === 'speed') {
      ctx.strokeStyle = css('--accent'); ctx.lineWidth = 1.4; ctx.globalAlpha = 0.78; ctx.beginPath();
      let pen = false; rows.forEach(r => { if (r[1] === null) { pen = false; return; } if (!pen) { ctx.moveTo(xOf(r[0]), ySpd(r[1])); pen = true; } else ctx.lineTo(xOf(r[0]), ySpd(r[1])); });
      ctx.stroke(); ctx.globalAlpha = 1;
    } else if (kinMode === 'accel') {
      const accs = computeAccelSeries(rows);
      ctx.strokeStyle = css('--watch'); ctx.lineWidth = 1.4; ctx.globalAlpha = 0.82; ctx.beginPath();
      let pen = false;
      rows.forEach((r, i) => {
        const a = accs[i];
        if (a === null) { pen = false; return; }
        const ya = pad.t + ph - ((Math.max(-4, Math.min(4, a)) + 4) / 8) * ph;
        if (!pen) { ctx.moveTo(xOf(r[0]), ya); pen = true; } else ctx.lineTo(xOf(r[0]), ya);
      });
      ctx.stroke(); ctx.globalAlpha = 1;
    } else {
      ctx.strokeStyle = css('--rough'); ctx.lineWidth = 1.35; ctx.globalAlpha = 0.76; ctx.beginPath();
      rows.forEach((r, i) => { const yj = yScore(r[3] || 0); if (i === 0) ctx.moveTo(xOf(r[0]), yj); else ctx.lineTo(xOf(r[0]), yj); });
      ctx.stroke(); ctx.globalAlpha = 1;
    }
  }

  ctx.strokeStyle = css('--calm'); ctx.lineWidth = 2.2; ctx.beginPath();
  rows.forEach((r, i) => { if (i === 0) ctx.moveTo(xOf(r[0]), yScore(r[2])); else ctx.lineTo(xOf(r[0]), yScore(r[2])); }); ctx.stroke();
  const grad = ctx.createLinearGradient(0, pad.t, 0, pad.t + ph);
  grad.addColorStop(0, theme === 'dark' ? 'rgba(45, 212, 191, 0.24)' : 'rgba(13, 148, 136, 0.20)');
  grad.addColorStop(1, 'rgba(45, 212, 191, 0.0)');
  ctx.fillStyle = grad;
  ctx.lineTo(xOf(rows[rows.length - 1][0]), pad.t + ph); ctx.lineTo(xOf(rows[0][0]), pad.t + ph); ctx.closePath(); ctx.fill();

  if (showP50Line) {
    const p50 = effectiveStats(activeKey).p50 || 0;
    const yp = yScore(Math.max(0, Math.min(100, p50)));
    ctx.save();
    ctx.strokeStyle = css('--fg'); ctx.globalAlpha = 0.65; ctx.lineWidth = 1.3; ctx.setLineDash([4, 4]);
    ctx.beginPath(); ctx.moveTo(pad.l, yp); ctx.lineTo(W - pad.r, yp); ctx.stroke();
    ctx.fillStyle = css('--fg'); ctx.font = 'bold 9.5px ui-monospace, monospace'; ctx.textAlign = 'left';
    ctx.fillText(`P50 ${p50}`, pad.l + 4, Math.max(pad.t + 10, yp - 4));
    ctx.restore();
  }

  if (showLoadLine) {
    const peakLoad = Math.max(150, ...rows.map(r => r[8] || 0));
    const yLoad = v => pad.t + ph - (Math.min(peakLoad, v) / peakLoad) * ph;
    ctx.strokeStyle = css('--rough'); ctx.lineWidth = 1.7; ctx.setLineDash([5, 4]); ctx.beginPath();
    rows.forEach((r, i) => { if (i === 0) ctx.moveTo(xOf(r[0]), yLoad(r[8] || 0)); else ctx.lineTo(xOf(r[0]), yLoad(r[8] || 0)); });
    ctx.stroke(); ctx.setLineDash([]);
  }

  if (showMarkers && d.infra && getJourneyMode(activeKey) !== 'train') {
    (d.infra.tagged_bumps || []).forEach(b => {
      if (!showRaw && (b.t_s < minT || b.t_s > maxT || isHandlingSec(d, b.t_s))) return;
      const x = xOf(b.t_s); ctx.fillStyle = b.infra_tag === 'road_hump' ? css('--hump') : css('--watch');
      ctx.beginPath(); ctx.moveTo(x, pad.t - 10); ctx.lineTo(x - 4.5, pad.t - 2); ctx.lineTo(x + 4.5, pad.t - 2); ctx.closePath(); ctx.fill();
    });
    (d.infra.tagged_stops || []).forEach(s => {
      if (s.infra_tag !== 'signalised_junction') return;
      if (!showRaw && (s.t_s < minT || s.t_s > maxT || isHandlingSec(d, s.t_s))) return;
      ctx.fillStyle = css('--light'); ctx.beginPath(); ctx.arc(xOf(s.t_s), pad.t + ph, 4, 0, Math.PI * 2); ctx.fill();
    });
  }

  // Playhead line + handle dot (clamped cleanly to displayed window)
  const cur = allRows[idx] || rows[0];
  const curT = Math.max(minT, Math.min(maxT, cur[0]));

  // Event beam connectors are drawn by #evBeamSvg so they bridge accurately across the gap
  // from each event's timeline point straight to the actual .ev-card currently in view.
  if (canvasId === 'tlCanvas' && typeof scheduleEventBeams === 'function') scheduleEventBeams();

  const px = xOf(curT), py = yScore(cur[2]);
  ctx.strokeStyle = css('--fg'); ctx.lineWidth = 1.8;
  ctx.beginPath(); ctx.moveTo(px, pad.t); ctx.lineTo(px, pad.t + ph); ctx.stroke();
  ctx.fillStyle = bandColor(bandName(cur[2])); ctx.strokeStyle = css('--bg'); ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(px, py, 6, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
}

// Pointer / Touch Drag Scrubbing on all three timeline canvases
function attachTimelineScrub(canvasId, wrapId, tipId) {
  const c = document.getElementById(canvasId), wrap = document.getElementById(wrapId), tip = document.getElementById(tipId);
  if (!c) return;
  let scrubbing = false;
  function seekFromEvent(e) {
    const r = c.getBoundingClientRect();
    const frac = Math.max(0, Math.min(1, (e.clientX - r.left - 34) / Math.max(1, r.width - 68)));
    const d = STUDIO[activeKey];
    const vis = showRaw ? d.rows : effectiveStats(activeKey).rows;
    if (!vis.length) return;
    const targetT = vis[0][0] + frac * Math.max(0, vis[vis.length - 1][0] - vis[0][0]);
    let best = 0, bd = 1e9;
    d.rows.forEach((row, i) => { const dd = Math.abs(row[0] - targetT); if (dd < bd) { bd = dd; best = i; } });
    idx = best;
    const cur = d.rows[idx];
    if (tip) {
      tip.style.display = 'block';
      tip.textContent = `${mmss(cur[0])} · QScore ${cur[2].toFixed(1)} · Buildup ${(cur[8]||0).toFixed(0)}% · ${cur[1] === null ? 'gap' : cur[1].toFixed(0)+' km/h'}`;
    }
    syncViews(true);
  }
  c.addEventListener('pointerdown', e => {
    scrubbing = true; wrap.classList.add('scrubbing'); c.setPointerCapture(e.pointerId); seekFromEvent(e);
  });
  c.addEventListener('pointermove', e => { if (scrubbing) seekFromEvent(e); });
  c.addEventListener('pointerup', () => { scrubbing = false; wrap.classList.remove('scrubbing'); if (tip) tip.style.display = 'none'; });
  c.addEventListener('pointercancel', () => { scrubbing = false; wrap.classList.remove('scrubbing'); if (tip) tip.style.display = 'none'; });
}
attachTimelineScrub('tlCanvas', 'tlWrapOv', 'tlTipOv');
attachTimelineScrub('fsCanvas', 'tlWrapFs', 'tlTipFs');

function setTlZoom(z) {
  tlZoom = z;
  document.querySelectorAll('[data-zoom]').forEach(b => b.classList.toggle('active', Number(b.dataset.zoom) === z));
  if (activeSubTab === 'cockpit') drawTimelineCanvas('tlCanvas', tlZoom);
  if (fsOpen) drawTimelineCanvas('fsCanvas', tlZoom);
}
document.querySelectorAll('[data-zoom]').forEach(b => b.onclick = () => setTlZoom(Number(b.dataset.zoom)));

// Fullscreen Landscape Scrubber Modal
function openFsModal() {
  fsOpen = true;
  const m = document.getElementById('fsModal');
  m.classList.add('open', 'rotated');
  setTimeout(() => drawTimelineCanvas('fsCanvas', tlZoom), 60);
}
function closeFsModal() {
  fsOpen = false;
  document.getElementById('fsModal').classList.remove('open', 'rotated');
}
document.getElementById('openFsBtn').onclick = openFsModal;
document.getElementById('fsCloseBtn').onclick = closeFsModal;

// Exact Methodology & Frequency Guide Modal
const methModal = document.getElementById('methModal');
document.getElementById('openMethBtn').onclick = () => setTab('disclosure');
document.getElementById('closeMethBtn').onclick = () => methModal.classList.remove('open');
document.getElementById('openFullDisclosureBtn').onclick = () => { methModal.classList.remove('open'); setTab('disclosure'); };
// Settings controls wiring
const prefThemeMode = document.getElementById('prefThemeMode');
const prefMapProvider = document.getElementById('prefMapProvider');
const prefTrimDefault = document.getElementById('prefTrimDefault');
const prefSpeed = document.getElementById('prefSpeed');
const prefSensitivity = document.getElementById('prefSensitivity');
prefThemeMode.value = themeMode;
prefMapProvider.value = mapProvider;
prefTrimDefault.value = showRaw ? 'raw' : 'trimmed';
prefSpeed.value = String(defaultSpeed);
document.getElementById('speedSel').value = String(defaultSpeed);
prefSensitivity.value = sensitivityProfile;

prefThemeMode.onchange = e => {
  themeMode = e.target.value;
  const resolved = themeMode === 'system' ? ((sysLightMq && sysLightMq.matches) ? 'light' : 'dark') : themeMode;
  setTheme(resolved);
};
if (sysLightMq && sysLightMq.addEventListener) {
  sysLightMq.addEventListener('change', e => {
    if (themeMode === 'system') setTheme(e.matches ? 'light' : 'dark');
  });
}
prefMapProvider.onchange = e => {
  mapProvider = e.target.value;
  updatePrivacyTileNote();
  saveUiState();
  drawAll();
};
function updatePrivacyTileNote() {
  const el = document.getElementById('privacyTileNote');
  const meta = MAP_PROVIDER_META[mapProvider] || MAP_PROVIDER_META.onemap;
  if (el) el.textContent = meta.privacy + ' Choose Offline for zero external network requests.';
}
updatePrivacyTileNote();
prefTrimDefault.onchange = e => {
  showRaw = e.target.value === 'raw';
  saveUiState();
  refreshTrip();
};
prefSpeed.onchange = e => {
  defaultSpeed = Number(e.target.value);
  document.getElementById('speedSel').value = String(defaultSpeed);
  updateNudgeLabels();
  saveUiState();
};
const calThrEl = document.getElementById('calThr');
const calRateEl = document.getElementById('calRate');
const calTauEl = document.getElementById('calTau');
function syncCalibLabels() {
  if (calThrEl) calThrEl.value = String(loadThr);
  if (calRateEl) calRateEl.value = String(loadRate);
  if (calTauEl) calTauEl.value = String(loadTau);
  const tv = document.getElementById('calThrVal'); if (tv) tv.textContent = String(loadThr);
  const rv = document.getElementById('calRateVal'); if (rv) rv.textContent = loadRate.toFixed(2);
  const uv = document.getElementById('calTauVal'); if (uv) uv.textContent = String(loadTau);
  const um = document.getElementById('calTauMin'); if (um) um.textContent = String(Math.round(loadTau / 60));
}
function applyCalibAndRefresh() {
  syncCalibLabels();
  recomputeAllLoads();
  saveUiState();
  refreshTrip();
}
prefSensitivity.onchange = e => {
  sensitivityProfile = e.target.value;
  if (LOAD_PRESETS[sensitivityProfile]) {
    loadThr = LOAD_PRESETS[sensitivityProfile].thr;
    loadRate = LOAD_PRESETS[sensitivityProfile].rate;
    loadTau = LOAD_PRESETS[sensitivityProfile].tau;
  }
  applyCalibAndRefresh();
};
if (calThrEl) calThrEl.oninput = e => { loadThr = Number(e.target.value); sensitivityProfile = 'custom'; prefSensitivity.value = 'custom'; applyCalibAndRefresh(); };
if (calRateEl) calRateEl.oninput = e => { loadRate = Number(e.target.value); sensitivityProfile = 'custom'; prefSensitivity.value = 'custom'; applyCalibAndRefresh(); };
if (calTauEl) calTauEl.oninput = e => { loadTau = Number(e.target.value); sensitivityProfile = 'custom'; prefSensitivity.value = 'custom'; applyCalibAndRefresh(); };
const resetCalBtn = document.getElementById('resetCalibBtn');
if (resetCalBtn) resetCalBtn.onclick = () => {
  sensitivityProfile = 'standard';
  prefSensitivity.value = 'standard';
  loadThr = 38; loadRate = 0.35; loadTau = 900;
  applyCalibAndRefresh();
};
syncCalibLabels();
recomputeAllLoads();
const elCarry = document.getElementById('calCarryover');
if (elCarry) {
  elCarry.checked = carryoverOn;
  elCarry.onchange = e => { carryoverOn = e.target.checked; applyCalibAndRefresh(); };
}
const elTitleOrder = document.getElementById('prefTitleOrder');
if (elTitleOrder) {
  elTitleOrder.value = titleOrder;
  elTitleOrder.onchange = e => { titleOrder = e.target.value; saveUiState(); renderJourneyLists(); renderRecordRecent(); };
}
const elDurFmt = document.getElementById('prefDurFmt');
if (elDurFmt) {
  elDurFmt.value = durFmt;
  elDurFmt.onchange = e => { durFmt = e.target.value; saveUiState(); renderJourneyLists(); renderRecordRecent(); renderComparison(); };
}
const elCardMaxTags = document.getElementById('prefCardMaxTags');
if (elCardMaxTags) {
  elCardMaxTags.value = String(cardMaxTags);
  elCardMaxTags.onchange = e => { cardMaxTags = Number(e.target.value); saveUiState(); renderJourneyLists(); };
}
const elPrefHumps = document.getElementById('prefHumps');
const elPrefLights = document.getElementById('prefLights');
const elPrefOthers = document.getElementById('prefOthers');
const elPrefFollow = document.getElementById('prefFollow');
elPrefHumps.checked = prefLayerHumps;
elPrefLights.checked = prefLayerLights;
elPrefOthers.checked = prefLayerOthers;
elPrefFollow.checked = prefLayerFollow;
document.getElementById('pChkHumps').checked = prefLayerHumps;
document.getElementById('chkHumps').checked = prefLayerHumps;
document.getElementById('pChkLights').checked = prefLayerLights;
document.getElementById('chkLights').checked = prefLayerLights;
document.getElementById('pChkOthers').checked = prefLayerOthers;
elPrefHumps.onchange = e => { prefLayerHumps = e.target.checked; document.getElementById('pChkHumps').checked = prefLayerHumps; document.getElementById('chkHumps').checked = prefLayerHumps; saveUiState(); drawAll(); };
elPrefLights.onchange = e => { prefLayerLights = e.target.checked; document.getElementById('pChkLights').checked = prefLayerLights; document.getElementById('chkLights').checked = prefLayerLights; saveUiState(); drawAll(); };
elPrefOthers.onchange = e => { prefLayerOthers = e.target.checked; document.getElementById('pChkOthers').checked = prefLayerOthers; saveUiState(); drawAll(); };
elPrefFollow.onchange = e => { prefLayerFollow = e.target.checked; setFollowPlayhead(prefLayerFollow); saveUiState(); };
document.getElementById('setDevBtn').onclick = toggleDevice;
document.getElementById('clearModesBtn').onclick = () => {
  try { localStorage.removeItem(MODES_STORAGE_KEY); } catch (e) {}
  Object.keys(modeOverrides).forEach(k => delete modeOverrides[k]);
  refreshTrip();
};
document.getElementById('clearGarageBtn').onclick = () => {
  try { localStorage.removeItem(GARAGE_KEY); } catch (e) {}
  loadGarage();
};
document.getElementById('resetUiBtn').onclick = () => {
  try { localStorage.removeItem(UI_STORAGE_KEY); localStorage.removeItem(GAUGE_OV_KEY); localStorage.removeItem(SEG_NAMES_STORAGE_KEY); } catch (e) {}
  location.reload();
};
methModal.addEventListener('click', e => { if (e.target === methModal) methModal.classList.remove('open'); });
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    methModal.classList.remove('open');
    setDrawerOpen(false);
    const js = document.getElementById('journeySheet'); if (js) js.classList.remove('open');
    document.querySelectorAll('.pop-panel.open').forEach(p => p.classList.remove('open'));
    if (fsOpen) closeFsModal();
  }
});

let _journeyEvents = [];
function _inspectEventAt(sec) {
  stop();
  setFollowPlayhead(true);
  jumpToTime(sec);
  glidePathToPlayhead(true);
}
let _beamRaf = 0;
function scheduleEventBeams() {
  if (_beamRaf) return;
  _beamRaf = requestAnimationFrame(() => {
    _beamRaf = 0;
    drawEventBeams();
  });
}
function drawEventBeams() {
  const svg = document.getElementById('evBeamSvg');
  const card = svg ? svg.closest('.cockpit-tl-card') : null;
  const tl = document.getElementById('tlCanvas');
  const list = document.getElementById('jumpMoments');
  if (!svg || !card || !tl || !list || !STUDIO[activeKey]) return;
  const cardR = card.getBoundingClientRect();
  const tlR = tl.getBoundingClientRect();
  const listR = list.getBoundingClientRect();
  if (cardR.width < 10 || tlR.width < 10 || listR.width < 10) { svg.innerHTML = ''; return; }

  const d = STUDIO[activeKey];
  const rows = showRaw ? d.rows : effectiveStats(activeKey).rows;
  if (!rows || !rows.length) { svg.innerHTML = ''; return; }
  const minT = rows[0][0], maxT = rows[rows.length - 1][0];
  const span = Math.max(1, maxT - minT);
  const pad = { l: 34, r: 34, t: 14, b: 22 };
  const pw = tlR.width - pad.l - pad.r;
  const ph = tlR.height - pad.t - pad.b;

  svg.setAttribute('viewBox', `0 0 ${cardR.width} ${cardR.height}`);
  const btns = [...list.querySelectorAll('.ev-card')];
  if (!btns.length) { svg.innerHTML = ''; return; }

  let defs = '';
  let body = '';
  const vpL = listR.left, vpR = listR.right;
  btns.forEach((btn, i) => {
    const t = Number(btn.dataset.t);
    const col = btn.dataset.color || '#38bdf8';
    if (!Number.isFinite(t) || t < minT || t > maxT) return;
    const br = btn.getBoundingClientRect();
    const visL = Math.max(br.left, vpL);
    const visR = Math.min(br.right, vpR);
    const visW = visR - visL;
    if (visW < 24) return;
    const visFrac = Math.min(1, visW / Math.max(1, br.width));
    const isNear = btn.classList.contains('nearest');

    // Timeline anchor dot in SVG coordinates (relative to .cockpit-tl-card)
    const ax = (tlR.left - cardR.left) + pad.l + ((t - minT) / span) * pw;
    const sc = scoreAtTime(rows, t);
    const ay = (tlR.top - cardR.top) + pad.t + ph - (Math.max(0, Math.min(100, sc)) / 100) * ph;

    // Visible top edge of the .ev-card in SVG coordinates
    const bxL = (visL + 4) - cardR.left;
    const bxR = (visR - 4) - cardR.left;
    const bxC = (bxL + bxR) / 2;
    const by = br.top - cardR.top;
    const midY = (ay + by) / 2;

    const gradId = `evb_${i}`;
    const topOp = ((isNear ? 0.20 : 0.085) * visFrac).toFixed(3);
    const botOp = ((isNear ? 0.04 : 0.015) * visFrac).toFixed(3);
    defs += `<linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">` +
      `<stop offset="0%" stop-color="${col}" stop-opacity="${topOp}"/>` +
      `<stop offset="100%" stop-color="${col}" stop-opacity="${botOp}"/></linearGradient>`;

    // Shaded beam fanning out from the timeline dot to the card's top edge
    body += `<polygon points="${ax.toFixed(1)},${ay.toFixed(1)} ${bxR.toFixed(1)},${by.toFixed(1)} ${bxL.toFixed(1)},${by.toFixed(1)}" fill="url(#${gradId})"/>`;
    // Smooth dotted curve bridging timeline dot to card top-center
    const lineOp = ((isNear ? 0.90 : 0.48) * visFrac).toFixed(2);
    const sw = isNear ? 1.5 : 1.1;
    body += `<path d="M ${ax.toFixed(1)} ${ay.toFixed(1)} C ${ax.toFixed(1)} ${midY.toFixed(1)}, ${bxC.toFixed(1)} ${midY.toFixed(1)}, ${bxC.toFixed(1)} ${by.toFixed(1)}" fill="none" stroke="${col}" stroke-opacity="${lineOp}" stroke-width="${sw}" stroke-dasharray="2.5 3.5"/>`;
    // Timeline anchor dot
    body += `<circle cx="${ax.toFixed(1)}" cy="${ay.toFixed(1)}" r="${isNear ? 4.2 : 3.0}" fill="${col}" fill-opacity="${visFrac.toFixed(2)}" stroke="${css('--bg')}" stroke-width="1.2"/>`;
  });
  svg.innerHTML = `<defs>${defs}</defs>${body}`;
}

function renderNearestEvents(curSec) {
  const box = document.getElementById('jumpMoments');
  if (!box) return;
  if (!box.dataset.beamBound) {
    box.dataset.beamBound = '1';
    box.addEventListener('scroll', scheduleEventBeams, { passive: true });
    // Video-editor convenience: vertical mouse wheel scrolls the event track horizontally on desktop
    box.addEventListener('wheel', e => {
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && box.scrollWidth > box.clientWidth) {
        e.preventDefault();
        box.scrollLeft += e.deltaY;
      }
    }, { passive: false });
    const vp = document.getElementById('tlDetailViewport');
    if (vp) vp.addEventListener('scroll', scheduleEventBeams, { passive: true });
    window.addEventListener('resize', scheduleEventBeams, { passive: true });
  }
  if (!_journeyEvents.length) {
    box.dataset.renderKey = '';
    box.innerHTML = '<span class="sub" style="padding:8px 6px;">No notable events on this journey.</span>';
    scheduleEventBeams();
    return;
  }
  const closestT = _journeyEvents.reduce((best, ev) =>
    Math.abs(ev.t - curSec) < Math.abs(best.t - curSec) ? ev : best
  ).t;
  // Video-editor-style horizontal event rail on both desktop and mobile:
  // show all events chronologically and update nearest/relative labels in place so scroll stays put.
  const display = _journeyEvents;
  const renderKey = `${activeKey}:rail:${_journeyEvents.length}:${showRaw ? 1 : 0}`;

  if (box.dataset.renderKey === renderKey && box.children.length === display.length) {
    display.forEach((ev, i) => {
      const btn = box.children[i];
      const isNear = ev.t === closestT;
      const deltaS = Math.round(ev.t - curSec);
      const relTxt = deltaS === 0 ? 'now' : (deltaS > 0 ? `+${deltaS}s` : `${deltaS}s`);
      btn.className = 'ev-card' + (isNear ? ' nearest' : '');
      btn.style.borderColor = isNear ? ev.color : '';
      const relEl = btn.querySelector('.ev-rel');
      if (relEl) { relEl.textContent = relTxt; relEl.style.color = isNear ? ev.color : 'var(--muted)'; }
    });
    scheduleEventBeams();
    return;
  }

  box.dataset.renderKey = renderKey;
  box.innerHTML = '';
  display.forEach(ev => {
    const isNear = ev.t === closestT;
    const deltaS = Math.round(ev.t - curSec);
    const relTxt = deltaS === 0 ? 'now' : (deltaS > 0 ? `+${deltaS}s` : `${deltaS}s`);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ev-card' + (isNear ? ' nearest' : '');
    btn.style.borderColor = isNear ? ev.color : '';
    btn.dataset.t = String(ev.t);
    btn.dataset.color = ev.color;
    btn.title = ev.title;
    btn.innerHTML = `
      <div class="ev-top">
        <span style="display:inline-flex; align-items:center; gap:5px; min-width:0; overflow:hidden; text-overflow:ellipsis;">
          <span class="ev-dot" style="background:${ev.color};"></span>
          <span>${ev.label}</span>
        </span>
        <span class="ev-rel" style="font-family:ui-monospace,monospace; font-size:0.62rem; color:${isNear ? ev.color : 'var(--muted)'};">${relTxt}</span>
      </div>
      <div class="ev-sub">${ev.detail}</div>`;
    btn.onclick = () => _inspectEventAt(ev.t);
    box.appendChild(btn);
  });
  scheduleEventBeams();
}
function renderJumpMoments() {
  const d = STUDIO[activeKey];
  const es = effectiveStats(activeKey);
  const mode = getJourneyMode(activeKey), inf = d.infra;
  const events = [];

  (es.top_moments || []).slice(0, 5).forEach(m => {
    const qInt = Math.round(m.nausea_proxy);
    events.push({
      t: m.t,
      label: `Peak Q=${qInt}`,
      detail: `${m.mmss} · motion-sickness spike`,
      title: `Peak QScore ${qInt} at ${m.mmss} — tap to jump & pause`,
      color: qInt >= 60 ? css('--rough') : (qInt >= 30 ? css('--watch') : css('--calm')),
    });
  });

  const accs = computeAccelSeries(es.rows);
  let brakeEv = null;
  for (let i = 0; i < es.rows.length; i++) {
    const a = accs[i];
    if (a !== null && a <= -1.6 && (!brakeEv || a < brakeEv.a)) {
      brakeEv = { t: es.rows[i][0], a };
    }
  }
  if (brakeEv) {
    events.push({
      t: brakeEv.t,
      label: 'Hard brake',
      detail: `${mmss(brakeEv.t)} · ~${brakeEv.a.toFixed(1)} m/s² decel`,
      title: `Sharpest GPS brake (~${brakeEv.a.toFixed(1)} m/s²) at ${mmss(brakeEv.t)}`,
      color: css('--rough'),
    });
  }
  const loEvents = (d.liftoff_decel && Array.isArray(d.liftoff_decel.events))
    ? d.liftoff_decel.events.filter(e => showRaw || !isHandlingSec(d, e.t_s))
    : [];
  if (loEvents.length) {
    const topLo = [...loEvents].sort((a, b) => (b.onset_jerk_ms3 || 0) - (a.onset_jerk_ms3 || 0))[0];
    if (topLo && topLo.onset_jerk_ms3 >= 1.2) {
      events.push({
        t: topLo.t_s,
        label: 'Snappy lift-off',
        detail: `${mmss(topLo.t_s)} · ${topLo.onset_jerk_ms3} m/s³ proxy`,
        title: `Lift-off onset (${topLo.onset_jerk_ms3} m/s³, Δa ${topLo.step_da_ms2} m/s²) at ${mmss(topLo.t_s)}`,
        color: css('--speech'),
      });
    }
  }
  const topJerk = [...es.rows].sort((a, b) => (b[3] || 0) - (a[3] || 0))[0];
  if (topJerk && (topJerk[3] || 0) >= 60) {
    events.push({
      t: topJerk[0],
      label: 'Jerk spike',
      detail: `${mmss(topJerk[0])} · ${Math.round(topJerk[3])}/100 IMU`,
      title: `Sharpest IMU jerk (${Math.round(topJerk[3])}/100) at ${mmss(topJerk[0])}`,
      color: css('--watch'),
    });
  }
  if (mode !== 'train' && inf) {
    (inf.tagged_bumps || []).filter(b => showRaw || !isHandlingSec(d, b.t_s)).slice(0, 3).forEach(b => {
      const isHump = b.infra_tag === 'road_hump';
      events.push({
        t: b.t_s,
        label: isHump ? 'Road hump' : 'Bump / joint',
        detail: `${b.mmss} · ${isHump ? 'LTA matched' : 'unmatched vertical'}`,
        title: isHump ? `LTA-matched road hump near ${b.mmss}` : `Vertical bump / joint near ${b.mmss}`,
        color: isHump ? css('--hump') : css('--watch'),
      });
    });
    (inf.tagged_stops || []).filter(s => s.infra_tag === 'signalised_junction' && (showRaw || !isHandlingSec(d, s.t_s))).slice(0, 2).forEach(s => {
      events.push({
        t: s.t_s,
        label: 'Signal stop',
        detail: `${s.mmss} · junction stop`,
        title: `Stopped at signalised junction near ${s.mmss}`,
        color: css('--light'),
      });
    });
  }
  events.sort((a, b) => a.t - b.t);
  _journeyEvents = events;
  const evBox = document.getElementById('jumpMoments');
  if (evBox) evBox.dataset.renderKey = '';

  const curSec = (STUDIO[activeKey].rows[idx] || [0])[0];
  renderNearestEvents(curSec);
  const evPrev = document.getElementById('evPrevBtn');
  const evNext = document.getElementById('evNextBtn');
  if (evPrev) evPrev.onclick = () => {
    const nowT = (STUDIO[activeKey].rows[idx] || [0])[0];
    const prev = [..._journeyEvents].reverse().find(e => e.t < nowT - 1.5);
    if (prev) _inspectEventAt(prev.t);
  };
  if (evNext) evNext.onclick = () => {
    const nowT = (STUDIO[activeKey].rows[idx] || [0])[0];
    const next = _journeyEvents.find(e => e.t > nowT + 1.5);
    if (next) _inspectEventAt(next.t);
  };
}

document.getElementById('trimToggleBtn').onclick = () => {
  showRaw = !showRaw;
  refreshTrip();
};

function renderComparison() {
  const body = document.getElementById('compBody'); body.innerHTML = '';
  filteredKeys().forEach(k => {
    const d = STUDIO[k], mode = getJourneyMode(k), mm = MODE_META[mode], bmap = {};
    (d.bins || []).forEach(b => bmap[b.bin] = b.dbfs_a_med_road);
    const ds = d.driver_style || {};
    const ic = d.infra ? `${d.infra.bump_tagging_counts.road_hump}/${d.infra.stop_tagging_counts.signalised_junction}` : '—';
    const isCur = (k === activeKey);
    const tr = document.createElement('tr');
    tr.className = 'comp-row' + (isCur ? ' comp-active' : '');
    const es = effectiveStats(k);
    tr.style.cursor = 'pointer';
    tr.onclick = () => { selectJourney(k); setSubTab('cockpit'); };
    tr.innerHTML = `<td>${isCur ? '● ' : ''}${d.label}</td><td><span class="mode-pill ${mode}">${mm.icon}<span>${mm.label}</span></span></td><td class="num">${fmtDur(d.duration_s)}</td><td class="num" style="color:var(--calm)">${es.calm_pct}%</td><td class="num">${es.p50}/${es.p95}</td><td class="num" style="color:${es.peak_load>=100?'var(--rough)':'var(--watch)'}">${es.peak_load}%</td><td class="num">${ds.label??'—'}</td><td class="num" style="color:var(--speech)">${d.speech_pct}%</td><td class="num">${ic}</td><td class="num">${bmap['40-60 km/h']??'—'}</td>`;
    body.appendChild(tr);
  });
}

// Swipe left / right on Journeys view to step between journeys
(() => {
  const pane = document.getElementById('pane-replay');
  if (!pane) return;
  let sx = 0, sy = 0, trackSwipe = false;
  pane.addEventListener('touchstart', e => {
    if (e.touches.length !== 1) { trackSwipe = false; return; }
    const tgt = e.target;
    if (tgt && tgt.closest && tgt.closest('canvas, input, select, button, .tl-viewport, .map-box, .map-gauge-overlay, table')) {
      trackSwipe = false; return;
    }
    sx = e.touches[0].clientX; sy = e.touches[0].clientY; trackSwipe = true;
  }, { passive: true });
  pane.addEventListener('touchend', e => {
    if (!trackSwipe || !e.changedTouches.length) return;
    trackSwipe = false;
    const dx = e.changedTouches[0].clientX - sx;
    const dy = e.changedTouches[0].clientY - sy;
    if (Math.abs(dx) < 68 || Math.abs(dx) < Math.abs(dy) * 1.6) return;
    const list = filteredKeys();
    const pos = list.indexOf(activeKey);
    if (pos < 0 || list.length < 2) return;
    const nextPos = dx < 0 ? Math.min(list.length - 1, pos + 1) : Math.max(0, pos - 1);
    if (nextPos !== pos) selectJourney(list[nextPos]);
  }, { passive: true });
})();

function drawNoiseTimeline() {
  const c = document.getElementById('noiseTlCanvas'); if (!c) return;
  const rect = c.getBoundingClientRect(); if (rect.width < 10) return;
  const dpr = window.devicePixelRatio || 1, W = rect.width, H = 215;
  c.width = W * dpr; c.height = H * dpr;
  const ctx = c.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
  const rows = (STUDIO[activeKey] && STUDIO[activeKey].rows) || [];
  if (!rows.length) return;
  const pad = { l: 40, r: 12, t: 16, b: 24 }, pw = W - pad.l - pad.r, ph = H - pad.t - pad.b;
  const maxT = rows[rows.length - 1][0] || 1;
  const yMin = -58, yMax = -18;
  const xOf = t => pad.l + (t / maxT) * pw;
  const yOf = v => pad.t + ph - ((Math.max(yMin, Math.min(yMax, v)) - yMin) / (yMax - yMin)) * ph;

  ctx.strokeStyle = css('--grid-line'); ctx.lineWidth = 1; ctx.font = '10px ui-monospace, monospace';
  [-50, -40, -30, -20].forEach(v => {
    const y = yOf(v); ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(W - pad.r, y); ctx.stroke();
    ctx.fillStyle = css('--muted'); ctx.textAlign = 'right'; ctx.fillText(String(v), pad.l - 5, y + 3);
  });
  const totalM = Math.max(1, Math.ceil(maxT / 60)), stepM = totalM > 15 ? 5 : 2;
  ctx.textAlign = 'center'; ctx.fillStyle = css('--muted');
  for (let m = 0; m <= totalM; m += stepM) { if (m * 60 <= maxT) ctx.fillText(m + 'm', xOf(m * 60), H - 7); }

  // Shaded speech/event-masked bands
  if (showSpeech) {
    ctx.fillStyle = css('--speech'); ctx.globalAlpha = 0.18;
    rows.forEach(r => { if (r[7]) ctx.fillRect(xOf(r[0]) - 0.8, pad.t, Math.max(1.5, pw / rows.length), ph); });
    ctx.globalAlpha = 1;
  }

  // Low-freq drone (row[6])
  ctx.strokeStyle = css('--watch'); ctx.lineWidth = 1.4; ctx.globalAlpha = 0.85; ctx.beginPath();
  let pen = false;
  rows.forEach(r => { if (r[6] == null) { pen = false; return; } if (!pen) { ctx.moveTo(xOf(r[0]), yOf(r[6])); pen = true; } else ctx.lineTo(xOf(r[0]), yOf(r[6])); });
  ctx.stroke(); ctx.globalAlpha = 1;

  // A-weighted steady dBFS(A) (row[5])
  ctx.strokeStyle = css('--accent'); ctx.lineWidth = 1.8; ctx.beginPath();
  pen = false;
  rows.forEach(r => { if (r[5] == null) { pen = false; return; } if (!pen) { ctx.moveTo(xOf(r[0]), yOf(r[5])); pen = true; } else ctx.lineTo(xOf(r[0]), yOf(r[5])); });
  ctx.stroke();
}

function drawNoiseCurves() {
  const c = document.getElementById('noiseCanvas'), rect = c.getBoundingClientRect(); if (rect.width < 10) return;
  const dpr = window.devicePixelRatio || 1, W = rect.width, H = 215; c.width = W * dpr; c.height = H * dpr;
  const ctx = c.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
  const binLabels = ['0-5 km/h','5-20 km/h','20-40 km/h','40-60 km/h','60-80 km/h','80+ km/h'];
  const colors = [css('--calm'), css('--watch'), css('--accent')], pad = { l: 44, r: 14, t: 24, b: 28 }, pw = W - pad.l - pad.r, ph = H - pad.t - pad.b;
  const yMin = -54, yMax = -28, xOf = i => pad.l + (i / 5) * pw, yOf = v => pad.t + ph - ((v - yMin) / (yMax - yMin)) * ph;
  ctx.strokeStyle = css('--grid-line'); ctx.font = '11px ui-monospace, monospace';
  [-50,-45,-40,-35,-30].forEach(v => { const y = yOf(v); ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(W-pad.r, y); ctx.stroke(); ctx.fillStyle = css('--muted'); ctx.textAlign = 'right'; ctx.fillText(v+'', pad.l-5, y+4); });
  ctx.textAlign = 'center'; binLabels.forEach((l, i) => ctx.fillText(l.replace(' km/h',''), xOf(i), H-8));
  ctx.save(); ctx.fillStyle = css('--muted'); ctx.font = '10px ui-monospace, monospace'; ctx.textAlign = 'left'; ctx.fillText('dBFS(A)', 4, pad.t + 6); ctx.restore();
  // Draw non-active journeys dimmed first, then active journey on top in bold
  const order = KEYS.map((k, ki) => ({ k, ki })).sort((a, b) => (a.k === activeKey ? 1 : (b.k === activeKey ? -1 : 0)));
  order.forEach(({ k, ki }) => {
    const d = STUDIO[k], bmap = {}; (d.bins||[]).forEach(b => bmap[b.bin] = b.dbfs_a_med_road);
    const isAct = k === activeKey;
    ctx.save();
    ctx.globalAlpha = isAct ? 1 : 0.28;
    ctx.strokeStyle = colors[ki%3]; ctx.fillStyle = colors[ki%3]; ctx.lineWidth = isAct ? 3.4 : 1.6;
    ctx.beginPath(); let ok = false;
    binLabels.forEach((l, i) => { const v = bmap[l]; if (v == null) return; if (!ok) { ctx.moveTo(xOf(i), yOf(v)); ok = true; } else ctx.lineTo(xOf(i), yOf(v)); });
    ctx.stroke();
    binLabels.forEach((l, i) => { const v = bmap[l]; if (v == null) return; ctx.beginPath(); ctx.arc(xOf(i), yOf(v), isAct ? 5 : 2.8, 0, Math.PI*2); ctx.fill(); });
    ctx.restore();
  });
  // Dashed reference slope (+2.5 dB per 10 km/h anchored at active journey's 40-60 km/h median)
  const actB40 = (STUDIO[activeKey].bins || []).find(x => x.bin === '40-60 km/h');
  if (actB40 && actB40.dbfs_a_med_road != null) {
    const binMid = [2.5, 12.5, 30, 50, 70, 90];
    ctx.save();
    ctx.strokeStyle = css('--muted'); ctx.lineWidth = 1.4; ctx.setLineDash([4, 4]); ctx.globalAlpha = 0.7;
    ctx.beginPath();
    binMid.forEach((km, i) => {
      const refV = actB40.dbfs_a_med_road + 0.25 * (km - 50);
      if (i === 0) ctx.moveTo(xOf(i), yOf(refV)); else ctx.lineTo(xOf(i), yOf(refV));
    });
    ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = css('--muted'); ctx.font = '9.5px ui-monospace, monospace'; ctx.textAlign = 'right';
    ctx.fillText('Ref slope', W - pad.r - 2, yOf(actB40.dbfs_a_med_road + 0.25 * (90 - 50)) - 5);
    ctx.restore();
  }
  KEYS.forEach((k, ki) => {
    const isAct = k === activeKey;
    ctx.save();
    ctx.globalAlpha = isAct ? 1 : 0.5;
    ctx.fillStyle = colors[ki%3]; ctx.fillRect(pad.l + ki*102, 5, 9, 9);
    ctx.fillStyle = isAct ? css('--fg') : css('--muted');
    ctx.font = (isAct ? 'bold ' : '') + '11px ui-monospace, monospace';
    ctx.textAlign = 'left'; ctx.fillText(STUDIO[k].label.split(' (')[0], pad.l + ki*102 + 12, 13);
    ctx.restore();
  });
}

function drawVibBands() {
  const c = document.getElementById('vibCanvas'), rect = c.getBoundingClientRect(); if (rect.width < 10) return;
  const dpr = window.devicePixelRatio || 1, W = rect.width, H = 245; c.width = W * dpr; c.height = H * dpr;
  const ctx = c.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
  const bands = [['body_float_1_2Hz','1–2Hz'],['torso_res_4_8Hz','4–8Hz'],['tyre_harsh_10_20Hz','10–20Hz'],['texture_20_45Hz','20–45Hz']];
  const colors = [css('--calm'), css('--watch'), css('--accent')], pad = { l: 42, r: 14, t: 24, b: 28 }, pw = W - pad.l - pad.r, ph = H - pad.t - pad.b, yOf = v => pad.t + ph - (Math.min(0.42, v) / 0.42) * ph;
  ctx.strokeStyle = css('--grid-line'); ctx.font = '11px ui-monospace, monospace';
  [0,0.1,0.2,0.3,0.4].forEach(v => { const y = yOf(v); ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(W-pad.r, y); ctx.stroke(); ctx.fillStyle = css('--muted'); ctx.textAlign = 'right'; ctx.fillText(v.toFixed(1), pad.l-5, y+4); });
  const gw = pw / bands.length, bw = Math.min(20, (gw - 16) / Math.max(1, KEYS.length));
  bands.forEach(([key, lbl], bi) => {
    const gx = pad.l + bi*gw + gw/2;
    KEYS.forEach((tk, ki) => {
      const val = (STUDIO[tk].vib_urban||{})[key]||0;
      const isAct = tk === activeKey;
      const x = gx - (KEYS.length*bw)/2 + ki*bw, y = yOf(val), h = yOf(0) - y;
      ctx.save();
      ctx.globalAlpha = isAct ? 1 : 0.26;
      ctx.fillStyle = colors[ki%3];
      ctx.fillRect(x, y, bw - 2, h);
      if (isAct && h > 1) { ctx.strokeStyle = css('--fg'); ctx.lineWidth = 1.4; ctx.strokeRect(x, y, bw - 2, h); }
      ctx.restore();
    });
    ctx.fillStyle = css('--muted'); ctx.textAlign = 'center'; ctx.fillText(lbl, gx, H-8);
  });
  ctx.textAlign = 'left'; ctx.fillStyle = css('--muted'); ctx.font = '10px ui-monospace, monospace'; ctx.fillText('RMS m/s²', 2, pad.t + 6);
  KEYS.forEach((tk, ki) => {
    const isAct = tk === activeKey;
    ctx.save();
    ctx.globalAlpha = isAct ? 1 : 0.5;
    ctx.fillStyle = colors[ki%3]; ctx.fillRect(pad.l + ki*102, 5, 9, 9);
    ctx.fillStyle = isAct ? css('--fg') : css('--muted');
    ctx.font = (isAct ? 'bold ' : '') + '11px ui-monospace, monospace';
    ctx.textAlign = 'left'; ctx.fillText(STUDIO[tk].label.split(' (')[0], pad.l + ki*102 + 12, 13);
    ctx.restore();
  });
}

const TIER_LABELS = {
  locked: 'Locked',
  first_pass_live_meter_only: 'Live meter only',
  route_detected_early_trend: 'Route detected · early trend',
  baseline_locked_mod_delta_unlocked: 'Baseline locked · mod delta ready',
  high_confidence_leaderboard_and_degradation: 'High-confidence trend'
};

function drawMotionCharts() {
  const d = STUDIO[activeKey];
  const rows = d.rows || [];
  // 1. Score Distribution Histogram (10 bins: 0-10 .. 90-100)
  const hc = document.getElementById('motionHistCanvas');
  if (hc) {
    const rect = hc.getBoundingClientRect();
    if (rect.width >= 10) {
      const dpr = window.devicePixelRatio || 1, W = rect.width, H = 195;
      hc.width = W * dpr; hc.height = H * dpr;
      const ctx = hc.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
      const bins = new Array(10).fill(0);
      rows.forEach(r => { const b = Math.max(0, Math.min(9, Math.floor((r[2] || 0) / 10))); bins[b]++; });
      const tot = Math.max(1, rows.length);
      const pcts = bins.map(v => (100 * v) / tot);
      const maxP = Math.max(25, ...pcts);
      const pad = { l: 34, r: 12, t: 18, b: 24 }, pw = W - pad.l - pad.r, ph = H - pad.t - pad.b;
      const xOf = v => pad.l + (v / 100) * pw;
      const yOf = p => pad.t + ph - (p / maxP) * ph;

      // Subtle background comfort zone bands
      ctx.globalAlpha = 0.07;
      ctx.fillStyle = css('--calm'); ctx.fillRect(xOf(0), pad.t, xOf(30) - xOf(0), ph);
      ctx.fillStyle = css('--watch'); ctx.fillRect(xOf(30), pad.t, xOf(60) - xOf(30), ph);
      ctx.fillStyle = css('--rough'); ctx.fillRect(xOf(60), pad.t, xOf(100) - xOf(60), ph);
      ctx.globalAlpha = 1;

      ctx.strokeStyle = css('--grid-line'); ctx.lineWidth = 1; ctx.font = '10px ui-monospace, monospace';
      [0, Math.round(maxP / 2), Math.round(maxP)].forEach(v => {
        const y = yOf(v); ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(W - pad.r, y); ctx.stroke();
        ctx.fillStyle = css('--muted'); ctx.textAlign = 'right'; ctx.fillText(v + '%', pad.l - 4, y + 3);
      });
      const bw = pw / 10;
      pcts.forEach((p, i) => {
        const col = i < 3 ? css('--calm') : (i < 6 ? css('--watch') : css('--rough'));
        ctx.fillStyle = col; ctx.globalAlpha = 0.85;
        ctx.fillRect(pad.l + i * bw + 2, yOf(p), Math.max(2, bw - 4), yOf(0) - yOf(p));
      });
      ctx.globalAlpha = 1;
      [0, 30, 60, 100].forEach(v => {
        ctx.fillStyle = css('--muted'); ctx.textAlign = 'center'; ctx.fillText(String(v), xOf(v), H - 7);
      });

      // Vertical P50 & P95 markers
      const drawMark = (val, lbl, col) => {
        const mx = xOf(Math.max(0, Math.min(100, val)));
        ctx.strokeStyle = col; ctx.lineWidth = 1.6; ctx.setLineDash([4, 3]);
        ctx.beginPath(); ctx.moveTo(mx, pad.t); ctx.lineTo(mx, pad.t + ph); ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = col; ctx.font = 'bold 9.5px ui-monospace, monospace'; ctx.textAlign = mx > W - 55 ? 'right' : 'left';
        ctx.fillText(lbl, mx + (mx > W - 55 ? -3 : 3), pad.t + 9);
      };
      drawMark(d.summary.p50_score || 0, `P50 ${d.summary.p50_score}`, css('--fg'));
      drawMark(d.summary.p95_score || 0, `P95 ${d.summary.p95_score}`, css('--rough'));
    }
  }

  // 2. Illustrative ISO 2631-1 Wf Motion-Sickness Sensitivity Reference Curve (log freq 0.05-2 Hz)
  const wc = document.getElementById('wfRefCanvas');
  if (wc) {
    const rect = wc.getBoundingClientRect();
    if (rect.width >= 10) {
      const dpr = window.devicePixelRatio || 1, W = rect.width, H = 195;
      wc.width = W * dpr; wc.height = H * dpr;
      const ctx = wc.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
      const pad = { l: 34, r: 12, t: 18, b: 24 }, pw = W - pad.l - pad.r, ph = H - pad.t - pad.b;
      const fMin = 0.05, fMax = 2.0, logMin = Math.log10(fMin), logMax = Math.log10(fMax);
      const xOf = f => pad.l + ((Math.log10(f) - logMin) / (logMax - logMin)) * pw;
      const yOf = s => pad.t + ph - s * ph;

      // Shaded 0.1-0.5 Hz nausea trigger band
      ctx.fillStyle = css('--rough'); ctx.globalAlpha = 0.10;
      ctx.fillRect(xOf(0.1), pad.t, xOf(0.5) - xOf(0.1), ph);
      ctx.globalAlpha = 1;

      ctx.strokeStyle = css('--grid-line'); ctx.lineWidth = 1; ctx.font = '10px ui-monospace, monospace';
      [0, 0.5, 1.0].forEach(v => {
        const y = yOf(v); ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(W - pad.r, y); ctx.stroke();
        ctx.fillStyle = css('--muted'); ctx.textAlign = 'right'; ctx.fillText(v.toFixed(1), pad.l - 4, y + 3);
      });
      [0.05, 0.1, 0.2, 0.5, 1, 2].forEach(f => {
        ctx.fillStyle = css('--muted'); ctx.textAlign = 'center'; ctx.fillText(f + 'Hz', xOf(f), H - 7);
      });

      // Illustrative Wf bell peaking ~0.18 Hz (normalized 0-1)
      ctx.strokeStyle = css('--primary'); ctx.lineWidth = 2.2; ctx.beginPath();
      for (let i = 0; i <= 80; i++) {
        const f = Math.pow(10, logMin + (i / 80) * (logMax - logMin));
        const dLog = Math.log10(f / 0.18);
        const s = Math.exp(-Math.pow(dLog / 0.34, 2));
        if (i === 0) ctx.moveTo(xOf(f), yOf(s)); else ctx.lineTo(xOf(f), yOf(s));
      }
      ctx.stroke();

      // Label peak & trigger band
      ctx.fillStyle = css('--primary'); ctx.font = 'bold 9.5px ui-monospace, monospace'; ctx.textAlign = 'center';
      ctx.fillText('~0.18 Hz peak', xOf(0.18), pad.t + 10);
      ctx.fillStyle = css('--rough'); ctx.font = '9.5px ui-monospace, monospace';
      ctx.fillText('0.1–0.5 Hz trigger', (xOf(0.1) + xOf(0.5)) / 2, pad.t + ph - 6);
    }
  }
}

function drawLiftoffScatter() {
  const c = document.getElementById('liftoffCanvas');
  const sumEl = document.getElementById('liftoffSummary');
  if (!c) return;
  const rect = c.getBoundingClientRect();
  if (rect.width < 10) return;
  const dpr = window.devicePixelRatio || 1, W = rect.width, H = 200;
  c.width = W * dpr; c.height = H * dpr;
  const ctx = c.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);

  const lo = (STUDIO[activeKey] && STUDIO[activeKey].liftoff_decel) || null;
  const events = (lo && Array.isArray(lo.events)) ? lo.events : [];
  if (sumEl) {
    if (!lo || !lo.count) sumEl.textContent = 'No mild-decel events (or run driver analysis)';
    else sumEl.textContent = `${lo.count} events · Plateau ${lo.plateau_p50_ms2} m/s² · Δa ${lo.step_da_p50_ms2} m/s² · Jerk ${lo.onset_jerk_p50_ms3} m/s³`;
  }
  const pad = { l: 42, r: 14, t: 14, b: 28 }, pw = W - pad.l - pad.r, ph = H - pad.t - pad.b;
  const xMax = Math.max(1.2, ...events.map(e => (e.step_da_ms2 || 0) * 1.15));
  const yMax = Math.max(3.0, ...events.map(e => (e.onset_jerk_ms3 || 0) * 1.15));
  const xOf = v => pad.l + (Math.max(0, Math.min(xMax, v)) / xMax) * pw;
  const yOf = v => pad.t + ph - (Math.max(0, Math.min(yMax, v)) / yMax) * ph;

  // Shaded horizontal jerk comfort bands
  ctx.fillStyle = 'rgba(45, 212, 191, 0.12)';
  ctx.fillRect(pad.l, yOf(Math.min(1.0, yMax)), pw, yOf(0) - yOf(Math.min(1.0, yMax)));
  ctx.fillStyle = 'rgba(251, 191, 36, 0.10)';
  ctx.fillRect(pad.l, yOf(Math.min(2.0, yMax)), pw, yOf(1.0) - yOf(Math.min(2.0, yMax)));
  ctx.fillStyle = 'rgba(244, 63, 94, 0.10)';
  ctx.fillRect(pad.l, pad.t, pw, yOf(Math.min(2.0, yMax)) - pad.t);

  ctx.strokeStyle = css('--grid-line'); ctx.lineWidth = 1;
  ctx.font = '10px ui-monospace, monospace';
  [0, 1.0, 2.0].forEach(yv => {
    if (yv > yMax) return;
    const y = yOf(yv);
    ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(W - pad.r, y); ctx.stroke();
    ctx.fillStyle = css('--muted'); ctx.textAlign = 'right';
    ctx.fillText(yv.toFixed(1), pad.l - 5, y + 3);
  });
  ctx.fillStyle = css('--calm'); ctx.textAlign = 'right'; ctx.fillText('Silky ≤1.0', W - pad.r - 4, yOf(0.5) + 3);
  ctx.fillStyle = css('--watch'); ctx.fillText('Normal 1–2', W - pad.r - 4, yOf(1.5) + 3);
  if (yMax > 2.2) { ctx.fillStyle = css('--rough'); ctx.fillText('Abrupt >2', W - pad.r - 4, pad.t + 12); }

  const xTicks = [0, 0.3, 0.6, 0.9, 1.2].filter(v => v <= xMax);
  ctx.textAlign = 'center'; ctx.fillStyle = css('--muted');
  xTicks.forEach(xv => ctx.fillText(xv.toFixed(1), xOf(xv), H - 10));
  ctx.fillText('Step Δa (m/s²)', pad.l + pw / 2, H - 1);

  if (!events.length) {
    ctx.fillStyle = css('--muted'); ctx.textAlign = 'center'; ctx.font = '11px system-ui, sans-serif';
    ctx.fillText('Rebuild driver JSONs to populate EV lift-off events', pad.l + pw / 2, pad.t + ph / 2);
    return;
  }
  events.forEach(ev => {
    const px = xOf(ev.step_da_ms2), py = yOf(ev.onset_jerk_ms3);
    const col = ev.onset_jerk_ms3 <= 1.0 ? css('--calm') : (ev.onset_jerk_ms3 <= 2.0 ? css('--watch') : css('--rough'));
    ctx.fillStyle = col; ctx.globalAlpha = 0.85;
    ctx.beginPath(); ctx.arc(px, py, 4.8, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = css('--bg'); ctx.lineWidth = 1; ctx.stroke();
  });
  ctx.globalAlpha = 1;
}

function renderLabInsights() {
  const d = STUDIO[activeKey];
  const curName = d.label.split(' (')[0];
  const mode = getJourneyMode(activeKey), mm = MODE_META[mode];
  const ds = d.driver_style || {};
  const bp = (d.summary && d.summary.band_pct) || { calm: 0, watch: 0, rough: 0 };
  const peakLoad = (d.summary && d.summary.peak_puke_load_pct) ?? 0;

  // 1. Motion section summary + stacked comfort band bar
  const mBox = document.getElementById('labMotionBody');
  if (mBox) {
    mBox.innerHTML = `
      <div class="lab-insights">
        <div class="lab-insight"><div class="li-lbl">${curName} · Calm / Watch / Rough</div><div class="li-val">${bp.calm}% / ${bp.watch}% / ${bp.rough}%</div><div class="li-sub">Time spent in each comfort band across ${mmss(d.duration_s)}.</div></div>
        <div class="lab-insight"><div class="li-lbl">Median / P95 QScore</div><div class="li-val">${d.summary.p50_score} / ${d.summary.p95_score}</div><div class="li-sub">Peak Quease Load: <strong>${peakLoad}%</strong> (phone proxy).</div></div>
        <div class="lab-insight"><div class="li-lbl">${mm.styleLabel}</div><div class="li-val">${ds.label ?? '—'}${ds.score_0_100 != null ? ` (${ds.score_0_100})` : ''}</div><div class="li-sub">${mode === 'train' ? 'Rail mode hides road hump tags.' : (mode === 'bus' ? 'Passenger proxy for bus braking &amp; sway.' : 'Assumes rigid flat phone mount.')}</div></div>
      </div>
      <div style="display:flex; height:12px; border-radius:99px; overflow:hidden; border:1px solid var(--border); background:var(--surface-2);">
        <div style="width:${bp.calm}%; background:var(--calm);" title="Calm ${bp.calm}%"></div>
        <div style="width:${bp.watch}%; background:var(--watch);" title="Watch ${bp.watch}%"></div>
        <div style="width:${bp.rough}%; background:var(--rough);" title="Rough ${bp.rough}%"></div>
      </div>`;
  }
  const ruler = document.getElementById('harshnessRuler');
  if (ruler) {
    const p50 = Math.max(0, Math.min(100, d.summary.p50_score || 0));
    const p95 = Math.max(0, Math.min(100, d.summary.p95_score || 0));
    ruler.innerHTML = `
      <div class="kv" style="margin-bottom:4px;"><span><strong>Where ${curName} stands</strong> (score proxy 0–100)</span><span class="sub">Calm &lt;30 · Watch 30–60 · Rough ≥60</span></div>
      <div style="position:relative; height:14px; border-radius:99px; background:linear-gradient(90deg, var(--calm) 0% 30%, var(--watch) 30% 60%, var(--rough) 60% 100%); opacity:0.85;">
        <div style="position:absolute; left:${p50}%; top:-4px; bottom:-4px; width:3px; background:var(--fg); border-radius:2px;" title="P50 ${p50}"></div>
        <div style="position:absolute; left:${p95}%; top:-4px; bottom:-4px; width:3px; background:#fff; border:1px solid #0f172a; border-radius:2px;" title="P95 ${p95}"></div>
      </div>
      <div class="sub" style="margin-top:4px; display:flex; justify-content:space-between;"><span>P50 = <strong style="color:var(--fg);">${p50}</strong></span><span>P95 = <strong style="color:var(--fg);">${p95}</strong></span><span>Illustrative proxy scale (calibrate with passenger feedback)</span></div>`;
  }
  drawMotionCharts();
  drawLiftoffScatter();

  // Vibration Energy Share stacked bar
  const vsBox = document.getElementById('vibShareBar');
  if (vsBox) {
    const vu = d.vib_urban || {};
    const bks = [
      ['body_float_1_2Hz', '1–2 Hz', css('--calm')],
      ['torso_res_4_8Hz', '4–8 Hz', css('--primary')],
      ['tyre_harsh_10_20Hz', '10–20 Hz', css('--watch')],
      ['texture_20_45Hz', '20–45 Hz', css('--speech')]
    ];
    const energies = bks.map(([k]) => Math.pow(vu[k] || 0, 2));
    const sumE = energies.reduce((a, b) => a + b, 0);
    if (sumE > 0) {
      const shares = energies.map(e => (100 * e) / sumE);
      vsBox.innerHTML = `
        <div class="kv" style="margin-bottom:4px;"><span style="font-weight:700; color:var(--fg);">${curName} Vertical Energy Share (RMS²)</span><span class="sub">${bks.map(([,lbl], i) => `${lbl}: ${shares[i].toFixed(0)}%`).join(' · ')}</span></div>
        <div style="display:flex; height:10px; border-radius:99px; overflow:hidden; border:1px solid var(--border);">
          ${bks.map(([,lbl, col], i) => `<div style="width:${shares[i]}%; background:${col};" title="${lbl}: ${shares[i].toFixed(1)}%"></div>`).join('')}
        </div>`;
    } else {
      vsBox.innerHTML = '';
    }
  }

  // 2. Vibration insight callout
  const vBox = document.getElementById('labVibInsight');
  if (vBox) {
    const vMap = {};
    KEYS.forEach(k => {
      const v = (STUDIO[k].vib_urban || {}).tyre_harsh_10_20Hz;
      if (v != null && v > 0) vMap[k] = v;
    });
    const vVals = Object.values(vMap);
    if (vMap[activeKey] != null) {
      let msg = `<strong style="color:var(--fg);">${curName}</strong> 10–20 Hz tyre-harshness proxy: <strong>${vMap[activeKey].toFixed(3)} m/s²</strong>`;
      if (vVals.length >= 2) {
        const avg = vVals.reduce((s, v) => s + v, 0) / vVals.length;
        const pct = ((vMap[activeKey] - avg) / avg * 100);
        msg += ` (${pct >= 0 ? '+' : ''}${pct.toFixed(1)}% vs ${vVals.length}-journey avg).`;
      } else { msg += '.'; }
      vBox.innerHTML = msg;
    } else {
      vBox.textContent = `No 20–55 km/h vibration window available for ${curName}.`;
    }
  }

  // 3. Noise KPI cards, Acoustic Timeline, and Speed-Bin Coverage Table
  const akBox = document.getElementById('labAudioKpis');
  if (akBox) {
    const nMap = {};
    KEYS.forEach(k => {
      const b = (STUDIO[k].bins || []).find(x => x.bin === '40-60 km/h');
      if (b && b.dbfs_a_med_road != null) nMap[k] = b.dbfs_a_med_road;
    });
    const nVals = Object.values(nMap);
    let midVal = '—', midSub = 'No steady 40–60 km/h audio.';
    if (nMap[activeKey] != null) {
      midVal = `${nMap[activeKey]} dBFS(A)`;
      if (nVals.length >= 2) {
        const avg = nVals.reduce((s, v) => s + v, 0) / nVals.length;
        const diff = nMap[activeKey] - avg;
        midSub = `${Math.abs(diff).toFixed(1)} dB ${diff < 0 ? 'quieter' : 'louder'} than ${nVals.length}-journey avg.`;
      } else { midSub = 'Relative steady road median.'; }
    }
    const b40 = (d.bins || []).find(x => x.bin === '40-60 km/h');
    const lowVal = b40 && b40.low_med_road != null ? `${b40.low_med_road} dBFS` : '—';
    const spSec = d.speech_s != null ? mmss(d.speech_s) : '—';
    akBox.innerHTML = [
      ['Idle Floor', d.idle_floor != null ? `${d.idle_floor} dBFS(A)` : '—', 'Stopped baseline (0–5 km/h).'],
      ['40–60 km/h Steady', midVal, midSub],
      ['Low-Freq Drone', lowVal, '40–60 km/h steady road/tyre rumble.'],
      ['Speech / Events Masked', `${d.speech_pct}%`, `${spSec} excluded from road medians.`]
    ].map(([l, v, s]) => `<div class="lab-insight"><div class="li-lbl">${l}</div><div class="li-val">${v}</div><div class="li-sub">${s}</div></div>`).join('');
  }
  const nbBody = document.getElementById('noiseBinBody');
  if (nbBody) {
    nbBody.innerHTML = '';
    (d.bins || []).forEach(b => {
      const tot = Math.max(1, b.n_all || (b.n_road || 0) + (b.n_speech || 0));
      const rPct = Math.round(100 * (b.n_road || 0) / tot);
      const sPct = 100 - rPct;
      const tr = document.createElement('tr');
      tr.innerHTML = `<td><strong>${b.bin}</strong></td><td class="num">${b.dbfs_a_med_road != null ? b.dbfs_a_med_road : '—'}</td><td class="num">${b.low_med_road != null ? b.low_med_road : '—'}</td><td class="num">${b.n_road ?? 0}s / ${b.n_speech ?? 0}s</td><td><div style="display:flex; height:8px; border-radius:99px; overflow:hidden; background:var(--surface-2); border:1px solid var(--border);"><div style="width:${rPct}%; background:var(--calm);" title="Steady road ${rPct}%"></div><div style="width:${sPct}%; background:var(--speech);" title="Speech masked ${sPct}%"></div></div></td>`;
      nbBody.appendChild(tr);
    });
  }
  drawNoiseTimeline();

  // 4. Segment summary badge
  const sumEl = document.getElementById('labSegSummary');
  if (sumEl) {
    const segs = MAP_DATA.segments || [];
    const det = segs.filter(s => s.n_trips >= 3).length;
    const locked = segs.filter(s => s.n_trips >= 5).length;
    sumEl.textContent = `${det}/${segs.length} detected · ${locked} baseline-locked`;
  }
}

function renderLabSegments() {
  renderLabInsights();
  const box = document.getElementById('labSegList'); box.innerHTML = '';
  MAP_DATA.segments.forEach(s => {
    const col = s.n_trips >= 5 ? css('--calm') : (s.n_trips >= 3 ? css('--accent') : css('--muted'));
    const niceTier = TIER_LABELS[s.tier] || s.tier;
    const nextNeed = s.n_trips < 3 ? `${3 - s.n_trips} more to detect` : (s.n_trips < 5 ? `${5 - s.n_trips} more to lock baseline` : (s.n_trips < 10 ? `${10 - s.n_trips} more for high confidence` : 'Max tier'));
    const dName = segDisplayName(s);
    const el = document.createElement('div');
    el.innerHTML = `<div class="kv"><span><strong>${dName}</strong> <span class="seg-id-tag">${s.id}</span> · ~${s.approx_length_m} m</span><span style="color:${col}">N=${s.n_trips}/10 · ${niceTier} <span class="sub">(${nextNeed})</span></span></div><div class="meter-bar" style="height:8px; margin-top:4px;"><div class="meter-fill" style="background:${col}; width:${Math.min(100,s.n_trips*10)}%;"></div></div>`;
    box.appendChild(el);
  });
}

// OneMap Tile Helpers
function latLonToWorld(lat, lon, z) { const n = Math.pow(2, z)*256, r = lat*Math.PI/180; return [(lon+180)/360*n, (1 - Math.log(Math.tan(r)+1/Math.cos(r))/Math.PI)/2*n]; }
function worldToLatLon(x, y, z) { const n = Math.pow(2, z)*256, m = Math.PI - 2*Math.PI*y/n; return [180/Math.PI*Math.atan(0.5*(Math.exp(m)-Math.exp(-m))), x/n*360-180]; }
function getTile(z, x, y) {
  if (mapProvider === 'offline') return { complete: false, naturalWidth: 0 };
  let url = '';
  if (mapProvider === 'onemap') {
    const style = theme === 'dark' ? 'Night' : 'Default';
    url = `https://www.onemap.gov.sg/maps/tiles/${style}/${z}/${x}/${y}.png`;
  } else if (mapProvider === 'osm') {
    url = `https://tile.openstreetmap.org/${z}/${x}/${y}.png`;
  } else {
    const cStyle = theme === 'dark' ? 'dark_all' : 'light_all';
    url = `https://basemaps.cartocdn.com/${cStyle}/${z}/${x}/${y}.png`;
  }
  const key = `${mapProvider}:${theme}/${z}/${x}/${y}`;
  if (tileCache.has(key)) return tileCache.get(key);
  const img = new Image(); img.crossOrigin = 'anonymous'; img.src = url;
  img.onload = () => { if (activeTab === 'map') drawMap(); if (activeTab === 'replay' && activeSubTab === 'cockpit') drawPathMap(); };
  tileCache.set(key, img); return img;
}
function findTripTrack(key) {
  let t = MAP_DATA.trips.find(x => x.id === key);
  if (t) return t;
  const idxK = KEYS.indexOf(key);
  return MAP_DATA.trips[idxK] || MAP_DATA.trips[0] || null;
}
function scoreAtTime(rows, sec) {
  if (!rows.length) return 0;
  let lo = 0, hi = rows.length - 1;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (rows[mid][0] < sec) lo = mid + 1; else hi = mid; }
  return rows[lo][2];
}
function fitPathForActive() {
  const t = findTripTrack(activeKey);
  if (!t || !t.pts.length) {
    const b = MAP_DATA.bounds;
    pLat = (b.lat_min + b.lat_max) / 2; pLon = (b.lon_min + b.lon_max) / 2; pZoom = 12;
    return;
  }
  const lats = t.pts.map(p => p[0]), lons = t.pts.map(p => p[1]);
  const la0 = Math.min(...lats), la1 = Math.max(...lats), lo0 = Math.min(...lons), lo1 = Math.max(...lons);
  pLat = (la0 + la1) / 2; pLon = (lo0 + lo1) / 2;
  const rect = document.getElementById('pathCanvas').getBoundingClientRect(), W = rect.width || 600, H = rect.height || 380;
  for (let z = 18; z >= 11; z--) {
    const [x0, y0] = latLonToWorld(la1, lo0, z), [x1, y1] = latLonToWorld(la0, lo1, z);
    if (Math.abs(x1 - x0) < W * 0.80 && Math.abs(y1 - y0) < H * 0.80) { pZoom = z; break; }
  }
}

// Draw Journey Comfort-Colored Path & Live Playhead
function drawTiles(ctx, lat, lon, z, W, H) {
  const tz = Math.max(11, Math.min(18, Math.round(z)));
  const scale = Math.pow(2, z - tz);
  const tilePx = 256 * scale;
  const [cx, cy] = latLonToWorld(lat, lon, z), ox = cx - W / 2, oy = cy - H / 2;
  if (mapProvider === 'offline') {
    ctx.strokeStyle = theme === 'dark' ? 'rgba(148, 163, 184, 0.12)' : 'rgba(15, 23, 42, 0.10)';
    ctx.lineWidth = 1;
    const step = 48;
    const xStart = -((ox % step) + step) % step;
    const yStart = -((oy % step) + step) % step;
    ctx.beginPath();
    for (let x = xStart; x < W; x += step) { ctx.moveTo(x, 0); ctx.lineTo(x, H); }
    for (let y = yStart; y < H; y += step) { ctx.moveTo(0, y); ctx.lineTo(W, y); }
    ctx.stroke();
    ctx.font = '600 11px ui-monospace, "Cascadia Mono", monospace';
    ctx.fillStyle = theme === 'dark' ? 'rgba(148, 163, 184, 0.55)' : 'rgba(15, 23, 42, 0.45)';
    ctx.textAlign = 'center';
    ctx.fillText('Offline mode — no external tiles', W / 2, H / 2);
    return [ox, oy];
  }
  for (let tx = Math.floor(ox / tilePx); tx <= Math.floor((ox + W) / tilePx); tx++) {
    for (let ty = Math.floor(oy / tilePx); ty <= Math.floor((oy + H) / tilePx); ty++) {
      const img = getTile(tz, tx, ty);
      if (img.complete && img.naturalWidth > 0) ctx.drawImage(img, tx * tilePx - ox, ty * tilePx - oy, tilePx + 0.5, tilePx + 0.5);
    }
  }
  return [ox, oy];
}
function setFollowPlayhead(on) {
  followPlayhead = !!on;
  const btn = document.getElementById('pFollowBtn');
  if (btn) btn.classList.toggle('active', followPlayhead);
}
function playheadPose(track, sec) {
  const pts = track && track.pts;
  if (!pts || !pts.length) return null;
  let lat, lon, a, b;
  if (sec <= pts[0][3]) {
    a = pts[0]; b = pts[1] || pts[0]; lat = a[0]; lon = a[1];
  } else if (sec >= pts[pts.length - 1][3]) {
    b = pts[pts.length - 1]; a = pts[Math.max(0, pts.length - 2)]; lat = b[0]; lon = b[1];
  } else {
    let lo = 0, hi = pts.length - 1;
    while (lo + 1 < hi) { const mid = (lo + hi) >> 1; if (pts[mid][3] <= sec) lo = mid; else hi = mid; }
    a = pts[lo]; b = pts[hi];
    if (b[3] - a[3] > 5 || b[3] <= a[3]) {
      const pick = Math.abs(sec - a[3]) <= Math.abs(b[3] - sec) ? a : b;
      return { lat: pick[0], lon: pick[1], bearingRad: null };
    }
    const f = (sec - a[3]) / (b[3] - a[3]);
    lat = a[0] + (b[0] - a[0]) * f;
    lon = a[1] + (b[1] - a[1]) * f;
  }
  // Compute screen-space forward bearing using equirectangular delta (ignore tiny GPS jitter < ~2.5 m)
  let bearingRad = null;
  if (a && b && (b[3] - a[3]) <= 5) {
    const cosLat = Math.cos(lat * Math.PI / 180);
    const dx = (b[1] - a[1]) * cosLat * 111320;
    const dy = (b[0] - a[0]) * 110540;
    if (Math.hypot(dx, dy) >= 2.5) {
      // atan2(-dy, dx) converts north-up geo vector into canvas radians (0 = east, -PI/2 = north)
      bearingRad = Math.atan2(-dy, dx);
    }
  }
  return { lat, lon, bearingRad };
}
let camRaf = null, camTargetLat = null, camTargetLon = null, camTargetZoom = null;
function stopCamGlide() {
  if (camRaf) { cancelAnimationFrame(camRaf); camRaf = null; }
  camTargetLat = null; camTargetLon = null; camTargetZoom = null;
}
function startCamGlide(tLat, tLon, tZoom) {
  camTargetLat = tLat; camTargetLon = tLon;
  camTargetZoom = tZoom != null ? tZoom : pZoom;
  if (camRaf) return;
  const step = () => {
    if (camTargetLat === null) { camRaf = null; return; }
    const dLat = camTargetLat - pLat, dLon = camTargetLon - pLon, dZ = camTargetZoom - pZoom;
    if (Math.abs(dLat) < 1e-6 && Math.abs(dLon) < 1e-6 && Math.abs(dZ) < 0.005) {
      pLat = camTargetLat; pLon = camTargetLon; pZoom = camTargetZoom;
      camTargetLat = null; camTargetLon = null; camTargetZoom = null; camRaf = null;
      drawPathMap();
      return;
    }
    pLat += dLat * 0.24; pLon += dLon * 0.24; pZoom += dZ * 0.22;
    drawPathMap();
    camRaf = requestAnimationFrame(step);
  };
  camRaf = requestAnimationFrame(step);
}
function glidePathToPlayhead(ensureZoom = false) {
  const t = findTripTrack(activeKey);
  const rows = STUDIO[activeKey].rows;
  const curRow = rows[idx] || [0, null, 0];
  const pose = playheadPose(t, curRow[0]);
  if (!pose) return false;
  const targetZ = (ensureZoom && pZoom < 15.5) ? FOLLOW_ZOOM : pZoom;
  startCamGlide(pose.lat, pose.lon, targetZ);
  return true;
}
function snapPathToPlayhead(ensureZoom = false) {
  return glidePathToPlayhead(ensureZoom);
}
const infraNearCache = new Map();
function infraNearTrack(track, layerName, maxDistM = 50) {
  if (!track || !track.pts || !track.pts.length) return [];
  const key = `${track.id}:${layerName}:${maxDistM}`;
  if (infraNearCache.has(key)) return infraNearCache.get(key);
  const all = (MAP_DATA.infra && MAP_DATA.infra[layerName]) || [];
  const pts = track.pts;
  // Fast spatial grid bucketing (~0.001 deg ~ 111 m cells)
  const cell = 0.001;
  const grid = new Map();
  for (let i = 0; i < pts.length; i++) {
    const k = `${Math.floor(pts[i][0] / cell)},${Math.floor(pts[i][1] / cell)}`;
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push(pts[i]);
  }
  const cosLat = Math.cos(pts[0][0] * Math.PI / 180);
  const out = [];
  for (let i = 0; i < all.length; i++) {
    const la = all[i][0], lo = all[i][1];
    const cx = Math.floor(la / cell), cy = Math.floor(lo / cell);
    let hit = false;
    for (let dx = -1; dx <= 1 && !hit; dx++) {
      for (let dy = -1; dy <= 1 && !hit; dy++) {
        const bucket = grid.get(`${cx + dx},${cy + dy}`);
        if (!bucket) continue;
        for (let j = 0; j < bucket.length; j++) {
          const dLat = (la - bucket[j][0]) * 110540;
          const dLon = (lo - bucket[j][1]) * 111320 * cosLat;
          if (dLat * dLat + dLon * dLon <= maxDistM * maxDistM) { hit = true; break; }
        }
      }
    }
    if (hit) out.push(all[i]);
  }
  infraNearCache.set(key, out);
  return out;
}
function drawPathMap() {
  const c = document.getElementById('pathCanvas'); if (!c) return;
  const rect = c.getBoundingClientRect(); if (rect.width < 10 || rect.height < 10) return;
  const activeTrack = findTripTrack(activeKey);
  const rows = STUDIO[activeKey].rows;
  const curRow = rows[idx] || [0, null, 0];
  const pose = playheadPose(activeTrack, curRow[0]);
  const dpr = window.devicePixelRatio || 1, W = rect.width, H = rect.height;
  c.width = W * dpr; c.height = H * dpr;
  const ctx = c.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = theme === 'dark' ? '#0b1120' : '#e2e8f0'; ctx.fillRect(0, 0, W, H);
  const [ox, oy] = drawTiles(ctx, pLat, pLon, pZoom, W, H);
  const toS = (la, lo) => { const [wx, wy] = latLonToWorld(la, lo, pZoom); return [wx - ox, wy - oy]; };
  if (document.getElementById('pChkOthers').checked) {
    MAP_DATA.trips.forEach(t => {
      if (activeTrack && t.id === activeTrack.id) return;
      ctx.strokeStyle = css('--muted'); ctx.globalAlpha = 0.35; ctx.lineWidth = 2; ctx.beginPath();
      t.pts.forEach((pt, i) => { const [x, y] = toS(pt[0], pt[1]); if (i === 0 || (pt[3] - t.pts[i-1][3]) > 5) ctx.moveTo(x, y); else ctx.lineTo(x, y); });
      ctx.stroke(); ctx.globalAlpha = 1;
    });
  }
  if (document.getElementById('pChkHumps').checked && getJourneyMode(activeKey) !== 'train') {
    ctx.fillStyle = '#f97316';
    infraNearTrack(activeTrack, 'RoadHump', 50).forEach(([la, lo]) => { const [x, y] = toS(la, lo); if (x < -8 || x > W + 8 || y < -8 || y > H + 8) return; ctx.beginPath(); ctx.moveTo(x, y - 4.5); ctx.lineTo(x - 4, y + 3.5); ctx.lineTo(x + 4, y + 3.5); ctx.closePath(); ctx.fill(); });
  }
  if (document.getElementById('pChkLights').checked) {
    ctx.fillStyle = 'rgba(34,211,238,0.82)';
    infraNearTrack(activeTrack, 'TrafficLight', 55).forEach(([la, lo]) => { const [x, y] = toS(la, lo); if (x < -5 || x > W + 5 || y < -5 || y > H + 5) return; ctx.beginPath(); ctx.arc(x, y, 2.8, 0, Math.PI * 2); ctx.fill(); });
  }
  if (!activeTrack || !activeTrack.pts.length) {
    document.getElementById('pathHud').textContent = 'No GPS track attached to this journey';
    return;
  }
  const rawPts = activeTrack.pts;
  const curD = STUDIO[activeKey];
  const pts = (!showRaw && curD.handling && curD.handling.has_handling)
    ? rawPts.filter(p => !isHandlingSec(curD, p[3]))
    : rawPts;
  if (!pts.length) {
    document.getElementById('pathHud').textContent = 'No GPS track attached to this journey';
    return;
  }
  // Comfort-colored route segments
  ctx.lineWidth = 4.2; ctx.lineCap = 'round';
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = toS(pts[i-1][0], pts[i-1][1]), [x1, y1] = toS(pts[i][0], pts[i][1]);
    if ((pts[i][3] - pts[i-1][3]) > 5) {
      ctx.strokeStyle = css('--muted'); ctx.lineWidth = 1.6; ctx.setLineDash([5, 6]); ctx.globalAlpha = 0.65;
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
      ctx.setLineDash([]); ctx.globalAlpha = 1; ctx.lineWidth = 4.2;
    } else {
      ctx.strokeStyle = bandColor(bandName(scoreAtTime(rows, pts[i][3])));
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
    }
  }
  // Start / End markers
  const [sx, sy] = toS(pts[0][0], pts[0][1]), [ex, ey] = toS(pts[pts.length-1][0], pts[pts.length-1][1]);
  ctx.fillStyle = '#22c55e'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(sx, sy, 6, 0, Math.PI*2); ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#ef4444'; ctx.beginPath(); ctx.arc(ex, ey, 6, 0, Math.PI*2); ctx.fill(); ctx.stroke();

  // Live Playhead Marker (directional arrow when bearing is known, else dot) + Tooltip
  const [px, py] = toS(pose.lat, pose.lon);
  const pCol = bandColor(bandName(curRow[2]));
  ctx.fillStyle = pCol; ctx.globalAlpha = 0.25; ctx.beginPath(); ctx.arc(px, py, 16, 0, Math.PI*2); ctx.fill();
  ctx.globalAlpha = 1;
  if (pose.bearingRad !== null) {
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(pose.bearingRad);
    ctx.fillStyle = pCol; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2.2; ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(12, 0); ctx.lineTo(-9, -8); ctx.lineTo(-4.5, 0); ctx.lineTo(-9, 8);
    ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.restore();
  } else {
    ctx.fillStyle = pCol; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2.6;
    ctx.beginPath(); ctx.arc(px, py, 7.5, 0, Math.PI*2); ctx.fill(); ctx.stroke();
  }
  // Floating Speed & Quease-o-meter Score tooltip pill (clamped inside canvas)
  const spdTxt = curRow[1] === null ? 'GPS gap' : `${curRow[1].toFixed(0)} km/h`;
  const tipTxt = `${spdTxt} · Q ${Math.round(curRow[2])}`;
  ctx.font = 'bold 11px ui-monospace, "Cascadia Mono", monospace';
  const tw = ctx.measureText(tipTxt).width + 16, th = 22;
  const tx = Math.max(6, Math.min(W - tw - 6, px - tw / 2));
  const ty = (py - 20 - th >= 6) ? (py - 20 - th) : Math.min(H - th - 6, py + 20);
  ctx.fillStyle = theme === 'dark' ? 'rgba(12, 18, 32, 0.92)' : 'rgba(255, 255, 255, 0.95)';
  ctx.strokeStyle = pCol; ctx.lineWidth = 1.4;
  ctx.beginPath(); ctx.roundRect(tx, ty, tw, th, 7); ctx.fill(); ctx.stroke();
  ctx.fillStyle = theme === 'dark' ? '#f8fafc' : '#0c1629';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(tipTxt, tx + tw / 2, ty + th / 2 + 0.5);
  ctx.textBaseline = 'alphabetic';

  const mpAttr = (MAP_PROVIDER_META[mapProvider] || MAP_PROVIDER_META.onemap).attr;
  document.getElementById('pathHud').textContent = `${mmss(curRow[0])} · ${spdTxt} · ${mpAttr}`;
}

// Draw Multi-Journey Segments Map
function fitBounds(la0, la1, lo0, lo1) {
  centerLat = (la0+la1)/2; centerLon = (lo0+lo1)/2;
  const rect = document.getElementById('mapCanvas').getBoundingClientRect(), W = rect.width||700, H = rect.height||440;
  for (let z = 18; z >= 11; z--) { const [x0,y0] = latLonToWorld(la1,lo0,z), [x1,y1] = latLonToWorld(la0,lo1,z); if (Math.abs(x1-x0)<W*0.82 && Math.abs(y1-y0)<H*0.82) { zoom = z; break; } }
  drawMap();
}
function fitAll() { const b = MAP_DATA.bounds; fitBounds(b.lat_min, b.lat_max, b.lon_min, b.lon_max); }
function drawMap() {
  const c = document.getElementById('mapCanvas'), rect = c.getBoundingClientRect(); if (rect.width<10||rect.height<10) return;
  const dpr = window.devicePixelRatio||1, W = rect.width, H = rect.height; c.width = W*dpr; c.height = H*dpr;
  const ctx = c.getContext('2d'); ctx.setTransform(dpr,0,0,dpr,0,0); ctx.fillStyle = theme==='dark'?'#0b1120':'#e2e8f0'; ctx.fillRect(0,0,W,H);
  const [ox, oy] = drawTiles(ctx, centerLat, centerLon, zoom, W, H);
  const toS = (la,lo) => { const [wx,wy] = latLonToWorld(la,lo,zoom); return [wx-ox, wy-oy]; };
  if (document.getElementById('chkTrips').checked) {
    MAP_DATA.trips.forEach(t => {
      if (!tripVisible[t.id]) return; const pts = t.pts;
      ctx.strokeStyle = t.color; ctx.lineWidth = 2.6; ctx.globalAlpha = 0.88; ctx.beginPath();
      for (let i=0; i<pts.length; i++) { const [x,y] = toS(pts[i][0],pts[i][1]); if (i===0||(pts[i][3]-pts[i-1][3])>5) ctx.moveTo(x,y); else ctx.lineTo(x,y); } ctx.stroke();
      ctx.strokeStyle = '#64748b'; ctx.lineWidth = 1.2; ctx.setLineDash([4,6]); ctx.globalAlpha = 0.45; ctx.beginPath();
      for (let i=1; i<pts.length; i++) { if ((pts[i][3]-pts[i-1][3])>5) { const [x0,y0]=toS(pts[i-1][0],pts[i-1][1]), [x1,y1]=toS(pts[i][0],pts[i][1]); ctx.moveTo(x0,y0); ctx.lineTo(x1,y1); } } ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1;
    });
  }
  if (document.getElementById('chkSegs').checked) {
    const cosLatS = Math.cos(centerLat * Math.PI / 180);
    const drawRibbon = (runs, sel, strong) => {
      if (!runs.length) return;
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      const trace = () => {
        ctx.beginPath();
        runs.forEach(run => {
          run.forEach(([la, lo], i) => {
            const [x, y] = toS(la, lo);
            if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
          });
        });
      };
      // Outer soft glow halo
      trace();
      ctx.strokeStyle = sel ? 'rgba(244, 63, 94, 0.34)' : (strong ? 'rgba(244, 63, 94, 0.24)' : 'rgba(251, 191, 36, 0.22)');
      ctx.lineWidth = sel ? 15 : 11;
      ctx.stroke();
      // Crisp white casing when selected
      if (sel) {
        trace();
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.88)';
        ctx.lineWidth = 8.2;
        ctx.stroke();
      }
      // Smooth inner corridor ribbon
      trace();
      ctx.strokeStyle = sel ? '#f43f5e' : (strong ? '#fb7185' : '#fbbf24');
      ctx.lineWidth = sel ? 5.6 : 4.2;
      ctx.stroke();
      ctx.restore();
    };
    MAP_DATA.segments.forEach(s => {
      const sel = selectedSeg === s.id;
      const strong = s.n_trips >= 3;
      const cells = s.cells || [];
      let runs = [];
      // Build smooth curved corridor runs from the actual GPS points of a trip inside this corridor
      const repId = Array.isArray(s.trip_ids) && s.trip_ids.length ? s.trip_ids[0] : null;
      const repTrip = repId ? MAP_DATA.trips.find(t => t.id === repId) : null;
      if (repTrip && Array.isArray(repTrip.pts) && repTrip.pts.length && cells.length) {
        const tol2 = 75 * 75;
        let cur = [];
        for (let i = 0; i < repTrip.pts.length; i++) {
          const pt = repTrip.pts[i];
          let inside = false;
          for (let j = 0; j < cells.length; j++) {
            const dx = (pt[1] - cells[j][1]) * cosLatS * 111320;
            const dy = (pt[0] - cells[j][0]) * 110540;
            if (dx * dx + dy * dy <= tol2) { inside = true; break; }
          }
          if (inside) {
            if (cur.length) {
              const prev = repTrip.pts[i - 1];
              const gapT = pt[3] - prev[3];
              const gapM = Math.hypot((pt[1] - prev[1]) * cosLatS * 111320, (pt[0] - prev[0]) * 110540);
              if (gapT > 5 || gapM > 140) {
                if (cur.length >= 2) runs.push(cur);
                cur = [];
              }
            }
            cur.push([pt[0], pt[1]]);
          } else if (cur.length) {
            if (cur.length >= 2) runs.push(cur);
            cur = [];
          }
        }
        if (cur.length >= 2) runs.push(cur);
      }
      if (runs.length) {
        drawRibbon(runs, sel, strong);
      } else {
        // Fallback: soft rounded circles instead of hard squares
        const rad = Math.max(5, 28 / (156543.03 * cosLatS / Math.pow(2, zoom)));
        ctx.fillStyle = sel ? 'rgba(244,63,94,0.72)' : (strong ? 'rgba(244,63,94,0.48)' : 'rgba(251,191,36,0.42)');
        cells.forEach(([la, lo]) => { const [x, y] = toS(la, lo); ctx.beginPath(); ctx.arc(x, y, rad, 0, Math.PI * 2); ctx.fill(); });
      }
      const [rlx,rly] = toS(s.center[0],s.center[1]);
      const lbl = segDisplayName(s);
      ctx.font = 'bold 11px system-ui, sans-serif';
      const lw = Math.min(200, Math.max(46, ctx.measureText(lbl).width + 14));
      const lx = Math.max(lw/2 + 6, Math.min(W - lw/2 - 6, rlx));
      const ly = Math.max(42, Math.min(H - 48, rly));
      ctx.fillStyle = sel ? 'rgba(244, 63, 94, 0.94)' : 'rgba(15, 23, 42, 0.88)';
      ctx.beginPath(); ctx.roundRect(lx - lw/2, ly - 9, lw, 18, 6); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(lbl, lx, ly + 0.5, lw - 8);
      ctx.textBaseline = 'alphabetic';
    });
  }
  const segInfraPoints = (kind, tolM) => {
    const all = (MAP_DATA.infra && MAP_DATA.infra[kind]) || [];
    if (!all.length) return [];
    const visTrips = document.getElementById('chkTrips').checked ? MAP_DATA.trips.filter(t => tripVisible[t.id]) : [];
    const targetSegs = selectedSeg ? MAP_DATA.segments.filter(s => s.id === selectedSeg) : MAP_DATA.segments;
    const refs = [];
    targetSegs.forEach(s => (s.cells || []).forEach(c => refs.push(c)));
    const key = `seg:${kind}:${tolM}:${selectedSeg || 'all'}:${visTrips.map(t => t.id).join(',')}`;
    if (infraNearCache.has(key)) return infraNearCache.get(key);
    const cosLat = Math.cos(centerLat * Math.PI / 180);
    const tol2 = tolM * tolM;
    const out = [];
    for (let i = 0; i < all.length; i++) {
      const la = all[i][0], lo = all[i][1];
      let hit = false;
      for (let j = 0; j < refs.length; j++) {
        const dx = (lo - refs[j][1]) * cosLat * 111320;
        const dy = (la - refs[j][0]) * 110540;
        if (dx * dx + dy * dy <= (tolM + 40) * (tolM + 40)) { hit = true; break; }
      }
      if (!hit && visTrips.length) {
        for (let k = 0; k < visTrips.length && !hit; k++) {
          const pts = visTrips[k].pts || [];
          for (let j = 0; j < pts.length; j += 2) {
            const dx = (lo - pts[j][1]) * cosLat * 111320;
            const dy = (la - pts[j][0]) * 110540;
            if (dx * dx + dy * dy <= tol2) { hit = true; break; }
          }
        }
      }
      if (hit) out.push(all[i]);
    }
    infraNearCache.set(key, out);
    return out;
  };
  if (document.getElementById('chkHumps').checked && zoom >= 12.2) { ctx.fillStyle='#f97316'; segInfraPoints('RoadHump', 50).forEach(([la,lo])=>{ const [x,y]=toS(la,lo); if(x<-8||x>W+8||y<-8||y>H+8)return; ctx.beginPath(); ctx.moveTo(x,y-5); ctx.lineTo(x-4.5,y+4); ctx.lineTo(x+4.5,y+4); ctx.closePath(); ctx.fill(); }); }
  if (document.getElementById('chkLights').checked && zoom >= 12.2) { ctx.fillStyle='rgba(34,211,238,0.75)'; segInfraPoints('TrafficLight', 55).forEach(([la,lo])=>{ const [x,y]=toS(la,lo); if(x<-5||x>W+5||y<-5||y>H+5)return; ctx.beginPath(); ctx.arc(x,y,2.5,0,Math.PI*2); ctx.fill(); }); }
  const smHud = document.getElementById('segMapHud');
  if (smHud) smHud.textContent = `Drag · Scroll · ${(MAP_PROVIDER_META[mapProvider] || MAP_PROVIDER_META.onemap).attr} · LTA DataMall`;
}
function updatePathsButtonCount() {
  const btn = document.getElementById('pathsPopBtn');
  if (!btn) return;
  const shown = MAP_DATA.trips.filter(t => tripVisible[t.id]).length;
  btn.textContent = `Paths (${shown}/${MAP_DATA.trips.length}) ▾`;
}
function applyPathPreset(preset) {
  MAP_DATA.trips.forEach(t => tripVisible[t.id] = false);
  if (preset === 'all') {
    MAP_DATA.trips.forEach(t => tripVisible[t.id] = true);
  } else if (preset === 'active') {
    const tr = findTripTrack(activeKey);
    if (tr) tripVisible[tr.id] = true;
  } else if (preset === 'last5') {
    MAP_DATA.trips.slice(-5).forEach(t => tripVisible[t.id] = true);
  } else if (preset === 'seg') {
    const seg = MAP_DATA.segments.find(x => x.id === selectedSeg) || MAP_DATA.segments[0];
    if (seg && Array.isArray(seg.trip_ids)) seg.trip_ids.forEach(id => { tripVisible[id] = true; });
  }
  const hasAny = MAP_DATA.trips.some(t => tripVisible[t.id]);
  document.getElementById('chkTrips').checked = hasAny;
  buildMapSidebar();
  drawMap();
}
function buildMapSidebar() {
  const sl = document.getElementById('mapSegList'); if (!sl) return;
  sl.innerHTML = '';
  const scb = document.getElementById('segCountBadge');
  if (scb) scb.textContent = `${MAP_DATA.segments.length}`;
  if (!MAP_DATA.segments.length) {
    sl.innerHTML = '<div class="callout">Need at least 2 overlapping journeys to detect recurring corridors.</div>';
  }
  MAP_DATA.segments.forEach(s => {
    const niceTier = TIER_LABELS[s.tier] || s.tier;
    const dName = segDisplayName(s);
    const d = document.createElement('div'); d.className = 'seg-item' + (selectedSeg===s.id?' sel':'');
    d.innerHTML = `
      <div class="row between" style="gap:6px; flex-wrap:nowrap;">
        <strong style="font-size:0.79rem; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${dName}</strong>
        <span style="color:${s.n_trips>=3?'#f43f5e':'#f59e0b'};font-weight:700;font-size:0.74rem;flex-shrink:0;">N=${s.n_trips}</span>
      </div>
      <div class="row between" style="margin-top:3px; gap:4px;">
        <span class="sub" style="font-size:0.67rem;"><span class="seg-id-tag">${s.id}</span> · ~${s.approx_length_m} m</span>
        <button class="seg-rename-btn" type="button" title="Rename corridor locally">Rename</button>
      </div>
      <div class="sub" style="margin-top:2px; font-size:0.66rem;">${niceTier}</div>`;
    d.querySelector('.seg-rename-btn').onclick = ev => {
      ev.stopPropagation();
      const next = prompt(`Local name for ${s.id} (e.g. CTE, Upper Thomson Rd):`, dName);
      if (next !== null) {
        saveSegName(s.id, next);
        buildMapSidebar();
        drawMap();
        if (activeTab === 'lab') renderLabSegments();
      }
    };
    d.onclick = () => {
      selectedSeg = s.id;
      const sum = document.getElementById('segToolbarSummary');
      if (sum) sum.textContent = `${segDisplayName(s)} · ${s.n_trips} passes`;
      if (Array.isArray(s.trip_ids) && s.trip_ids.length) {
        MAP_DATA.trips.forEach(t => tripVisible[t.id] = s.trip_ids.includes(t.id));
        document.getElementById('chkTrips').checked = true;
      }
      buildMapSidebar();
      fitBounds(s.bounds[0], s.bounds[1], s.bounds[2], s.bounds[3]);
    };
    sl.appendChild(d);
  });

  updatePathsButtonCount();
  const tl = document.getElementById('mapTripList'); if (!tl) return;
  tl.innerHTML = '';
  const q = pathsSearchText.trim().toLowerCase();
  const matches = [...MAP_DATA.trips].reverse().filter(t => {
    const mode = getJourneyMode(t.id);
    if (pathsModeFilter !== 'all' && mode !== pathsModeFilter) return false;
    if (q && !t.label.toLowerCase().includes(q) && !mode.includes(q)) return false;
    return true;
  });
  if (!matches.length) {
    tl.innerHTML = '<div class="sub" style="padding:6px;">No matching journeys.</div>';
    return;
  }
  matches.forEach(t => {
    const l = document.createElement('label'); l.className = 'chk'; l.style.width='100%'; l.style.padding='4px 7px';
    l.innerHTML = `<input type="checkbox" ${tripVisible[t.id]?'checked':''}/><span style="width:9px;height:9px;border-radius:50%;background:${t.color};flex-shrink:0;display:inline-block;"></span><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;font-size:0.71rem;">${t.label}</span>`;
    l.querySelector('input').onchange = e => {
      tripVisible[t.id] = e.target.checked;
      if (e.target.checked) document.getElementById('chkTrips').checked = true;
      updatePathsButtonCount();
      drawMap();
    };
    tl.appendChild(l);
  });
}
// Popover toggles for Layers & Paths
const pathsPopBtn = document.getElementById('pathsPopBtn');
const pathsPopPanel = document.getElementById('pathsPopPanel');
const layersPopBtn = document.getElementById('layersPopBtn');
const layersPopPanel = document.getElementById('layersPopPanel');
if (pathsPopBtn && pathsPopPanel) {
  pathsPopBtn.onclick = e => {
    e.stopPropagation();
    if (layersPopPanel) layersPopPanel.classList.remove('open');
    const willOpen = !pathsPopPanel.classList.contains('open');
    if (willOpen) {
      const btnR = pathsPopBtn.getBoundingClientRect();
      const shellEl = document.querySelector('.shell');
      const boxR = shellEl ? shellEl.getBoundingClientRect() : { left: 0, width: window.innerWidth };
      const relCenter = (btnR.left + btnR.width / 2) - boxR.left;
      if (relCenter < boxR.width * 0.5) {
        pathsPopPanel.style.left = '0';
        pathsPopPanel.style.right = 'auto';
      } else {
        pathsPopPanel.style.left = 'auto';
        pathsPopPanel.style.right = '0';
      }
      pathsPopPanel.style.maxWidth = `${Math.max(220, Math.round(boxR.width - 28))}px`;
    }
    pathsPopPanel.classList.toggle('open', willOpen);
  };
  pathsPopPanel.addEventListener('click', e => e.stopPropagation());
}
if (layersPopBtn && layersPopPanel) {
  layersPopBtn.onclick = e => {
    e.stopPropagation();
    if (pathsPopPanel) pathsPopPanel.classList.remove('open');
    layersPopPanel.classList.toggle('open');
  };
  layersPopPanel.addEventListener('click', e => e.stopPropagation());
}
document.addEventListener('click', () => {
  if (pathsPopPanel) pathsPopPanel.classList.remove('open');
  if (layersPopPanel) layersPopPanel.classList.remove('open');
});
document.querySelectorAll('[data-preset]').forEach(b => b.onclick = () => applyPathPreset(b.dataset.preset));
const pathsSearchEl = document.getElementById('pathsSearch');
if (pathsSearchEl) pathsSearchEl.oninput = e => { pathsSearchText = e.target.value; buildMapSidebar(); };
document.querySelectorAll('[data-pfilter]').forEach(b => b.onclick = () => {
  pathsModeFilter = b.dataset.pfilter;
  document.querySelectorAll('[data-pfilter]').forEach(x => x.classList.toggle('active', x.dataset.pfilter === pathsModeFilter));
  buildMapSidebar();
});

// Garage (localStorage persisted)
const GARAGE_KEY = 'queaseometer_garage_v1';
const FIELD_IDS = ['gModel','gYear','gWeight','gTyre','gSize','gPressure','gTread','gSusp','gClicks','gRegen','gSound','gVin'];
const DEFAULT_EPOCHS = [
  { num: 1, date: '2026-11-19', note: 'Stock baseline (GitiControl P10, 250 kPa cold)' },
  { num: 2, date: '2026-12-25', note: 'Inflated tyres to 260 kPa cold (drives after 12:30 SGT)' },
];
function loadGarage() {
  try {
    const raw = JSON.parse(localStorage.getItem(GARAGE_KEY) || '{}');
    if (raw.fields) FIELD_IDS.forEach(id => { if (raw.fields[id] !== undefined) document.getElementById(id).value = raw.fields[id]; });
    const epochs = raw.epochs || DEFAULT_EPOCHS.map(e => ({ ...e }));
    document.getElementById('epochBadge').textContent = `Epoch ${epochs[epochs.length - 1].num}`;
    document.getElementById('epochHist').innerHTML = epochs.map(e => `<div><strong>Epoch ${e.num}</strong> · ${e.date} — ${e.note}</div>`).join('');
  } catch (e) {}
}
function saveGarage(newEpoch = false) {
  let raw = {}; try { raw = JSON.parse(localStorage.getItem(GARAGE_KEY) || '{}'); } catch (e) {}
  const fields = {}; FIELD_IDS.forEach(id => fields[id] = document.getElementById(id).value);
  const epochs = raw.epochs || DEFAULT_EPOCHS.map(e => ({ ...e }));
  if (newEpoch) {
    const nextNum = epochs[epochs.length - 1].num + 1;
    const today = new Date().toISOString().slice(0, 10);
    epochs.push({ num: nextNum, date: today, note: `${fields.gTyre} · ${fields.gPressure} kPa · ${fields.gSusp} · Regen ${fields.gRegen}` });
  }
  localStorage.setItem(GARAGE_KEY, JSON.stringify({ fields, epochs }));
  loadGarage();
}
document.getElementById('saveGarageBtn').onclick = () => { saveGarage(false); const b = document.getElementById('saveGarageBtn'); b.textContent = 'Saved ✓'; setTimeout(() => b.textContent = 'Save', 1200); };
document.getElementById('newEpochBtn').onclick = () => saveGarage(true);

// Playback Controls
function setPlayLabels(txt) {
  ['playBtn', 'pathPlayBtn', 'tlPlayBtn', 'fsPlayBtn'].forEach(id => { const el = document.getElementById(id); if (el) el.textContent = txt; });
}
function stop() { playing = false; if (timer) { clearInterval(timer); timer = null; } setPlayLabels('▶ Play'); }
function start() {
  playing = true; setPlayLabels('⏸ Pause');
  if (followPlayhead) {
    snapPathToPlayhead(true);
    if (activeSubTab === 'cockpit') drawPathMap();
  }
  timer = setInterval(() => {
    const d = STUDIO[activeKey];
    const vis = showRaw ? d.rows : effectiveStats(activeKey).rows;
    const maxSec = vis.length ? vis[vis.length - 1][0] : (d.rows.length ? d.rows[d.rows.length - 1][0] : 0);
    idx = idx + 1;
    if (idx >= d.rows.length || d.rows[idx][0] > maxSec) idx = 0;
    syncViews(true);
  }, Math.max(25, Math.round(1000 / Number(document.getElementById('speedSel').value))));
}
['playBtn', 'fsPlayBtn'].forEach(id => {
  document.getElementById(id).onclick = () => playing ? stop() : start();
});
document.getElementById('speedSel').onchange = () => { updateNudgeLabels(); if (playing) { stop(); start(); } };
updateNudgeLabels();
['scrubber', 'fsScrubber'].forEach(id => {
  document.getElementById(id).oninput = e => { idx = Number(e.target.value); syncViews(true); };
});

// Smooth fractional, cursor-anchored zoom & multi-touch pinch / pan
function zoomAtPoint(lat, lon, oldZ, newZ, mx, my, W, H) {
  const nz = Math.max(11, Math.min(18, newZ));
  if (Math.abs(nz - oldZ) < 1e-4) return [lat, lon, oldZ];
  const [cx, cy] = latLonToWorld(lat, lon, oldZ);
  const [aLat, aLon] = worldToLatLon(cx - W / 2 + mx, cy - H / 2 + my, oldZ);
  const [ax, ay] = latLonToWorld(aLat, aLon, nz);
  const [nLat, nLon] = worldToLatLon(ax - mx + W / 2, ay - my + H / 2, nz);
  return [nLat, nLon, nz];
}
function attachMapPan(canvasId, getState, setState, redraw, onTap) {
  const c = document.getElementById(canvasId);
  const pointers = new Map();
  let moved = false, lastDist = null, lastMid = null, lx = 0, ly = 0;

  c.addEventListener('pointerdown', e => {
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    c.setPointerCapture(e.pointerId);
    if (pointers.size === 1) { moved = false; lx = e.clientX; ly = e.clientY; lastDist = null; lastMid = null; }
    if (pointers.size === 2) {
      const [p1, p2] = Array.from(pointers.values());
      lastDist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      lastMid = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
      moved = true;
    }
  });
  c.addEventListener('pointermove', e => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const rect = c.getBoundingClientRect();
    if (pointers.size === 2) {
      const [p1, p2] = Array.from(pointers.values());
      const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      const mid = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
      if (lastDist && lastDist > 8) {
        const st = getState();
        const dz = Math.log2(dist / lastDist);
        let [nLat, nLon, nZ] = zoomAtPoint(st.lat, st.lon, st.z, st.z + dz, mid.x - rect.left, mid.y - rect.top, rect.width, rect.height);
        const [cx, cy] = latLonToWorld(nLat, nLon, nZ);
        [nLat, nLon] = worldToLatLon(cx - (mid.x - lastMid.x), cy - (mid.y - lastMid.y), nZ);
        setState(nLat, nLon, nZ, 'pinch'); redraw();
      }
      lastDist = dist; lastMid = mid;
      return;
    }
    const dx = e.clientX - lx, dy = e.clientY - ly;
    if (Math.abs(dx) + Math.abs(dy) > 3) moved = true;
    lx = e.clientX; ly = e.clientY;
    const st = getState(), [cx, cy] = latLonToWorld(st.lat, st.lon, st.z);
    const [nlat, nlon] = worldToLatLon(cx - dx, cy - dy, st.z);
    setState(nlat, nlon, st.z, 'pan'); redraw();
  });
  const endPtr = e => {
    const wasSingle = pointers.size === 1;
    pointers.delete(e.pointerId);
    if (pointers.size < 2) { lastDist = null; lastMid = null; }
    if (wasSingle && !moved && onTap) onTap(e);
  };
  c.addEventListener('pointerup', endPtr);
  c.addEventListener('pointercancel', endPtr);

  c.addEventListener('dblclick', e => {
    const r = c.getBoundingClientRect(), st = getState();
    const [nLat, nLon, nZ] = zoomAtPoint(st.lat, st.lon, st.z, Math.floor(st.z) + 1, e.clientX - r.left, e.clientY - r.top, r.width, r.height);
    setState(nLat, nLon, nZ, 'zoom'); redraw();
  });

  // Smooth touchpad pinch (ctrlKey) & scroll zoom anchored to cursor
  c.addEventListener('wheel', e => {
    e.preventDefault();
    const r = c.getBoundingClientRect(), st = getState();
    const rawDx = e.deltaMode === 1 ? e.deltaX * 16 : (e.deltaMode === 2 ? e.deltaX * 240 : e.deltaX);
    const rawDy = e.deltaMode === 1 ? e.deltaY * 16 : (e.deltaMode === 2 ? e.deltaY * 240 : e.deltaY);
    // Horizontal two-finger swipe pans gently instead of triggering erratic zoom
    if (!e.ctrlKey && Math.abs(rawDx) > Math.abs(rawDy) * 1.4) {
      const [cx, cy] = latLonToWorld(st.lat, st.lon, st.z);
      const [nLat, nLon] = worldToLatLon(cx + rawDx, cy + rawDy, st.z);
      setState(nLat, nLon, st.z, 'pan'); redraw();
      return;
    }
    const sens = e.ctrlKey ? 0.0085 : 0.0032;
    const dz = Math.max(-0.55, Math.min(0.55, -rawDy * sens));
    if (Math.abs(dz) < 0.002) return;
    const [nLat, nLon, nZ] = zoomAtPoint(st.lat, st.lon, st.z, st.z + dz, e.clientX - r.left, e.clientY - r.top, r.width, r.height);
    setState(nLat, nLon, nZ, 'zoom'); redraw();
  }, { passive: false });
}
attachMapPan('mapCanvas', () => ({ lat: centerLat, lon: centerLon, z: zoom }), (la, lo, z) => { centerLat = la; centerLon = lo; zoom = z; }, drawMap);
attachMapPan('pathCanvas', () => ({ lat: pLat, lon: pLon, z: pZoom }), (la, lo, z, reason) => {
  stopCamGlide();
  if (reason === 'pan') setFollowPlayhead(false);
  pLat = la; pLon = lo; pZoom = z;
}, drawPathMap, e => {
  const t = findTripTrack(activeKey); if (!t || !t.pts.length) return;
  const r = e.target.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top;
  const [cx, cy] = latLonToWorld(pLat, pLon, pZoom), ox = cx - r.width / 2, oy = cy - r.height / 2;
  let bestT = null, bd = 28;
  for (const pt of t.pts) {
    const [wx, wy] = latLonToWorld(pt[0], pt[1], pZoom);
    const d = Math.hypot((wx - ox) - mx, (wy - oy) - my);
    if (d < bd) { bd = d; bestT = pt[3]; }
  }
  if (bestT !== null) jumpToTime(bestT);
});

document.getElementById('zIn').onclick = () => { zoom = Math.min(18, Math.floor(zoom) + 1); drawMap(); };
document.getElementById('zOut').onclick = () => { zoom = Math.max(11, Math.ceil(zoom) - 1); drawMap(); };
document.getElementById('fitBtn').onclick = () => { selectedSeg = null; buildMapSidebar(); fitAll(); };
['chkTrips','chkSegs','chkHumps','chkLights'].forEach(id => document.getElementById(id).onchange = drawMap);

document.getElementById('pzIn').onclick = () => { pZoom = Math.min(18, Math.floor(pZoom) + 1); drawPathMap(); };
document.getElementById('pzOut').onclick = () => { pZoom = Math.max(11, Math.ceil(pZoom) - 1); drawPathMap(); };
document.getElementById('pFollowBtn').onclick = () => {
  if (!followPlayhead) { setFollowPlayhead(true); snapPathToPlayhead(true); }
  else { setFollowPlayhead(false); }
  drawPathMap();
};
document.getElementById('pFitBtn').onclick = () => { stopCamGlide(); setFollowPlayhead(false); fitPathForActive(); drawPathMap(); };
['pChkHumps','pChkLights','pChkOthers'].forEach(id => document.getElementById(id).onchange = drawPathMap);

function drawAll() {
  renderKPIs(); updateGauge(); renderComparison();
  if (activeTab === 'replay' && activeSubTab === 'cockpit') {
    drawTimelineCanvas('tlCanvas', tlZoom);
    drawPathMap();
  }
  if (activeTab === 'map') drawMap();
  if (activeTab === 'lab') { drawNoiseCurves(); drawVibBands(); renderLabSegments(); }
  if (fsOpen) drawTimelineCanvas('fsCanvas', tlZoom);
}
function refreshTrip() {
  renderJourneyLists();
  updateHeroForMode();
  renderKPIs();
  renderJumpMoments();
  updateGauge();
  renderComparison();
  syncViews();
  if (activeTab === 'lab') { drawNoiseCurves(); drawVibBands(); renderLabSegments(); }
}

window.addEventListener('resize', () => { setTimeout(drawAll, 50); });
window.addEventListener('orientationchange', () => { setTimeout(drawAll, 120); });
// Floating Resizable Live Gauge Overlay (persisted width + collapse state)
const GAUGE_OV_KEY = 'queaseometer_gauge_w_v1';
const mgo = document.getElementById('mapGaugeOverlay');
const mgoToggle = document.getElementById('mgoToggle');
const mgoResize = document.getElementById('mgoResize');
function applyGaugeWidth(w) {
  const clamped = Math.max(220, Math.min(360, Math.round(w)));
  mgo.style.width = clamped + 'px';
  mgo.classList.toggle('compact', clamped < 245);
  try { localStorage.setItem(GAUGE_OV_KEY, JSON.stringify({ w: clamped, collapsed: mgo.classList.contains('collapsed') })); } catch (e) {}
}
(() => {
  try {
    const st = JSON.parse(localStorage.getItem(GAUGE_OV_KEY) || '{}');
    if (st.w) applyGaugeWidth(st.w);
    if (st.collapsed) { mgo.classList.add('collapsed'); mgoToggle.textContent = '+'; }
  } catch (e) {}
})();
mgoToggle.onclick = e => {
  e.stopPropagation();
  const c = mgo.classList.toggle('collapsed');
  mgoToggle.textContent = c ? '+' : '−';
  try {
    const st = JSON.parse(localStorage.getItem(GAUGE_OV_KEY) || '{}');
    st.collapsed = c; localStorage.setItem(GAUGE_OV_KEY, JSON.stringify(st));
  } catch (err) {}
};
let rsDrag = false, rsStartX = 0, rsStartW = 248;
mgoResize.addEventListener('pointerdown', e => {
  e.stopPropagation(); e.preventDefault();
  rsDrag = true; rsStartX = e.clientX; rsStartW = mgo.getBoundingClientRect().width;
  mgoResize.setPointerCapture(e.pointerId);
});
mgoResize.addEventListener('pointermove', e => {
  if (!rsDrag) return;
  applyGaugeWidth(rsStartW + (rsStartX - e.clientX));
});
mgoResize.addEventListener('pointerup', () => { rsDrag = false; });
mgoResize.addEventListener('pointercancel', () => { rsDrag = false; });

// Apply restored theme / device / filter / tab / subtab on startup
document.documentElement.setAttribute('data-theme', theme);
const _initTb = document.getElementById('themeBtn'); if (_initTb) _initTb.textContent = theme === 'dark' ? '☀' : '☾';
const _initDtl = document.getElementById('drawerThemeLabel'); if (_initDtl) _initDtl.textContent = theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode';
syncBrandIcons();
document.documentElement.setAttribute('data-device', device);
const _initDb = document.getElementById('devBtn'); if (_initDb) _initDb.textContent = device === 'tablet' ? 'Dev: Tablet' : 'Dev: Mobile';
const _initDdl = document.getElementById('drawerDevLabel'); if (_initDdl) _initDdl.textContent = device === 'tablet' ? 'Dev: Mobile Preview' : 'Dev: Tablet Preview';
const _initRd = document.querySelector('#railDev span'); if (_initRd) _initRd.textContent = device === 'tablet' ? 'Mobile' : 'Tablet';
document.querySelectorAll('[data-filter]').forEach(b => b.classList.toggle('active', b.dataset.filter === modeFilter));
loadGarage();
buildMapSidebar();
fitAll();
fitPathForActive();
refreshTrip();
if (activeTab === 'garage' && getJourneyMode(activeKey) !== 'car') activeTab = 'replay';
setTab(activeTab);
try { history.replaceState({ tab: activeTab, subTab: activeSubTab, key: activeKey }, ''); } catch (e) {}
if (activeTab === 'replay') setSubTab(activeSubTab);
renderLabSegments();

// Two-finger pinch-to-zoom directly on inline timeline viewport (1x -> 8x)
(() => {
  const vp = document.getElementById('tlDetailViewport');
  if (!vp) return;
  let startDist = null, startZoom = 1;
  vp.addEventListener('touchstart', e => {
    if (e.touches.length === 2) {
      startDist = Math.hypot(
        e.touches[1].clientX - e.touches[0].clientX,
        e.touches[1].clientY - e.touches[0].clientY
      );
      startZoom = tlZoom;
    }
  }, { passive: true });
  vp.addEventListener('touchmove', e => {
    if (e.touches.length !== 2 || !startDist || startDist < 12) return;
    e.preventDefault();
    const dist = Math.hypot(
      e.touches[1].clientX - e.touches[0].clientX,
      e.touches[1].clientY - e.touches[0].clientY
    );
    const nextZ = Math.max(1, Math.min(8, Math.round((startZoom * (dist / startDist)) * 10) / 10));
    if (Math.abs(nextZ - tlZoom) >= 0.1) {
      tlZoom = nextZ;
      document.querySelectorAll('#tlZoomGroup .z-btn').forEach(b => b.classList.toggle('active', Number(b.dataset.zoom) === Math.round(tlZoom)));
      drawTimelineCanvas('tlCanvas', tlZoom);
    }
  }, { passive: false });
  vp.addEventListener('touchend', e => { if (e.touches.length < 2) startDist = null; }, { passive: true });
})();

// Phase 3: Record a New Ride Splash / Home Screen
const REC_PREFS_KEY = 'queaseometer_record_prefs_v1';
const REC_MOUNT_HINTS = {
  car: '<strong>Car mount tip:</strong> Place phone <strong>flat, screen-up, top pointing forward</strong> on a rigid surface (auto-yaw handles slight rotation).',
  bus: '<strong>Bus passenger mode:</strong> Hold or pocket securely; GPS tracks route stops while IMU logs braking &amp; sway proxies.',
  train: '<strong>Train passenger mode:</strong> Underground GPS gaps are expected; IMU still logs longitudinal jerk &amp; sway.'
};
const recPrefs = (() => {
  try { return JSON.parse(localStorage.getItem(REC_PREFS_KEY) || '{}'); } catch (e) { return {}; }
})();
let recMode = (['car', 'bus', 'train'].includes(recPrefs.mode)) ? recPrefs.mode : 'car';
function saveRecPrefs() {
  try {
    localStorage.setItem(REC_PREFS_KEY, JSON.stringify({
      mode: recMode,
      imu: !!(document.getElementById('recImu') && document.getElementById('recImu').checked),
      gps: !!(document.getElementById('recGps') && document.getElementById('recGps').checked),
      mic: !!(document.getElementById('recMic') && document.getElementById('recMic').checked),
      trim: !!(document.getElementById('recTrim') && document.getElementById('recTrim').checked)
    }));
  } catch (e) {}
}
function syncRecUi() {
  document.querySelectorAll('[data-rmode]').forEach(b => b.classList.toggle('active', b.dataset.rmode === recMode));
  const mh = document.getElementById('recMountHint');
  if (mh) mh.innerHTML = REC_MOUNT_HINTS[recMode] || REC_MOUNT_HINTS.car;
}
function renderRecordRecent() {
  const box = document.getElementById('recRecentList');
  if (!box) return;
  box.innerHTML = '';
  const latest = filteredKeys().slice(0, 3);
  const useKeys = latest.length ? latest : KEYS.slice(-3).reverse();
  useKeys.forEach(k => {
    const t = STUDIO[k], mode = getJourneyMode(k), mm = MODE_META[mode], es = effectiveStats(k);
    const { primary, secondary } = journeyDisplayLines(k);
    const card = document.createElement('button');
    card.className = 'journey-card';
    card.innerHTML = `
      <div class="jc-top">
        <span style="white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${primary}</span>
        <span class="mode-pill ${mode}">${mm.icon}<span>${mm.label}</span></span>
      </div>
      <div class="jc-meta"><span>${secondary}</span><span>⏱ ${fmtDur(t.duration_s)}</span></div>
      <div class="jc-tags">
        <span class="dc-tag" style="color:var(--calm);">${es.calm_pct}% calm</span>
        <span class="dc-tag" style="color:var(--fg);">Q ${es.p50}</span>
      </div>`;
    card.onclick = () => { selectJourney(k); setTab('replay'); };
    box.appendChild(card);
  });
}
(() => {
  const setChk = (id, val) => { const el = document.getElementById(id); if (el) { el.checked = val; el.onchange = saveRecPrefs; } };
  setChk('recImu', recPrefs.imu !== false);
  setChk('recGps', recPrefs.gps !== false);
  setChk('recMic', recPrefs.mic !== false);
  setChk('recTrim', recPrefs.trim !== false);
  document.querySelectorAll('[data-rmode]').forEach(b => {
    const m = b.dataset.rmode;
    if (MODE_META[m]) {
      b.innerHTML = `<span class="jc-mode-ico" style="color:${MODE_META[m].color};">${MODE_META[m].icon}</span><span>${MODE_META[m].label}</span>`;
    }
    b.onclick = () => {
      recMode = m;
      syncRecUi();
      saveRecPrefs();
    };
  });
  const startBtn = document.getElementById('startRideBtn');
  if (startBtn) startBtn.onclick = () => {
    const latestKey = filteredKeys()[0] || KEYS[KEYS.length - 1];
    if (latestKey) selectJourney(latestKey);
    const trimEl = document.getElementById('recTrim');
    if (trimEl) showRaw = !trimEl.checked;
    setTab('replay');
    setTimeout(() => { if (!playing) start(); }, 180);
  };
  const allBtn = document.getElementById('recAllJourneysBtn');
  if (allBtn) allBtn.onclick = () => setTab('replay');
  const segBtn = document.getElementById('recSegmentsBtn');
  if (segBtn) segBtn.onclick = () => setTab('map');
  syncRecUi();
  renderRecordRecent();
})();

// Resizable Journeys sidebar (drag right edge, 200-380px, persisted in localStorage)
(() => {
  const pane = document.querySelector('.journeys-pane');
  const handle = document.getElementById('journeysResize');
  if (!pane || !handle) return;
  const KEY = 'queaseometer_jpane_w_v1';
  const applyW = w => {
    const cw = Math.max(200, Math.min(380, Math.round(w)));
    pane.style.width = cw + 'px';
    try { localStorage.setItem(KEY, String(cw)); } catch (e) {}
  };
  try {
    const saved = Number(localStorage.getItem(KEY));
    if (saved >= 200 && saved <= 380) pane.style.width = saved + 'px';
  } catch (e) {}
  let dragging = false, sx = 0, sw = 248;
  handle.addEventListener('pointerdown', e => {
    e.preventDefault();
    dragging = true; sx = e.clientX; sw = pane.getBoundingClientRect().width;
    handle.classList.add('dragging');
    handle.setPointerCapture(e.pointerId);
  });
  handle.addEventListener('pointermove', e => {
    if (!dragging) return;
    applyW(sw + (e.clientX - sx));
  });
  const end = () => {
    if (!dragging) return;
    dragging = false;
    handle.classList.remove('dragging');
    setTimeout(drawAll, 20);
  };
  handle.addEventListener('pointerup', end);
  handle.addEventListener('pointercancel', end);
})();
