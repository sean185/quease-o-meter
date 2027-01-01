import { discoverRide } from './discovery.js';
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

// Never pass passenger timing or notes to the image projection.
export function rideCardFinding(data) {
  const {journey,timeline,fingerprint} = data;
  const finding = discoverRide(data);
  const scores = timeline.map(p=>p.nausea_proxy).filter(Number.isFinite);
  const calm = scores.length ? Math.round(100*scores.filter(q=>q<30).length/scores.length) : null;
  const share = finding.calm ?? calm;
  const limited = finding.kind === 'limited';
  const badge = limited ? 'Limited data' : share >= 75 ? 'Calm motion' : share >= 55 ? 'Mostly calm'
    : share >= 35 ? 'Mixed motion' : 'Motion-heavy';
  const rows = tripEvidence(journey,fingerprint);
  const character = limited ? null : rideCharacter(journey,fingerprint,rows);
  return {badge, calm, median:medianOf(scores),
    tone: limited ? 'watch' : share >= 55 ? 'calm' : share >= 35 ? 'watch' : 'rough',
    headline:finding.title || badge,
    description:finding.text || motionContrast(scores),
    character, eligible:!limited && rows.some(row=>row.score != null)};
}

export function renderJourneySummary(box, data, options) {
  const { format, motion, advanced, explain, garage } = options;
  const { rows, replay } = journeySummary(data, motion);
  const finding = discoverRide(data, replay);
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

  const limited = finding.kind === 'limited';
  const share = finding.calm ?? calmPct;
  const tone = limited || share == null ? '' : share >= 55 ? 'calm' : share >= 35 ? 'watch' : 'rough';
  const overall = share >= 75 ? 'Calm motion' : share >= 55 ? 'Mostly calm' : share >= 35 ? 'Mixed motion' : 'Motion-heavy';
  const headline = finding.title || overall;
  const banner = el('div', 'trip-banner' + (tone ? ' verdict-' + tone : ''));
  const head = el('div', 'trip-banner-head');
  head.append(el('h2', 'trip-banner-title', headline));
  if (j.is_sample || j.duration_s < 60) head.append(el('span','pill pill-muted', j.is_sample ? 'Sample' : 'Short sample'));
  banner.append(head);

  const reliable = !limited && finding.kind !== 'missing' && finiteQ.length;
  if (motion && replay?.end != null) {
    const interval = j.passenger_recall?.timing === 'interval';
    banner.append(el('strong', '', replay.source + ' · approximately ' + format(replay.end) +
      (interval ? '–' + format(j.passenger_recall.to) + ' (using earliest time)' : '')));
  }
  if (reliable && finding.kind !== 'distribution') {
    banner.append(el('p','trip-pattern', calmPct + '% of all recorded Q readings were calm.'));
  }
  if (finding.kind === 'distribution') banner.append(el('p','trip-pattern', finding.used === finding.total
    ? motionContrast(finiteQ) : finding.calm + '% of usable readings were calm. The rest stayed below Rough.'));
  if (finding.text) banner.append(el('p','trip-pattern',finding.text));
  if (finding.used < finding.total) {
    banner.append(el('small','sub', 'Highlight uses ' + finding.used + ' of ' + finding.total + ' readings after exclusions.'));
  }
  if (advanced && finding.detail) banner.append(el('small','sub',finding.detail));

  if (finding.moments.length) {
    const first = finding.moments[0];
    const label = finding.kind === 'report' ? 'Replay from ' + format(first.start)
      : finding.moments.length > 1 ? 'Review ' + finding.moments.length + ' stretches'
      : 'Show at ' + format(first.start);
    const btn = el('button','btn-secondary peak-jump',label + ' →');
    btn.type = 'button';
    btn.onclick = () => options.showFinding(finding,btn);
    banner.append(btn);
  } else if (limited || finding.kind === 'missing') {
    const btn = el('button','btn-secondary','Check recording →');
    btn.onclick = options.audit;
    banner.append(btn);
  } else {
    const btn = el('button','btn-secondary','See motion breakdown →');
    btn.onclick = options.breakdown;
    banner.append(btn);
  }

  if (motion && finding.continuous && Array.isArray(data.buildup)) {
    const peak = data.buildup.reduce((n,v) => Number.isFinite(v) ? Math.max(n,v) : n,0);
    if (peak >= 100) banner.append(el('p','trip-pattern','Modelled buildup peaked at ' +
      Math.round(peak) + '% of the reference level.'));
  }
  if (j.raw_imu_archived && !Array.isArray(j.archived_handling)) {
    banner.append(el('small','sub','Archived timeline · phone handling could not be rechecked.'));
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

  const refinement = rows.find(row => row.id === 'isolation')?.score;
  if (reliable && refinement != null && refinement < 55) {
    banner.append(el('p','trip-pattern', (calmPct >= 75 ? 'Despite mostly calm horizontal motion, ' : '') +
      'Ride Refinement scored ' + refinement + '/100 for vertical vibration.'));
  }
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
