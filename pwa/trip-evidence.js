import { computeVehicleStatCard, primaryRideTrait } from './analysis.js';

const ids = ['composure', 'corner', 'isolation'];

// Caller supplies only the fingerprint calculated for this journey. Archived
// journeys resolve their own saved inputs so a current selection cannot leak in.
function selectedFingerprint(journey, fingerprint) {
  const archived = journey.raw_imu_archived;
  const native = journey.archived_fingerprint;
  const useNative = native?.available && native.metric_version === 2 && native.target_fs_hz > 0;
  return { archived, useNative, fp: archived ? (useNative ? native : journey.archived_garage) : fingerprint };
}

export function tripEvidence(journey, fingerprint) {
  const {archived, useNative, fp} = selectedFingerprint(journey, fingerprint);
  const source = archived ? 'archive' : 'journey';
  const missing = reason => ids.map(id => ({
    id, score: null, reason, coverage: null, units: 'points / 100', source
  }));
  if (journey.mode !== 'car') return missing('Car measurements only');
  if (journey.in_progress || journey.interrupted) return missing('Recording incomplete');
  if (journey.source === 'pwa_simulator') return missing('Simulator · no vehicle measurements');
  if (journey.mount_confirmed !== true ||
      !['console_rigid', 'dash_vent'].includes(journey.mount_placement)) {
    return missing('Fixed mount unconfirmed');
  }
  if (!fp?.available) return missing(archived ? 'No archived measurements' : 'Insufficient motion samples');
  if (fp.metric_version !== 2 || (archived && !useNative && fp.target_fs_hz !== 40)) {
    return missing('Incompatible measurements');
  }
  if (fp.mount_placement !== journey.mount_placement || fp.mount_stability?.likely_handheld) {
    return missing('Mount changed or unstable');
  }
  const { stats } = computeVehicleStatCard([fp]);
  const band = fp.psd?.urban ? 'urban' : fp.psd?.highway ? 'highway' : null;
  const bucket = fp.psd?.[band];
  return ids.map(id => {
    const corner = id === 'corner';
    const coverage = corner
      ? { candidates: fp.body_compliance?.manoeuvres ?? null, samples: fp.body_compliance?.corner_n ?? null }
      : { band, windows: bucket?.windows ?? null, steady: bucket?.steady_gated ?? null };
    coverage.hz = fp.target_fs_hz ?? null;
    const value = stats.find(s => s.id === id)?.score;
    let reason = null;
    if (corner && !coverage.candidates) reason = 'No qualifying bends recorded';
    else if (!corner && !coverage.windows) reason = 'No eligible speed windows. Check GPS and moving time.';
    else if (!Number.isFinite(value)) reason = corner ? 'Insufficient tilt-rate data'
      : id === 'isolation' ? 'Full vibration band unavailable' : 'Insufficient vertical motion data';
    return { id, score: reason ? null : value, reason, coverage, units: 'points / 100', source };
  });
}

export function rideCharacter(journey, fingerprint, rows = tripEvidence(journey, fingerprint)) {
  const {fp} = selectedFingerprint(journey, fingerprint);
  const body = rows.find(row => row.id === 'composure');
  const urban = fp?.psd?.urban;
  if (body?.score == null || typeof urban?.steady_gated !== 'boolean' || !(urban.windows >= 2)) return null;
  const ratio = urban.ratio_1_2_to_2_4;
  const label = primaryRideTrait(ratio);
  if (!label) return null;
  return {
    label, ratio, windows:urban.windows, steady:urban.steady_gated,
    detail:ratio > 1
      ? 'Slow up-and-down movement was stronger than quicker vibration.'
      : 'Quicker vertical vibration was stronger than slow up-and-down movement.'
  };
}
