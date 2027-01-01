// Optional, local-only journey metadata. A service number never determines a vehicle.
const fields = {
  bus: [['service','Bus service','e.g. 190'], ['brand','Brand'], ['model','Model'],
    ['generation','Generation'], ['fleet','Fleet number']],
  train: [['line','MRT line','e.g. East West Line'], ['model','Train model'], ['generation','Generation']]
};

export function transitDetails(mode, values) {
  const result = {};
  for (const [key] of fields[mode] || []) {
    const value = values?.[key];
    if (typeof value === 'string' && value.trim()) result[key] = value.trim().slice(0,60);
  }
  return Object.keys(result).length ? result : null;
}

export function transitLabel(journey) {
  const d = transitDetails(journey.mode,journey.transit) || {};
  const identity = [d.brand,d.model].filter(Boolean).join(' ');
  const route = journey.mode === 'bus' ? ['Bus',d.service].filter(Boolean).join(' ') : d.line || 'MRT';
  return [route,identity,d.generation && 'Gen ' + d.generation,d.fleet && 'Fleet ' + d.fleet].filter(Boolean).join(' · ');
}

export function transitFields(container, mode, initial = null) {
  container.replaceChildren();
  const inputs = {};
  for (const [key,caption,hint] of fields[mode] || []) {
    const label = document.createElement('label');
    label.textContent = caption;
    const input = document.createElement('input');
    input.className = 'text-input';
    input.maxLength = 60;
    input.placeholder = hint || 'Optional';
    input.value = initial?.[key] || '';
    input.autocomplete = 'off';
    label.append(input);
    container.append(label);
    inputs[key] = input;
  }
  return () => transitDetails(mode,Object.fromEntries(
    Object.entries(inputs).map(([key,input]) => [key,input.value])));
}
