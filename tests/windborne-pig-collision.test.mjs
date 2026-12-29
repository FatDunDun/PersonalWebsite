import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { Box3, Mesh, PlaneGeometry } from "three";
import { createStationCollision } from "../src/ui-packs/windborne-d/station-collision.ts";
import {
  BOOST_FLIGHT_SPEED, FLIGHT_SPEED, SEA_LEVEL, SWIM_DRAFT, SWIM_SPEED,
} from "../src/ui-packs/windborne-d/world-model.mjs";

// Vite resolves this extensionless import in the game. Scope the Node resolver
// to loading the actual rig so the test uses the same moving ear geometry.
const hook = registerHooks({
  resolve(specifier, context, next) {
    return next(specifier === "./world-pig-ears" ? specifier + ".ts" : specifier, context);
  },
});
const { createPig } = await import("../src/ui-packs/windborne-d/world-pig.ts");
hook.deregister();

for (const [name, pose] of [
  ["standing", { grounded: true, speed: 0 }],
  ["flying", { flying: true, speed: FLIGHT_SPEED }],
  ["boosting", { flying: true, boosting: true, speed: BOOST_FLIGHT_SPEED, verticalSpeed: 16 }],
  ["swimming", { swimming: true, speed: SWIM_SPEED }],
]) {
  test(`Animated pig clears station geometry when ${name}`, (t) => {
    const pig = createPig();
    const plane = new Mesh(new PlaneGeometry(12, 12)); // wall at z = 0
    const wall = createStationCollision(plane, [], "pig");
    t.after(() => {
      pig.dispose();
      wall.dispose();
      plane.geometry.dispose();
      plane.material.dispose();
    });
    const state = {
      x: 0, y: pose.swimming ? SEA_LEVEL - SWIM_DRAFT : 0, z: -2,
      vx: 0, vy: 0, vz: 0, heading: 0, verticalSpeed: 0,
      grounded: false, flying: false, boosting: false, swimming: false, ...pose,
    };

    // Measure transformed vertices through the first spread and several beats.
    // Cached geometry bounds would miss the dynamically rewritten ear buffers.
    const bounds = new Box3();
    for (let frame = 1; frame <= 60; frame++) {
      pig.update(1 / 60, frame / 60, state);
      bounds.expandByObject(pig.group, true);
    }
    assert.ok(!bounds.isEmpty());
    for (const [approach, heading, reach] of [
      ["nose", 0, bounds.max.z], ["tail", Math.PI, -bounds.min.z],
      ["left ear", Math.PI / 2, -bounds.min.x], ["right ear", -Math.PI / 2, bounds.max.x],
    ]) {
      const from = { ...state, heading };
      const stopped = wall.resolve({ ...from, z: 1, vz: 5 }, from);
      assert.ok(stopped.z + reach <= .001,
        `${approach} crossed the wall by ${(stopped.z + reach).toFixed(4)} m`);
      assert.ok(stopped.z + reach > -.25, `${approach} stopped too far from the wall`);
    }

    if (pose.flying) {
      plane.rotation.x = Math.PI / 2;
      plane.position.y = 3;
      const ceiling = createStationCollision(plane, [], "pig");
      t.after(() => ceiling.dispose());
      const stopped = ceiling.resolve({ ...state, y: 3, vy: 7 }, state);
      assert.ok(stopped.y + bounds.max.y <= plane.position.y + .001, "Raised ears crossed the ceiling");
      assert.ok(stopped.y > .5, "The pig must be able to approach the ceiling");
    }
  });
}
