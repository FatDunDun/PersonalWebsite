import * as THREE from "three";
import { ConvexGeometry } from "three/addons/geometries/ConvexGeometry.js";
import { terrainHeight } from "./terrain.mjs";

export type FoliagePoint = { x: number; z: number; height: number; scale: number };
type FoliageOptions = { mobile: boolean; reducedMotion: boolean; groundHeight?: (x: number, z: number) => number };
type FoliageBatch = { dispose(): void; setDetail?(tier: number, force?: boolean): void };
type GeometryData = { positions: number[]; normals: number[]; colors: number[]; indices: number[] };

const TAU = Math.PI * 2;
const UP = new THREE.Vector3(0, 1, 0);
const color = (value: string) => new THREE.Color(value);
const random = (a: number, b = 0) => {
  const value = Math.sin(a * 127.1 + b * 311.7) * 43758.5453123;
  return value - Math.floor(value);
};
const emptyData = (): GeometryData => ({ positions: [], normals: [], colors: [], indices: [] });

// Each primitive is closed, with its triangle winding checked against outward
// normals at construction. FrontSide rendering must work from every viewpoint.
function addFace(data: GeometryData, a: number, b: number, c: number) {
  const ax = data.positions[a * 3], ay = data.positions[a * 3 + 1], az = data.positions[a * 3 + 2];
  const ux = data.positions[b * 3] - ax, uy = data.positions[b * 3 + 1] - ay, uz = data.positions[b * 3 + 2] - az;
  const vx = data.positions[c * 3] - ax, vy = data.positions[c * 3 + 1] - ay, vz = data.positions[c * 3 + 2] - az;
  const nx = data.normals[a * 3] + data.normals[b * 3] + data.normals[c * 3];
  const ny = data.normals[a * 3 + 1] + data.normals[b * 3 + 1] + data.normals[c * 3 + 1];
  const nz = data.normals[a * 3 + 2] + data.normals[b * 3 + 2] + data.normals[c * 3 + 2];
  if ((uy * vz - uz * vy) * nx + (uz * vx - ux * vz) * ny + (ux * vy - uy * vx) * nz < 0) data.indices.push(a, c, b);
  else data.indices.push(a, b, c);
}

function vertex(data: GeometryData, position: THREE.Vector3, normal: THREE.Vector3, tint: THREE.Color, shade = 1) {
  data.positions.push(position.x, position.y, position.z);
  normal.normalize(); data.normals.push(normal.x, normal.y, normal.z);
  data.colors.push(tint.r * shade, tint.g * shade, tint.b * shade);
}

/** A tapered, curved ellipsoidal lens: a leaf with an actual rounded underside. */
function addLeaf(data: GeometryData, root: THREE.Vector3, direction: THREE.Vector3, length: number, width: number, thickness: number, tint: THREE.Color, roll: number, curl = .05, sides = 6, segments = 4) {
  // Keep the broad face turned towards the sky, even on a horizontal twig.
  // The shortest up-to-stem rotation leaves the face edge-on at some azimuths.
  const axis = direction.clone().normalize();
  const across = new THREE.Vector3().crossVectors(axis, Math.abs(axis.y) < .99 ? UP : new THREE.Vector3(0, 0, 1)).normalize();
  const top = new THREE.Vector3().crossVectors(across, axis);
  const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(across, axis, top));
  q.multiply(new THREE.Quaternion().setFromAxisAngle(UP, roll));
  const offset = data.positions.length / 3;
  vertex(data, root, new THREE.Vector3(0, -1, 0).applyQuaternion(q), tint, .84);
  for (let row = 1; row < segments; row++) {
    const phi = row / segments * Math.PI, radial = Math.sin(phi), t = (1 - Math.cos(phi)) * .5;
    for (let side = 0; side < sides; side++) {
      const angle = side / sides * TAU;
      const p = new THREE.Vector3(Math.cos(angle) * width * radial, length * t, Math.sin(angle) * thickness * radial + curl * t * t);
      const n = new THREE.Vector3(Math.cos(angle) * radial / width, -Math.cos(phi) * 2 / length, Math.sin(angle) * radial / thickness);
      n.y -= n.z * 2 * curl * t / length;
      const shade = .87 + t * .18 + Math.max(0, Math.sin(angle)) * .035;
      vertex(data, p.applyQuaternion(q).add(root), n.applyQuaternion(q), tint, shade);
    }
  }
  const end = data.positions.length / 3;
  vertex(data, new THREE.Vector3(0, length, curl).applyQuaternion(q).add(root), new THREE.Vector3(0, 1, 0).applyQuaternion(q), tint, 1.08);
  for (let side = 0; side < sides; side++) {
    const next = (side + 1) % sides;
    addFace(data, offset, offset + 1 + side, offset + 1 + next);
    for (let row = 0; row < segments - 2; row++) {
      const a = offset + 1 + row * sides + side, b = offset + 1 + row * sides + next;
      addFace(data, a, a + sides, b); addFace(data, b, a + sides, b + sides);
    }
    const last = offset + 1 + (segments - 2) * sides;
    addFace(data, last + side, end, last + next);
  }
}

function addStem(data: GeometryData, a: THREE.Vector3, b: THREE.Vector3, radiusA: number, radiusB: number, tint: THREE.Color, sides = 7) {
  const delta = b.clone().sub(a), length = delta.length();
  const q = new THREE.Quaternion().setFromUnitVectors(UP, delta.normalize());
  const offset = data.positions.length / 3;
  for (let end = 0; end < 2; end++) for (let i = 0; i < sides; i++) {
    const angle = i / sides * TAU;
    const radial = new THREE.Vector3(Math.cos(angle), 0, Math.sin(angle));
    const p = radial.clone().multiplyScalar(end ? radiusB : radiusA).applyQuaternion(q).add(end ? b : a);
    const n = radial.clone(); n.y = (radiusA - radiusB) / length; n.applyQuaternion(q).normalize();
    data.positions.push(p.x, p.y, p.z);
    data.normals.push(n.x, n.y, n.z);
    const shade = .79 + .2 * (Math.sin(angle * 3.1 + .7) * .5 + .5) + end * .045;
    data.colors.push(tint.r * shade, tint.g * shade, tint.b * shade);
  }
  for (let i = 0; i < sides; i++) {
    const v = offset + i, next = offset + (i + 1) % sides;
    addFace(data, v, v + sides, next); addFace(data, next, v + sides, next + sides);
  }
  for (let end = 0; end < 2; end++) {
    const cap = data.positions.length / 3, normal = new THREE.Vector3(0, end ? 1 : -1, 0).applyQuaternion(q);
    vertex(data, end ? b : a, normal.clone(), tint, end ? .98 : .8);
    for (let side = 0; side < sides; side++) {
      const angle = side / sides * TAU;
      const p = new THREE.Vector3(Math.cos(angle), 0, Math.sin(angle)).multiplyScalar(end ? radiusB : radiusA).applyQuaternion(q).add(end ? b : a);
      vertex(data, p, normal.clone(), tint, end ? .98 : .8);
    }
    for (let side = 0; side < sides; side++) addFace(data, cap, cap + 1 + side, cap + 1 + (side + 1) % sides);
  }
}

function makeGeometry(data: GeometryData) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(data.positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(data.normals, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(data.colors, 3));
  geometry.setIndex(data.indices);
  geometry.computeBoundingSphere();
  return geometry;
}

function treeSkeleton(detailed = true) {
  const wood = emptyData();
  const bark = color("#897454");
  const joints = [new THREE.Vector3(0, 0, 0), new THREE.Vector3(.12, 1.5, -.06), new THREE.Vector3(-.12, 3.05, .1), new THREE.Vector3(.15, 4.45, -.03), new THREE.Vector3(.23, 5.9, -.18)];
  const radii = [.33, .28, .21, .14, .035];
  // Successive rings share vertices through the bends, including the flare at
  // the root. This keeps hard cylinder seams out of side-lit close views.
  const slices = detailed ? 10 : 6;
  const trunk = new THREE.CatmullRomCurve3(joints);
  const rings = detailed ? 14 : 7;
  for (let j = 0; j <= rings; j++) {
    const t = j / rings, center = trunk.getPoint(t), k = Math.min(3, Math.floor(t * 4));
    const radius = THREE.MathUtils.lerp(radii[k], radii[k+1], t * 4 - k);
    for (let s = 0; s < slices; s++) {
      const a = TAU * s / slices;
      const n = new THREE.Vector3(Math.cos(a), .095, Math.sin(a));
      const ridge = 1 + .075 * Math.sin(3*a + t*1.7) + .28 * (1-t)**9 * (.5 + .5*Math.cos(5*a));
      const p = center.clone().add(new THREE.Vector3(n.x, 0, n.z).multiplyScalar(radius * ridge));
      vertex(wood, p, n, bark, .83 + .12 * (.5 + .5*Math.cos(3*a)) + t*.08);
    }
  }
  for (let j=0; j<rings; j++) for (let s=0; s<slices; s++) {
    const a = j*slices+s, b = j*slices+(s+1)%slices;
    addFace(wood, a, a+slices, b); addFace(wood, a+slices, b+slices, b);
  }
  for (const end of [0,rings]) {
    const cap = wood.positions.length / 3, normal = new THREE.Vector3(0, end ? 1 : -1, 0);
    vertex(wood, joints[end ? 4 : 0], normal, bark);
    for (let s=0; s<slices; s++) vertex(wood, new THREE.Vector3().fromArray(wood.positions, (end*slices+s)*3), normal, bark);
    for (let s=0; s<slices; s++) addFace(wood, cap, cap+1+s, cap+1+(s+1)%slices);
  }
  for (let i = 0; i < (detailed ? 5 : 0); i++) {
    const angle = i * TAU / 5 + .3;
    addStem(wood, new THREE.Vector3(Math.sin(angle) * .68, .025, Math.cos(angle) * .68), new THREE.Vector3(0, .78, 0), .105, .2, bark, 5);
  }
  const crowns: THREE.Vector3[] = [];
  for (let i = 0; i < 9; i++) {
    const angle = i * 2.39996;
    const radius = i < 5 ? 1.65 + random(i, 4) * .8 : .45 + random(i, 5) * 1.15;
    const crown = new THREE.Vector3(Math.sin(angle) * radius, 4.75 + random(i, 6) * 1.7 + (i > 5 ? .65 : 0), Math.cos(angle) * radius);
    crowns.push(crown);
    const fork = new THREE.Vector3(crown.x * .43, 3.25 + random(i, 11) * .95, crown.z * .43);
    const branchStart = joints[i % 2 + 1];
    addStem(wood, branchStart, fork, .12 + random(i, 12) * .045, .078, bark, detailed ? 7 : 4);
    addStem(wood, fork, crown, .078, .022, bark, detailed ? 6 : 3);
    for (let t = 0; t < (detailed ? 2 : 0); t++) {
      const twig = crown.clone().add(new THREE.Vector3((random(i, t + 16) - .5) * 1.3, .5 + random(i, t + 19) * .5, (random(i, t + 21) - .5) * 1.3));
      addStem(wood, crown.clone().lerp(fork, .36), twig, .036, .009, bark, 5);
    }
  }
  crowns.push(new THREE.Vector3(.2, 6.55, -.15));
  return { geometry: makeGeometry(wood), crowns };
}

/** Broad, overlapping boughs maintain their shaded silhouette at every LOD.
 * The ridged perimeter and individual terminal leaves break up the outline. */
function treeLeaves(crowns: THREE.Vector3[], tier: number, mobile: boolean) {
  const data=emptyData(), dark=color("#276650"), light=color("#a8c564"), gold=color("#d2d37b");
  const sides=tier===0?8:12, rows=tier===0?4:7;
  for(const [c,center] of crowns.entries()){
    const offset=data.positions.length/3, seed=random(c,71);
    const size=1.19+seed*.49;
    for(let row=0;row<=rows;row++) for(let col=0;col<sides;col++){
      const phi=row/rows*Math.PI, a=col/sides*TAU;
      const axis=new THREE.Vector3(Math.cos(a)*Math.sin(phi),Math.cos(phi),Math.sin(a)*Math.sin(phi));
      const bump=1+.13*Math.sin(3*a+c)*Math.sin(phi)+.08*Math.cos(a*5-phi*3);
      const point=center.clone().add(new THREE.Vector3(axis.x*size*1.32*bump,axis.y*size*.71*bump,axis.z*size*bump));
      const lit=THREE.MathUtils.clamp(.48+axis.y*.44-axis.x*.15+seed*.10,0,1);
      const tint=dark.clone().lerp(light,THREE.MathUtils.smoothstep(lit,.28,.74)).lerp(gold,Math.max(0,lit-.85));
      vertex(data,point,axis.clone(),tint,.92+.08*random(c+col,row));
    }
    for(let row=0;row<rows;row++) for(let col=0;col<sides;col++){
      const a=offset+row*sides+col,b=offset+row*sides+(col+1)%sides;
      if(row>0)addFace(data,a,b,a+sides);
      if(row<rows-1)addFace(data,b,b+sides,a+sides);
    }
    const sprays=tier===2?(mobile?8:14):tier===1?5:0;
    for(let i=0;i<sprays;i++){
      const a=i*2.4+seed*5;
      const base=center.clone().add(new THREE.Vector3(Math.cos(a)*size*1.12,(random(c,i+8)-.3)*size*.69,Math.sin(a)*size*.82));
      const dir=new THREE.Vector3(Math.cos(a),random(i,c+8)*.65-.20,Math.sin(a));
      addLeaf(data,base,dir,.56+seed*.24,.18,.07,light.clone().lerp(gold,random(i,c)*.55),a*.31,-.12,4,2);
    }
  }
  return makeGeometry(data);
}

function shrubGeometry(mobile: boolean) {
  const data = emptyData();
  const base = color("#4f8650"), tips = color("#a8c36b"), wood = color("#768450");
  const count = mobile ? 22 : 30;
  for (let i = 0; i < count; i++) {
    const angle = i * 2.39996;
    const radius = Math.sqrt(random(i, 97)) * .66;
    const height = .18 + Math.sqrt(1 - radius * radius) * random(i, 98) * .6;
    const root = new THREE.Vector3(Math.sin(angle) * radius * .43, height * .22, Math.cos(angle) * radius * .36);
    const center = new THREE.Vector3(Math.sin(angle) * radius, height, Math.cos(angle) * radius * .79);
    addStem(data, root, center, .013, .004, wood, 3);
    const tint = base.clone().lerp(tips, height * .54 + random(i, 99) * .17);
    addLeaf(data, center, new THREE.Vector3(Math.sin(angle) * .75, .4, Math.cos(angle) * .75), .38 + random(i, 101) * .29, .16, .042, tint, random(i, 103) * TAU, .05, 5, 3);
  }
  return makeGeometry(data);
}

/** A tapered curved triangular tube has volume even when seen edge-on. */
function addBlade(data: GeometryData, root: THREE.Vector3, direction: THREE.Vector3, length: number, width: number, tint: THREE.Color, roll: number) {
  const q = new THREE.Quaternion().setFromUnitVectors(UP, direction.clone().normalize());
  q.multiply(new THREE.Quaternion().setFromAxisAngle(UP, roll));
  const offset = data.positions.length / 3;
  for (let row = 0; row < 3; row++) {
    const t = row * .34, radius = width * (1 - t * .86);
    for (let side = 0; side < 3; side++) {
      const angle = side / 3 * TAU;
      const p = new THREE.Vector3(Math.cos(angle) * radius + length * .21 * t * t, length * t, Math.sin(angle) * radius * .55);
      const n = new THREE.Vector3(Math.cos(angle), width / length, Math.sin(angle) / .55);
      vertex(data, p.applyQuaternion(q).add(root), n.applyQuaternion(q), tint, .83 + t * .24);
    }
  }
  const tip = data.positions.length / 3;
  vertex(data, new THREE.Vector3(length * .21, length, 0).applyQuaternion(q).add(root), direction.clone(), tint, 1.08);
  for (let side = 0; side < 3; side++) {
    const next = (side + 1) % 3;
    for (let row = 0; row < 2; row++) {
      const a = offset + row * 3 + side, b = offset + row * 3 + next;
      addFace(data, a, a + 3, b); addFace(data, b, a + 3, b + 3);
    }
    addFace(data, offset + 6 + side, tip, offset + 6 + next);
  }
  // Close the root as well; these small tubes never depend on DoubleSide.
  const cap = data.positions.length / 3;
  const normal = direction.clone().normalize().negate();
  for (let i = 0; i < 3; i++) {
    const start = (offset + i) * 3;
    vertex(data, new THREE.Vector3().fromArray(data.positions, start), normal, tint, .83);
  }
  addFace(data, cap, cap + 1, cap + 2);
}

function grassGeometry(mobile: boolean) {
  const data = emptyData();
  const base = color("#769c51"), tip = color("#bbce83");
  const count = mobile ? 6 : 9;
  for (let i = 0; i < count; i++) {
    const angle = random(i, 220) * TAU;
    const radius = Math.sqrt(random(i, 221)) * .42;
    const length = .15 + random(i, 222) * .32;
    const direction = new THREE.Vector3(Math.sin(angle) * (.15 + random(i, 223) * .37), 1, Math.cos(angle) * .36);
    addBlade(data, new THREE.Vector3(Math.sin(angle) * radius, 0, Math.cos(angle) * radius), direction, length, .012 + random(i, 225) * .014, base.clone().lerp(tip, random(i, 226) * .85), angle);
  }
  return makeGeometry(data);
}

function flowerGeometry(mobile: boolean) {
  const data = emptyData();
  const stem = color("#64894c"), cream = color("#f7ecc8"), yellow = color("#e4b94e");
  const count = mobile ? 3 : 4;
  for (let i = 0; i < count; i++) {
    const angle = random(i, 341) * TAU, radius = Math.sqrt(random(i, 342)) * .38;
    const x = Math.sin(angle) * radius, z = Math.cos(angle) * radius;
    const height = .24 + random(i, 344) * .25;
    const top = new THREE.Vector3(x + .03, height, z);
    addStem(data, new THREE.Vector3(x, 0, z), top, .009, .005, stem, 3);
    for (let petal = 0; petal < 5; petal++) {
      const theta = petal * TAU / 5 + angle;
      const direction = new THREE.Vector3(Math.cos(theta), .09, Math.sin(theta));
      addLeaf(data, top, direction, .125, .048, .017, i % 3 === 0 ? yellow : cream, 0, .018, 5, 2);
    }
    addLeaf(data, top.clone().add(new THREE.Vector3(0, -.006, 0)), UP, .048, .035, .035, yellow, 0, 0, 5, 2);
  }
  return makeGeometry(data);
}

/**
 * Shared art assets plus disposable per-chunk GPU buffers. The live registry
 * contains only currently owned chunks, and each release removes its entry.
 */
export function createFoliageResources({ mobile, reducedMotion, groundHeight = terrainHeight }: FoliageOptions) {
  const skeleton = treeSkeleton();
  const skeletonFar = treeSkeleton(false).geometry;
  const leafNear = treeLeaves(skeleton.crowns, 2, mobile);
  const leafMiddle = treeLeaves(skeleton.crowns, 1, mobile);
  const leafFar = treeLeaves(skeleton.crowns, 0, mobile);
  // Instances keep their original bounds when switching geometry. Give all
  // levels one conservative envelope, including the farthest wind excursion.
  for (const levels of [[skeleton.geometry, skeletonFar], [leafNear, leafMiddle, leafFar]]) {
    const envelope = levels[0].boundingSphere!.clone();
    for (const level of levels) envelope.union(level.boundingSphere!);
    envelope.radius += .20;
    for (const level of levels) level.boundingSphere!.copy(envelope);
  }
  const shrub = shrubGeometry(mobile), grass = grassGeometry(mobile), flowers = flowerGeometry(mobile);
  const geometries = [skeleton.geometry, skeletonFar, leafNear, leafMiddle, leafFar, shrub, grass, flowers];
  // Sample the outermost real leaves around the crown for a low-cost camera
  // hull. Space below the lower branches remains open to the orbit camera.
  const tips: THREE.Vector3[] = [];
  const vertices = leafNear.getAttribute("position");
  const point = new THREE.Vector3();
  for (let i = 0; i < 48; i++) {
    const y = 1 - 2 * i / 47, r = Math.sqrt(1 - y * y), angle = i * 2.399963;
    const normal = new THREE.Vector3(r * Math.cos(angle), y, r * Math.sin(angle));
    let best = -Infinity;
    const tip = new THREE.Vector3();
    for (let j = 0; j < vertices.count; j++) {
      point.fromBufferAttribute(vertices, j);
      const reach = normal.dot(point);
      if (reach > best) { best = reach; tip.copy(point); }
    }
    tips.push(tip.addScaledVector(normal, .14));
  }
  const crownHull = new ConvexGeometry(tips);
  geometries.push(crownHull);
  const time = { value: 0 };
  const staticBatches = new Set<FoliageBatch>();
  const liveChunks = new Set<{ handle: FoliageBatch; records: { mesh: THREE.InstancedMesh; matrices: Float32Array; colors: Float32Array; distance: number; count: number; kind: string }[] }>();
  let lastCull = -Infinity, chunksChanged = false;
  const lastPosition = new THREE.Vector3(Infinity, Infinity, Infinity);
  let disposed = false;

  function applyWind(mat: THREE.Material, wind: number, flexibility: number) {
    if (!wind) return;
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uFoliageTime = time;
      shader.vertexShader = `uniform float uFoliageTime;\n${shader.vertexShader}`;
      shader.vertexShader = shader.vertexShader.replace("#include <begin_vertex>", `
        #include <begin_vertex>
        vec4 foliageLocal = vec4(position, 1.0);
        #ifdef USE_INSTANCING
          foliageLocal = instanceMatrix * foliageLocal;
        #endif
        vec3 foliageWorld = (modelMatrix * foliageLocal).xyz;
        float sway = sin(uFoliageTime * 1.1 + foliageWorld.x * .31 + foliageWorld.z * .23)
          + .35 * sin(uFoliageTime * 1.87 + foliageWorld.z * .74);
        float bend = clamp(position.y * ${flexibility.toFixed(3)}, 0.0, 1.0);
        transformed.x += sway * ${wind.toFixed(3)} * bend;
        transformed.z += cos(uFoliageTime * .8 + foliageWorld.x * .27) * ${(.38 * wind).toFixed(3)} * bend;
      `);
    };
    mat.customProgramCacheKey = () => `windborne-solid-leaf-${wind}-${flexibility}`;
  }
  const depthMaterials = new Map<THREE.Material, THREE.MeshDepthMaterial>();
  const material = (wind: number, flexibility: number, castsShadow = false) => {
    const mat = new THREE.MeshLambertMaterial({ color: "#ffffff", vertexColors: true });
    if (!reducedMotion) {
      applyWind(mat, wind, flexibility);
      if (castsShadow) {
        const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
        applyWind(depth, wind, flexibility);
        depthMaterials.set(mat, depth);
      }
    }
    return mat;
  };
  // Shared deformation keeps the branches attached and their moving
  // silhouettes in the sun's depth map aligned with the colour pass.
  const treeMaterial = material(.115, .15, true);
  const shrubMaterial = material(.035, 1, true);
  const grassMaterial = material(.095, 1.5);
  const flowerMaterial = material(.055, 1.1);
  const materials = [treeMaterial, shrubMaterial, grassMaterial, flowerMaterial, ...depthMaterials.values()];
  const dummy = new THREE.Object3D();
  const instanceTint = new THREE.Color();

  function batch(parent: THREE.Object3D, geometry: THREE.BufferGeometry, mat: THREE.Material, points: FoliagePoint[], settings: { scale?: number; lift?: number; shadow?: boolean } = {}) {
    if (!points.length) return null;
    const instances = new THREE.InstancedMesh(geometry, mat, points.length);
    instances.name = `windborne-${geometry === skeleton.geometry ? "branching-trunks" : geometry === grass ? "meadow-blades" : geometry === flowers ? "wildflowers" : "leaf-canopies"}`;
    instances.castShadow = settings.shadow ?? true;
    instances.receiveShadow = true;
    instances.customDepthMaterial = depthMaterials.get(mat);
    for (let i = 0; i < points.length; i++) {
      const point = points[i];
      const seed = random(point.x, point.z);
      dummy.position.set(point.x, point.height + (settings.lift ?? 0), point.z);
      dummy.rotation.set(0, seed * TAU, 0);
      const s = point.scale * (settings.scale ?? 1);
      dummy.scale.set(s * (.84 + random(point.x, point.z + 8) * .38), s, s * (.83 + random(point.x, point.z + 19) * .34));
      dummy.updateMatrix();
      instances.setMatrixAt(i, dummy.matrix);
      instanceTint.setRGB(.91 + seed * .14, .94 + seed * .08, .89 + random(point.z, point.x + 3) * .12);
      instances.setColorAt(i, instanceTint);
    }
    instances.instanceMatrix.needsUpdate = true;
    if (instances.instanceColor) instances.instanceColor.needsUpdate = true;
    instances.computeBoundingSphere();
    parent.add(instances);
    return instances;
  }

  function addChunk(parent: THREE.Object3D, treePoints: FoliagePoint[], shrubPoints: FoliagePoint[], flowerPoints: FoliagePoint[], detail: boolean | number = true, registerCrown?: (matrix: THREE.Matrix4) => void): FoliageBatch {
    let tier = typeof detail === "boolean" ? (detail ? 2 : 0) : detail;
    const owned: THREE.InstancedMesh[] = [];
    const records: { mesh: THREE.InstancedMesh; matrices: Float32Array; colors: Float32Array; distance: number; count: number; kind: string }[] = [];
    const add = (item: THREE.InstancedMesh | null, distance: number, kind: string) => {
      if (!item) return;
      owned.push(item);
      records.push({ mesh: item, matrices: new Float32Array(item.instanceMatrix.array), colors: new Float32Array(item.instanceColor!.array), distance, count: item.count, kind });
    };
    const trunks = batch(parent, tier === 2 ? skeleton.geometry : skeletonFar, treeMaterial, treePoints);
    const canopy = batch(parent, tier === 2 ? leafNear : tier === 1 ? leafMiddle : leafFar, treeMaterial, treePoints);
    if (canopy && registerCrown) {
      parent.updateWorldMatrix(true, false);
      const transform = new THREE.Matrix4();
      for (let i = 0; i < canopy.count; i++) {
        canopy.getMatrixAt(i, transform);
        registerCrown(transform.premultiply(parent.matrixWorld));
      }
    }
    add(trunks, 190, "trunks"); add(canopy, 190, "canopy");
    add(batch(parent, shrub, shrubMaterial, shrubPoints, { scale: .9 }), 115, "shrubs");
    const meadowPoints: FoliagePoint[] = [];
    for (const point of flowerPoints) {
      const count = mobile ? 3 : 4;
      for (let i = 0; i < count; i++) {
        const theta = random(point.x + i * 19, point.z) * TAU;
        const radius = i === 0 ? 0 : .35 + Math.sqrt(random(point.z + i * 13, point.x)) * 1.3;
        const x = point.x + Math.sin(theta) * radius, z = point.z + Math.cos(theta) * radius;
        meadowPoints.push({ x, z, height: groundHeight(x, z) - .01, scale: .68 + random(x + 9, z) * .49 });
      }
    }
    const fieldFlowers = flowerPoints.filter((_point, i) => i % 2 === 0).map((point) => ({ ...point, scale: .74 + random(point.x, point.z + 13) * .47 }));
    add(batch(parent, grass, grassMaterial, meadowPoints, { shadow: false }), mobile ? 70 : 85, "grass");
    add(batch(parent, flowers, flowerMaterial, fieldFlowers, { shadow: false }), mobile ? 58 : 70, "flowers");
    let released = false;
    const handle: FoliageBatch = {
      setDetail(nextTier: number, force = false) {
        if (released || (!force && tier === nextTier)) return;
        if (nextTier >= 0) tier = nextTier;
        if (trunks) trunks.geometry = tier === 2 ? skeleton.geometry : skeletonFar;
        if (canopy) canopy.geometry = tier === 2 ? leafNear : tier === 1 ? leafMiddle : leafFar;
      },
      dispose() {
        if (released) return;
        released = true;
        owned.forEach((item) => { item.removeFromParent(); item.dispose(); });
        owned.length = 0; records.length = 0;
        liveChunks.delete(registration);
      },
    };
    const registration = { handle, records };
    liveChunks.add(registration);
    chunksChanged = true;
    handle.setDetail?.(tier, true);
    return handle;
  }

  function addTree(parent: THREE.Object3D, x: number, y: number, z: number, scale = 1, seed = 0, registerCrown?: (matrix: THREE.Matrix4) => void): FoliageBatch {
    const tree = new THREE.Group();
    tree.name = "windborne-broadleaf-tree";
    tree.position.set(x, y, z);
    tree.rotation.y = random(seed, seed + 19) * TAU;
    parent.add(tree);
    const owned = addChunk(tree, [{ x: 0, z: 0, height: 0, scale }], [], [], true, registerCrown);
    let released = false;
    const resource = {
      dispose() {
        if (released) return;
        released = true;
        owned.dispose();
        tree.removeFromParent();
        staticBatches.delete(resource);
      },
    };
    staticBatches.add(resource);
    return resource;
  }

  return {
    crownHull,
    addTree,
    addChunk,
    update(elapsedSeconds: number, position?: THREE.Vector3) {
      if (disposed) return;
      if (!reducedMotion) time.value = elapsedSeconds;
      if (!position) return;
      const moved = position.distanceToSquared(lastPosition);
      if (!chunksChanged && (moved < .25 || (elapsedSeconds - lastCull < .32 && moved < 25))) return;
      chunksChanged = false;
      lastCull = elapsedSeconds; lastPosition.copy(position);
      for (const { handle, records } of liveChunks) {
        let closestTree = Infinity;
        for (const record of records) {
          const { mesh, matrices, colors, distance, count, kind } = record;
          mesh.parent!.updateWorldMatrix(true, false);
          const e = mesh.parent!.matrixWorld.elements;
          let visible = 0, closest = Infinity;
          for (let i = 0; i < count; i++) {
            const m = i * 16, lx = matrices[m + 12], ly = matrices[m + 13], lz = matrices[m + 14];
            const x = e[0] * lx + e[4] * ly + e[8] * lz + e[12];
            const z = e[2] * lx + e[6] * ly + e[10] * lz + e[14];
            const squared = (x - position.x) ** 2 + (z - position.z) ** 2;
            closest = Math.min(closest, squared);
            if (squared > distance * distance) continue;
            mesh.instanceMatrix.array.set(matrices.subarray(m, m + 16), visible * 16);
            mesh.instanceColor!.array.set(colors.subarray(i * 3, i * 3 + 3), visible * 3);
            visible++;
          }
          mesh.count = visible;
          mesh.visible = visible > 0;
          if (kind === "trunks") closestTree = closest;
          mesh.castShadow = (kind === "trunks" || kind === "canopy" || kind === "shrubs") && closest < 90 * 90;
          mesh.instanceMatrix.needsUpdate = true;
          mesh.instanceColor!.needsUpdate = true;
        }
        handle.setDetail?.(closestTree < 68 * 68 ? 2 : closestTree < 115 * 115 ? 1 : 0);
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const item of Array.from(staticBatches)) item.dispose();
      for (const { handle } of Array.from(liveChunks)) handle.dispose();
      geometries.forEach((geometry) => geometry.dispose());
      materials.forEach((mat) => mat.dispose());
    },
  };
}
