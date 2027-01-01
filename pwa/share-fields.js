// No Garage object, arbitrary labels, files or user-provided strings cross
// this boundary. A future identity opt-in needs its own confirmation screen.
const metrics = ['composure', 'corner', 'isolation'];
const points = n => Number.isInteger(n) && n >= 0 && n <= 100 ? n : null;

export function shareFields(card) {
  const rides = Number.isSafeInteger(card?.n_rigid) && card.n_rigid > 0 ? card.n_rigid : 0;
  const ready = rides > 0 && card?.available === true && Array.isArray(card.stats);
  const stats = metrics.map(id => {
    const matches = ready ? card.stats.filter(s => s?.id === id) : [];
    return { id, score: matches.length === 1 ? points(matches[0].score) : null };
  });
  const count = stats.filter(s => s.score !== null).length;
  const overall = count ? points(card.overall) : null;
  const pooled = count === 3 && rides > 1 && card?.confidence?.tier === 'pooled';
  return {
    name: 'My car', illustration: 'generic', filename: 'ride-comfort.png',
    rides, stats, overall,
    evidence: overall === null ? 'unavailable' : pooled ? 'pooled' : 'provisional'
  };
}
