import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { terrainHeight, hash2, noise2 } from './terrain.mjs';

const vec = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const TAU = 2 * Math.PI;
const up = vec(0, 1, 0);

/** A maritime forest, exposed sedimentary shelves and a harbour light. */
export function createHeadland() {
  const root = new THREE.Group();
  const visible = new THREE.Group();
  visible.userData.stationCollision = false; root.add(visible);
  const matte = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .96 });
  const pine = matte.clone();
  const iron = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .48, metalness: .32 });
  const lens = new THREE.MeshStandardMaterial({ vertexColors: true, emissive: '#ffc07c', emissiveIntensity: 1.6, roughness: .23 });
  const proxyMaterial = new THREE.MeshBasicMaterial();
  const color = new THREE.Color();
  const batches = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const lx = -108, lz = -70, ly = terrainHeight(lx, lz);

  function add(geometry: THREE.BufferGeometry, tint?: THREE.ColorRepresentation, material = matte) {
    geometry.deleteAttribute('uv');
    if (!geometry.getAttribute('normal')) geometry.computeVertexNormals();
    const buffer = geometry.index ? geometry.toNonIndexed() : geometry;
    if (buffer !== geometry) geometry.dispose();
    if (tint !== undefined) {
      color.set(tint);
      const colors = new Float32Array(buffer.getAttribute('position').count * 3);
      for (let i = 0; i < colors.length; i += 3) color.toArray(colors, i);
      buffer.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    }
    const batch = batches.get(material) ?? []; batch.push(buffer); batches.set(material, batch);
  }
  function collider(geometry: THREE.BufferGeometry) {
    const mesh = new THREE.Mesh(geometry, proxyMaterial); mesh.layers.set(2); root.add(mesh);
  }
  function limb(a: THREE.Vector3, b: THREE.Vector3, lower: number, upper: number, tint: string, material = matte) {
    const direction = b.clone().sub(a);
    const shape = new THREE.CylinderGeometry(upper, lower, direction.length(), 6);
    shape.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up, direction.normalize()));
    add(shape.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2), tint, material);
  }
  const trailPoints = [vec(-130, 0, -19), vec(-130, 0, -30), vec(-121, 0, -38), vec(-112, 0, -45), vec(-122, 0, -51), vec(-124, 0, -57), vec(-116, 0, -62), vec(lx + 1.2, 0, lz + 1.8)];
  const trail = new THREE.CatmullRomCurve3(trailPoints).getSpacedPoints(65);
  function trailDistance(x: number, z: number) {
    let nearest = Infinity;
    for (const p of trail) nearest = Math.min(nearest, (p.x - x) ** 2 + (p.z - z) ** 2);
    return Math.sqrt(nearest);
  }
  const land = new THREE.PlaneGeometry(222, 160, 132, 96);
  land.rotateX(-Math.PI / 2); land.translate(-146, 0, -83);
  const pos = land.getAttribute('position');
  const colorData = new Float32Array(pos.count * 3);
  const wet = new THREE.Color('#4c5c5e'), stone = new THREE.Color('#808178');
  const grass = new THREE.Color('#658852'), dry = new THREE.Color('#b2aa68'), path = new THREE.Color('#b29c74');
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i), y = terrainHeight(x, z);
    const dx = terrainHeight(x + .5, z) - terrainHeight(x - .5, z);
    const dz = terrainHeight(x, z + .5) - terrainHeight(x, z - .5);
    const slope = Math.hypot(dx, dz), fleck = noise2(x * .38, z * .44), field = noise2(x * .075, z * .075);
    const moss = THREE.MathUtils.smoothstep(y, .5, 5) * (1 - THREE.MathUtils.smoothstep(slope + (field - .5) * .7, .45, 1.45));
    color.copy(wet).lerp(stone, THREE.MathUtils.smoothstep(y, .1, 2.8));
    const stripe = Math.sin(y * 4.9 + x * .18 - z * .098);
    color.multiplyScalar(.92 + .13 * stripe + .1 * fleck).lerp(grass, moss).lerp(dry, moss * field * .67);
    color.multiplyScalar(.82 + fleck * .23 + field * .12);
    if (x > -134 && x < -102 && z > -74 && z < -17 && y > .35) {
      color.lerp(path, (1 - THREE.MathUtils.smoothstep(trailDistance(x, z), .65, 1.75)) * .92);
    }
    color.toArray(colorData, i * 3); pos.setY(i, y - .035);
  }
  land.setAttribute('color', new THREE.BufferAttribute(colorData, 3)); land.computeVertexNormals();
  const cliff = new THREE.Mesh(land, matte); cliff.receiveShadow = true; visible.add(cliff);

  const coastRock = ['#556769', '#647172', '#6b7673', '#7d8277'];
  for (let i = 0; i < 280; i++) {
    const x = -245 + hash2(i, 80) * 196, z = -146 + hash2(i, 81) * 129;
    const y = terrainHeight(x, z);
    if (y < -.55 || y > 17 || Math.hypot(x - lx, z - lz) < 7 || trailDistance(x, z) < 2) continue;
    const slope = Math.hypot(terrainHeight(x + 1, z) - y, terrainHeight(x, z + 1) - y);
    if (slope < .33 && y > 2) continue;
    const length = 1.4 + hash2(i, 82) * 2.9, width = length * (.42 + hash2(i, 83) * .24);
    const height = .36 + hash2(i, 84) * 1.0;
    const layers = 2 + Math.floor(hash2(i, 85) * 3);
    for (let k = 0; k < layers; k++) {
      const g = new THREE.CylinderGeometry(1, 1.12, 1, 6);
      const layerHeight = height * (.27 + .15 * hash2(i, k));
      g.scale(length * (1 - k * .095), layerHeight, width * (1 - k * .08));
      g.rotateZ(.11 + hash2(i, 86) * .11); g.rotateY(-.45 + hash2(i, 87) * .75);
      g.translate(x + k * .11, y -.18 + k * layerHeight * .76, z + k * .03);
      // Each tilted shelf has its own overhang and shoreline footprint.
      collider(g.clone());
      add(g, coastRock[(i + k) % coastRock.length]);
    }
  }

  const pinePalette = ['#234943', '#35593f', '#507046', '#2d5b4b', '#667f48'];
  // Bake soft contact beneath each grove into the existing terrain vertices.
  // The distant headland is usually outside the player's live shadow map.
  const shade = new Float32Array(pos.count);
  function shadeGround(x: number, z: number, radius: number) {
    const { width, height, widthSegments: cols, heightSegments: rows } = land.parameters;
    const cx = Math.round(((x + 146) / width + .5) * cols);
    const cz = Math.round(((z + 83) / height + .5) * rows);
    const reach = Math.ceil(radius * Math.max(cols / width, rows / height));
    for (let row = Math.max(0, cz - reach); row <= Math.min(rows, cz + reach); row++) {
      for (let col = Math.max(0, cx - reach); col <= Math.min(cols, cx + reach); col++) {
        const idx = row * (cols + 1) + col;
        const d = Math.hypot(pos.getX(idx) - x, pos.getZ(idx) - z);
        shade[idx] = Math.max(shade[idx], 1 - THREE.MathUtils.smoothstep(d, 0, radius));
      }
    }
  }
  const trunkProxy = new THREE.CylinderGeometry(.31, .42, 1, 7);
  function crown(x: number, y: number, z: number, h: number, radius: number, seed: number, tint: string, wind: number) {
    const sides = 10, tierCount = 3;
    const xyz: number[] = [], rgb: number[] = [], indices: number[] = [], flex: number[] = [];
    const trunkColor = new THREE.Color(tint);
    const phase = hash2(seed, 22) * TAU;
    const radial = [.32, 1, .54];
    const profile = [0, .16, .58], flexByTier = [.02, .38, .43];
    for (let v = 0; v < tierCount; v++) {
      for (let j = 0; j < sides; j++) {
        const theta = phase + j / sides * TAU;
        const branchLen = .76 + hash2(seed, 35 + j) * .35 + (j % 2) * .19;
        const heightJitter = (hash2(seed, j + 53) - .5) * h * .12;
        const r = radius * radial[v] * branchLen;
        const py = y + h * profile[v] + heightJitter - (v === 1 && j % 2 ? h * .13 : 0);
        xyz.push(x + Math.cos(theta) * r + wind * h * profile[v], py, z + Math.sin(theta) * r * .92);
        flex.push(flexByTier[v] * branchLen);
        color.copy(trunkColor).multiplyScalar((.63 + .16 * v) * (.87 + .24 * hash2(seed, j + v * 19)));
        rgb.push(color.r, color.g, color.b);
        if (v < tierCount - 1) {
          const a = v * sides + j, b = v * sides + (j + 1) % sides;
          indices.push(a, a + sides, b, b, a + sides, b + sides);
        }
      }
    }
    xyz.push(x + wind * h, y + h, z); color.copy(trunkColor).multiplyScalar(1.05); rgb.push(color.r, color.g, color.b);
    flex.push(.68);
    for (let j = 0; j < sides; j++) {
      indices.push((tierCount - 1) * sides + j, tierCount * sides, (tierCount - 1) * sides + (j + 1) % sides);
      if (j > 0 && j < sides - 1) indices.push(0, j, j + 1);
    }
    const needles = new THREE.BufferGeometry();
    needles.setAttribute('position', new THREE.Float32BufferAttribute(xyz, 3));
    needles.setAttribute('color', new THREE.Float32BufferAttribute(rgb, 3));
    needles.setAttribute('windWeight', new THREE.Float32BufferAttribute(flex, 1));
    needles.setIndex(indices);
    add(needles, undefined, pine);
  }
  // Start with patches of trees, then thin individual trees along windy crests and the access trail.
  for (let clump = 0; clump < 95; clump++) {
    const cx = -238 + hash2(clump, 10) * 180, cz = -136 + hash2(clump, 11) * 110;
    for (let j = 0; j < 4; j++) {
      const i = clump * 4 + j;
      const x = cx + (hash2(i, 12) - .5) * 15, z = cz + (hash2(i, 13) - .5) * 13;
      const y = terrainHeight(x, z);
      if (y < 2.3 || Math.hypot(x - lx, z - lz) < 6.7 || trailDistance(x, z) < 1.9) continue;
      const h = (3.0 + hash2(i, 14) * 5.3) * (.80 + .35 * noise2(x * .027, z * .029));
      const wind = .055 + hash2(clump, 20) * .11;
      const trunk = vec(x, y - .1, z), elbow = vec(x + wind * h * .24, y + h * .42, z + h * .023);
      const apex = vec(x + wind * h, y + h * .96, z + h * .028);
      limb(trunk, elbow, h * .038, h * .023, '#594f40'); limb(elbow, apex, h * .025, .018, '#655b48');
      const trunkShape = new THREE.Mesh(trunkProxy, proxyMaterial);
      trunkShape.layers.set(2); trunkShape.position.copy(trunk); trunkShape.position.y += h / 2; trunkShape.scale.set(h * .084, h, h * .084); root.add(trunkShape);
      for (let k = 0; k < 3; k++) {
        const t = .31 + .16 * k, theta = TAU * hash2(i, 26) + k * 2.4;
        const middle = vec(x + wind * h * t, y + h * t, z + h * t * .035);
        const tip = middle.clone().add(vec(h * Math.cos(theta) * (.23 - k * .034), h * .045, h * Math.sin(theta) * (.22 - k * .034)));
        limb(middle, tip, h * .016, .018, '#5c5745');
      }
      const tint = pinePalette[Math.floor(hash2(clump, 18) * pinePalette.length)];
      const width = h * (.225 + hash2(i, 17) * .077);
      shadeGround(x, z, width * 2.45);
      for (let k = 0; k < 3; k++) {
        const base = .26 + k * .19;
        crown(x + h * wind * base, y + base * h, z, h * (.44 - .032 * k), width * (1 - .23 * k), i * 3 + k + 4, tint, wind);
      }
    }
  }

  shadeGround(lx, lz, 7);
  for (let i = 0; i < shade.length; i++) {
    colorData[i * 3] *= 1 - .64 * shade[i];
    colorData[i * 3 + 1] *= 1 - .5 * shade[i];
    colorData[i * 3 + 2] *= 1 - .32 * shade[i];
  }

  // An octagonal stone plinth, cast-iron gallery and a glass Fresnel room.
  const plaster = '#e6ddc4', stripe = '#985b4d', metal = '#394c50';
  const towerY = ly - .35;
  function drum(bottom: number, top: number, y: number, h: number, tint: string, sides = 28, material = matte) {
    const g = new THREE.CylinderGeometry(top, bottom, h, sides).translate(lx, towerY + y + h / 2, lz);
    add(g, tint, material);
  }
  const plinth = new THREE.CylinderGeometry(3.25, 3.58, 2.3, 10).translate(lx, ly -.5, lz);
  collider(plinth.clone()); add(plinth, '#74766b');
  drum(3.35, 3.40, .73, .22, '#bbb39c', 10);
  drum(2.23, 1.88, .95, 6.35, plaster); drum(1.88, 1.71, 7.3, 3.2, stripe); drum(1.71, 1.55, 10.5, 3.0, plaster);
  collider(new THREE.CylinderGeometry(1.55, 2.23, 12.96, 18).translate(lx, towerY + 7.43, lz));
  drum(2.22, 2.20, 1.09, .13, '#a3a18a'); drum(1.58, 1.99, 13.48, .47, plaster); drum(2.11, 2.11, 13.95, .23, metal, 24, iron);
  drum(1.07, 1.07, 14.18, 1.86, '#f8ddb3', 12, lens); drum(1.55, .16, 16.04, 1.05, stripe, 12); drum(.14, .022, 17.09, .65, metal, 10, iron);
  for (let i = 0; i < 14; i++) {
    const a = TAU * i / 14;
    drumRail(1.95, a, 14.11, 15.05, .038);
    if (i % 2 === 0) drumRail(1.075, a, 14.14, 16.08, .044);
  }
  function drumRail(radius: number, angle: number, y0: number, y1: number, r: number) {
    const x = lx + Math.cos(angle) * radius, z = lz + Math.sin(angle) * radius;
    limb(vec(x, towerY + y0, z), vec(x, towerY + y1, z), r, r, metal, iron);
  }
  for (const y of [14.62, 15.07]) add(new THREE.TorusGeometry(1.95, .042, 5, 36).rotateX(Math.PI / 2).translate(lx, towerY + y, lz), metal, iron);
  for (const y of [14.49, 15.02, 15.55, 15.98]) add(new THREE.TorusGeometry(1.07, .026, 4, 24).rotateX(Math.PI / 2).translate(lx, towerY + y, lz), '#cda978', iron);
  const angle = .62;
  function facadeBox(width: number, height: number, depth: number, radius: number, y: number, tint: string) {
    const shape = new THREE.BoxGeometry(width, height, depth).rotateY(angle);
    add(shape.translate(lx + Math.sin(angle) * radius, towerY + y, lz + Math.cos(angle) * radius), tint);
  }
  facadeBox(1.33, 2.55, .17, 2.16, 2.20, '#b0ad98'); facadeBox(.98, 2.24, .12, 2.29, 2.09, '#4d6663');
  for (const y of [5.2, 9.1, 12.25]) {
    const r = 2.23 - .052 * (y - .95);
    facadeBox(.67, .92, .14, r, y, '#b8b09a'); facadeBox(.43, .68, .15, r + .07, y, '#455a5c');
  }
  for (let t = 0; t < 6; t++) {
    const r = 2.5 + t * .36, x = lx + Math.sin(angle) * r, z = lz + Math.cos(angle) * r;
    const ground = terrainHeight(x, z), top = THREE.MathUtils.lerp(towerY + .96, ground + .07, t / 5);
    const height = Math.max(.14, top - ground + .24);
    const stoneStep = new THREE.BoxGeometry(1.46, height, .47).rotateY(angle).translate(x, top - height / 2, z);
    collider(stoneStep.clone()); add(stoneStep, t % 2 ? '#939587' : '#999b8b');
  }
  for (const [material, geometries] of batches) {
    const merged = mergeGeometries(geometries)!;
    const mesh = new THREE.Mesh(merged, material); visible.add(mesh);
    geometries.forEach(g => g.dispose());
  }
  return { group: root, terrain: cliff };
}
