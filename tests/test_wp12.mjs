import test from 'node:test';
import assert from 'node:assert/strict';
import { shareFields } from '../pwa/share-fields.js';

const secret = 'CANARY';
const card = {
  available: true, overall: 65, n_rigid: 8, confidence: { tier: 'pooled', label: secret },
  vehicle_name: secret, registration: secret, filename: secret, avatar_data_url: secret,
  started_at_iso: secret, notes: secret, route: [{ lat: secret }], passenger: secret,
  stats: ['corner', 'idle', 'isolation', 'composure', secret].map((id, i) =>
    ({ id, score: [65, 99, 60, 68, 98][i], detail: secret, exif: { gps: secret } }))
};

test('T08 private projection rebuilds only approved fields in display order', () => {
  const result = shareFields(card);
  assert.deepEqual(result, {
    name: 'My car', illustration: 'generic', filename: 'ride-comfort.png',
    rides: 8, overall: 65, evidence: 'pooled',
    stats: [{ id: 'composure', score: 68 }, { id: 'corner', score: 65 }, { id: 'isolation', score: 60 }]
  });
  assert.ok(!JSON.stringify(result).includes(secret));
});

test('T08 malformed, partial and one-ride cards fail closed', () => {
  assert.equal(shareFields({ ...card, n_rigid: 1 }).evidence, 'provisional');
  for (const score of [secret, { secret }, -1, Infinity, 101, null]) {
    const result = shareFields({ ...card, stats: [{ id: 'corner', score }] });
    assert.equal(result.overall, null);
    assert.ok(!JSON.stringify(result).includes(secret));
  }
  assert.equal(shareFields({ ...card, stats: [...card.stats, card.stats[0]] }).stats[1].score, null);
  assert.equal(shareFields({ ...card, stats: card.stats.slice(2) }).evidence, 'provisional');
  assert.equal(shareFields(null).evidence, 'unavailable');
});
