// Metres. The island falls into a continuous sea floor, with no movement clamp.
export const SEA_LEVEL = 0;
export const RAILWAY = Object.freeze({ start: 24, end: 356, centerZ: -14.4, minZ: -16.8, maxZ: -12, deckY: .81 });
export const SPAWN = Object.freeze({ x: 8, z: 23 });
export const REGIONS = Object.freeze({
  harbor: Object.freeze({ x: 8, z: 23 }),
  highland: Object.freeze({ x: 44.9, z: 45.2 }),
});
export const LANDMARKS = Object.freeze([
  Object.freeze({ id: 'journal', panel: 'journal', label: '翻开车站手记', x: 8, z: 21, radius: 4, region: 'harbor' }),
  Object.freeze({ id: 'gallery', panel: 'gallery', label: '看看沿途的照片', x: -20, z: 12, radius: 4, region: 'harbor' }),
  Object.freeze({ id: 'videos', panel: 'videos', label: '播放旅途影像', x: 22, z: -6, radius: 4, region: 'harbor' }),
  Object.freeze({ id: 'recommendations', panel: 'recommendations', label: '读一读海边的留言', x: 32, z: 37.1, radius: 4, region: 'highland' }),
  Object.freeze({ id: 'projects', panel: 'projects', label: '打开灯下的作品集', x: 47, z: 48, radius: 4, region: 'highland' }),
]);
export const smoothstep = (low, high, value) => {
  const t = Math.max(0, Math.min(1, (value - low) / (high - low)));
  return t * t * (3 - 2 * t);
};
export function hash2(x, z) {
  const value = Math.sin(x * 127.1 + z * 311.7) * 43758.5453123;
  return value - Math.floor(value);
}
export function noise2(x, z) {
  const ix = Math.floor(x), iz = Math.floor(z), fx = x - ix, fz = z - iz;
  const u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz);
  return (hash2(ix, iz) * (1 - u) + hash2(ix + 1, iz) * u) * (1 - v)
    + (hash2(ix, iz + 1) * (1 - u) + hash2(ix + 1, iz + 1) * u) * v;
}
export function shoreDistance(x, z) {
  const dx = Math.max(Math.abs(x) - 20, 0);
  const dz = Math.max(Math.abs(z) - 20, 0);
  return 5 - Math.hypot(dx, dz);
}
export function terrainHeight(x, z) {
  if (z >= RAILWAY.minZ && z <= RAILWAY.maxZ && Math.abs(x) <= RAILWAY.end) return RAILWAY.deckY;
  const shore = shoreDistance(x, z);
  return Math.max(headlandHeight(x, z), -3 + smoothstep(-.4, .8, shore) * 3.9);
}

// A broken ridge facing the station. The shoreline and the map sample the
// same continuous profile, including the saddle around the railway.
export function headlandHeight(x, z) {
  const dx = (x + 146) / 100, dz = (z + 83) / 73;
  if (Math.abs(dx) >= 1.15 || Math.abs(dz) >= 1.15) return -3;
  const distance = Math.hypot(dx, dz);
  const crag = noise2(x * .05, z * .05);
  const edge = 1 - smoothstep(.51, .99, distance + .12 * crag);
  const slope = 1 - smoothstep(.18, 1, distance);
  const spine = .5 + .5 * Math.sin((x + 180) * .057 + Math.sin(z * .056));
  const hill = -3 + edge * (7.5 + crag * 3) + slope * (5 + spine * 12);
  const landing = (1 - smoothstep(1, 4, Math.abs(x + 130))) * smoothstep(-40, -32, z) * (1 - smoothstep(-15, -12, z));
  return Math.max(hill, -3 + landing * 3.81);
}

export const PIER_START = Object.freeze({x: 12, z: 24});
export const PIER_END = Object.freeze({x: 48.6, z: 48});
export const PIER_WIDTH = 3.3;
export const PIER_LENGTH = Math.hypot(PIER_END.x - PIER_START.x, PIER_END.z - PIER_START.z);
export const PIER_YAW = Math.atan2(PIER_END.x - PIER_START.x, PIER_END.z - PIER_START.z);
const pierX = Math.sin(PIER_YAW), pierZ = Math.cos(PIER_YAW);

export function routeSurfaceHeight(x, z) {
  const dx = x - PIER_START.x, dz = z - PIER_START.z;
  const distance = dx * pierX + dz * pierZ;
  if (distance >= 0 && distance <= PIER_LENGTH && Math.abs(dx * pierZ - dz * pierX) < PIER_WIDTH / 2) return .94;
  if (x >= 44.5 && x <= 53.5 && z >= 44 && z <= 52) return .93;
  // Eight broad treads lead from the water to the outer deck.
  if (x >= 46 && x <= 48.2 && z >= 52 && z < 55.04) return .93 - .23 * (1 + Math.floor((z - 52) / .38));
  return terrainHeight(x, z);
}
