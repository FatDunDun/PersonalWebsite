import assert from 'node:assert/strict';
import test from 'node:test';
import { climateReadout, createCoastClimate } from '../src/ui-packs/windborne-d/world-climate.ts';

test('the solar path clears both horizons, with opposite bearings', () => {
  const world = createCoastClimate(true);
  world.select('dawn');
  const dawn = { ...world.update(0) };
  const dawnYaw = world.viewDirection();
  world.select('dusk');
  const dusk = world.update(0);
  for (const sun of [dawn, dusk]) {
    assert.ok(Math.abs(Math.hypot(sun.sunX, sun.sunY, sun.sunZ) - 1) < 1e-10);
    assert.ok(sun.sunY > .04 && sun.sunY < .14);
  }
  assert.ok(dawn.sunX > .9 && dusk.sunX < -.9);
  assert.deepEqual([climateReadout(dawn).label, climateReadout(dusk).label], ['日出', '日落']);
  assert.ok(Math.abs(dawnYaw - world.viewDirection()) > 2.6);
});

test('the automatic clock returns to the current local time after a preview', () => {
  let local = new Date(2026, 0, 1, 23, 59, 42);
  const world = createCoastClimate(false, () => local);
  assert.equal(climateReadout(world.climate).time, '23:59');
  world.select('night');
  assert.equal(climateReadout(world.update(0, true)).time, '22:10');
  local = new Date(2026, 0, 2, 0, 5);
  assert.equal(climateReadout(world.update(1 / 60)).time, '22:10');
  world.select('auto');
  assert.equal(climateReadout(world.update(0)).time, '00:05');
  local = new Date(2026, 0, 2, 12, 30);
  assert.equal(climateReadout(world.update(0)).time, '12:30');
  assert.ok(world.climate.daylight > .9);
});

test('weather previews ease into precipitation, wind and dry frost', () => {
  const world = createCoastClimate(false, () => new Date(2026, 0, 1, 12, 34));
  world.select('rain');
  const first = { ...world.update(1 / 60) };
  assert.ok(first.rain > 0 && first.rain < .1);
  const advance = () => {
    for (let frame = 0; frame < 360; frame++) world.update(1 / 60);
    return { ...world.climate };
  };
  const rain = advance();
  assert.equal(climateReadout(rain).time, '12:34');
  assert.ok(rain.rain > .9 && rain.wetness > .9);
  world.select('snow');
  const snow = advance();
  assert.ok(snow.snow > .9 && snow.rain < .001);
  world.select('wind');
  assert.equal(climateReadout(advance()).label, '大风');
  world.select('frost');
  const frost = advance();
  assert.ok(frost.frost > .98 && frost.snow < .001 && frost.rain < .001);
  assert.equal(climateReadout(frost).label, '结霜');
});

test('the automatic forecast includes a cold front, dry frost and a thaw', () => {
  const at = hour => createCoastClimate(true, () => new Date(2026, 0, 1, Math.floor(hour), (hour % 1) * 60)).climate;
  assert.equal(climateReadout(at(24)).label, '有雨');
  assert.equal(climateReadout(at(32)).label, '大风');
  assert.equal(climateReadout(at(37.5)).label, '降雪');
  assert.equal(climateReadout(at(5.5)).label, '结霜');
  assert.ok(at(9).frost < .1);
  assert.equal(at(48).frost, at(0).frost);
});
