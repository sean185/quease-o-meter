import test from 'node:test';
import assert from 'node:assert/strict';
import { tripEvidence } from '../pwa/trip-evidence.js';
import { computeVehicleStatCard } from '../pwa/analysis.js';

const trip = { mode: 'car', mount_confirmed: true, mount_placement: 'console_rigid' };
const urban = { windows: 8, steady_gated: true, rms_1_2: .14, rms_wf: .05, rms_2_20: .28 };
const fp = {
  available: true, metric_version: 2, target_fs_hz: 40, mount_placement: 'console_rigid',
  psd: { urban }, body_compliance: { manoeuvres: 3, corner_n: 40, corner_roll_dps_per_ms2: 1.72 }
};

test('T05 three single-trip values match existing scoring by ID, no overall', () => {
  const rows = tripEvidence(trip, fp);
  assert.equal(rows.length, 3);
  for (const row of rows) {
    assert.equal(row.score, computeVehicleStatCard([fp]).stats.find(s => s.id === row.id).score);
    assert.equal(row.reason, null);
  }
  assert.deepEqual(rows[1].coverage, { candidates: 3, samples: 40, hz: 40 });
  assert.equal(rows[0].coverage.windows, 8);
});

test('T05 no bends, no GPS bands and narrow bands leave independent gaps', () => {
  const noBends = tripEvidence(trip, { ...fp, body_compliance: {} });
  assert.equal(noBends[1].score, null);
  assert.ok(noBends[0].score > 0);
  const noGps = tripEvidence(trip, { ...fp, psd: { all: urban }, body_compliance: {} });
  assert.ok(noGps.every(r => r.score === null && r.reason));
  const narrow = tripEvidence(trip, { ...fp, psd: { highway: { ...urban, steady_gated: false, rms_2_20: null } } });
  assert.equal(narrow[2].score, null);
  assert.equal(narrow[0].coverage.steady, false);
  assert.equal(narrow[0].coverage.band, 'highway');
});

test('T05 archives never substitute live values, no loose or incompatible evidence', () => {
  const archived = { ...trip, raw_imu_archived: true };
  assert.equal(tripEvidence({ ...archived, archived_garage: fp }, null)[1].score, 65);
  const native = { ...fp, target_fs_hz: 50 };
  assert.equal(tripEvidence({ ...archived, archived_fingerprint: native, archived_garage: fp }, null)[0].coverage.hz, 50);
  for (const [j, f] of [
    [archived, fp], [{ ...archived, archived_garage: { ...fp, target_fs_hz: 50 } }, fp],
    [{ ...trip, mode: 'bus' }, fp], [{ ...trip, in_progress: true }, fp],
    [{ ...trip, mount_confirmed: false }, fp], [{ ...trip, mount_placement: 'rear_seat_cushion' }, fp],
    [trip, { ...fp, mount_stability: { likely_handheld: true } }],
    [trip, { ...fp, metric_version: 1 }], [trip, null]
  ]) assert.ok(tripEvidence(j, f).every(r => r.score === null && r.reason));
});
