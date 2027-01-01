import { passengerReplay } from './passenger.js';
import { tripEvidence } from './trip-evidence.js';

export const labels = { composure: 'Body Composure', corner: 'Cornering', isolation: 'Ride Refinement' };

function medianOf(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function scoreTone(score) {
  if (score == null) return '';
  if (score >= 70) return 'tone-calm';
  if (score >= 50) return 'tone-watch';
  return 'tone-rough';
}

function countWord(n, singular) {
  return `${n} ${singular}${n === 1 ? '' : 's'}`;
}

export function journeySummary(data, motion) {
  const { journey, timeline, events, fingerprint } = data;
  const rows = tripEvidence(journey, fingerprint);
  const replay = motion ? passengerReplay(journey, timeline) : null;
  const end = replay?.end;
  const from = end > 0 ? Math.max(0, end - 120) : null;
  const available = from !== null && timeline.some(p => p.t >= from && p.t < end);
  const observed = events.filter(e => ['bump','surge'].includes(e.type) && Number.isFinite(e.t)
    && (from === null || (e.t >= from && e.t < end))).sort((a,b) => a.t - b.t);
  return { rows, replay, from, available, observed };
}

function buildMainPattern({ tone, finiteQ, timeline, events, fingerprint, driverStyle, buildup, rideIso, rows, motion, advanced }) {
  if (!finiteQ.length) return 'No usable motion timeline samples were recorded for this trip.';
  if (fingerprint?.mount_stability?.likely_handheld) {
    return fingerprint.mount_stability.note || 'Phone movement or loose mount detected — motion readings may be inflated.';
  }
  const bumps = (events || []).filter(e => e.type === 'bump').length;
  const surges = (events || []).filter(e => e.type === 'surge').length;
  const p50Jerk = driverStyle?.available && Number.isFinite(driverStyle.p50_jerk) ? driverStyle.p50_jerk : null;
  const jerkUnit = advanced && p50Jerk != null ? ` (median jerk ${p50Jerk.toFixed(2)} m/s³)` : '';

  let maxBuild = null;
  if (motion && Array.isArray(buildup) && buildup.length) {
    let m = 0;
    for (let i = 0; i < buildup.length; i++) if (buildup[i] > m) m = buildup[i];
    maxBuild = Math.round(m);
  }
  let sumFast = 0, sumSlow = 0, tlCnt = 0;
  for (const p of timeline || []) {
    if (Number.isFinite(p.fast_score) && Number.isFinite(p.slow_score)) {
      sumFast += p.fast_score;
      sumSlow += p.slow_score;
      tlCnt++;
    }
  }
  const meanFast = tlCnt ? sumFast / tlCnt : 0;
  const meanSlow = tlCnt ? sumSlow / tlCnt : 0;
  const isoRow = rows.find(r => r.id === 'isolation');

  if (tone === 'watch' || tone === 'rough') {
    if (motion && maxBuild != null && (maxBuild >= 45 || (tlCnt > 0 && meanSlow > meanFast + 6))) {
      return `Sustained low-frequency sway built up over stretches${advanced ? ` (peak ${maxBuild}% model buildup)` : ''}.`;
    }
    if ((p50Jerk != null && p50Jerk >= 0.65) || (tlCnt > 0 && meanFast > meanSlow + 4) || surges >= 2) {
      return `Sharp horizontal changes stood out most${jerkUnit}.`;
    }
    if (bumps >= 3 || (isoRow?.score != null && isoRow.score < 55)) {
      const rmsUnit = advanced && rideIso?.rms_2_20 != null
        ? ` (2–${(rideIso.upper_hz ?? 19.2).toFixed(1)} Hz ${rideIso.rms_2_20} m/s²)`
        : '';
      return `Road vibration and vertical bumps stood out most${rmsUnit}.`;
    }
    return `Noticeable horizontal motion stood out across the ride${jerkUnit}.`;
  }

  const buildTxt = motion && advanced && maxBuild != null ? ` · peak ${maxBuild}% model buildup` : '';
  return `Steady motion across both horizontal and vertical axes${jerkUnit}${buildTxt}.`;
}

export function renderJourneySummary(box, data, options) {
  const { format, motion, advanced, seek, explain, garage } = options;
  const { rows, replay, from, available, observed } = journeySummary(data, motion);
  box.replaceChildren();
  const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  };
  const j = data.journey;
  const finiteQ = (data.timeline || []).map(p => p.nausea_proxy).filter(Number.isFinite);
  const calmPct = finiteQ.length ? Math.round(finiteQ.filter(v => v < 30).length * 100 / finiteQ.length) : null;
  const p50 = finiteQ.length ? Number(medianOf(finiteQ).toFixed(1)) : null;

  let tone = '';
  let bandBadge = 'No data';
  let headline = 'Incomplete motion data';
  if (finiteQ.length) {
    if (calmPct >= 75 && p50 < 30) {
      tone = 'calm'; bandBadge = 'Calm band'; headline = `Calm motion — ${calmPct}% calm`;
    } else if (calmPct >= 55 && p50 < 45) {
      tone = 'calm'; bandBadge = 'Calm band'; headline = `Mostly calm — ${calmPct}% calm`;
    } else if (calmPct >= 35) {
      tone = 'watch'; bandBadge = 'Watch band'; headline = `Mixed motion — ${calmPct}% calm`;
    } else {
      tone = 'rough'; bandBadge = 'Rough band'; headline = `Motion-heavy — ${calmPct}% calm`;
    }
  }
  const tags = [];
  if (j.is_sample) tags.push('Sample');
  if (Number.isFinite(j.duration_s) && j.duration_s > 0 && j.duration_s < 60) tags.push('Short sample');
  const pillText = tags.length ? tags.join(' · ') : bandBadge;

  // 1. Tight PRD-aligned Verdict Hero Banner (zero duplication with KPIs or attribute bars)
  const banner = el('div', 'trip-banner' + (tone ? ' verdict-' + tone : ''));
  const head = el('div', 'trip-banner-head');
  head.append(
    el('h2', 'trip-banner-title', headline),
    el('span', 'pill' + (tone === 'rough' ? ' pill-rough' : tone === 'watch' ? ' pill-watch' : tone ? '' : ' pill-muted'), pillText)
  );
  banner.append(head);

  banner.append(el('p', 'trip-pattern', buildMainPattern({
    tone, finiteQ,
    timeline: data.timeline, events: data.events, fingerprint: data.fingerprint,
    driverStyle: data.driverStyle, buildup: data.buildup, rideIso: data.rideIso,
    rows, motion, advanced
  })));

  if (replay?.end != null) {
    banner.append(el('strong', '', 'Before ' + replay.source + ' · approximately ' + format(replay.end) +
      (j.passenger_recall?.timing === 'interval' ? '–' + format(j.passenger_recall.to) + ' (using earliest time)' : '')));
    if (!available || !replay.profiles.length) banner.append(el('p', 'sub', 'Incomplete timeline. Motion may be missing.'));
    else if (advanced) banner.append(el('p', 'sub', 'Mean motion proxy Q · 30s ' + (replay.q30 ?? '—') + ' · 2m ' + (replay.q120 ?? '—')));
  }

  const actions = el('div', 'trip-actions');
  if (replay?.end != null && available) {
    const btn = el('button', 'btn-secondary', 'Replay from ' + format(from));
    btn.type = 'button';
    btn.onclick = () => seek(from);
    actions.append(btn);
  }

  if (observed.length && data.timeline.length) {
    const bumps = observed.filter(e => e.type === 'bump').length;
    const surges = observed.filter(e => e.type === 'surge').length;
    const parts = [];
    if (bumps) parts.push(countWord(bumps, 'bump'));
    if (surges) parts.push(countWord(surges, 'surge'));
    if (parts.length) {
      const evTxt = parts.join(', ') + (from === null ? ' detected' : ' before discomfort');
      if (actions.childNodes.length) actions.append(el('span', 'trip-ev-meta', evTxt));
      else banner.append(el('p', 'sub', evTxt));
    }
  } else if (data.timeline.length && (from === null || available)) {
    banner.append(el('p', 'sub', 'No bumps or surges marked in the available samples.'));
  }

  if (actions.childNodes.length) banner.append(actions);
  if (motion) banner.append(el('p', 'sub', 'Motion alone cannot tell us whether someone felt unwell or why.'));
  box.append(banner);

  // 2. 3-Tile KPI Strip (the numbers, each tappable for methodology)
  const kpis = el('div', 'trip-kpi-strip');
  const durTile = el('div', 'kpi');
  durTile.append(el('div', 'kpi-val mono', format(j.duration_s)), el('div', 'kpi-lbl', 'Duration'));
  const calmTile = el('button', 'kpi kpi-tap');
  calmTile.type = 'button';
  calmTile.setAttribute('aria-label', 'Explain Calm Time score');
  calmTile.onclick = () => explain('calm');
  calmTile.append(
    el('div', 'kpi-val mono' + (calmPct == null ? '' : calmPct >= 75 ? ' text-calm' : calmPct >= 50 ? ' text-watch' : ' text-rough'), calmPct == null ? '—' : calmPct + '%'),
    el('div', 'kpi-lbl', 'Calm ⓘ')
  );
  const qTile = el('button', 'kpi kpi-tap');
  qTile.type = 'button';
  qTile.setAttribute('aria-label', 'Explain Median Q score');
  qTile.onclick = () => explain('p50q');
  qTile.append(
    el('div', 'kpi-val mono' + (p50 == null ? '' : p50 < 30 ? ' text-calm' : p50 < 60 ? ' text-watch' : ' text-rough'), p50 == null ? '—' : String(p50)),
    el('div', 'kpi-lbl', 'Median Q ⓘ')
  );
  kpis.append(durTile, calmTile, qTile);
  box.append(kpis);

  // 3. This Trip's Attributes (Car mode only, aligned 0-100 bars)
  if (j.mode !== 'car') return;
  const attrCard = el('div', 'trip-attr-card');
  if (rows.every(row => row.score === null && row.reason === rows[0].reason)) {
    attrCard.append(el('strong', '', rows[0].reason));
    if (garage) {
      const btn = el('button', 'btn-secondary trip-pooled-btn', 'See all eligible rides for this car →');
      btn.type = 'button';
      btn.onclick = garage;
      attrCard.append(btn);
    }
    box.append(attrCard);
    return;
  }

  const attrHead = el('div', 'trip-attr-head');
  attrHead.append(el('strong', '', 'This trip · phone estimates'), el('span', 'sub', '0–100 scale'));
  attrCard.append(attrHead);
  if (j.mount_confirmation_source !== 'manual') {
    attrCard.append(el('p', 'trip-attr-note', 'The mount setting may have been preselected.'));
  }
  if (data.handlingWindows?.length) {
    attrCard.append(el('p', 'trip-attr-note', 'Phone handling or vibration detected. Some measurements may be affected.'));
  }

  const group = el('div', 'trip-data');
  for (const row of rows) {
    const c = row.coverage;
    const detail = !c ? '' : row.id === 'corner' ? (c.candidates ?? '—') + ' candidate bends'
      : (c.windows ?? '—') + ' ' + (c.band ?? '') + (c.steady ? ' steady' : ' fallback') + ' windows';
    const info = row.reason || detail;
    const button = el('button', 'trip-row');
    button.type = 'button';
    button.onclick = () => explain(row.id, { score: row.score, detail: info });
    const track = el('div', 'trip-track ' + scoreTone(row.score));
    if (row.score != null) {
      const fill = el('i');
      fill.style.width = Math.max(0, Math.min(100, row.score)) + '%';
      track.append(fill);
    }
    button.append(
      el('span', 'trip-row-label', labels[row.id] + '  ⓘ'),
      el('span', 'mono', String(row.score ?? '—')),
      track,
      el('small', '', info + (advanced && c ? ' · ' + row.source + ' · ' + (c.hz ?? '—') + ' Hz' : ''))
    );
    group.append(button);
  }
  attrCard.append(group);
  if (garage) {
    const btn = el('button', 'btn-secondary trip-pooled-btn', 'See all eligible rides for this car →');
    btn.type = 'button';
    btn.onclick = garage;
    attrCard.append(btn);
  }
  box.append(attrCard);
}
