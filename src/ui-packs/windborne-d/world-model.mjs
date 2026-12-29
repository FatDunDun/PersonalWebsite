// Metres, seconds and radians. The character's y is the world-space height of
// its feet, not its centre. No image bounds or route graph constrain movement.
export const SEA_LEVEL = 0;
export const WALK_SPEED = 5.2;
export const RUN_SPEED = 9.4;
export const SWIM_SPEED = 3.2;
export const PLAYER_RADIUS = 0.4;
export const PLAYER_HEIGHT = 1.82;
export const INTERACTION_DISTANCE = 7;
export const JUMP_SPEED = 7.4;
export const GRAVITY = 21;
export const SWIM_DRAFT = 0.85;
// The fox floats above the movement controller's deeper draft.
export const FOX_SWIM_IMMERSION = 0.28;
export const FOX_SWIM_PITCH = -0.10;
export const PIG_SWIM_IMMERSION = 0.28;
export const PIG_SWIM_PITCH = -0.10;
export const FLIGHT_HEIGHT = 20;
export const FLIGHT_SPEED = 8.4;
export const BOOST_FLIGHT_HEIGHT = 60;
export const BOOST_FLIGHT_SPEED = 22;
export const MAX_FRAME_TIME = 0.12;

const MAX_SUBSTEP = 1 / 120;
const FLIGHT_HOLD_TIME = .16;
const FLIGHT_LIFT = 9.5;
const FLIGHT_CLIMB_SPEED = 7;
const BOOST_FLIGHT_LIFT = 24;
const BOOST_FLIGHT_CLIMB_SPEED = 16;
const GROUND_SNAP = 0.18;
const STEP_HEIGHT = 0.3;
const EPSILON = 1e-7;
const finite = (value, fallback = 0) => Number.isFinite(value) ? value : fallback;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const groundAt = (height, x, z) => finite(height(x, z));
const flatGround = (_x, _z) => 0;
const wrapAngle = (angle) => Math.atan2(Math.sin(angle), Math.cos(angle));

export function createMovementState(x = 0, z = 0, terrainHeight = flatGround) {
  x = finite(x);
  z = finite(z);
  const ground = groundAt(terrainHeight, x, z);
  const swimming = ground < SEA_LEVEL - SWIM_DRAFT;
  return {
    x, y: swimming ? SEA_LEVEL - SWIM_DRAFT : ground, z,
    vx: 0, vy: 0, vz: 0, heading: Math.PI,
    grounded: !swimming, swimming, flying: false, jumpHeld: false,
  };
}

/**
 * Colliders use metres and world-space vertical bounds:
 * { shape:'box', x,z, halfX,halfZ, rotation, minY,maxY } (Three.js Y rotation),
 * { shape:'cylinder', x,z, radius, minY,maxY }.
 * Legacy {x,z,radius} cylinders retain their unbounded vertical walls. A box's
 * optional radius is only broadphase metadata; it never replaces its corners.
 * Finite tops are walkable and finite bottoms stop an upward-moving head.
 */
function nearbySolids(obstacles, state, elapsed, speed = RUN_SPEED) {
  const margin = PLAYER_RADIUS + 0.05 + elapsed * (speed + Math.hypot(state.vx, state.vz));
  const solids = [];
  for (const obstacle of obstacles) {
    if (!Number.isFinite(obstacle.x) || !Number.isFinite(obstacle.z)) continue;
    const box = obstacle.shape === 'box';
    if (box ? !(obstacle.halfX > 0 && obstacle.halfZ > 0) : !(obstacle.radius > 0)) continue;
    const extent = box ? Math.hypot(obstacle.halfX, obstacle.halfZ) : obstacle.radius;
    if (Math.hypot(state.x - obstacle.x, state.z - obstacle.z) > extent + margin) continue;
    const minY = finite(obstacle.minY, -Infinity);
    const maxY = finite(obstacle.maxY, Infinity);
    if (!(maxY > minY)) continue;
    const rotation = finite(obstacle.rotation);
    solids.push({ ...obstacle, box, minY, maxY, cos: Math.cos(rotation), sin: Math.sin(rotation) });
  }
  return solids;
}

// Circle against an oriented rectangle, including its actual rounded corners.
// Return the world-space contact normal and depth. Inside points use the
// nearest face, allowing a stale/restored position to escape a building.
function horizontalContact(x, z, obstacle, vx = 0, vz = 0) {
  const dx = x - obstacle.x;
  const dz = z - obstacle.z;
  if (!obstacle.box) {
    const radius = obstacle.radius + PLAYER_RADIUS;
    const distance = Math.hypot(dx, dz);
    if (distance >= radius) return null;
    const speed = Math.hypot(vx, vz);
    return {
      nx: distance > EPSILON ? dx / distance : speed > EPSILON ? -vx / speed : 1,
      nz: distance > EPSILON ? dz / distance : speed > EPSILON ? -vz / speed : 0,
      depth: radius - distance,
    };
  }
  const lx = obstacle.cos * dx - obstacle.sin * dz;
  const lz = obstacle.sin * dx + obstacle.cos * dz;
  const closestX = clamp(lx, -obstacle.halfX, obstacle.halfX);
  const closestZ = clamp(lz, -obstacle.halfZ, obstacle.halfZ);
  const offsetX = lx - closestX;
  const offsetZ = lz - closestZ;
  const distance = Math.hypot(offsetX, offsetZ);
  if (distance >= PLAYER_RADIUS) return null;
  let nx, nz, depth;
  if (distance > EPSILON) {
    nx = offsetX / distance;
    nz = offsetZ / distance;
    depth = PLAYER_RADIUS - distance;
  } else {
    const remainingX = obstacle.halfX - Math.abs(lx);
    const remainingZ = obstacle.halfZ - Math.abs(lz);
    if (remainingX <= remainingZ) {
      nx = lx < 0 ? -1 : lx > 0 ? 1 : obstacle.cos * vx - obstacle.sin * vz > 0 ? -1 : 1;
      nz = 0;
      depth = remainingX + PLAYER_RADIUS;
    } else {
      nx = 0;
      nz = lz < 0 ? -1 : lz > 0 ? 1 : obstacle.sin * vx + obstacle.cos * vz > 0 ? -1 : 1;
      depth = remainingZ + PLAYER_RADIUS;
    }
  }
  return { nx: obstacle.cos * nx + obstacle.sin * nz, nz: -obstacle.sin * nx + obstacle.cos * nz, depth };
}

const verticalOverlap = (feetY, obstacle) => feetY < obstacle.maxY - EPSILON && feetY + PLAYER_HEIGHT > obstacle.minY + EPSILON;
const hasFootprint = (x, z, obstacle) => Boolean(horizontalContact(x, z, obstacle));
const canStand = (x, z, feetY, obstacles) => !obstacles.some((obstacle) => verticalOverlap(feetY, obstacle) && hasFootprint(x, z, obstacle));

function supportAt(height, x, z, ceilingY, obstacles) {
  const ground = groundAt(height, x, z);
  let support = ground < SEA_LEVEL - SWIM_DRAFT ? SEA_LEVEL - SWIM_DRAFT : ground;
  let solid = false;
  for (const obstacle of obstacles) {
    if (Number.isFinite(obstacle.maxY) && obstacle.maxY <= ceilingY + EPSILON && obstacle.maxY > support && hasFootprint(x, z, obstacle)) {
      support = obstacle.maxY;
      solid = true;
    }
  }
  return { y: support, swimming: !solid && ground < SEA_LEVEL - SWIM_DRAFT };
}

// Older journeys store only X/Z. Restore a newer elevated landing only when
// a current solid still supports it with enough headroom for the traveler.
export function restoreLanding(state, savedY, height, obstacles) {
  if (!Number.isFinite(savedY)) return state;
  const solids = nearbySolids(obstacles, state, 0);
  const surface = supportAt(height, state.x, state.z, savedY + GROUND_SNAP, solids);
  if (surface.swimming || Math.abs(surface.y - savedY) > GROUND_SNAP || !canStand(state.x, state.z, surface.y, solids)) return state;
  return { ...state, y: surface.y, swimming: false, grounded: true };
}

// Reject only inward velocity, preserving motion along walls and through narrow
// passages. A low step may raise the feet only if the complete standing capsule
// fits above it; tables/roofs therefore cannot teleport a player through a roof.
function resolveObstacles(state, obstacles, canStep, oldY) {
  for (let pass = 0; pass < 10; pass++) {
    let contact = false;
    for (const obstacle of obstacles) {
      if (!verticalOverlap(state.y, obstacle)) continue;
      const collision = horizontalContact(state.x, state.z, obstacle, state.vx, state.vz);
      if (!collision) continue;
      if (canStep && obstacle.maxY <= oldY + STEP_HEIGHT + EPSILON && obstacle.maxY >= oldY - EPSILON && canStand(state.x, state.z, obstacle.maxY, obstacles)) {
        state.y = obstacle.maxY;
        continue;
      }
      const { nx, nz, depth } = collision;
      state.x += nx * (depth + EPSILON);
      state.z += nz * (depth + EPSILON);
      const inward = state.vx * nx + state.vz * nz;
      if (inward < 0) {
        state.vx -= nx * inward;
        state.vz -= nz * inward;
      }
      contact = true;
    }
    if (!contact) break;
  }
}

function ceilingAt(x, z, oldY, proposedY, obstacles) {
  let ceiling = Infinity;
  if (proposedY <= oldY) return ceiling;
  for (const obstacle of obstacles) {
    if (obstacle.minY >= oldY + PLAYER_HEIGHT - EPSILON && obstacle.minY < proposedY + PLAYER_HEIGHT && hasFootprint(x, z, obstacle)) ceiling = Math.min(ceiling, obstacle.minY);
  }
  return ceiling;
}

/**
 * Advance an immutable movement state. input.forward/right are analogue values
 * in [-1,1]. cameraYaw=0 means forward is -Z and right is +X; positive yaw
 * rotates forward toward -X. heading=0 faces +Z (Three.js rotation.y).
 *
 * jump accepts either a held button or a one-frame edge. The stored jumpHeld
 * also prevents a held key from automatically jumping again after landing.
 * fly is a hold on the same jump and sustains flight until released.
 * boost increases speed, lift and ceiling during powered flight.
 * A brief tap follows the normal jump arc.
 * dt is capped during tab stalls and split into <= 1/120s collision steps.
 * terrainHeight(x,z) is a continuous terrain/sea-floor query at any coordinate.
 */
export function movementStep(state, input = {}, dt, terrainHeight = flatGround, obstacles = []) {
  const next = { ...state };
  const elapsed = clamp(finite(dt), 0, MAX_FRAME_TIME);
  if (!elapsed) return next;

  let forward = clamp(finite(input.forward), -1, 1);
  let right = clamp(finite(input.right), -1, 1);
  const magnitude = Math.hypot(forward, right);
  if (magnitude > 1) {
    forward /= magnitude;
    right /= magnitude;
  }
  const cameraYaw = finite(input.cameraYaw);
  const sin = Math.sin(cameraYaw);
  const cos = Math.cos(cameraYaw);
  const directionX = right * cos - forward * sin;
  const directionZ = -right * sin - forward * cos;
  const moving = magnitude > EPSILON;
  const jumpPressed = Boolean(input.jump) && !next.jumpHeld;
  next.jumpHeld = Boolean(input.jump);
  const boostHeld = input.fly && input.boost;
  const walkingSpeed = input.sprint ? RUN_SPEED : WALK_SPEED;
  const swimmingSpeed = SWIM_SPEED * (input.sprint ? 1.35 : 1);
  const flyingSpeed = boostHeld ? BOOST_FLIGHT_SPEED : Math.max(walkingSpeed, FLIGHT_SPEED);
  const flightHeight = boostHeld ? BOOST_FLIGHT_HEIGHT : FLIGHT_HEIGHT;
  const lift = boostHeld ? BOOST_FLIGHT_LIFT : FLIGHT_LIFT;
  const climbSpeed = boostHeld ? BOOST_FLIGHT_CLIMB_SPEED : FLIGHT_CLIMB_SPEED;

  let flight = (next.grounded || next.swimming || !next.flight) ? undefined : { ...next.flight };
  if (jumpPressed && (next.grounded || (next.swimming && input.fly))) {
    if (next.swimming) next.y = SEA_LEVEL - PIG_SWIM_IMMERSION;
    if (input.fly) flight = { launchY: next.y, held: 0 };
    next.vy = JUMP_SPEED;
    next.grounded = false;
    next.swimming = false;
  }
  next.flying = false;

  const steps = Math.ceil(elapsed / MAX_SUBSTEP);
  const step = elapsed / steps;
  const solids = nearbySolids(obstacles, next, elapsed, flight && boostHeld ? BOOST_FLIGHT_SPEED : RUN_SPEED);
  for (let index = 0; index < steps; index++) {
    const oldX = next.x;
    const oldZ = next.z;
    const oldY = next.y;
    const oldSupport = supportAt(terrainHeight, oldX, oldZ, oldY + GROUND_SNAP, solids);
    const wasGrounded = next.grounded && next.vy <= 0 && Math.abs(next.y - oldSupport.y) < GROUND_SNAP;
    const wasSwimming = next.swimming;
    if (flight) flight.held = input.fly ? Math.min(FLIGHT_HOLD_TIME, flight.held + step) : 0;
    next.flying = Boolean(flight && flight.held >= FLIGHT_HOLD_TIME);
    const speed = wasSwimming ? swimmingSpeed : next.flying ? flyingSpeed : walkingSpeed;
    const targetX = directionX * speed;
    const targetZ = directionZ * speed;
    const response = wasSwimming ? 6 : wasGrounded ? (moving ? 12 : 10) : 3;
    const decay = Math.exp(-response * step);

    // Exact integration of exponential horizontal acceleration keeps travel
    // distance stable at 30, 60 and 120 FPS while retaining a gentle start/stop.
    next.x += targetX * step + (next.vx - targetX) * (1 - decay) / response;
    next.z += targetZ * step + (next.vz - targetZ) * (1 - decay) / response;
    next.vx = targetX + (next.vx - targetX) * decay;
    next.vz = targetZ + (next.vz - targetZ) * decay;
    resolveObstacles(next, solids, wasGrounded, oldY);

    let support = supportAt(terrainHeight, next.x, next.z, Math.max(next.y, oldY), solids);
    if (flight && support.y > oldY + STEP_HEIGHT && support.y - oldSupport.y > STEP_HEIGHT) {
      // An airborne approach to a high bank must meet its side before it
      // can land on top.
      next.x = oldX;
      next.z = oldZ;
      next.vx = 0;
      next.vz = 0;
      support = oldSupport;
    }
    const groundChange = support.y - oldSupport.y;

    if (wasGrounded && !support.swimming && groundChange <= STEP_HEIGHT + EPSILON && groundChange >= -GROUND_SNAP) {
      next.y = support.y;
      next.vy = 0;
      next.grounded = true;
      next.swimming = false;
    } else if (wasGrounded && groundChange > STEP_HEIGHT) {
      // A sudden vertical terrain wall is not a walkable step. Cliffs falling
      // away from the feet take the airborne branch below instead of snapping.
      next.x = oldX;
      next.z = oldZ;
      next.vx = 0;
      next.vz = 0;
      next.y = oldY;
      next.vy = 0;
      next.grounded = true;
      next.swimming = false;
    } else {
      next.grounded = false;
      next.swimming = false;
      if (next.flying && flight) {
        const climb = Math.min(climbSpeed, next.vy + lift * step);
        // Let normal flight carry the current altitude after releasing boost.
        const ceiling = Math.max(oldY, flight.launchY + flightHeight);
        next.y = Math.min(ceiling, next.y + (next.vy + climb) * .5 * step);
        next.vy = next.y < ceiling ? climb : Math.min(0, climb);
      } else {
        next.y += next.vy * step - 0.5 * GRAVITY * step * step;
        next.vy -= GRAVITY * step;
      }
      const landingY = flight && support.swimming ? SEA_LEVEL - PIG_SWIM_IMMERSION : support.y;
      if (next.y <= landingY) {
        next.y = support.y;
        next.vy = 0;
        next.grounded = !support.swimming;
        next.swimming = support.swimming;
      }
    }

    const ceiling = ceilingAt(next.x, next.z, oldY, next.y, solids);
    if (Number.isFinite(ceiling)) {
      if (next.grounded) {
        // Rising terrain cannot squeeze a full-height body under a low eave.
        next.x = oldX;
        next.z = oldZ;
        next.y = oldY;
        next.vx = next.vz = 0;
      } else {
        next.y = ceiling - PLAYER_HEIGHT;
        next.vy = Math.min(0, next.vy);
        next.flying = false;
      }
    }
    if (next.grounded || next.swimming) {
      flight = undefined;
      next.flying = false;
    }

    if (moving && Math.hypot(next.vx, next.vz) > 0.025) {
      const targetHeading = Math.atan2(directionX, directionZ);
      next.heading += wrapAngle(targetHeading - next.heading) * (1 - Math.exp(-16 * step));
      next.heading = wrapAngle(next.heading);
    }
    if (Math.abs(next.vx) < 1e-6) next.vx = 0;
    if (Math.abs(next.vz) < 1e-6) next.vz = 0;
  }
  if (flight) next.flight = flight;
  else delete next.flight;
  return next;
}
