// Presentation rules for the 1 Hz timeline. These thresholds never affect scoring.
const valid = p => Number.isFinite(p.t) && Number.isFinite(p.nausea_proxy);
const pctCalm = rows => Math.round(100 * rows.filter(p => p.nausea_proxy < 30).length / rows.length);
const meanQ = rows => rows.reduce((sum,p) => sum + p.nausea_proxy,0) / rows.length;
const contiguous = (a,b) => b.t > a.t && b.t - a.t <= 1.6;

export function qSegments(timeline) {
  const result = [];
  let segment;
  for (const row of timeline) {
    if (!valid(row)) { segment = null; continue; }
    if (!segment || !contiguous(segment.at(-1),row)) {
      segment = [];
      result.push(segment);
    }
    segment.push(row);
  }
  return result;
}

function runs(rows, threshold) {
  const result = [];
  let run, prev;
  for (const p of rows) {
    if (p.nausea_proxy < threshold) run = null;
    else {
      if (!run || !contiguous(prev,p)) {
        run = {start:p.t, end:p.t, peak:p.nausea_proxy, count:0};
        result.push(run);
      }
      run.end = p.t;
      run.peak = Math.max(run.peak,p.nausea_proxy);
      run.count++;
    }
    prev = p;
  }
  return result;
}

function covered(rows, start, end) {
  return rows.length >= Math.max(3, (end-start)*0.9) && rows[0].t <= start+1.6 &&
    rows.at(-1).t >= end-1.6 && rows.every((p,i) => !i || contiguous(rows[i-1],p));
}

function preceding(rows, end, blocked) {
  const start = Math.max(0,end-120);
  const prior = rows.filter(p => p.t >= start && p.t < end);
  if (end-start < 10 || blocked(start,end) || !covered(prior,start,end)) return {
    kind:'missing', title:'Before the passenger report', moments:[],
    text:'Too little uninterrupted motion data before the reported time to describe that stretch.'
  };
  const recent = prior.filter(p => p.t >= end-30);
  const earlier = prior.filter(p => p.t < end-30);
  const now = pctCalm(recent);
  const compare = earlier.length >= 30;
  return {
    kind:'report', title:'Before the passenger report', moments:[{start,end,lead:0}],
    text:compare ? now + '% of readings were calm in the last 30 seconds before the report, compared with ' +
      pctCalm(earlier) + '% in the preceding ' + Math.round(end-start-30) + ' seconds.'
      : pctCalm(prior) + '% of readings were calm in the preceding ' + Math.round(end-start) + ' seconds.',
    detail:'Mean Q ' + meanQ(prior).toFixed(1) + ' · ' + prior.length + ' readings'
  };
}

export function discoverRide(data, replay = null) {
  const {timeline, journey, handlingWindows = [], fingerprint} = data;
  const duration = journey.duration_s || timeline.at(-1)?.t || 0;
  const pauses = (journey.annotations || []).filter(a => String(a.text).startsWith('paused_'));
  const blocked = (a,b) => handlingWindows.some(w => w.start_s <= b && w.end_s >= a) ||
    pauses.some(p=>p.t>=a && p.t<=b);
  const rows = timeline.filter(p => valid(p) && !blocked(p.t-.5,p.t+.5));
  const limited = text => ({kind:'limited',title:'Limited motion evidence',text,moments:[]});
  if (fingerprint?.mount_stability?.likely_handheld) return limited('The phone may have moved independently. Check its mount before comparing rides.');
  if (journey.interrupted || journey.in_progress) return limited('This recording is incomplete. Review the available readings below.');
  if (Number.isFinite(replay?.end)) return preceding(rows,replay.end,blocked);
  if (!duration || rows.length < 5 || rows.length < duration*.8 ||
      rows.some((p,i) => i && p.t <= rows[i-1].t)) {
    return limited('Too few reliable readings for a whole-ride judgement. Check the recording audit.');
  }
  const rough = runs(rows,60);
  const calm = pctCalm(rows);
  const evidence = {used:rows.length, total:timeline.length, calm,
    continuous: rows.length === timeline.length && !pauses.length && !handlingWindows.length &&
      covered(rows,0,duration)};
  const longest = runs(rows,30).sort((a,b)=>b.count-a.count)[0];
  // A long run outranks isolated spikes on a generally busy trip.
  if (calm < 55 && longest?.count >= 30) {
    const outside = rows.filter(p => p.t < longest.start || p.t > longest.end);
    const seconds = Math.round(longest.end-longest.start+1);
    const isolated = outside.length >= 30 && pctCalm(outside) >= 65;
    const roughCount = rows.filter(p => p.t >= longest.start && p.t <= longest.end && p.nausea_proxy >= 60).length;
    return {
      ...evidence, kind:'sustained',
      title:isolated ? 'One busy stretch broke up a calmer ride' : 'A long stretch of noticeable motion',
      text:'For about ' + seconds + ' seconds in a row, readings stayed in Watch or Rough.' +
        (isolated ? ' Outside that stretch, ' + pctCalm(outside) + '% were calm.' :
          roughCount === 0 ? ' None reached Rough during that stretch.' : ''),
      detail:'Peak Q ' + longest.peak.toFixed(1) + ' · ' + roughCount + ' of ' + longest.count + ' readings in Rough',
      moments:[longest]
    };
  }
  if (rough.length) {
    const selected = rough.sort((a,b)=>b.peak-a.peak).slice(0,3).sort((a,b)=>a.start-b.start);
    const count = rough.length;
    const title = calm >= 75 ? 'Mostly calm with ' + (count === 1 ? 'one exception' : 'rough patches')
      : count === 1 ? 'One stretch reached Rough' : 'Repeated peaks in motion';
    return {...evidence, kind:'rough', title, moments:selected,
      text:(count === 1 ? (selected[0].count === 1 ? 'A single reading reached Rough.' :
        'Readings stayed in Rough for about ' + Math.round(selected[0].end-selected[0].start+1) + ' seconds.')
        : count + ' stretches reached Rough in the usable data.') +
        (count > 3 ? ' Explore the three highest peaks.' : ''),
      detail:'Peak Q ' + Math.max(...selected.map(r=>r.peak)).toFixed(1)};
  }
  const first = rows.filter(p => p.t < duration/3);
  const last = rows.filter(p => p.t >= 2*duration/3);
  if (duration >= 90 && covered(first,0,duration/3) && covered(last,2*duration/3,duration)) {
    const a = pctCalm(first), b = pctCalm(last);
    if (Math.abs(a-b) >= 25) return {...evidence, kind:'contrast',
      title:a > b ? 'A busier finish' : 'A calmer finish',
      text:'Calm readings went from ' + a + '% in the first third to ' + b + '% in the last third.',
      moments:[first,last].map(part=>({start:part[0].t,end:part.at(-1).t}))};
  }
  const peak = rows.reduce((best,p) => Number.isFinite(p.jerk_ema) && p.jerk_ema > (best?.jerk_ema ?? 0) ? p : best,null);
  if (calm < 55 && peak && peak.nausea_proxy >= 30) return {...evidence, kind:'change',
    text:'Sharpest recorded horizontal change', detail:peak.jerk_ema.toFixed(2) + ' m/s³ smoothed jerk',
    moments:[{start:peak.t,end:peak.t}]};
  return {...evidence,kind:'distribution', moments:[]};
}
