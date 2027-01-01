// Only pass local journeys here. Imports must discard foreign car IDs.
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
