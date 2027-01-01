import { passengerReplay } from './passenger.js';
import { tripEvidence } from './trip-evidence.js';

export const labels = { composure: 'Body Composure', corner: 'Cornering', isolation: 'Ride Refinement' };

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

export function renderJourneySummary(box, data, options) {
  const { format, motion, advanced, seek, explain, garage } = options;
  const { rows, replay, from, available, observed } = journeySummary(data, motion);
  box.replaceChildren();
  function add(tag, text, action) {
    const el = document.createElement(tag);
    el.textContent = text;
    if (action) {
      el.type = 'button';
      el.className = 'btn-secondary';
      el.onclick = action;
    }
    box.append(el);
    return el;
  }
  const j = data.journey;
  add('h2', format(j.duration_s) + ' · ' + (j.is_sample ? 'Sample journey' : 'This journey'));
  if (replay?.end != null) {
    add('strong', 'Before ' + replay.source + ' · approximately ' + format(replay.end) +
      (j.passenger_recall?.timing === 'interval' ? '–' + format(j.passenger_recall.to) + ' (using earliest time)' : ''));
    if (available) add('button', 'Replay from ' + format(from), () => seek(from));
    if (!available || !replay.profiles.length) add('p', 'Incomplete timeline. Motion may be missing.');
    else if (advanced) add('p', 'Mean motion proxy Q · 30s ' + (replay.q30 ?? '—') + ' · 2m ' + (replay.q120 ?? '—'));
  }
  if (!data.timeline.length || (from !== null && !available)) {
    add('p', 'No timeline samples for this stretch.');
  } else if (observed.length) {
    const first = observed[0];
    add('p', 'The phone detected ' + observed.length + (observed.length === 1 ? ' motion event' : ' motion events') +
      (from === null ? ' during this ride.' : ' in the preceding stretch.'));
    if (data.timeline.length) add('button', (first.type === 'bump' ? 'Vertical bump' : 'Surge') + ' · ' + format(first.t), () => seek(first.t));
  } else add('p', 'No bump or surge marked in the available samples.');
  if (motion) add('p', 'Motion alone cannot tell us whether someone felt unwell or why.').className = 'sub';
  if (j.mode !== 'car') return;
  if (rows.every(row => row.score === null && row.reason === rows[0].reason)) {
    add('strong', rows[0].reason);
    if (garage) add('button', 'See all eligible rides for this car', garage);
    return;
  }
  add('strong', 'Whole ride · phone estimates out of 100');
  if (j.mount_confirmation_source !== 'manual') add('small','The mount setting may have been preselected.');
  if (data.handlingWindows?.length) add('small','Phone handling or vibration detected. Some measurements may be affected.');
  const group = add('div','');
  group.className = 'trip-data';
  for (const row of rows) {
    const c = row.coverage;
    const detail = !c ? '' : row.id === 'corner' ? (c.candidates ?? '—') + ' candidate bends'
      : (c.windows ?? '—') + ' ' + (c.band ?? '') + (c.steady ? ' steady' : ' fallback') + ' windows';
    const info = row.reason || detail;
    const button = add('button', labels[row.id] + '  ⓘ', () => explain(row.id, {score:row.score, detail:info}));
    button.classList.add('trip-row');
    const score = add('span',String(row.score ?? '—'));
    score.className = 'mono';
    button.append(score,add('small', info + (advanced && c ? ' · ' + row.source + ' · ' + (c.hz ?? '—') + ' Hz' : '')));
    group.append(button);
  }
  if (garage) add('button', 'See all eligible rides for this car', garage);
}
