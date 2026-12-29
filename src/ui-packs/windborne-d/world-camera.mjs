import { InstancedMesh, Matrix3, Matrix4, Mesh, Plane, Vector3 } from "three";

const GROUND_TURN_RATE = 1.35;
const FLIGHT_TURN_RATE = 1;
const TURN_ACCELERATION = 4.5;

export function createCameraFollow() {
  let lastForward = 0;
  let lastRight = 0;
  let inputYaw = 0;
  let manualUntil = 0;
  let turnRate = 0;

  return {
    movementYaw(yaw, forward, right) {
      // Keep a held direction stable as the camera orbits behind the player.
      if (forward !== lastForward || right !== lastRight) inputYaw = yaw;
      lastForward = forward;
      lastRight = right;
      return forward || right ? inputYaw : yaw;
    },
    takeControl(time) {
      manualUntil = time + 1200;
      turnRate = 0;
    },
    pause() {
      turnRate = 0;
    },
    updateYaw(yaw, heading, dt, time, flying = false) {
      if (time < manualUntil || dt <= 0) return yaw;
      const delta = heading - Math.PI - yaw;
      const error = Math.atan2(Math.sin(delta), Math.cos(delta));
      if (Math.abs(error) < .002) {
        turnRate = 0;
        return yaw;
      }
      const direction = Math.sign(error);
      const speed = Math.sign(turnRate) === direction ? Math.abs(turnRate) : 0;
      const limit = flying ? FLIGHT_TURN_RATE : GROUND_TURN_RATE;
      const approach = Math.abs(error) * (1 - Math.exp(-dt * 3.4));
      const step = Math.min(approach, dt * Math.min(limit, speed + TURN_ACCELERATION * dt));
      turnRate = direction * step / dt;
      return yaw + direction * step;
    },
    reset() {
      lastForward = 0;
      lastRight = 0;
      manualUntil = 0;
      turnRate = 0;
    },
  };
}

// All camera proxies are closed convex meshes. Sweep the lens' clearance
// sphere against their face planes, including thin rails between screen rays.
const geometryFaces = new WeakMap();
const worldHulls = new WeakMap();
const matrix = new Matrix4();
const normals = new Matrix3();
const nearestPoint = new Vector3();

function planesFor(geometry) {
  let planes = geometryFaces.get(geometry);
  if (planes) return planes;
  planes = [];
  const position = geometry.getAttribute("position");
  const index = geometry.index;
  const vertices = [new Vector3(), new Vector3(), new Vector3()];
  for (let i = 0; i < (index?.count ?? position.count); i += 3) {
    for (let k = 0; k < 3; k++) vertices[k].fromBufferAttribute(position, index ? index.getX(i + k) : i + k);
    const plane = new Plane().setFromCoplanarPoints(vertices[0], vertices[1], vertices[2]);
    if (plane.normal.lengthSq() < .99) continue;
    if (!planes.some((p) => p.normal.dot(plane.normal) > .999999 && Math.abs(p.constant - plane.constant) < .00001)) planes.push(plane);
  }
  geometryFaces.set(geometry, planes);
  return planes;
}

function hullsFor(mesh) {
  const instances = mesh instanceof InstancedMesh;
  const version = instances ? mesh.instanceMatrix.version : 0;
  const count = instances ? mesh.count : 1;
  const previous = worldHulls.get(mesh);
  if (previous?.version === version && previous.hulls.length === count && mesh.matrixWorld.equals(previous.transform)) return previous.hulls;
  const hulls = [];
  const geometry = mesh.geometry;
  if (!geometry.boundingSphere) geometry.computeBoundingSphere();
  const planes = planesFor(geometry);
  for (let i = 0; i < count; i++) {
    if (instances) {
      mesh.getMatrixAt(i, matrix);
      matrix.premultiply(mesh.matrixWorld);
    } else matrix.copy(mesh.matrixWorld);
    normals.getNormalMatrix(matrix);
    hulls.push({
      bounds: geometry.boundingSphere.clone().applyMatrix4(matrix),
      planes: planes.map((p) => p.clone().applyMatrix4(matrix, normals)),
    });
  }
  worldHulls.set(mesh, { version, transform: mesh.matrixWorld.clone(), hulls });
  return hulls;
}

function clipDistance(hull, origin, direction, limit, clearance) {
  nearestPoint.subVectors(hull.bounds.center, origin);
  const along = Math.max(0, Math.min(limit, nearestPoint.dot(direction)));
  nearestPoint.copy(origin).addScaledVector(direction, along);
  if (nearestPoint.distanceToSquared(hull.bounds.center) > (hull.bounds.radius + clearance) ** 2) return limit;

  let enter = 0, exit = limit, departing = false;
  for (const plane of hull.planes) {
    const distance = plane.distanceToPoint(origin);
    const velocity = plane.normal.dot(direction);
    // If the lens already grazes a wall, looking away remains possible.
    if (distance > 0 && velocity > 1e-9) departing = true;
    if (Math.abs(velocity) < 1e-9) {
      if (distance > clearance) return limit;
      continue;
    }
    const crossing = (clearance - distance) / velocity;
    if (velocity < 0) enter = Math.max(enter, crossing);
    else exit = Math.min(exit, crossing);
    if (enter > exit) return limit;
  }
  if (enter === 0 && departing) return limit;
  return Math.min(limit, Math.max(0, enter - .005));
}

export function cameraArmLimit(origin, direction, distance, clearance, objects) {
  let limit = distance;
  const visit = (object) => {
    if (!(object instanceof Mesh) || !object.layers.isEnabled(1)) return;
    for (const hull of hullsFor(object)) limit = clipDistance(hull, origin, direction, limit, clearance);
  };
  for (const object of objects) object.traverse(visit);
  return limit;
}
