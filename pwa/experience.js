import { openDb, getPref, savePref } from './storage.js';

export function resolveExperience(pref, returning) {
  const saved = pref?.version === 1 ? pref : {};
  const flag = key => typeof saved[key] === 'boolean' ? saved[key] : returning;
  return {
    version: 1, showTips: saved.showTips !== false, rememberTab: saved.rememberTab === true,
    detail: ['casual','advanced'].includes(saved.detail) ? saved.detail : returning ? 'advanced' : 'casual',
    motionFocus: flag('motionFocus'), onboardingComplete: flag('onboardingComplete')
  };
}

export async function loadExperience() {
  // Inspect actual stores before Garage normalization or automatic sample creation.
  const db = await openDb();
  const tx = db.transaction(['garage','prefs','journeys']);
  const keys = await Promise.all(['garage','prefs','journeys'].map(name => new Promise((resolve,reject) => {
    const req = tx.objectStore(name).getAllKeys();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  })));
  const returning = keys.some(list => list.some(key => key !== 'experience'));
  const saved = await getPref('experience');
  const prefs = resolveExperience(saved, returning);
  if (saved?.version !== 1 && !(saved?.version > 1)) await savePref('experience', prefs);
  return prefs;
}

export function visibility(prefs, mode) {
  return { advanced: prefs.detail === 'advanced', motion: prefs.motionFocus === true, car: mode === 'car' };
}

export function comfortFeedback(value, reporter) {
  if (!Number.isInteger(value) || value < 1 || value > 5) return null;
  return { version: 1, value, reporter: ['observer','passenger'].includes(reporter) ? reporter : 'unknown' };
}
