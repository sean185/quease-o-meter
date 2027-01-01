import { passengerReplay } from './passenger.js';
import { tripEvidence, rideCharacter } from './trip-evidence.js';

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

function buildMainPattern({ tone, finiteQ, timeline, fingerprint, driverStyle, rideIso, rows, advanced }) {
  if (!finiteQ.length) return 'No usable motion timeline samples were recorded for this trip.';
  if (fingerprint?.mount_stability?.likely_handheld) {
    return fingerprint.mount_stability.note || 'Phone movement or loose mount detected — motion readings may be inflated.';
  }

  const p50Jerk = driverStyle?.available && Number.isFinite(driverStyle.p50_jerk) ? driverStyle.p50_jerk : null;
  const jerkUnit = advanced && p50Jerk != null ? ` (median jerk ${p50Jerk.toFixed(2)} m/s³)` : '';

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
    if ((p50Jerk != null && p50Jerk >= 0.65) || (tlCnt > 0 && meanFast > meanSlow + 4)) {
      const peak = timeline.reduce((best, point) =>
        Number.isFinite(point.t) && Number.isFinite(point.jerk_ema) && point.jerk_ema > (best?.jerk_ema ?? 0)
          ? point : best, null);
      if (peak) return {peak:peak.t, jerk:peak.jerk_ema};
      return `Sharp horizontal changes stood out${jerkUnit}.`;
    }
    if (isoRow?.score != null && isoRow.score < 55) {
      const rmsUnit = advanced && rideIso?.rms_2_20 != null
        ? ` (2–${(rideIso.upper_hz ?? 19.2).toFixed(1)} Hz ${rideIso.rms_2_20} m/s²)`
        : '';
      return `Vertical vibration stood out${rmsUnit}.`;
    }
  }
  return null;
}

export function motionContrast(scores) {
  if (!scores.length) return '';
  const calm = scores.filter(q => q < 30).length;
  const rough = scores.filter(q => q >= 60).length;
  const share = n => Math.round(100 * n / scores.length);
  if (calm === scores.length) return 'All recorded readings were calm.';
  if (rough === scores.length) return 'All recorded readings reached the Rough range.';
  const lead = share(calm) + '% of readings were calm.';
  if (!rough) return lead + ' The rest were in Watch, with none in Rough.';
  if (rough < 3) return lead + (rough === 1 ? ' One reading reached Rough.' : ' Two readings reached Rough.');
  return lead + ' ' + share(rough) + '% reached Rough.';
}

export function renderJourneySummary(box, data, options) {
  const { format, motion, advanced, seek, explain, garage } = options;
  const { rows, replay, from, available } = journeySummary(data, motion);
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
      tone = 'calm'; bandBadge = 'Calm band'; headline = `Calm motion`;
    } else if (calmPct >= 55 && p50 < 45) {
      tone = 'calm'; bandBadge = 'Calm band'; headline = `Mostly calm`;
    } else if (calmPct >= 35) {
      tone = 'watch'; bandBadge = 'Watch band'; headline = `Mixed motion`;
    } else {
      tone = 'rough'; bandBadge = 'Rough band'; headline = `Motion-heavy`;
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

  const reliable = finiteQ.length && !data.fingerprint?.mount_stability?.likely_handheld;
  if (reliable) banner.append(el('p', 'trip-pattern', motionContrast(finiteQ)));
  const pattern = buildMainPattern({
    tone, finiteQ,
    timeline: data.timeline, fingerprint: data.fingerprint,
    driverStyle: data.driverStyle, rideIso: data.rideIso,
    rows, advanced
  });
  if (pattern?.peak != null) {
    const peak = el('button', 'trip-pattern peak-jump', 'Sharpest horizontal change · ' + format(pattern.peak)
      + (advanced ? ' · ' + pattern.jerk.toFixed(2) + ' m/s³' : '') + ' →');
    peak.type = 'button';
    peak.onclick = () => seek(pattern.peak);
    banner.append(peak);
  } else if (pattern) {
    banner.append(el('p', 'trip-pattern', pattern));
  }

  if (reliable && motion && Array.isArray(data.buildup)) {
    const peak = data.buildup.reduce((max, n) => Number.isFinite(n) ? Math.max(max, n) : max, 0);
    if (peak >= 100) banner.append(el('p', 'trip-pattern', 'Modelled motion buildup peaked at '
      + Math.round(peak) + '% of the reference level.'));
  }
  const character = reliable && rideCharacter(j, data.fingerprint, rows);
  if (character) {
    const block = el('div', 'trip-character');
    block.append(el('strong', '', character.label + (character.steady ? '' : ' · Tentative')),
      el('p', '', character.detail + (character.steady ? '' : ' Too little steady driving to confirm.')));
    if (advanced) block.append(el('small', 'sub', '1–2 Hz / 2–4 Hz RMS · ' + character.ratio.toFixed(2)
      + '× · ' + character.windows + (character.steady ? ' steady urban windows' : ' urban fallback windows')));
    banner.append(block);
  }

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

  if (actions.childNodes.length) banner.append(actions);
  box.append(banner);

  // 2. 3-Tile KPI Strip (the numbers, each tappable for methodology)
  const kpis = el('div', 'trip-kpi-strip');
  const durTile = el('div', 'kpi');
  durTile.append(el('div', 'kpi-val mono', format(j.duration_s)), el('div', 'kpi-lbl', 'Duration'));
  const calmTile = el('button', 'kpi kpi-tap');
  calmTile.type = 'button';
  calmTile.setAttribute('aria-controls', 'revDistBox');
  calmTile.title = 'See calm, watch and rough breakdown';
  calmTile.onclick = options.breakdown;
  calmTile.append(
    el('div', 'kpi-val mono' + (calmPct == null ? '' : calmPct >= 75 ? ' text-calm' : calmPct >= 50 ? ' text-watch' : ' text-rough'), calmPct == null ? '—' : calmPct + '%'),
    el('div', 'kpi-lbl', 'Calm ↓')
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
