// Only pass local journeys here. Imports must discard foreign car IDs.
export function eligibleCarRide(journey, cars, carId) {
  return !!carId && matchLocalCar(journey, cars)?.car_id === carId &&
    !journey.in_progress && !journey.interrupted && journey.source !== 'pwa_simulator' &&
    journey.mount_confirmed === true && ['console_rigid', 'dash_vent'].includes(journey.mount_placement);
}

export function pressureValues(journeys) {
  return [...new Set(journeys.map(j => j.tyre_pressure_kpa)
    .filter(kpa => Number.isFinite(kpa) && kpa > 0))].sort((a, b) => a - b);
}

export function matchLocalCar(journey, cars) {
  if (journey.mode !== 'car' || journey.is_sample || journey.is_test_car) return null;
  const key = name => typeof name === 'string' ? name.trim().toLowerCase() : '';
  const label = key(journey.vehicle_name);
  if (!journey.car_id && !label) return null;
  const matches = cars.filter(car => journey.car_id
    ? car.car_id === journey.car_id
    : key(car.vehicle_name) === label);
  return matches.length === 1 ? matches[0] : null;
}
