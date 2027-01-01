import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeGarageState } from '../pwa/storage.js';
import { matchLocalCar } from '../pwa/vehicle-match.js';

const name = 'Land Rover Range Rover Sport';
const ride = { mode: 'car', vehicle_name: name };
const { cars } = normalizeGarageState({ cars: [
  { car_id: 'first', vehicle_name: name }, { car_id: 'second', vehicle_name: name },
  { car_id: 'third', vehicle_name: 'BYD M6' }
] });

test('T02 preserve explicit M6 and legacy multiword labels without splitting', () => {
  assert.equal(normalizeGarageState({ vehicle_name: name }).vehicle_name, name);
  assert.equal(matchLocalCar({ ...ride, vehicle_name: ' byd m6 ' }, cars), cars[2]);
  assert.equal(matchLocalCar(ride, cars.slice(1)), cars[1]);
  assert.equal(matchLocalCar(ride, cars), null);
});

test('T02 local links survive renaming, stale links never fall back', () => {
  const renamed = { ...cars[0], vehicle_name: 'Family car' };
  assert.equal(matchLocalCar({ ...ride, car_id: 'first' }, [renamed, cars[1]]), renamed);
  assert.equal(matchLocalCar({ ...ride, car_id: 'deleted' }, cars.slice(1)), null);
});

test('T02 unnamed imports, samples and transit cannot match a real car', () => {
  for (const patch of [{ vehicle_name: null }, { vehicle_name: ' ' }, { is_sample: true }, { mode: 'train' }]) {
    assert.equal(matchLocalCar({ ...ride, ...patch }, cars.slice(1)), null);
  }
});

test('Test Car is a per-ride placeholder even if a saved car has the same name', () => {
  const saved = [{car_id:'real',vehicle_name:'Test Car'}];
  const trip = {mode:'car',vehicle_name:'Test Car',is_test_car:true};
  assert.equal(matchLocalCar(trip,saved),null);
  assert.equal(matchLocalCar({...trip,is_test_car:false,car_id:'real'},saved),saved[0]);
});
