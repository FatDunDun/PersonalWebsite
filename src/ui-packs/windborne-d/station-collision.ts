import { Box3, Matrix4, Mesh, Object3D, Triangle, Vector3 } from "three";
import { Capsule } from "three/addons/math/Capsule.js";
import { Octree } from "three/addons/math/Octree.js";
import { FOX_SWIM_IMMERSION, FOX_SWIM_PITCH, PIG_SWIM_IMMERSION, PIG_SWIM_PITCH, SWIM_DRAFT } from "./world-model.mjs";

type MovementState = {
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  heading: number;
  grounded: boolean;
  swimming: boolean;
  flying?: boolean;
};

const SKIN = .001;
const SWEEP_STEP = .06;
// Model-space metres at the .014 display scale. Each section encloses the
// skinned Survey, Walk and Run clips including the per-clip foot lift. Keeping
// the tail tip, lowered paws and turning head separate preserves door clearance.
function section(halfWidth: number, bottom: number, top: number, rear: number, front: number) {
  return new Box3(new Vector3(-halfWidth, bottom, rear), new Vector3(halfWidth, top, front));
}
const FOX_SECTIONS = [
  section(.27, 0, .99, -.86, .47),          // trunk and hind legs
  section(.18, .012, .66, .39, .86),        // front paws
  section(.17, .14, .67, .83, 1.05),        // outstretched running paw
  section(.435, .56, 1.15, .39, .87),       // ears and turning head
  section(.34, .58, .93, .82, .97),         // cheek
  section(.17, .43, .91, .94, 1.075),       // muzzle
  section(.355, .08, 1.15, -1.22, -.82),   // swinging tail
  section(.11, .24, 1.11, -1.40, -1.18),   // tail tip
];
function earSections(inner: number, outer: number, bottom: number, top: number, rear: number, front: number) {
  return [
    new Box3(new Vector3(inner, bottom, rear), new Vector3(outer, top, front)),
    new Box3(new Vector3(-outer, bottom, rear), new Vector3(-inner, top, front)),
  ];
}
const PIG_LEGS = [
  section(.343, 0, .460, -.611, -.241),
  section(.361, 0, .468, .181, .552),
];
// Keep the muzzle and ear arcs separate from the head for narrow passages.
const PIG_SECTIONS = [
  ...PIG_LEGS,
  section(.464, .024, .202, -.710, .587), // lower belly
  section(.591, .187, .902, -.814, .845), // torso
  section(.526, .875, 1.128, -.620, .780), // cheek
  section(.467, 1.105, 1.262, -.391, .747),
  section(.402, 1.235, 1.508, -.141, .729), // crown
  section(.263, .842, 1.347, .479, .945), // muzzle
  section(.094, 1.409, 1.570, .111, .342), // forelock
  section(.140, .618, .879, -.921, -.716), // tail
  ...earSections(.080, .516, .994, 1.443, .228, .555),
  ...earSections(.483, .660, .485, 1.309, .276, .581),
  ...earSections(.625, .768, .579, 1.164, .390, .576),
];
const PIG_FLIGHT_SECTIONS = [
  ...PIG_LEGS,
  section(.474, .008, .202, -.753, .647),
  section(.592, .184, .917, -.864, .880),
  section(.525, .863, 1.162, -.647, .841),
  section(.472, 1.105, 1.291, -.471, .803),
  section(.408, 1.230, 1.518, -.239, .775),
  section(.263, .803, 1.388, .382, 1.048),
  section(.096, 1.396, 1.567, -.032, .422),
  section(.141, .544, .905, -.991, -.678),
  ...earSections(.080, .516, .968, 1.641, .101, .640),
  ...earSections(.483, .756, .458, 1.765, .181, .695),
  ...earSections(.722, .976, .643, 1.986, .267, .713),
  ...earSections(.942, 1.084, .914, 1.853, .325, .684),
];
function bodyProfile(boxes: Box3[]) {
  return {
    bounds: boxes.reduce((all, part) => all.union(part), new Box3()),
    sections: boxes.map(box => ({ box, center: box.getCenter(new Vector3()), half: box.getSize(new Vector3()).multiplyScalar(.5) })),
  };
}
function floatingProfile(boxes: Box3[], pitch: number) {
  const tilt = new Matrix4().makeRotationX(pitch);
  // The rotation starts upright and eases into the stroke. The swept arc
  // deviates from its chord by <3 mm at the furthest extremity.
  return bodyProfile(boxes.map(box => box.clone().union(box.clone().applyMatrix4(tilt)).expandByScalar(.003)));
}
const ACTOR_PROFILES = {
  fox: { standing: bodyProfile(FOX_SECTIONS), floating: floatingProfile(FOX_SECTIONS, FOX_SWIM_PITCH), flying: null, immersion: FOX_SWIM_IMMERSION },
  pig: {
    standing: bodyProfile(PIG_SECTIONS), floating: floatingProfile(PIG_SECTIONS, PIG_SWIM_PITCH),
    flying: bodyProfile(PIG_FLIGHT_SECTIONS), immersion: PIG_SWIM_IMMERSION,
  },
};
function turnRadius(profile: ReturnType<typeof bodyProfile>) {
  return Math.hypot(profile.bounds.max.x, Math.max(profile.bounds.max.z, -profile.bounds.min.z));
}
const X = new Vector3(1, 0, 0), Y = new Vector3(0, 1, 0), Z = new Vector3(0, 0, 1);
const SUPPORT_CELL_SIZE = 2;

type SupportTriangle = {
  x: number; y: number; z: number;
  ux: number; uy: number; uz: number;
  vx: number; vy: number; vz: number;
  inverseArea: number;
};

function supportCell(coordinate: number) {
  return Math.floor(coordinate / SUPPORT_CELL_SIZE);
}

/** Collision is built in world space after the authored model is positioned.
 * Mark animated decorations with userData.stationCollision = false before
 * calling this factory. Their descendants will also be excluded.
 */
export function createStationCollision(model: Object3D, cameraSurfaces: readonly Mesh[] = [], actor: keyof typeof ACTOR_PROFILES = "fox") {
  const { standing, floating, flying, immersion } = ACTOR_PROFILES[actor];
  const normalTurnRadius = Math.max(turnRadius(standing), turnRadius(floating));
  const flyingTurnRadius = flying ? Math.max(turnRadius(flying), normalTurnRadius) : normalTurnRadius;
  const tree = new Octree();
  const terrainTree = new Octree();
  // Vertical support probes only need the triangles in one horizontal cell.
  // Keep every elevation in each cell so lower landings remain reachable
  // beneath stairs and roofs, and interpolate the original triangles exactly.
  const supportGrid = new Map<number, Map<number, SupportTriangle[]>>();
  function addSupport({ a, b, c }: Triangle) {
    const ux = b.x - a.x, uy = b.y - a.y, uz = b.z - a.z;
    const vx = c.x - a.x, vy = c.y - a.y, vz = c.z - a.z;
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    if (ny * ny < .55 ** 2 * (nx * nx + ny * ny + nz * nz)) return;
    const support: SupportTriangle = { x: a.x, y: a.y, z: a.z, ux, uy, uz, vx, vy, vz, inverseArea: -1 / ny };
    const left = supportCell(Math.min(a.x, b.x, c.x)), right = supportCell(Math.max(a.x, b.x, c.x));
    const near = supportCell(Math.min(a.z, b.z, c.z)), far = supportCell(Math.max(a.z, b.z, c.z));
    for (let ix = left; ix <= right; ix++) {
      let row = supportGrid.get(ix);
      if (!row) { row = new Map(); supportGrid.set(ix, row); }
      for (let iz = near; iz <= far; iz++) {
        const bin = row.get(iz);
        if (bin) bin.push(support);
        else row.set(iz, [support]);
      }
    }
  }
  // A moderately sized leaf avoids a deep tree for dense authored details.
  tree.trianglesPerLeaf = 16;
  tree.maxLevel = 12;
  terrainTree.trianglesPerLeaf = 16;
  terrainTree.maxLevel = 12;
  model.updateWorldMatrix(true, true);
  const vertices = [new Vector3(), new Vector3(), new Vector3()];
  const addGeometry = (object: Object3D, target: Octree) => {
    if (!object.visible || object.userData.stationCollision === false) return;
    if (object instanceof Mesh) {
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      const solid = materials.some((material) => material.opacity > .2 && !/outline|^alpha(?:_\d+)?$/i.test(material.name));
      if (solid && !/wire/i.test(object.name)) {
        const geometry = object.geometry;
        const positions = geometry.getAttribute("position");
        const index = geometry.index;
        const count = index?.count ?? positions.count;
        for (let offset = 0; offset < count; offset += 3) {
          for (let corner = 0; corner < 3; corner++) {
            const vertexIndex = index ? index.getX(offset + corner) : offset + corner;
            vertices[corner].fromBufferAttribute(positions, vertexIndex).applyMatrix4(object.matrixWorld);
          }
          const triangle = new Triangle(...vertices.map((vertex) => vertex.clone()) as [Vector3, Vector3, Vector3]);
          if (triangle.getArea() > 1e-9) {
            target.addTriangle(triangle);
            if (target === tree) addSupport(triangle);
          }
        }
      }
    }
    for (const child of object.children) addGeometry(child, target);
  };
  addGeometry(model, tree);
  tree.build();
  // The feet follow a continuous height field. The lens must clear the
  // actual, coarser triangles that interpolate between its samples.
  for (const surface of cameraSurfaces) {
    surface.updateWorldMatrix(true, false);
    addGeometry(surface, terrainTree);
  }
  if (cameraSurfaces.length) terrainTree.build();

  const query = new Box3();
  const localTriangle = new Triangle();
  const localBounds = new Box3();
  const triangleNormal = new Vector3();
  const sectionNormal = new Vector3();
  const contact = new Vector3();
  const horizontalFace = new Vector3();
  const contactAxes = [triangleNormal, X, Y, Z];
  const swimmingAxes = [X, Z, horizontalFace];
  let profile = standing;
  const beforeStep = new Vector3();
  const beforeLift = new Vector3();
  let stepTop = -Infinity;
  const sweep = new Capsule();
  const position = new Vector3();
  const velocity = new Vector3();
  const increment = new Vector3();
  const normal = new Vector3();
  const projected = new Vector3();
  const offset = new Vector3();
  const edge = new Vector3();
  const closest = new Vector3();
  const candidates: Triangle[] = [];
  const bodyCandidates: Triangle[] = [];
  let disposed = false;

  // Box3 performs the full triangle/box separating-axis test. Once they
  // intersect, separating along any box face or the actual triangle normal
  // gives a valid translation, including for a single two-sided window pane.
  function sectionDepth({ box, center, half }: typeof standing.sections[number]) {
    if (!box.intersectsBox(localBounds) || !box.intersectsTriangle(localTriangle)) return 0;
    let depth = Infinity;
    for (const axis of profile === floating ? swimmingAxes : contactAxes) {
      if (axis.lengthSq() < .5) continue;
      const a = axis.dot(localTriangle.a), b = axis.dot(localTriangle.b), c = axis.dot(localTriangle.c);
      const middle = axis.dot(center);
      const radius = Math.abs(axis.x) * half.x + Math.abs(axis.y) * half.y + Math.abs(axis.z) * half.z;
      const positive = Math.max(a, b, c) - middle + radius;
      const negative = middle + radius - Math.min(a, b, c);
      const separation = Math.min(positive, negative);
      if (separation < depth) {
        depth = separation;
        sectionNormal.copy(axis).multiplyScalar(positive <= negative ? 1 : -1);
      }
    }
    return depth;
  }

  function findContact(heading: number) {
    const sin = Math.sin(heading), cos = Math.cos(heading);
    // Query once for the complete pose, then test the returned triangles in
    // the actor's local frame. No scene matrices or skinned vertices per frame.
    const { bounds, sections } = profile;
    const front = bounds.max.z, rear = bounds.min.z, width = bounds.max.x;
    const dx = Math.abs(cos) * width, dz = Math.abs(sin) * width;
    query.min.set(position.x + Math.min(sin * rear, sin * front) - dx, position.y + bounds.min.y,
      position.z + Math.min(cos * rear, cos * front) - dz);
    query.max.set(position.x + Math.max(sin * rear, sin * front) + dx, position.y + bounds.max.y,
      position.z + Math.max(cos * rear, cos * front) + dz);
    bodyCandidates.length = 0;
    tree.getBoxTriangles(query, bodyCandidates);
    let deepest = 1e-7;
    stepTop = -Infinity;
    for (const triangle of bodyCandidates) {
      for (const key of ["a", "b", "c"] as const) {
        const v = triangle[key], x = v.x - position.x, z = v.z - position.z;
        localTriangle[key].set(cos * x - sin * z, v.y - position.y, sin * x + cos * z);
      }
      localBounds.makeEmpty().expandByPoint(localTriangle.a).expandByPoint(localTriangle.b).expandByPoint(localTriangle.c);
      if (!localBounds.intersectsBox(bounds)) continue;
      localTriangle.getNormal(triangleNormal);
      // Swimmers hold a fixed waterline; lowering a collision shape under a
      // beam would leave the rendered head still intersecting the beam.
      if (profile === floating) horizontalFace.set(triangleNormal.x, 0, triangleNormal.z).normalize();
      for (const part of sections) {
        const depth = sectionDepth(part);
        if (depth <= deepest) continue;
        deepest = depth;
        contact.set(cos * sectionNormal.x + sin * sectionNormal.z, sectionNormal.y,
          -sin * sectionNormal.x + cos * sectionNormal.z);
        stepTop = Math.max(triangle.a.y, triangle.b.y, triangle.c.y);
      }
    }
    return deepest > 1e-7 ? deepest : 0;
  }

  function settle(heading: number, canStep: boolean, floorY: number) {
    for (let pass = 0; pass < 8; pass++) {
      const depth = findContact(heading);
      if (!depth) return true;
      // Front or back paws can reach the next tread before the movement
      // controller's centre reaches it. Accept a small rise only if the
      // entire new pose, including the ears, has clearance.
      if (canStep && Math.abs(contact.y) < .55 && stepTop > position.y && stepTop <= beforeStep.y + .30) {
        beforeLift.copy(position);
        position.y = stepTop + SKIN;
        if (!findContact(heading)) return true;
        position.copy(beforeLift);
        findContact(heading);
      }
      let displacement = depth + SKIN;
      if (position.y + contact.y * displacement < floorY - 1e-7) {
        // Ground support already set the feet for this step. Slide out from
        // a sloping underside at that height; a flat ceiling blocks the step.
        contact.y = 0;
        const horizontal = contact.length();
        if (horizontal < 1e-6 || displacement / horizontal > SWEEP_STEP) return false;
        contact.divideScalar(horizontal);
        displacement /= horizontal;
      }
      position.addScaledVector(contact, displacement);
      const inwardSpeed = velocity.dot(contact);
      if (inwardSpeed < 0) velocity.addScaledVector(contact, -inwardSpeed);
    }
    return !findContact(heading);
  }

  function resolve<T extends MovementState>(state: T, previous: T): T {
    if (disposed) return state;
    const wantsFlight = Boolean(state.flying && flying && !state.swimming);
    profile = state.swimming ? floating : wantsFlight && flying ? flying : standing;
    const swimLift = SWIM_DRAFT - immersion;
    const previousY = previous.y + (previous.swimming ? swimLift : 0);
    const targetY = state.y + (state.swimming ? swimLift : 0);
    position.set(previous.x, previousY, previous.z);
    velocity.set(state.vx, state.vy, state.vz);
    increment.set(state.x - previous.x, targetY - previousY, state.z - previous.z);
    let heading = previous.heading;
    // External placement is resolved at its destination; walking and turning
    // use short steps bounded by the travel of the farthest extremity.
    if (increment.lengthSq() > 100) {
      position.set(state.x, targetY, state.z);
      increment.set(0, 0, 0);
      heading = state.heading;
    }
    let foldEars = false;
    if (wantsFlight && !previous.flying && findContact(heading)) {
      // A pose that fits with hanging ears may be beneath a low roof or
      // alongside a wall. Keep the ears tucked when takeoff has no clearance.
      profile = standing;
      velocity.y = Math.min(0, velocity.y);
      increment.y = Math.min(0, increment.y);
      foldEars = true;
    }
    const angle = Math.atan2(Math.sin(state.heading - heading), Math.cos(state.heading - heading));
    const radius = profile === flying ? flyingTurnRadius : normalTurnRadius;
    const steps = Math.max(1, Math.ceil((increment.length() + Math.abs(angle) * radius) / SWEEP_STEP));
    increment.divideScalar(steps);
    const turn = angle / steps;
    let grounded = state.grounded;
    for (let step = 0; step < steps; step++) {
      beforeStep.copy(position);
      position.add(increment);
      const floorY = state.grounded ? position.y : -Infinity;
      const canStep = !state.swimming && previous.grounded && state.vy <= 0;
      if (settle(heading + turn, canStep, floorY)) {
        heading += turn;
      } else {
        // In a tight doorway the new orientation may simply not fit. Keep
        // the last clear heading and allow translation away from the jamb.
        position.copy(beforeStep).add(increment);
        if (!settle(heading, canStep, floorY)) position.copy(beforeStep);
      }
      if (!wantsFlight && !state.swimming && state.vy <= 0 && position.y > beforeStep.y + increment.y + 1e-6) grounded = true;
    }
    if (wantsFlight && state.vy > 0 && velocity.y <= 1e-6) foldEars = true;
    return { ...state, x: position.x, y: position.y - (state.swimming ? swimLift : 0), z: position.z,
      vx: velocity.x, vy: velocity.y, vz: velocity.z, heading,
      grounded, swimming: grounded ? false : state.swimming,
      ...(foldEars ? { flying: false, flight: undefined } : {}) };
  }

  function supportHeight(x: number, z: number, ceilingY: number, fallbackHeight: number) {
    const bin = supportGrid.get(supportCell(x))?.get(supportCell(z));
    if (!bin) return fallbackHeight;
    let height = fallbackHeight;
    for (const triangle of bin) {
      const dx = x - triangle.x, dz = z - triangle.z;
      const u = (dx * triangle.vz - dz * triangle.vx) * triangle.inverseArea;
      const v = (triangle.ux * dz - triangle.uz * dx) * triangle.inverseArea;
      // Both windings support the feet. Tolerate floating-point noise on
      // shared triangle edges so a diagonal seam cannot drop a landing.
      if (u < -1e-10 || v < -1e-10 || u + v > 1 + 1e-10) continue;
      const y = triangle.y + u * triangle.uy + v * triangle.vy;
      if (y <= ceilingY) height = Math.max(height, y);
    }
    return height;
  }

  // Sweep a sphere around the camera lens. Face, edge and vertex tests cover
  // thin railings and triangle corners that a single camera ray can miss.
  function cameraLimit(origin: Vector3, direction: Vector3, distance: number, clearance: number) {
    if (disposed || distance <= 0) return distance;
    let limit = distance;
    sweep.start.copy(origin);
    sweep.end.copy(origin).addScaledVector(direction, distance);
    sweep.radius = clearance;
    candidates.length = 0;
    tree.getCapsuleTriangles(sweep, candidates);
    terrainTree.getCapsuleTriangles(sweep, candidates);
    for (const triangle of candidates) {
      triangle.getNormal(normal);
      const signedDistance = normal.dot(offset.copy(origin).sub(triangle.a));
      const normalSpeed = normal.dot(direction);
      const side = signedDistance < 0 ? -1 : 1;
      if (normalSpeed * side < -1e-8) {
        const contact = Math.max(0, (side * clearance - signedDistance) / normalSpeed);
        projected.copy(origin).addScaledVector(direction, contact);
        projected.addScaledVector(normal, -normal.dot(offset.copy(projected).sub(triangle.a)));
        if (contact <= limit && triangle.containsPoint(projected)) limit = contact;
      }
      for (const [a, b] of [[triangle.a, triangle.b], [triangle.b, triangle.c], [triangle.c, triangle.a]]) {
        offset.copy(origin).sub(a);
        const along = offset.dot(direction);
        const sphereTerm = offset.lengthSq() - clearance * clearance;
        const sphereDiscriminant = along * along - sphereTerm;
        if (sphereDiscriminant >= 0 && along < 0) {
          const contact = Math.max(0, -along - Math.sqrt(sphereDiscriminant));
          limit = Math.min(limit, contact);
        }
        edge.subVectors(b, a);
        const edgeLengthSquared = edge.lengthSq();
        if (edgeLengthSquared < 1e-12) continue;
        const edgeSpeed = edge.dot(direction);
        const edgeOffset = edge.dot(offset);
        const quadratic = edgeLengthSquared - edgeSpeed * edgeSpeed;
        const linear = edgeLengthSquared * along - edgeOffset * edgeSpeed;
        const constant = edgeLengthSquared * sphereTerm - edgeOffset * edgeOffset;
        if (quadratic < 1e-12) continue;
        const discriminant = linear * linear - quadratic * constant;
        if (discriminant < 0) continue;
        const contact = Math.max(0, (-linear - Math.sqrt(discriminant)) / quadratic);
        const segmentPosition = edgeOffset + contact * edgeSpeed;
        if (segmentPosition < 0 || segmentPosition > edgeLengthSquared || contact > limit) continue;
        closest.copy(a).addScaledVector(edge, segmentPosition / edgeLengthSquared);
        projected.copy(origin).addScaledVector(direction, contact).sub(closest);
        if (projected.dot(direction) < 0) limit = contact;
      }
    }
    return Math.max(0, limit - (limit < distance ? SKIN : 0));
  }

  // A saved pose can already straddle a wall with the older, shorter body.
  // There is no valid previous pose to sweep from on this one-time path.
  function place<T extends MovementState>(state: T, standingAt: (x: number, z: number) => T): T | null {
    function fits(candidate: T) {
      profile = candidate.swimming ? floating : standing;
      position.set(candidate.x, candidate.y + (candidate.swimming ? SWIM_DRAFT - immersion : 0), candidate.z);
      return !findContact(candidate.heading);
    }
    const origin = new Vector3(state.x, state.y + .65, state.z);
    const direction = new Vector3();
    function tryPlacement(sample: T) {
      // The centre can be on the lower tread while the paws are on a step.
      let candidate = sample;
      if (!fits(sample)) {
        candidate = resolve(sample, sample);
        if (!fits(candidate)) return null;
      }
      if (Math.abs(candidate.y - state.y) > .32) return null;
      direction.set(candidate.x, candidate.y + .65, candidate.z).sub(origin);
      const distance = direction.length();
      if (!distance) return candidate;
      direction.divideScalar(distance);
      // A nearby clear point on the far side of glass is unreachable.
      return cameraLimit(origin, direction, distance, .06) >= distance ? candidate : null;
    }
    const settled = tryPlacement(state);
    if (settled) return settled;
    const divisions = 16;
    for (let ring = 1; ring <= 12; ring++) {
      for (let index = 0; index < divisions; index++) {
        const angle = state.heading + index * 2 * Math.PI / divisions;
        const radius = ring * .15;
        const placed = tryPlacement(standingAt(state.x + Math.sin(angle) * radius, state.z + Math.cos(angle) * radius));
        if (placed) return placed;
      }
    }
    return null;
  }

  return {
    place,
    resolve,
    supportHeight,
    cameraLimit,
    dispose() {
      disposed = true;
      candidates.length = 0;
      bodyCandidates.length = 0;
      supportGrid.clear();
      tree.clear();
      terrainTree.clear();
    },
  };
}
