import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  AnimationMixer, Box3, BoxGeometry, Mesh, MeshBasicMaterial, PlaneGeometry, Raycaster, Triangle, Vector3,
} from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { createStationCollision } from "../src/ui-packs/windborne-d/station-collision.ts";
import { createHeadland } from "../src/ui-packs/windborne-d/station-headland.ts";
import { createQuayTerrainGeometry } from "../src/ui-packs/windborne-d/station-surfaces.ts";
import { RAILWAY, routeSurfaceHeight } from "../src/ui-packs/windborne-d/terrain.mjs";
import {
  createMovementState, movementStep, SEA_LEVEL, FOX_SWIM_IMMERSION, FOX_SWIM_PITCH,
} from "../src/ui-packs/windborne-d/world-model.mjs";

// Keep the authored geometry, skin and clips, omitting only the texture decode
// that requires a browser. Positions here are visible vertices in world metres.
const loader = new GLTFLoader().register(() => ({
  name: "CollisionTestMaterial",
  loadMaterial: async () => new MeshBasicMaterial(),
}));
const glb = await readFile(new URL("../src/ui-packs/windborne-d/assets/fox.glb", import.meta.url));
const { scene, animations } = await loader.parseAsync(glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength), "");
const fox = scene.getObjectByProperty("isSkinnedMesh", true);
scene.scale.setScalar(.014);
const mixer = new AnimationMixer(scene);
const samples = [];
const footLift = { Survey: .002, Walk: .029, Run: .052 };
for (const [name, y] of Object.entries(footLift)) {
  const clip = animations.find((animation) => animation.name === name);
  const action = mixer.clipAction(clip).play();
  scene.position.y = y;
  for (let frame = 0; frame < 16; frame++) {
    mixer.setTime(clip.duration * frame / 16);
    scene.updateMatrixWorld(true);
    const vertices = Array.from({ length: fox.geometry.attributes.position.count }, (_, i) =>
      fox.getVertexPosition(i, new Vector3()).applyMatrix4(fox.matrixWorld));
    samples.push({ clip: name, vertices });
  }
  action.stop();
}

const stateAt = (x, z, heading) => ({ x, y: 0, z, heading, vx: 0, vy: 0, vz: 0, grounded: true, swimming: false });
const wallMesh = new Mesh(new PlaneGeometry(30, 6));
wallMesh.position.y = 1;
const wall = createStationCollision(wallMesh);

test("The quay leaves both railway decks clear with a continuous shoulder", () => {
  const quay = new Mesh(createQuayTerrainGeometry(110, 96));
  const ray = new Raycaster(new Vector3(), new Vector3(0, -1, 0));
  const hitsAt = (x, z) => {
    ray.ray.origin.set(x, 3, z);
    return ray.intersectObject(quay, false);
  };
  for (const side of [-1, 1]) {
    const onDeck = side * 29.5;
    assert.equal(hitsAt(onDeck, RAILWAY.centerZ).length, 0);
    assert.equal(routeSurfaceHeight(onDeck, RAILWAY.centerZ), RAILWAY.deckY);
    assert.equal(hitsAt(side * (RAILWAY.start + .002), RAILWAY.centerZ).length, 0);
    const join = hitsAt(side * (RAILWAY.start - .002), RAILWAY.centerZ)[0];
    assert.ok(join && Math.abs(join.point.y - RAILWAY.deckY) < 1e-6);
    for (const [edge, outward] of [[RAILWAY.minZ, -1], [RAILWAY.maxZ, 1]]) {
      assert.equal(hitsAt(onDeck, edge - outward * .002).length, 0);
      assert.ok(hitsAt(onDeck, edge + outward * .002).length > 0);
    }
  }
  quay.geometry.dispose();
  quay.material.dispose();
});

test("The pig can walk past a wall that blocks its spreading flight ears", () => {
  const sideWall = new Mesh(new BoxGeometry(.1, 3, 4));
  sideWall.position.set(.84, 1.5, 0);
  const collision = createStationCollision(sideWall, [], "pig");
  const standing = stateAt(0, 0, 0);
  const walking = collision.resolve({ ...standing, z: .2, vz: 4 }, standing);
  assert.equal(walking.x, 0);
  assert.ok(walking.z >= .199 && walking.vz === 4);
  const airborne = { ...stateAt(0, 0, 0), y: .64, grounded: false, vy: 3 };
  const tryingToFly = { ...airborne, y: .69, flying: true, flight: { launchY: 0, held: .16 } };
  const result = collision.resolve(tryingToFly, airborne);
  assert.equal(result.flying, false);
  assert.equal(result.flight, undefined);
  assert.equal(result.x, 0);
  assert.ok(result.y <= airborne.y && result.vy <= 0);
  collision.dispose();
  sideWall.geometry.dispose();
  sideWall.material.dispose();
});

test("A low orbit at the headland waterline stops at the exposed lower rock shelf", () => {
  const { group, terrain } = createHeadland();
  const collision = createStationCollision(group, [terrain]);
  // A shallow grazing view beside the reported save. The lower hexagonal
  // layer projects farther towards the water than the cap above it.
  const focus = new Vector3(-67.54, .3637, -62.69);
  const direction = new Vector3(-.95497, .06411, .28969).normalize();
  const length = collision.cameraLimit(focus, direction, 6.8, .212);
  assert.ok(length > .42 && length < .46, `Camera stopped at ${length} m`);
  collision.dispose();
});

test("The lens sweeps the rendered shoreline independently of the walking height field", () => {
  const terrain = new Mesh(new PlaneGeometry(8, 8));
  terrain.rotation.x = -Math.PI / 2;
  terrain.position.set(12, .4, -16);
  const collision = createStationCollision(wallMesh, [terrain]);
  const origin = new Vector3(12, 1.25, -16);
  const down = new Vector3(0, -1, 0);
  assert.ok(Math.abs(collision.cameraLimit(origin, down, 2, .2) - .649) < .001);
  assert.equal(collision.supportHeight(12, -16, 2, .1), .1);
  collision.dispose();
  terrain.geometry.dispose();
  terrain.material.dispose();
});

test("The station's glass material blocks both the fox and the camera while decorative alpha cards stay passable", () => {
  for (const [name, solid] of [["alpha_glass", true], ["alpha", false], ["alpha_2", false], ["outline", false]]) {
    const material = new MeshBasicMaterial({ name, transparent: true, opacity: .75 });
    const pane = createStationCollision(new Mesh(wallMesh.geometry, material));
    const from = stateAt(0, -2, 0);
    const to = pane.resolve({ ...from, z: 2, vz: 8 }, from);
    const cameraDistance = pane.cameraLimit(new Vector3(0, .65, -2), new Vector3(0, 0, 1), 4, .15);
    assert.ok(solid ? to.z <= -farthestZ(0) : Math.abs(to.z - 2) < .001, name);
    assert.ok(solid ? cameraDistance < 1.86 : cameraDistance === 4, name);
    pane.dispose();
    material.dispose();
  }
});

// Three rotates local +Z towards +X. The wall occupies z = 0.
function farthestZ(heading) {
  const cos = Math.cos(heading), sin = Math.sin(heading);
  let maximum = -Infinity;
  for (const { vertices } of samples) {
    for (const v of vertices) maximum = Math.max(maximum, v.z * cos - v.x * sin);
  }
  return maximum;
}

for (const [approach, heading] of [["nose", 0], ["tail", Math.PI], ["side", Math.PI / 2], ["rear quarter", Math.PI * .75]]) {
  test(`Animated fox stays outside the station wall on a ${approach} approach`, () => {
    const extent = farthestZ(heading);
    for (const fps of [30, 60, 120]) {
      let state = stateAt(-2, -3, heading);
      let deepest = -Infinity;
      for (let frame = 0; frame < fps; frame++) {
        state = wall.resolve({ ...state, x: state.x + 3 / fps, z: state.z + 8 / fps, vx: 3, vz: 8 }, state);
        deepest = Math.max(deepest, state.z + extent);
      }
      assert.ok(deepest <= .001, `${approach} at ${fps} fps: mesh entered wall by ${deepest.toFixed(3)} m`);
      assert.ok(state.x > .9, "Wall contact must preserve tangential movement");
      assert.ok(state.z > -extent - .28, "The fox must be able to approach the wall");
      const away = wall.resolve({ ...state, z: state.z - .2, vz: -4 }, state);
      assert.ok(away.z < state.z - .19, "The fox must be able to leave the wall");
    }
  });
}

test("Turning away from a wall keeps the sweeping tail outside", () => {
  let state = stateAt(0, -.55, Math.PI / 2);
  for (let frame = 1; frame <= 24; frame++) {
    const heading = Math.PI / 2 + Math.PI / 2 * frame / 24;
    state = wall.resolve({ ...state, heading }, state);
    assert.ok(state.z + farthestZ(state.heading) <= .001, `Tail crossed the wall at turn frame ${frame}`);
  }
});

test("Legacy positions recover beside the same wall and clear saves keep their exact coordinates", () => {
  for (const [z, heading] of [[-.401, Math.PI], [-.871, 0], [-.401, Math.PI / 2]]) {
    const saved = stateAt(0, z, heading);
    const standingAt = (x, z) => stateAt(x, z, heading);
    const recovered = wall.place(saved, standingAt);
    assert.ok(recovered && recovered.z + farthestZ(heading) <= .001, "The complete pose fits on the original side");
    assert.ok(Math.hypot(saved.x - recovered.x, saved.z - recovered.z) <= 1.2, "Keep the saved location nearby");
    assert.equal(wall.place(recovered, standingAt), recovered);
  }
});

test("Turning beside a narrow post keeps the animated tail outside the post", () => {
  const post = new Mesh(new BoxGeometry(.12, 2, .12));
  post.position.set(-1.02, 1, -.12);
  const collision = createStationCollision(post);
  const bounds = new Box3().setFromObject(post);
  const triangle = new Triangle();
  const indices = fox.geometry.index?.array;
  const count = indices?.length ?? samples[0].vertices.length;
  let state = stateAt(0, 0, 0);
  for (let frame = 1; frame <= 48; frame++) {
    const heading = Math.PI * frame / 48;
    state = collision.resolve({ ...state, heading }, state);
    const { vertices } = samples[frame % samples.length];
    const sin = Math.sin(state.heading), cos = Math.cos(state.heading);
    const transformed = vertices.map((v) => new Vector3(
      state.x + v.x * cos + v.z * sin, state.y + v.y, state.z + v.z * cos - v.x * sin,
    ));
    for (let i = 0; i < count; i += 3) {
      triangle.set(
        transformed[indices?.[i] ?? i],
        transformed[indices?.[i + 1] ?? i + 1],
        transformed[indices?.[i + 2] ?? i + 2],
      );
      assert.ok(!bounds.intersectsTriangle(triangle), `Visible mesh intersected the post during turn at frame ${frame}`);
    }
  }
  collision.dispose();
});

test("A sloping rock overhang cannot push a grounded fox beneath the shore", () => {
  const shelf = new Mesh(new BoxGeometry(6, .25, 3));
  shelf.position.y = 1.34;
  shelf.rotation.x = .3;
  const collision = createStationCollision(shelf);
  let state = stateAt(0, -3, 0);
  for (let frame = 0; frame < 180; frame++) {
    state = collision.resolve({ ...state, x: state.x + .004, z: state.z + .03, vx: .24, vz: 1.8 }, state);
    assert.ok(state.y >= -1e-6, "The feet must stay above the supported ground");
  }
  assert.ok(state.z > -1 && state.z < -.6, "Stop where the head reaches the sloping underside");
  assert.ok(state.x > .7, "Movement along the shelf remains available");

  const recovered = collision.place(stateAt(0, 0, 0), (x, z) => stateAt(x, z, 0));
  assert.ok(recovered && recovered.y >= 0 && recovered.z < -.6, "Recover an old intersecting save beside the shelf");
  collision.dispose();
});

test("Swimming fox meets a low beam at its rendered waterline and clears a high beam", () => {
  const seaFloor = () => -8;
  const walkSamples = samples.filter(({ clip }) => clip === "Walk");
  const sin = Math.sin(FOX_SWIM_PITCH), cos = Math.cos(FOX_SWIM_PITCH);
  for (const clearance of [.38, 1.4]) {
    const beam = new Mesh(new BoxGeometry(8, .7, .4));
    beam.position.set(0, clearance + .35, .2); // leading face at z = 0
    const collision = createStationCollision(beam);
    let state = { ...createMovementState(0, -2.4, seaFloor), heading: 0 };
    for (let frame = 0; frame < 60; frame++) {
      const next = movementStep(state, { forward: -1 }, 1 / 30, seaFloor);
      state = collision.resolve(next, state);
      const { vertices } = walkSamples[frame % walkSamples.length];
      const rootY = state.swimming ? SEA_LEVEL - FOX_SWIM_IMMERSION : state.y;
      for (const v of vertices) {
        const y = v.y - footLift.Walk;
        const worldY = rootY + footLift.Walk + y * cos - v.z * sin;
        if (worldY < clearance || worldY > clearance + .7) continue;
        const worldZ = state.z + y * sin + v.z * cos;
        assert.ok(worldZ <= .001, `Swimming fox entered the low beam at frame ${frame}`);
      }
    }
    if (clearance > 1) assert.ok(state.z > 2, "A swimming fox must pass beneath a high beam");
    else assert.ok(state.z > -1.5, "The swimmer must approach the beam before being blocked");
    collision.dispose();
  }
});
