import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { BoxGeometry, CylinderGeometry, Group, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, Vector3 } from "three";
import { cameraArmLimit, createCameraFollow } from "../src/ui-packs/windborne-d/world-camera.mjs";
import { uiPresetCatalog } from "../src/ui-packs/catalog.mjs";
import {
  SEA_LEVEL, WALK_SPEED, RUN_SPEED, SWIM_SPEED, SWIM_DRAFT,
  PLAYER_RADIUS, PLAYER_HEIGHT, GRAVITY, JUMP_SPEED, MAX_FRAME_TIME, PIG_SWIM_IMMERSION,
  FLIGHT_HEIGHT, FLIGHT_SPEED, BOOST_FLIGHT_HEIGHT, BOOST_FLIGHT_SPEED,
  createMovementState, movementStep, restoreLanding,
} from "../src/ui-packs/windborne-d/world-model.mjs";
import { terrainHeight, SPAWN, LANDMARKS } from "../src/ui-packs/windborne-d/terrain.mjs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const flat = () => 2;
const input = (overrides = {}) => ({ forward: 0, right: 0, cameraYaw: 0, sprint: false, jump: false, ...overrides });
const close = (actual, expected, tolerance, description) => assert.ok(Math.abs(actual - expected) <= tolerance, `${description}: ${actual} vs ${expected}`);
const finiteState = (state) => {
  for (const key of ["x", "y", "z", "vx", "vy", "vz", "heading"]) assert.ok(Number.isFinite(state[key]), `${key} must be finite`);
};
function simulate(state, controls, seconds, height = flat, obstacles = [], fps = 60) {
  const frames = Math.round(seconds * fps);
  for (let index = 0; index < frames; index++) state = movementStep(state, typeof controls === "function" ? controls(index / fps, state) : controls, 1 / fps, height, obstacles);
  return state;
}

// These assertions exercise world-space behaviour, not a drawn image or a route
// helper. Every direction is legal, including positions beyond the former art.
const directions = [
  [0, 1, 0, -1], [1, 1, Math.SQRT1_2, -Math.SQRT1_2],
  [1, 0, 1, 0], [1, -1, Math.SQRT1_2, Math.SQRT1_2],
  [0, -1, 0, 1], [-1, -1, -Math.SQRT1_2, Math.SQRT1_2],
  [-1, 0, -1, 0], [-1, 1, -Math.SQRT1_2, -Math.SQRT1_2],
];
let directionDistance;
for (const [right, forward, expectedX, expectedZ] of directions) {
  const state = simulate(createMovementState(0, 0, flat), input({ right, forward }), 3);
  finiteState(state);
  const distance = Math.hypot(state.x, state.z);
  assert.ok(distance > WALK_SPEED * 2.8 && distance < WALK_SPEED * 3, "Walking must accelerate smoothly to its advertised speed");
  close(state.x / distance, expectedX, 1e-9, "World movement X direction");
  close(state.z / distance, expectedZ, 1e-9, "World movement Z direction");
  close(Math.hypot(state.vx, state.vz), WALK_SPEED, 1e-8, "Diagonal movement must not run faster");
  if (directionDistance !== undefined) close(distance, directionDistance, 1e-9, "All eight directions must travel equally far");
  directionDistance = distance;
}
for (const [yaw, forward, right, expectedX, expectedZ] of [
  [Math.PI / 2, 1, 0, -1, 0], [Math.PI / 2, 0, 1, 0, -1],
  [Math.PI, 1, 0, 0, 1], [-Math.PI / 2, 1, 0, 1, 0],
]) {
  const state = simulate(createMovementState(0, 0, flat), input({ forward, right, cameraYaw: yaw }), 2);
  const distance = Math.hypot(state.x, state.z);
  close(state.x / distance, expectedX, 1e-8, "Camera-relative movement X");
  close(state.z / distance, expectedZ, 1e-8, "Camera-relative movement Z");
}
let free = createMovementState(1500, -2000, flat);
free = simulate(free, input({ right: 1, sprint: true }), 3);
assert.ok(free.x > 1520 && free.z === -2000, "The player must freely leave the former image boundaries without any route restriction");
close(Math.hypot(free.vx, free.vz), RUN_SPEED, 1e-7, "Sprint must use its own world-space speed");
const half = simulate(createMovementState(0, 0, flat), input({ right: 0.5 }), 3);
close(half.x, directionDistance / 2, 1e-8, "Touch analogue input must retain its magnitude");

const walking = simulate(createMovementState(0, 0, flat), input({ forward: 1 }), 1);
const firstStop = movementStep(walking, input(), 1 / 60, flat);
assert.ok(Math.abs(firstStop.vz) < Math.abs(walking.vz) && Math.abs(firstStop.vz) > 1, "Releasing movement must decelerate without an abrupt stop");
const stopped = simulate(firstStop, input(), 1.5);
assert.ok(Math.hypot(stopped.vx, stopped.vz) < 0.0001, "Releasing movement must settle to rest");
const reversed = simulate(walking, input({ forward: -1 }), 1);
assert.ok(reversed.z > walking.z && reversed.vz > 0, "Changing direction must turn and reverse velocity freely");

// The character's feet follow a height field on both uphill and downhill paths.
const slope = (x, z) => 7 + x * 0.18 + z * 0.11;
for (const controls of [input({ right: 1 }), input({ forward: 1 }), input({ right: -1, forward: -1 })]) {
  let state = createMovementState(0, 0, slope);
  for (let frame = 0; frame < 240; frame++) {
    state = movementStep(state, controls, 1 / 60, slope);
    close(state.y, slope(state.x, state.z), 1e-8, "Feet must follow sloping ground");
    assert.ok(state.grounded && !state.swimming, "Gentle terrain must remain walkable");
  }
}
let jump = createMovementState(0, 0, flat);
let apex = jump.y;
let landed = false;
let laterAirborne = false;
for (let frame = 0; frame < 180; frame++) {
  jump = movementStep(jump, input({ jump: true }), 1 / 120, flat);
  apex = Math.max(apex, jump.y);
  if (frame > 50 && jump.grounded) landed = true;
  if (landed && !jump.grounded) laterAirborne = true;
  assert.ok(jump.y >= flat(), "Jumping may not penetrate the terrain");
}
close(apex - flat(), JUMP_SPEED ** 2 / (2 * GRAVITY), 0.005, "Jump apex must follow gravity");
assert.ok(landed && !laterAirborne, "A held jump button must land once without automatic repeated hops");
jump = movementStep(jump, input({ jump: false }), 1 / 60, flat);
jump = movementStep(jump, input({ jump: true }), 1 / 60, flat);
assert.ok(jump.y > flat() && jump.vy > 0 && !jump.grounded, "Releasing and pressing jump must start a new jump");

for (const fps of [30, 60, 120]) {
  const takeoff = simulate(createMovementState(0, 0, flat), time => input({ jump: time === 0, fly: true }), 4, flat, [], fps);
  assert.ok(takeoff.flying && !takeoff.grounded, "Holding the flight control must take off and hover");
  close(takeoff.y - flat(), FLIGHT_HEIGHT, .015, "Powered flight must reach its normal ceiling above takeoff");
  let flyer = takeoff;
  for (let frame = 0; frame < 30 * fps; frame++) {
    flyer = movementStep(flyer, input({ right: 1, fly: true }), 1 / fps, flat);
    assert.ok(flyer.flying && !flyer.grounded, "Holding the flight control must keep the player airborne");
    close(flyer.y, takeoff.y, 1e-8, "Held flight must maintain altitude without a time limit");
  }
  close(flyer.vx, FLIGHT_SPEED, 1e-7, "Sustained flight must reach normal cruising speed");
  assert.ok(flyer.x > FLIGHT_SPEED * 29, "Sustained flight must remain steerable");
  const descent = movementStep(flyer, input(), 1 / fps, flat);
  assert.ok(!descent.flying && descent.y < flyer.y, "Releasing the flight control must start descent");
  const touchdown = simulate(descent, input(), 2, flat, [], fps);
  assert.ok(touchdown.grounded && touchdown.y === flat(), "Releasing from sustained flight must allow landing");
}

const forwardFlight = input({ forward: 1, fly: true });
const forwardBoost = { ...forwardFlight, boost: true };
const boostOnly = simulate(createMovementState(0, 0, flat), input({ forward: 1, boost: true, jump: true }), 1.5);
assert.ok(boostOnly.grounded && !boostOnly.flying, "A boost request without held flight must leave the ordinary jump intact");
close(-boostOnly.vz, WALK_SPEED, .01, "Boost must not accelerate ground movement");
for (const fps of [30, 60, 120]) {
  const start = createMovementState(0, 0, flat);
  const ordinary = simulate(start, time => ({ ...forwardFlight, jump: time === 0 }), 1.5, flat, [], fps);
  const accelerating = simulate(start, time => ({ ...forwardBoost, jump: time === 0 }), 1.5, flat, [], fps);
  assert.ok(accelerating.y > ordinary.y + 5, "Boost must climb faster than ordinary flight from the same starting point");
  assert.ok(-accelerating.vz > -ordinary.vz * 2, "Boost must increase powered horizontal speed");

  const cruising = simulate(accelerating, forwardBoost, 1.5, flat, [], fps);
  assert.ok(cruising.flying && cruising.y > flat() + FLIGHT_HEIGHT && cruising.y < flat() + BOOST_FLIGHT_HEIGHT, "Boost must climb past the normal ceiling before reaching its own");
  const eased = movementStep(cruising, forwardFlight, 1 / fps, flat);
  assert.ok(eased.vz > cruising.vz && eased.vz < -FLIGHT_SPEED, "Releasing boost must ease back toward normal cruising speed");
  const normalAtHeight = simulate(eased, forwardFlight, 6, flat, [], fps);
  assert.ok(normalAtHeight.flying, "Holding ordinary flight after boost must keep the character airborne");
  close(normalAtHeight.y, cruising.y, .015, "Dropping to normal speed must preserve the height already gained");
  close(-normalAtHeight.vz, FLIGHT_SPEED, .01, "After boost ends, horizontal speed must return to normal cruise");

  const sustained = simulate(cruising, forwardBoost, 15, flat, [], fps);
  assert.ok(sustained.flying, "Boost must remain active while held");
  close(sustained.y - flat(), BOOST_FLIGHT_HEIGHT, .015, "Boost must reach its higher ceiling above takeoff");
  close(-sustained.vz, BOOST_FLIGHT_SPEED, .01, "Sustained boost must reach its advertised speed");
  const descent = movementStep(sustained, input(), 1 / fps, flat);
  assert.ok(!descent.flying && descent.y < sustained.y, "Releasing flight and boost must start descent");
  assert.ok(simulate(descent, input(), 4, flat, [], fps).grounded, "Releasing powered flight from the boosted ceiling must allow landing");
}

const openSea = () => -3;
const surfaced = simulate(createMovementState(0, 0, openSea), time => input({ jump: time === 0, fly: true }), 12, openSea);
assert.ok(surfaced.flying && !surfaced.swimming, "A held takeoff can lift the traveler off the water");
close(surfaced.y - (SEA_LEVEL - PIG_SWIM_IMMERSION), FLIGHT_HEIGHT, .015, "A water takeoff must reach the same relative flight height");
const released = movementStep(surfaced, input(), 1 / 60, openSea);
assert.equal(released.flying, false, "Releasing the control must stop powered lift");
assert.ok(simulate(released, input(), 2, openSea).swimming, "Returning to water must restore swimming");

let slopeJump = createMovementState(0, 0, slope);
let slopeAir = false;
for (let frame = 0; frame < 180; frame++) {
  slopeJump = movementStep(slopeJump, input({ right: 1, jump: frame < 5 }), 1 / 120, slope);
  slopeAir ||= slopeJump.y - slope(slopeJump.x, slopeJump.z) > 0.7;
  assert.ok(slopeJump.y >= slope(slopeJump.x, slopeJump.z) - 1e-8, "Jumping uphill must never sink through the hill");
}
assert.ok(slopeAir && slopeJump.grounded, "Jumping while moving on a slope must leave and land on the actual terrain");
const cliff = (x) => x < 0 ? 10 : 2;
let falling = simulate(createMovementState(-0.3, 0, cliff), input({ right: 1 }), 0.2, cliff);
assert.ok(falling.x > 0 && falling.y > 9 && !falling.grounded && falling.vy < 0, "Walking off a cliff must fall under gravity instead of snapping down");
falling = simulate(falling, input(), 2, cliff);
close(falling.y, 2, 1e-8, "The player must land on lower terrain");
assert.ok(falling.grounded && falling.vy === 0, "Landing must cancel downward velocity");

// Building collision must reject penetration, while a diagonal approach slides
// around the wall instead of cancelling all movement or tunnelling through it.
const building = { x: 0, z: 0, radius: 1.5 };
const blocked = simulate(createMovementState(-4, 0, flat), input({ right: 1, sprint: true }), 2, flat, [building]);
close(blocked.x, -(building.radius + PLAYER_RADIUS), 0.0001, "A building must stop a frontal approach");
close(blocked.z, 0, 1e-8, "Frontal contact must not invent sideways movement");
let sliding = createMovementState(-4, 0.6, flat);
let touched = false;
for (let frame = 0; frame < 360; frame++) {
  sliding = movementStep(sliding, input({ right: 1, forward: -0.1 }), 1 / 120, flat, [building]);
  const separation = Math.hypot(sliding.x, sliding.z);
  assert.ok(separation >= building.radius + PLAYER_RADIUS - 1e-7, "Collision must keep feet outside the expanded building cylinder");
  touched ||= separation < building.radius + PLAYER_RADIUS + 0.03;
}
assert.ok(touched && sliding.x > building.x + building.radius && sliding.z > 0.6, "A glancing approach must continue tangentially around the building");
finiteState(movementStep(createMovementState(0, 0, flat), input(), 1 / 60, flat, [building]));

// Solid shapes follow the visible building's footprint and height. This long
// wall's far corner was outside the old inscribed circular proxy entirely.
const house = { shape: "box", x: 0, z: 0, halfX: 3, halfZ: 2, rotation: 0, minY: 2, maxY: 7, radius: 1.5 };
const toLocal = (state, box) => {
  const dx = state.x - box.x, dz = state.z - box.z;
  return { x: Math.cos(box.rotation) * dx - Math.sin(box.rotation) * dz, z: Math.sin(box.rotation) * dx + Math.cos(box.rotation) * dz };
};
const fromLocal = (x, z, box) => ({ x: box.x + Math.cos(box.rotation) * x + Math.sin(box.rotation) * z, z: box.z - Math.sin(box.rotation) * x + Math.cos(box.rotation) * z });
const boxSeparation = (state, box) => {
  const point = toLocal(state, box);
  return Math.hypot(Math.max(0, Math.abs(point.x) - box.halfX), Math.max(0, Math.abs(point.z) - box.halfZ));
};
const noSolidOverlap = (state, box, description) => {
  if (state.y < box.maxY - 1e-6 && state.y + PLAYER_HEIGHT > box.minY + 1e-6) assert.ok(boxSeparation(state, box) >= PLAYER_RADIUS - 1e-6, description);
};
for (const fps of [30, 60, 120]) {
  let corner = createMovementState(-6, 1.85, flat);
  for (let frame = 0; frame < fps * 2; frame++) {
    corner = movementStep(corner, input({ right: 1, sprint: true }), 1 / fps, flat, [house]);
    noSolidOverlap(corner, house, `${fps} FPS running must not enter the actual house corner`);
  }
  close(corner.x, -house.halfX - PLAYER_RADIUS, 1e-6, "A house's far corner must stop a run outside its visible wall");
  close(corner.z, 1.85, 1e-8, "A wall must preserve the unblocked horizontal axis");
}
const rotatedHouse = { ...house, halfX: 4, halfZ: 0.35, rotation: Math.PI / 4 };
const rotatedStart = fromLocal(3.4, -3, rotatedHouse);
let rotatedContact = createMovementState(rotatedStart.x, rotatedStart.z, flat);
rotatedContact = simulate(rotatedContact, input({ right: Math.SQRT1_2, forward: -Math.SQRT1_2, sprint: true }), 2, flat, [rotatedHouse]);
const rotatedLocal = toLocal(rotatedContact, rotatedHouse);
close(rotatedLocal.x, 3.4, 1e-7, "An oriented wall must preserve travel along its local face");
close(rotatedLocal.z, -rotatedHouse.halfZ - PLAYER_RADIUS, 1e-6, "Three.js Y rotation must match oriented wall collision");
let boxedIn = movementStep(createMovementState(0, 0, flat), input(), 1 / 60, flat, [house]);
finiteState(boxedIn);
noSolidOverlap(boxedIn, house, "An old position inside a house must escape its nearest real wall");
const roundedStart = fromLocal(house.halfX + 0.25, house.halfZ + 0.25, house);
const rounded = movementStep(createMovementState(roundedStart.x, roundedStart.z, flat), input(), 1 / 60, flat, [house]);
close(boxSeparation(rounded, house), PLAYER_RADIUS, 1e-6, "A box corner must use circle-to-corner distance rather than an oversized square");
let alongWall = createMovementState(-6, -1, flat);
let boxTouched = false;
for (let frame = 0; frame < 360; frame++) {
  alongWall = movementStep(alongWall, input({ right: 1, forward: -0.45 }), 1 / 120, flat, [house]);
  noSolidOverlap(alongWall, house, "Glancing contact must stay outside every part of an oriented building");
  boxTouched ||= Math.abs(boxSeparation(alongWall, house) - PLAYER_RADIUS) < 0.02;
}
assert.ok(boxTouched && alongWall.x > 3 && alongWall.z > 3, "The player must slide along a wall, clear its corner and continue freely");

// Thin furniture and rails have their actual vertical span. A bench cannot be
// walked through, can be jumped onto, and supports the player's feet afterward.
const bench = { shape: "box", x: 0, z: 0, halfX: 1.4, halfZ: 0.38, rotation: 0, minY: 2.46, maxY: 2.57 };
const benchWalk = simulate(createMovementState(-3, 0, flat), input({ right: 1 }), 1, flat, [bench]);
close(benchWalk.x, -bench.halfX - PLAYER_RADIUS, 1e-6, "A bench edge must block a walking player's legs");
let benchJump = createMovementState(-2.1, 0, flat);
let stoodOnBench = false;
for (let frame = 0; frame < 120; frame++) {
  benchJump = movementStep(benchJump, input({ right: benchJump.x < -0.1 ? 1 : 0, jump: frame < 3 }), 1 / 120, flat, [bench]);
  noSolidOverlap(benchJump, bench, "Jumping onto furniture must never move through the seat thickness");
  stoodOnBench ||= benchJump.grounded && Math.abs(benchJump.y - bench.maxY) < 1e-6;
}
assert.ok(stoodOnBench, "The bench's finite top must support a landing instead of acting as an infinite wall");
const journey = createMovementState(0, 0, flat);
close(restoreLanding(journey, bench.maxY, flat, [bench]).y, bench.maxY, 1e-8, "Reloading on a seat must restore its surface");
assert.equal(restoreLanding(journey, bench.maxY, flat, []).y, flat(), "Removing a seat must invalidate the old landing");
assert.equal(restoreLanding(journey, undefined, flat, [bench]), journey, "Older journeys without height must keep their original start");
const fence = { shape: "box", x: 0, z: 0, halfX: 0.035, halfZ: 4, rotation: 0, minY: 2.35, maxY: 3.15 };
for (const fps of [30, 60, 120]) {
  let fenceRun = createMovementState(-4, 0, flat);
  for (let frame = 0; frame < fps; frame++) {
    fenceRun = movementStep(fenceRun, input({ right: 1, sprint: true }), 1 / fps, flat, [fence]);
    noSolidOverlap(fenceRun, fence, `${fps} FPS sprint must not tunnel through a thin fence`);
  }
  close(fenceRun.x, -fence.halfX - PLAYER_RADIUS, 1e-6, "Even a thin fence must reject sprinting into its rail");
}
const flightFence = { ...fence, maxY: flat() + BOOST_FLIGHT_HEIGHT + PLAYER_HEIGHT + 1 };
for (const fps of [30, 60, 120]) {
  let flyer = simulate(createMovementState(-15, 0, flat), time => input({ jump: time === 0, fly: true, boost: true }), 6, flat, [], fps);
  let reachedBoostSpeed = false;
  for (let frame = 0; frame < fps * 2; frame++) {
    flyer = movementStep(flyer, input({ right: 1, fly: true, boost: true }), 1 / fps, flat, [flightFence]);
    reachedBoostSpeed ||= flyer.vx > BOOST_FLIGHT_SPEED * .8;
    noSolidOverlap(flyer, flightFence, `${fps} FPS boost must stop before a thin wall`);
  }
  assert.ok(reachedBoostSpeed, "The wall test must reach nearly full boost speed on approach");
  close(flyer.x, -flightFence.halfX - PLAYER_RADIUS, 1e-6, "Boost must not tunnel through a thin wall");
}
const lowWall = { ...fence, minY: 2, maxY: 2.5 };
let clearedWall = createMovementState(-1.25, 0, flat);
for (let frame = 0; frame < 180; frame++) {
  clearedWall = movementStep(clearedWall, input({ right: 1, jump: frame < 3 }), 1 / 120, flat, [lowWall]);
  noSolidOverlap(clearedWall, lowWall, "A low wall may be crossed only while the feet are above its top");
}
assert.ok(clearedWall.x > 3 && clearedWall.grounded, "A valid jump must clear a finite low wall and return to the ground");

const stepBox = { shape: "box", x: 0, z: 0, halfX: 1, halfZ: 1, rotation: 0, minY: 2, maxY: 2.24 };
let stepping = createMovementState(-3, 0, flat);
let onStep = false;
for (let frame = 0; frame < 150; frame++) {
  stepping = movementStep(stepping, input({ right: 1 }), 1 / 120, flat, [stepBox]);
  noSolidOverlap(stepping, stepBox, "A low step must support the feet rather than intersect them");
  onStep ||= stepping.grounded && Math.abs(stepping.y - stepBox.maxY) < 1e-6;
}
assert.ok(onStep && stepping.x > 2, "A 24cm stair must be walkable without a jump");
const lowEave = { ...stepBox, minY: 4, maxY: 4.2 };
const blockedStep = simulate(createMovementState(-3, 0, flat), input({ right: 1 }), 2, flat, [stepBox, lowEave]);
close(blockedStep.x, -stepBox.halfX - PLAYER_RADIUS, 1e-6, "A stair may not lift a standing player through an overhead eave");
close(blockedStep.y, flat(), 1e-6, "An obstructed stair must keep the feet on the lower floor");
const roof = { shape: "box", x: 0, z: 0, halfX: 4, halfZ: 4, rotation: 0, minY: 4.05, maxY: 4.3 };
let underRoof = createMovementState(0, 0, flat);
let headHit = false;
for (let frame = 0; frame < 150; frame++) {
  underRoof = movementStep(underRoof, input({ jump: frame < 3 }), 1 / 120, flat, [roof]);
  assert.ok(underRoof.y + PLAYER_HEIGHT <= roof.minY + 1e-6, "A jump must stop at the physical underside of a roof");
  headHit ||= Math.abs(underRoof.y + PLAYER_HEIGHT - roof.minY) < 1e-6;
}
assert.ok(headHit && underRoof.grounded, "Hitting a roof must cancel upward speed and let the character land");
const highCylinder = { shape: "cylinder", x: 0, z: 0, radius: 1, minY: 4.1, maxY: 5 };
const walkedBelow = simulate(createMovementState(-4, 0, flat), input({ right: 1 }), 2, flat, [highCylinder]);
assert.ok(walkedBelow.x > 4, "Finite cylinder bounds must allow walking beneath a sufficiently high object");
const roundPlatform = { ...highCylinder, radius: 2, minY: 2.4, maxY: 2.6 };
let dropToPlatform = { ...createMovementState(0, 0, flat), y: 5, grounded: false };
dropToPlatform = simulate(dropToPlatform, input(), 1.5, flat, [roundPlatform]);
close(dropToPlatform.y, roundPlatform.maxY, 1e-6, "A finite cylinder's actual top must support a falling player");
assert.ok(dropToPlatform.grounded && !dropToPlatform.swimming, "Landing on a round solid must establish normal ground movement");
const passage = [-1, 1].map((side) => ({ ...house, x: side * 0.9, halfX: 0.4, halfZ: 4 }));
const passed = simulate(createMovementState(0.08, 6, flat), input({ forward: 1, sprint: true }), 2, flat, passage);
assert.ok(passed.z < -5, "A one metre passage must remain traversable by a 0.8m wide player");
close(passed.x, 0.08, 1e-6, "Parallel wall contacts may not invent sideways drift in a narrow passage");
const narrowPassage = [-1, 1].map((side) => ({ ...house, x: side * 0.75, halfX: 0.4, halfZ: 4 }));
const tooWideToEnter = simulate(createMovementState(0, 6, flat), input({ forward: 1, sprint: true }), 2, flat, narrowPassage);
assert.ok(tooWideToEnter.z > 4, "The player may not be pushed through the overlapping sides of an undersized doorway");
for (const wall of narrowPassage) noSolidOverlap(tooWideToEnter, wall, "An undersized doorway must stop the body outside both wall corners");

// Water is traversable. The terrain remains a sea floor; feet float below the
// water line and swimming is distinct from standing on an invisible ocean.
const seaFloor = () => -12;
const swimmer = simulate(createMovementState(0, 0, seaFloor), input({ right: 1 }), 3, seaFloor);
close(swimmer.y, SEA_LEVEL - SWIM_DRAFT, 1e-8, "Swimming feet must use the water draft");
close(Math.hypot(swimmer.vx, swimmer.vz), SWIM_SPEED, 1e-6, "Swimming must use its own speed");
assert.ok(swimmer.swimming && !swimmer.grounded && swimmer.x > 8, "Deep water must permit free movement instead of imposing a map boundary");
const beach = (x) => Math.max(-4, 1 - x * 0.45);
let entering = simulate(createMovementState(0, 0, beach), input({ right: 1 }), 5, beach);
assert.ok(entering.swimming && entering.x > 10, "The player must naturally transition from land to swimming");
entering = simulate(entering, input({ right: -1 }), 6, beach);
assert.ok(entering.grounded && !entering.swimming, "The player must return from the water onto land");
close(entering.y, beach(entering.x), 1e-8, "Exiting water must put feet on the actual beach");

// Independent frame schedules must agree; a suspended tab must not make a huge
// teleport or tunnel through walls. State and input are safe to reuse frozen.
const schedule = (fps) => simulate(createMovementState(0, 0, flat), (time) => input({ forward: time < 3 ? 1 : 0, right: time >= 3 ? 1 : 0, sprint: time >= 4, jump: time < 0.3 }), 6, flat, [], fps);
const baseline = schedule(120);
for (const fps of [30, 60]) {
  const other = schedule(fps);
  for (const key of ["x", "y", "z", "vx", "vy", "vz"]) close(other[key], baseline[key], 0.04, `${fps} FPS must preserve ${key}`);
}
const original = Object.freeze(createMovementState(10, 5, flat));
const frozenInput = Object.freeze(input({ right: 1, jump: true }));
const once = movementStep(original, frozenInput, 1 / 60, flat);
assert.notEqual(once, original, "Movement must return a new state");
assert.equal(original.x, 10, "Movement must not mutate the caller's state");
assert.deepEqual(movementStep(original, frozenInput, 1 / 60, flat), once, "Identical inputs must produce deterministic states");
assert.deepEqual(movementStep(original, input({ right: 1 }), 20, flat), movementStep(original, input({ right: 1 }), MAX_FRAME_TIME, flat), "A long tab pause must cap elapsed simulation time");
assert.deepEqual(movementStep(original, frozenInput, -1, flat), original, "Negative elapsed time must not move or consume a jump edge");

// Use real terrain samples as integration checks, while keeping all physics
// assertions above independent of the terrain's procedural implementation.
for (const point of [SPAWN, ...LANDMARKS, { x: 100000, z: -100000 }]) {
  assert.ok(Number.isFinite(terrainHeight(point.x, point.z)), "Terrain height must be queryable far beyond the first visible chunks");
  finiteState(createMovementState(point.x, point.z, terrainHeight));
}
let realWalk = createMovementState(SPAWN.x, SPAWN.z, terrainHeight);
realWalk = simulate(realWalk, input({ right: 1, forward: -0.4, sprint: true }), 12, terrainHeight);
finiteState(realWalk);
assert.ok(Math.hypot(realWalk.x - SPAWN.x, realWalk.z - SPAWN.z) > 40, "The station shore must allow a long journey into the open sea");
assert.ok(realWalk.swimming, "Leaving the quay must enter swimmable water without a map boundary");
assert.ok(realWalk.y >= terrainHeight(realWalk.x, realWalk.z) - 1e-7, "The actual terrain must support the player's feet");

const angleDelta = (from, to) => Math.atan2(Math.sin(to - from), Math.cos(to - from));
const cameraDt = 1 / 60;
const cameraTime = frame => frame * cameraDt * 1000;
const maxAngularAcceleration = 4.5;
const chaseDuration = 4;
for (const fps of [30, 60, 120]) {
  for (const [forward, right, expectedTurn] of [[0, 1, -Math.PI / 2], [1, 1, -Math.PI / 4]]) {
    const follow = createCameraFollow();
    const initial = createMovementState(0, 0, flat);
    const sprint = Boolean(forward && right);
    const dt = 1 / fps;
    let player = initial, yaw = 0;
    for (let frame = 0; frame < chaseDuration * fps; frame++) {
      const cameraYaw = follow.movementYaw(yaw, forward, right);
      player = movementStep(player, input({ forward, right, cameraYaw, sprint }), dt, flat);
      yaw = follow.updateYaw(yaw, player.heading, dt, frame * dt * 1000);
    }
    const straight = simulate(initial, input({ forward, right, sprint }), chaseDuration, flat, [], fps);
    close(player.x, straight.x, 1e-8, "Holding the direction while the lens turns must preserve the world X path");
    close(player.z, straight.z, 1e-8, "Holding the direction while the lens turns must preserve the world Z path");
    close(angleDelta(expectedTurn, yaw), 0, .006, "The lens must come around behind horizontal or diagonal movement");
    assert.equal(follow.movementYaw(yaw, 1, 0), yaw, "Changing direction must steer from the current view");
  }
}

const clickFollow = createCameraFollow();
assert.equal(clickFollow.movementYaw(0, 1, 0), 0);
assert.equal(clickFollow.movementYaw(.8, 0, 0), .8, "Click-to-move must start with the current camera transform after held movement");
assert.equal(clickFollow.movementYaw(1.2, 0, 0), 1.2, "Click-to-move must keep using the current camera as it turns");
assert.equal(clickFollow.movementYaw(1.2, 1, 0), 1.2, "Pressing the same direction after a pause must rebase it");

const flightFollow = createCameraFollow();
const flightTurnFrame = 240;
let flightTurn = createMovementState(0, 0, flat), flightYaw = 0;
for (let frame = 0; frame < flightTurnFrame; frame++) {
  const cameraYaw = flightFollow.movementYaw(flightYaw, 1, 0);
  flightTurn = movementStep(flightTurn, input({ forward: 1, cameraYaw, jump: frame === 0, fly: true }), cameraDt, flat);
  flightYaw = flightFollow.updateYaw(flightYaw, flightTurn.heading, cameraDt, cameraTime(frame), flightTurn.flying);
}
const flightTurnStart = flightTurn;
for (let frame = flightTurnFrame; frame < flightTurnFrame + 270; frame++) {
  const cameraYaw = flightFollow.movementYaw(flightYaw, 0, 1);
  flightTurn = movementStep(flightTurn, input({ right: 1, cameraYaw, fly: true }), cameraDt, flat);
  const nextYaw = flightFollow.updateYaw(flightYaw, flightTurn.heading, cameraDt, cameraTime(frame), flightTurn.flying);
  assert.ok(Math.abs(angleDelta(flightYaw, nextYaw)) <= cameraDt + 1e-8, "Flight steering must limit the lens to 1 radian per second");
  flightYaw = nextYaw;
}
assert.ok(flightTurn.flying && flightTurn.x - flightTurnStart.x > 9, "Turning the camera while airborne must leave flight steering enabled");
close(flightTurn.y, flightTurnStart.y, 1e-8, "Turning in sustained flight must preserve cruising altitude");
close(flightTurn.vz, 0, .01, "Holding the new flight direction must settle without orbiting");
close(angleDelta(-Math.PI / 2, flightYaw), 0, .006, "The lens must follow a flight turn");

const manualFollow = createCameraFollow();
assert.equal(manualFollow.movementYaw(0, 0, 1), 0);
manualFollow.takeControl(500);
assert.equal(manualFollow.movementYaw(.8, 0, 1), 0, "Looking around must preserve the already-held movement direction");
assert.equal(manualFollow.movementYaw(.8, 1, 0), .8, "New movement during manual orbit must steer from the current view");
manualFollow.takeControl(1200);
assert.equal(manualFollow.updateYaw(.8, Math.PI, cameraDt, 2399), .8, "Automatic following must yield throughout the manual grace period");
assert.ok(manualFollow.updateYaw(.8, Math.PI, cameraDt, 2400) < .8, "Automatic following must resume after the grace period");
manualFollow.takeControl(3000);
manualFollow.reset();
assert.equal(manualFollow.movementYaw(-1, 0, 1), -1, "Reset must discard the previous movement basis");
assert.ok(manualFollow.updateYaw(-1, Math.PI, cameraDt, 3000) > -1, "Reset must discard the previous manual grace period");

const turningFollow = createCameraFollow();
const wrappedYaw = turningFollow.updateYaw(Math.PI - .04, .04, cameraDt, 0);
assert.ok(angleDelta(Math.PI - .04, wrappedYaw) > 0, "A turn across the angle seam must take the short forward arc");
for (const [flying, maxAngularSpeed] of [[false, 1.35], [true, 1]]) {
  const chase = createCameraFollow();
  let reverseYaw = 0;
  let angularSpeed = 0;
  let peakSpeed = 0;
  for (let frame = 0; frame < 360; frame++) {
    const nextYaw = chase.updateYaw(reverseYaw, 0, cameraDt, cameraTime(frame), flying);
    const nextSpeed = Math.abs(angleDelta(reverseYaw, nextYaw)) / cameraDt;
    assert.ok(nextSpeed <= maxAngularSpeed + 1e-8, "A 180-degree turn must obey the angular speed limit");
    assert.ok(nextSpeed - angularSpeed <= maxAngularAcceleration * cameraDt + 1e-8, "A 180-degree turn must ease in, even from a standstill");
    peakSpeed = Math.max(peakSpeed, nextSpeed);
    angularSpeed = nextSpeed;
    reverseYaw = nextYaw;
  }
  assert.ok(peakSpeed >= maxAngularSpeed * .8, "The camera must still respond to a full reversal");
  close(angleDelta(Math.PI, reverseYaw), 0, .005, "The lens must settle after a full reversal");
}

const pausedFollow = createCameraFollow();
let yawBeforePause = 0;
for (let frame = 0; frame < 24; frame++) {
  yawBeforePause = pausedFollow.updateYaw(yawBeforePause, 0, cameraDt, cameraTime(frame));
}
pausedFollow.pause();
const yawAfterPause = pausedFollow.updateYaw(yawBeforePause, 0, cameraDt, cameraTime(120));
const turnAfterPause = Math.abs(angleDelta(yawBeforePause, yawAfterPause));
assert.ok(turnAfterPause > 0 && turnAfterPause <= maxAngularAcceleration * cameraDt ** 2 + 1e-8, "After a pause, auto-follow must restart from rest");

// Camera fixtures use the same layer and compact geometry as the live solids.
const solidRoot = new Group();
const solidMaterial = new MeshBasicMaterial();
const wall = new Mesh(new BoxGeometry(6, 2, .06), solidMaterial);
wall.layers.set(1);
wall.position.set(0, 1, 3);
wall.rotation.y = Math.PI / 4;
solidRoot.add(wall);
solidRoot.updateMatrixWorld(true);
const arm = (x, y, z, dx = 0, dz = 1) => cameraArmLimit(new Vector3(x, y, z), new Vector3(dx, 0, dz).normalize(), 8, .2, [solidRoot]);
assert.ok(arm(0, 1, 0) > 2.6 && arm(0, 1, 0) < 2.7, "A rotated solid must retract the complete camera lens");
assert.equal(arm(0, 2.3, 0), 8, "A camera entirely above the rail must clear it");
wall.position.set(1, 1, 3);
wall.rotation.y = 0;
wall.scale.set(.01, 1, 1);
solidRoot.updateMatrixWorld(true);
assert.ok(arm(.81, 1, 0) < 3, "A thin rail grazing only the near plane must still block the camera");
assert.equal(arm(.81, 1, 3, -1, 0), 8, "A grazing lens can pull away from the obstacle");
const posts = new InstancedMesh(new CylinderGeometry(1, 1, 1, 12), solidMaterial, 1);
posts.layers.set(1);
posts.setMatrixAt(0, new Matrix4().makeScale(.3, 2, .3).setPosition(-4, 1, 2));
solidRoot.add(posts);
solidRoot.updateMatrixWorld(true);
assert.ok(arm(-4, 1, 0) < 1.6, "An instanced streamed trunk must block the lens");
posts.setMatrixAt(0, new Matrix4().makeTranslation(-6, 1, 2));
posts.instanceMatrix.needsUpdate = true;
assert.equal(arm(-4, 1, 0), 8, "Replaced instance matrices must not leave a stale camera obstacle");
wall.geometry.dispose(); posts.geometry.dispose(); posts.dispose(); solidMaterial.dispose();

const settingsSource = read("src/data/siteSettings.ts");
const settings = JSON.parse(settingsSource.match(/export\s+const\s+siteSettings\s*=\s*([\s\S]*);\s*$/)[1]);
assert.equal(settings.ui.activePreset, "aperture", "Adding the local D preview must preserve the approved default C theme");
assert.ok(uiPresetCatalog.some((preset) => preset.id === "windborne" && preset.code === "D"));
for (const id of ["classic", "editorial", "aperture", "windborne"]) assert.ok(settings.ui.presets[id], `Adding D must preserve ${id}'s private settings`);

console.log("Windborne 3D movement checks passed (free camera-relative movement, chase camera, slopes, jumping, flight boost, oriented box/cylinder solids, corners, rails, furniture, stairs, ceilings, narrow passages, swimming, 30/60/120 FPS and settings preservation)");
