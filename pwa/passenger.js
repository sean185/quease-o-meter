import { recomputeBuildup, SENSITIVITY_PRESETS } from './dsp.js';

export function normalizeRecall(value, duration) {
  if (!value || typeof value !== 'object') return null;
  const choice = (v, allowed) => allowed.includes(v) ? v : 'unknown';
  const valid = t => Number.isFinite(t) && t >= 0 && t <= duration;
  const from = valid(value.from) ? value.from : null;
  const to = valid(value.to) && value.to >= from ? value.to : null;
  let timing = choice(value.timing, ['before','around','interval']);
  if (from == null || to == null) {
    if (timing !== 'before') timing = 'unknown';
  }
  const timed = timing === 'around' || timing === 'interval';
  return {
    timing, from: timed ? from : null, to: timed ? to : null,
    reporter: choice(value.reporter,['passenger','observer']),
    seat: choice(value.seat,['front','middle','rear']),
    activity: choice(value.activity,['forward','screen','other'])
  };
}

export function precedingQ(points, end, seconds) {
  if (!Number.isFinite(end) || end < seconds) return null;
  const rows = points.filter(p => p.t >= end-seconds && p.t < end);
  if (!rows.length || rows[0].t > end-seconds+2 || rows.at(-1).t < end-2 ||
      rows.some((p,i)=>!Number.isFinite(p.nausea_proxy) || (i && p.t-rows[i-1].t>2))) return null;
  return Number((rows.reduce((s,p)=>s+p.nausea_proxy,0)/rows.length).toFixed(1));
}

export function passengerReplay(journey, timeline) {
  const recall = normalizeRecall(journey.passenger_recall, journey.duration_s);
  const tap = (journey.annotations||[]).filter(a=>a.text==='feel_queasy' && Number.isFinite(a.t))
    .sort((a,b)=>a.t-b.t)[0];
  const end = recall?.timing==='before' ? null : recall?.from ?? tap?.t ?? null;
  const rows = timeline.filter(p=>end==null || p.t<end);
  const gap = (journey.annotations||[]).some(a=>String(a.text).startsWith('paused_') && (end==null || a.t<end)) ||
    !rows.length || rows[0].t>2 || rows.some((p,i)=>!Number.isFinite(p.nausea_proxy) ||
    (i>0 && (p.t<=rows[i-1].t || p.t-rows[i-1].t>2))) ||
    rows.at(-1).t < (end ?? journey.duration_s)-2;
  const profiles = gap ? [] : Object.values(SENSITIVITY_PRESETS).map(profile=>{
    const loads = recomputeBuildup(rows, profile);
    const first = loads.findIndex(x=>x>=50);
    return {label:profile.label,first:first<0?null:rows[first].t,peak:loads.reduce((m,x)=>Math.max(x,m),0)};
  });
  return {end,source:recall?.from!=null?'recalled onset':'first Queasy tap',
    q30:precedingQ(rows,end,30),q120:precedingQ(rows,end,120),profiles};
}
