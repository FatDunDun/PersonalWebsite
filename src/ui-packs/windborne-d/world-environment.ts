import { createAirmail } from "./world-airmail";
import { createMeadow } from "./world-meadow";
import skyUrl from "./assets/summer-sky.webp?url";
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { createFoliageResources } from "./world-foliage";
import { createPaintedMaterialFactory } from "./world-materials";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { LANDMARKS, SEA_LEVEL, hash2, noise2, shoreDistance, smoothstep, terrainHeight } from "./terrain.mjs";

type Obstacle = {
  shape: "box" | "cylinder"; x: number; z: number; radius: number;
  minY: number; maxY: number; id: string;
  halfX?: number; halfZ?: number; rotation?: number;
};
type CameraProxy = { object: THREE.Object3D; bounds: THREE.Box3 };
type Chunk = { group: THREE.Group; collisionGroup: THREE.Group; ground: THREE.PlaneGeometry; obstacles: Obstacle[]; crowns: CameraProxy[]; disposeFoliage: () => void };
type PointXZ = { x: number; z: number };

// A small horizontal index of the upward-facing, transformed triangles of the
// plaza, road and individual stones. The same baked vertices are used by the
// renderer, including the bevels and gaps between adjacent flagstones.
function indexWalkableTriangles(cellWidth: number) {
  type Triangle = { x: number; y: number; z: number; ux: number; uz: number; uy: number; vx: number; vz: number; vy: number; inverseArea: number };
  const bins = new Map<string, Triangle[]>();
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const cell = (value: number) => Math.floor(value / cellWidth);
  return {
    add(geometry: THREE.BufferGeometry, matrix?: THREE.Matrix4) {
      const position = geometry.getAttribute("position");
      const indices = geometry.getIndex();
      const count = indices ? indices.count : position.count;
      for (let i = 0; i < count; i += 3) {
        a.fromBufferAttribute(position, indices ? indices.getX(i) : i);
        b.fromBufferAttribute(position, indices ? indices.getX(i + 1) : i + 1);
        c.fromBufferAttribute(position, indices ? indices.getX(i + 2) : i + 2);
        if (matrix) { a.applyMatrix4(matrix); b.applyMatrix4(matrix); c.applyMatrix4(matrix); }
        const minX = cell(Math.min(a.x, b.x, c.x)), maxX = cell(Math.max(a.x, b.x, c.x));
        const minZ = cell(Math.min(a.z, b.z, c.z)), maxZ = cell(Math.max(a.z, b.z, c.z));
        b.sub(a); c.sub(a);
        const area = b.x * c.z - b.z * c.x;
        if (area >= -1e-10) continue;
        const tri = { x: a.x, y: a.y, z: a.z, ux: b.x, uz: b.z, uy: b.y, vx: c.x, vz: c.z, vy: c.y, inverseArea: 1 / area };
        for (let ix = minX; ix <= maxX; ix++) for (let iz = minZ; iz <= maxZ; iz++) {
          const key = `${ix}:${iz}`;
          const bucket = bins.get(key);
          if (bucket) bucket.push(tri); else bins.set(key, [tri]);
        }
      }
    },
    height(x: number, z: number, ground: number) {
      const triangles = bins.get(`${cell(x)}:${cell(z)}`);
      if (!triangles) return ground;
      for (const t of triangles) {
        const dx = x - t.x, dz = z - t.z;
        const u = (dx * t.vz - dz * t.vx) * t.inverseArea;
        const v = (t.ux * dz - t.uz * dx) * t.inverseArea;
        if (u >= -1e-7 && v >= -1e-7 && u + v <= 1 + 1e-7) ground = Math.max(ground, t.y + t.uy * u + t.vy * v);
      }
      return ground;
    },
    clear() { bins.clear(); },
  };
}

/** A continuous, streamed coastal world. All silhouettes below are real geometry. */
export function createEnvironment(scene: THREE.Scene, options: { mobile: boolean; reducedMotion: boolean }) {
  const { mobile, reducedMotion } = options;
  const root = new THREE.Group();
  root.name = "windborne-environment";
  scene.add(root);
  // Layer 1 is reserved for low-detail solid camera occluders. These are never
  // rendered by the world camera (layer 0), and never depend on decorative
  // windows, leaves or the material-batched village meshes.
  const collisionRoot = new THREE.Group();
  collisionRoot.name = "windborne-solid-colliders";
  collisionRoot.layers.set(1);
  scene.add(collisionRoot);
  const staticCollisionRoot = new THREE.Group();
  staticCollisionRoot.layers.set(1);
  collisionRoot.add(staticCollisionRoot);
  scene.background = new THREE.Color("#8bc5e0");
  scene.fog = new THREE.FogExp2("#a8c9c2", mobile ? .0048 : .0043);
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  const staticObstacles: Obstacle[] = [];
  const staticInstances: THREE.InstancedMesh[] = [];
  const staticFoliage: { dispose(): void }[] = [];
  const chunks = new Map<string, Chunk>();
  const chunkSize = 96;
  const chunkRadius = 4;
  const segments = mobile ? 24 : 32;
  const groundSpacing = chunkSize / segments;
  const paving = indexWalkableTriangles(.5);
  const islands = indexWalkableTriangles(16);
  let chunkX = Infinity, chunkZ = Infinity;
  let disposed = false;
  const palette = {
    grass: new THREE.Color("#61a05d"), meadow: new THREE.Color("#afc960"),
    warmGrass: new THREE.Color("#d1bd69"), darkGrass: new THREE.Color("#336f56"),
    sand: new THREE.Color("#e6cf96"), shallow: new THREE.Color("#a9c9ac"),
  };
  const painted = createPaintedMaterialFactory({ mobile });
  const material = painted.material;
  const geometry = <T extends THREE.BufferGeometry>(value: T): T => { geometries.add(value); return value; };
  const box = geometry(new THREE.BoxGeometry(1, 1, 1));
  const softBox = geometry(new RoundedBoxGeometry(1, 1, 1, 1, .035));
  const flagstonePoints = [[-.50, -.34], [-.26, -.49], [.28, -.46], [.50, -.21], [.47, .30], [.20, .49], [-.34, .43], [-.48, .15]];
  const flagstoneVertices: number[] = [], flagstoneIndices: number[] = [];
  for (const [inset, y] of [[1, -.5], [1, .12], [.86, .5]]) {
    for (const [x, z] of flagstonePoints) flagstoneVertices.push(x * inset, y, z * inset);
  }
  flagstoneVertices.push(0, .5, 0);
  for (let i = 0; i < 8; i++) {
    const next = (i + 1) % 8;
    for (let ring = 0; ring < 2; ring++) {
      const a = ring * 8 + i, b = ring * 8 + next;
      flagstoneIndices.push(a, a + 8, b, b, a + 8, b + 8);
    }
    flagstoneIndices.push(24, 16 + next, 16 + i);
  }
  const flagstone = new THREE.BufferGeometry();
  flagstone.setAttribute("position", new THREE.Float32BufferAttribute(flagstoneVertices, 3));
  flagstone.setIndex(flagstoneIndices);
  const cobbleBox = geometry(flagstone.toNonIndexed());
  cobbleBox.computeVertexNormals(); flagstone.dispose();
  const sphere = geometry(new THREE.IcosahedronGeometry(1, 1));
  const cylinder = geometry(new THREE.CylinderGeometry(1, 1, 1, 16));
  const collisionCylinder = geometry(new THREE.CylinderGeometry(1, 1, 1, 12));
  const collisionMaterial = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  materials.add(collisionMaterial);
  let colliderSerial = 0;
  const colliderPoint = new THREE.Vector3();
  const colliderQuaternion = new THREE.Quaternion();
  const colliderScale = new THREE.Vector3();
  const colliderEuler = new THREE.Euler(0, 0, 0, "YXZ");
  function cameraProxy(parent: THREE.Object3D, shape: "box" | "cylinder", x: number, y: number, z: number, sx: number, sy: number, sz: number, rx = 0, ry = 0, rz = 0) {
    parent.updateWorldMatrix(true, false);
    const local = new THREE.Object3D();
    local.position.set(x, y, z); local.scale.set(sx, sy, sz); local.rotation.set(rx, ry, rz); local.updateMatrix();
    const proxy = new THREE.Mesh(shape === "box" ? box : collisionCylinder, collisionMaterial);
    proxy.name = `solid:${colliderSerial}`;
    proxy.matrixAutoUpdate = false;
    proxy.matrix.multiplyMatrices(parent.matrixWorld, local.matrix);
    proxy.matrixWorld.copy(proxy.matrix);
    proxy.layers.set(1);
    staticCollisionRoot.add(proxy);
    return proxy;
  }
  // The physical footprint is an oriented rectangle, not a house-centre
  // circle. Heights are world heights so tables, steps and overhead roofs are
  // handled by the same movement solver as terrain.
  function solidBox(parent: THREE.Object3D, x: number, y: number, z: number, width: number, height: number, depth: number, rotation = 0, id = "box", addCamera = true) {
    parent.updateWorldMatrix(true, false);
    colliderPoint.set(x, y, z).applyMatrix4(parent.matrixWorld);
    parent.matrixWorld.decompose(new THREE.Vector3(), colliderQuaternion, colliderScale);
    colliderEuler.setFromQuaternion(colliderQuaternion, "YXZ");
    const halfX = width * Math.abs(colliderScale.x) / 2, halfZ = depth * Math.abs(colliderScale.z) / 2;
    const halfY = height * Math.abs(colliderScale.y) / 2;
    const obstacle: Obstacle = {
      shape: "box", x: colliderPoint.x, z: colliderPoint.z, halfX, halfZ,
      rotation: colliderEuler.y + rotation, radius: Math.hypot(halfX, halfZ),
      minY: colliderPoint.y - halfY, maxY: colliderPoint.y + halfY, id: `${id}:${++colliderSerial}`,
    };
    staticObstacles.push(obstacle);
    if (addCamera) cameraProxy(parent, "box", x, y, z, width, height, depth, 0, rotation, 0);
    return obstacle;
  }
  function solidCylinder(parent: THREE.Object3D, x: number, y: number, z: number, radius: number, height: number, id = "cylinder") {
    parent.updateWorldMatrix(true, false);
    colliderPoint.set(x, y, z).applyMatrix4(parent.matrixWorld);
    parent.matrixWorld.decompose(new THREE.Vector3(), colliderQuaternion, colliderScale);
    const worldRadius = radius * Math.max(Math.abs(colliderScale.x), Math.abs(colliderScale.z)), halfY = height * Math.abs(colliderScale.y) / 2;
    staticObstacles.push({ shape: "cylinder", x: colliderPoint.x, z: colliderPoint.z, radius: worldRadius, minY: colliderPoint.y - halfY, maxY: colliderPoint.y + halfY, id: `${id}:${++colliderSerial}` });
    cameraProxy(parent, "cylinder", x, y, z, radius, height, radius);
  }
  // A sloped roof gets narrow physical strips instead of a huge solid cuboid
  // beneath its eaves. The camera uses the actual inclined box transform.
  function solidSlopeX(parent: THREE.Object3D, x: number, y: number, z: number, width: number, thickness: number, depth: number, tilt: number, id: string) {
    const projected = width * Math.cos(tilt), rise = width * Math.sin(tilt);
    const count = Math.max(3, Math.ceil(Math.abs(projected) / .30));
    for (let i = 0; i < count; i++) {
      const t = (i + .5) / count - .5;
      solidBox(parent, x + t * projected, y + t * rise, z, Math.abs(projected) / count + thickness * Math.abs(Math.sin(tilt)), thickness * Math.abs(Math.cos(tilt)) + Math.abs(rise) / count, depth, 0, id, false);
    }
    cameraProxy(parent, "box", x, y, z, width, thickness, depth, 0, 0, tilt);
  }
  function solidSlopeZ(parent: THREE.Object3D, x: number, y: number, z: number, width: number, thickness: number, depth: number, tilt: number, id: string) {
    const projected = depth * Math.cos(tilt), rise = -depth * Math.sin(tilt);
    const count = Math.max(3, Math.ceil(Math.abs(projected) / .30));
    for (let i = 0; i < count; i++) {
      const t = (i + .5) / count - .5;
      solidBox(parent, x, y + t * rise, z + t * projected, width, thickness * Math.abs(Math.cos(tilt)) + Math.abs(rise) / count, Math.abs(projected) / count + thickness * Math.abs(Math.sin(tilt)), 0, id, false);
    }
    cameraProxy(parent, "box", x, y, z, width, thickness, depth, tilt, 0, 0);
  }
  const cone = geometry(new THREE.ConeGeometry(1, 1, 16));
  const groundMaterial = painted.material("#ffffff", { vertexColors: true }, "meadow");
  const cream = material("#fff0ce");
  const plaster = material("#f0c992");
  const peach = material("#e2ab7e");
  const roofRed = material("#b84431");
  const roofBlue = material("#397f85");
  const roofRedTiles = material("#cc6842");
  const roofBlueTiles = material("#54959a");
  const darkWood = painted.material("#584d39", {}, "wood");
  const wood = painted.material("#92734e", {}, "wood");
  const paleWood = painted.material("#d4b37c", {}, "wood");
  const windowGlass = material("#355f62");
  const amber = material("#ebce86");
  const stone = material("#a89f85");
  const shutter = material("#397c70");
  const terracotta = material("#bb7960");
  const pavingStone = material("#c9bc98");
  const pavingWarm = material("#d7c7a0");
  const pavingCool = material("#b9b69f");
  const leaf = material("#719c70");
  const leafLight = material("#92af77");
  const bush = material("#91ad78");
  const blossom = material("#ecd7ad");
  const flowerPink = material("#d79b8d");
  const sailMaterial = material("#eee0ba", { side: THREE.DoubleSide });
  const meshes: THREE.Mesh[] = [];
  const foliage = createFoliageResources({ mobile, reducedMotion, groundHeight: walkSurfaceHeight });
  function crownProxy(parent: THREE.Group, transform: THREE.Matrix4) {
    const object = new THREE.Mesh(foliage.crownHull, collisionMaterial);
    object.layers.set(1);
    object.matrixAutoUpdate = false;
    object.matrix.copy(transform);
    parent.add(object);
    object.updateMatrixWorld(true);
    return { object, bounds: new THREE.Box3().setFromObject(object) };
  }
  const roofSun = material("#de8052");
  const roofPatina = material("#aa4b37");
  const tealSun = material("#75a292");
  const linen = material("#f2e4bd", { side: THREE.DoubleSide });
  const deepGlass = material("#203e40");
  const iron = material("#364e49");
  const lemon = material("#e7c779");

  const mesh = (parent: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, sx = 1, sy = sx, sz = sx) => {
    const item = new THREE.Mesh(geo, mat);
    item.position.set(x, y, z);
    item.scale.set(sx, sy, sz);
    item.castShadow = true;
    item.receiveShadow = true;
    parent.add(item);
    meshes.push(item);
    return item;
  };
  const beam = (parent: THREE.Object3D, a: THREE.Vector3, b: THREE.Vector3, radius: number, mat = wood) => {
    const item = mesh(parent, cylinder, mat, (a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2, radius, a.distanceTo(b), radius);
    item.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
    return item;
  };
  const solidBeam = (parent: THREE.Object3D, a: THREE.Vector3, b: THREE.Vector3, radius: number, id: string) => {
    const dx = b.x - a.x, dz = b.z - a.z, horizontal = Math.hypot(dx, dz), tilt = -Math.atan2(dz, dx);
    const count = Math.max(1, Math.ceil(horizontal / .5));
    for (let i = 0; i < count; i++) {
      const t = (i + .5) / count;
      solidBox(parent, a.x + dx * t, a.y + (b.y - a.y) * t, a.z + dz * t, horizontal / count + radius * 2, Math.abs(b.y - a.y) / count + radius * 2, radius * 2, tilt, id, false);
    }
    parent.updateWorldMatrix(true, false);
    const local = new THREE.Object3D();
    local.position.copy(a).add(b).multiplyScalar(.5);
    local.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
    local.scale.set(radius, a.distanceTo(b), radius); local.updateMatrix();
    const proxy = new THREE.Mesh(collisionCylinder, collisionMaterial);
    proxy.matrixAutoUpdate = false; proxy.matrix.multiplyMatrices(parent.matrixWorld, local.matrix); proxy.matrixWorld.copy(proxy.matrix); proxy.layers.set(1);
    staticCollisionRoot.add(proxy);
  };

  const hemi = new THREE.HemisphereLight("#d3e7ff", "#9ca387", 1.46);
  root.add(hemi);
  const sunlight = new THREE.DirectionalLight("#fff0cf", 3.05);
  sunlight.position.set(-75, 110, 65);
  sunlight.castShadow = true;
  sunlight.shadow.mapSize.set(mobile ? 1024 : 2048, mobile ? 1024 : 2048);
  const shadowRange = mobile ? 32 : 44;
  Object.assign(sunlight.shadow.camera, { left: -shadowRange, right: shadowRange, top: shadowRange, bottom: -shadowRange, near: 1, far: 280 });
  sunlight.shadow.bias = -.0007;
  sunlight.shadow.normalBias = .025;
  sunlight.shadow.radius = 3;
  root.add(sunlight, sunlight.target);

  const panorama = new THREE.TextureLoader().load(skyUrl);
  panorama.colorSpace = THREE.SRGBColorSpace;
  panorama.wrapS = THREE.MirroredRepeatWrapping;
  textures.add(panorama);
  const skyMaterial = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, toneMapped: false,
    uniforms: { panorama: { value: panorama } },
    vertexShader: `varying vec3 ray;
      void main(){ray=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader: `uniform sampler2D panorama;varying vec3 ray;
      void main(){
        vec3 d=normalize(ray);
        // Sample a mirrored cylindrical painting twice for a seamless full turn.
        float u=atan(d.x,d.z)/3.14159265+1.22;
        float v=.281+asin(clamp(d.y,-1.,1.))*.83;
        vec3 sky=texture2D(panorama,vec2(u,clamp(v,.06,.996))).rgb;
        sky=mix(sky,vec3(.012,.115,.38),smoothstep(.83,1.3,v));
        sky=mix(vec3(.246,.554,.608),sky,smoothstep(-.018,.022,d.y));
        gl_FragColor=vec4(sky,1.);
        #include <colorspace_fragment>
      }`
  });
  materials.add(skyMaterial);
  const sky = new THREE.Mesh(geometry(new THREE.SphereGeometry(490,48,24)),skyMaterial);
  sky.renderOrder=-10; sky.frustumCulled=false;root.add(sky);
  const airmail=createAirmail();
  root.add(airmail.group);

  const potGeometry = geometry(new THREE.LatheGeometry([
    new THREE.Vector2(.19, 0), new THREE.Vector2(.23, .04), new THREE.Vector2(.30, .52),
    new THREE.Vector2(.35, .54), new THREE.Vector2(.35, .63), new THREE.Vector2(.28, .63),
    new THREE.Vector2(.27, .55),
  ], 16));
  const rimGeometry = geometry(new THREE.TorusGeometry(1, .09, 6, 24));
  const tileGeometry = geometry(new THREE.BufferGeometry());
  const tileVertices: number[] = [], tileIndices: number[] = [];
  // Shallow convex barrel tiles catch sunlight along curved lips. Their
  // geometry is shared; only their transforms and sun-faded colours vary.
  for (let ix = 0; ix <= 2; ix++) for (let iz = 0; iz <= 6; iz++) {
    const zz = iz / 6 * 2 - 1;
    tileVertices.push(ix / 2 - .5, Math.cos(zz * Math.PI / 2) * .16 + (ix === 2 ? .035 : 0), zz * .5);
  }
  for (let ix = 0; ix < 2; ix++) for (let iz = 0; iz < 6; iz++) {
    const a = ix * 7 + iz; tileIndices.push(a, a + 1, a + 7, a + 7, a + 1, a + 8);
  }
  tileGeometry.setAttribute("position", new THREE.Float32BufferAttribute(tileVertices, 3));
  tileGeometry.setIndex(tileIndices); tileGeometry.computeVertexNormals();

  function flowerPot(parent: THREE.Object3D, x: number, y: number, z: number, scale = 1) {
    solidCylinder(parent, x, y + .31 * scale, z, .35 * scale, .63 * scale, "flower-pot");
    mesh(parent, potGeometry, terracotta, x, y, z, scale);
    mesh(parent, cylinder, darkWood, x, y + .55 * scale, z, .27 * scale, .025 * scale, .27 * scale);
    for (let j = 0; j < 7; j++) {
      const angle = j * 2.4, r = .12 + (j % 3) * .075;
      beam(parent, new THREE.Vector3(x, y + .52 * scale, z), new THREE.Vector3(x + Math.sin(angle) * r * scale, y + (.82 + j % 3 * .12) * scale, z + Math.cos(angle) * r * scale), .018 * scale, leaf);
      mesh(parent, sphere, leaf, x + Math.sin(angle) * r * scale, y + .75 * scale, z + Math.cos(angle) * r * scale, .15 * scale, .08 * scale, .07 * scale).rotation.z = angle;
      for (let petal = 0; petal < 4; petal++) {
        const a = petal * Math.PI / 2;
        mesh(parent, sphere, j % 2 ? flowerPink : blossom, x + (Math.sin(angle) * r + Math.sin(a) * .07) * scale, y + (.9 + j % 3 * .12) * scale, z + (Math.cos(angle) * r + Math.cos(a) * .07) * scale, .08 * scale, .045 * scale, .08 * scale);
      }
    }
  }

  function lantern(parent: THREE.Object3D, x: number, y: number, z: number) {
    mesh(parent, softBox, iron, x, y + .52, z - .18, .14, .7, .12);
    beam(parent, new THREE.Vector3(x, y + .77, z - .2), new THREE.Vector3(x, y + .85, z + .35), .035, iron);
    const ring = mesh(parent, rimGeometry, iron, x, y + .63, z + .35, .12); ring.rotation.y = Math.PI / 2;
    mesh(parent, softBox, amber, x, y + .23, z + .35, .31, .43, .31);
    mesh(parent, cone, iron, x, y + .53, z + .35, .29, .19, .29);
    mesh(parent, softBox, iron, x, y - .03, z + .35, .39, .09, .39);
    for (const dx of [-.17, .17]) for (const dz of [-.17, .17]) mesh(parent, cylinder, iron, x + dx, y + .23, z + .35 + dz, .018, .47, .018);
  }

  function barrel(parent: THREE.Object3D, x: number, y: number, z: number, scale = 1) {
    solidCylinder(parent, x, y + .56 * scale, z, .48 * scale, 1.12 * scale, "barrel");
    const barrelGeo = geometry(new THREE.LatheGeometry([
      new THREE.Vector2(.36, 0), new THREE.Vector2(.42, .12), new THREE.Vector2(.48, .55),
      new THREE.Vector2(.45, 1.0), new THREE.Vector2(.36, 1.12),
    ], 14));
    mesh(parent, barrelGeo, wood, x, y, z, scale);
    for (const h of [.16, .92]) {
      const band = mesh(parent, rimGeometry, iron, x, y + h * scale, z, .435 * scale, .435 * scale, .435 * scale); band.rotation.x = Math.PI / 2;
    }
    mesh(parent, cylinder, paleWood, x, y + 1.12 * scale, z, .36 * scale, .035 * scale, .36 * scale);
    for (let i = 0; i < 12; i++) {
      const a = i / 12 * Math.PI * 2;
      beam(parent, new THREE.Vector3(x + Math.sin(a) * .38 * scale, y + .08 * scale, z + Math.cos(a) * .38 * scale), new THREE.Vector3(x + Math.sin(a) * .38 * scale, y + 1.08 * scale, z + Math.cos(a) * .38 * scale), .012 * scale, darkWood);
    }
  }

  function roofSurface(parent: THREE.Object3D, width: number, depth: number, y: number, roofHeight: number, blue: boolean) {
    const half = width / 2 + .65, slope = Math.atan2(roofHeight, half), length = Math.hypot(half, roofHeight);
    const roofBase = blue ? roofBlue : roofRed;
    const variants = blue ? [roofBlue, roofBlueTiles, tealSun] : [roofRed, roofRedTiles, roofSun, roofPatina];
    for (const side of [-1, 1]) {
      const plane = mesh(parent, softBox, roofBase, side * half / 2, y + roofHeight / 2, 0, length + .2, .15, depth + 1.25);
      plane.rotation.z = -side * slope;
      solidSlopeX(parent, side * half / 2, y + roofHeight / 2, 0, length + .2, .20, depth + 1.25, -side * slope, "roof");
      const rows = Math.ceil(length / .64), columns = Math.ceil((depth + 1.25) / .40);
      for (let row = 0; row < rows; row++) for (let col = 0; col < columns; col++) {
        const local = (row + .5) * length / rows, rx = side * local * Math.cos(slope), rz = -(depth + 1.25) / 2 + (col + .5) * (depth + 1.25) / columns;
        const fade = hash2(row + width * 3, col + depth * 7 + side * 50);
        const tile = mesh(parent, tileGeometry, variants[Math.floor(fade * variants.length)], rx, y + roofHeight - local * Math.sin(slope) + .09, rz, length / rows + .09, .55, (depth + 1.25) / columns + .025);
        tile.rotation.z = -side * slope;
      }
      // Exposed fascia boards and curved eave tails give each roof a thickness.
      const fascia = mesh(parent, softBox, darkWood, side * half, y - .06, 0, .16, .27, depth + 1.5);
      fascia.rotation.z = -side * .07;
      for (const zz of [-depth / 2 - .68, depth / 2 + .68]) beam(parent, new THREE.Vector3(0, y + roofHeight + .02, zz), new THREE.Vector3(side * half, y - .03, zz), .075, paleWood);
      for (let rafter = 0; rafter < 5; rafter++) mesh(parent, softBox, wood, side * (width / 2 - .05), y - .27, (rafter - 2) * depth / 4, .2, .5, .18).rotation.z = side * -.35;
    }
    const ridge = mesh(parent, cylinder, blue ? roofBlueTiles : roofRedTiles, 0, y + roofHeight + .14, 0, .17, depth + 1.55, .17);
    ridge.rotation.x = Math.PI / 2;
    for (const zz of [-depth / 2 - .7, depth / 2 + .7]) mesh(parent, sphere, roofBase, 0, y + roofHeight + .14, zz, .2);
  }

  function makeBuilding(x: number, z: number, width: number, depth: number, height: number, rotation: number, color = plaster, roof = roofRed, variant = 0) {
    const group = new THREE.Group();
    group.position.set(x, terrainHeight(x, z), z); group.rotation.y = rotation; root.add(group);
    const front = depth / 2, wallBase = .46, eave = height + wallBase, roofHeight = width * (variant === 2 ? .39 : .32);
    solidBox(group, 0, eave / 2, 0, width + .25, eave, depth + .25, 0, "closed-house");
    // Seal the attic gable with a stepped solid envelope. The front doors are
    // reading entrances; these houses have no explorable hollow interior.
    const gableSlices = Math.ceil(width / .35);
    for (let slice = 0; slice < gableSlices; slice++) {
      const xx = -width / 2 + (slice + .5) * width / gableSlices;
      const peak = roofHeight * Math.max(0, 1 - (Math.abs(xx) + width / gableSlices / 2) / (width / 2));
      if (peak > .01) solidBox(group, xx, eave + peak / 2, 0, width / gableSlices + .015, peak, depth, 0, "closed-attic");
    }
    mesh(group, softBox, stone, 0, .20, 0, width + .25, .4, depth + .25);
    // Four thick walls, with genuine apertures in the facade. The dark reveal
    // sits behind the plaster plane instead of pasting a square onto a box.
    const facade = new THREE.Shape();
    facade.moveTo(-width / 2, wallBase); facade.lineTo(width / 2, wallBase); facade.lineTo(width / 2, eave);
    facade.lineTo(0, eave + roofHeight); facade.lineTo(-width / 2, eave); facade.closePath();
    const windows: { x: number; y: number; width: number; height: number; arch?: boolean }[] = [
      { x: -width * .29, y: height * .65 + .46, width: 1.25, height: 1.5 },
      { x: width * .29, y: height * .65 + .46, width: 1.25, height: 1.5 },
    ];
    const hole = (wx: number, wy: number, w: number, h: number) => {
      const p = new THREE.Path(); p.moveTo(wx - w / 2, wy - h / 2); p.lineTo(wx - w / 2, wy + h / 2); p.lineTo(wx + w / 2, wy + h / 2); p.lineTo(wx + w / 2, wy - h / 2); p.closePath(); facade.holes.push(p);
    };
    windows.forEach(w => hole(w.x, w.y, w.width, w.height));
    const atticY = eave + roofHeight * .38;
    const atticHole = new THREE.Path();
    atticHole.absarc(0, atticY, .48, 0, Math.PI * 2, true);
    facade.holes.push(atticHole);
    hole(0, 1.59, 1.36, 2.26);
    const facadeGeo = geometry(new THREE.ExtrudeGeometry(facade, { depth: .32, bevelEnabled: true, bevelSize: .035, bevelThickness: .035, bevelSegments: 2, curveSegments: 8 }));
    mesh(group, facadeGeo, color, 0, 0, front - .29);
    mesh(group, softBox, color, 0, height / 2 + wallBase, -depth / 2 + .16, width, height, .32);
    for (const side of [-1, 1]) mesh(group, softBox, color, side * (width / 2 - .17), height / 2 + wallBase, 0, .34, height, depth - .38);
    const rearGableGeo = geometry(new THREE.BufferGeometry());
    rearGableGeo.setAttribute("position", new THREE.Float32BufferAttribute([-width / 2, eave, -depth / 2, 0, eave + roofHeight, -depth / 2, width / 2, eave, -depth / 2], 3)); rearGableGeo.computeVertexNormals(); mesh(group, rearGableGeo, color, 0, 0, 0);
    roofSurface(group, width, depth, eave + .04, roofHeight, roof === roofBlue);
    const atticGlass = mesh(group, cylinder, deepGlass, 0, atticY, front - .20, .49, .08, .49);
    atticGlass.rotation.x = Math.PI / 2;
    mesh(group, rimGeometry, paleWood, 0, atticY, front + .055, .50);
    mesh(group, softBox, cream, 0, atticY, front + .09, .055, .92, .07);
    mesh(group, softBox, cream, 0, atticY, front + .09, .92, .055, .07);
    for (const side of [-1, 1]) {
      mesh(group, softBox, wood, side * (width / 2 - .08), height / 2 + wallBase, front + .05, .16, height, .2);
      beam(group, new THREE.Vector3(side * width / 2, eave + .03, front + .07), new THREE.Vector3(0, eave + roofHeight, front + .07), .065, darkWood);
      if (variant === 2) beam(group, new THREE.Vector3(side * width * .43, height * .59, front + .08), new THREE.Vector3(side * .7, eave - .09, front + .08), .06, wood);
      // Side windows keep the house readable when circling it.
      for (const zz of [-depth * .23, depth * .23]) {
        mesh(group, softBox, darkWood, side * (width / 2 + .025), height * .62, zz, .08, 1.4, 1.15);
        mesh(group, softBox, windowGlass, side * (width / 2 + .075), height * .62, zz, .035, 1.2, .95);
        mesh(group, softBox, cream, side * (width / 2 + .10), height * .62, zz, .05, 1.2, .055);
        mesh(group, softBox, cream, side * (width / 2 + .10), height * .62, zz, .05, .055, .95);
      }
    }
    mesh(group, softBox, wood, 0, eave - .05, front + .08, width, .16, .18);
    for (let sx = -width / 2 + .4; sx < width / 2; sx += .74) {
      mesh(group, cobbleBox, hash2(sx, width) > .5 ? pavingWarm : stone, sx, .30, front + .04, .69, .44, .30);
    }
    for (const w of windows) {
      mesh(group, softBox, deepGlass, w.x, w.y, front - .23, w.width + .03, w.height + .03, .06);
      mesh(group, softBox, windowGlass, w.x, w.y, front - .19, w.width - .17, w.height - .17, .025);
      for (const dx of [-1, 1]) mesh(group, softBox, cream, w.x + dx * (w.width / 2 + .035), w.y, front + .025, .13, w.height + .22, .15);
      for (const dy of [-1, 1]) mesh(group, softBox, cream, w.x, w.y + dy * (w.height / 2 + .035), front + .025, w.width + .27, .13, .15);
      mesh(group, softBox, paleWood, w.x, w.y, front - .10, .055, w.height, .07);
      mesh(group, softBox, paleWood, w.x, w.y + .16, front - .10, w.width, .065, .07);
      // A narrow glass glint and a visible deep sill add a material cue.
      const glint = mesh(group, softBox, tealSun, w.x - .29, w.y + .37, front - .11, .075, .55, .012); glint.rotation.z = -.36;
      mesh(group, softBox, paleWood, w.x, w.y - w.height / 2 - .12, front + .16, w.width + .4, .18, .54);
      for (const side of [-1, 1]) {
        const pane = new THREE.Group(); pane.position.set(w.x + side * (w.width / 2 + .16), w.y, front + .06); pane.rotation.y = side * -.22; group.add(pane);
        mesh(pane, softBox, shutter, side * .24, 0, 0, .48, w.height + .06, .1);
        for (let slat = 0; slat < 7; slat++) mesh(pane, softBox, tealSun, side * .24, -.57 + slat * .19, .07, .40, .045, .035).rotation.x = -.24;
        for (const dy of [-.5, .5]) mesh(pane, softBox, iron, side * .23, dy, .1, .4, .035, .035);
      }
      mesh(group, softBox, wood, w.x, w.y - w.height / 2 - .35, front + .21, w.width + .12, .32, .48);
      for (let f = 0; f < 5; f++) {
        mesh(group, sphere, leaf, w.x - .48 + f * .24, w.y - w.height / 2 - .12, front + .23, .25, .22, .20);
        mesh(group, sphere, f % 2 ? flowerPink : blossom, w.x - .48 + f * .24, w.y - w.height / 2 + .07, front + .26, .115, .08, .11);
      }
    }
    mesh(group, softBox, darkWood, 0, 1.54, front - .15, 1.38, 2.2, .15);
    for (let plank = -2; plank <= 2; plank++) mesh(group, softBox, plank % 2 ? wood : paleWood, plank * .238, 1.54, front - .05, .226, 2.12, .09);
    for (const dx of [-.79, .79]) mesh(group, softBox, cream, dx, 1.55, front + .04, .19, 2.35, .25);
    mesh(group, softBox, cream, 0, 2.78, front + .04, 1.78, .23, .25);
    mesh(group, softBox, shutter, 0, 2.33, front + .015, .76, .42, .075);
    mesh(group, sphere, amber, .41, 1.5, front + .06, .062);
    mesh(group, softBox, stone, 0, .18, front + .55, 2.5, .36, 1.1);
    mesh(group, softBox, pavingWarm, 0, .36, front + .24, 1.9, .16, .75);
    solidBox(group, 0, .18, front + .55, 2.5, .36, 1.1, 0, "door-step");
    solidBox(group, 0, .36, front + .24, 1.9, .16, .75, 0, "door-step");
    lantern(group, -1.15, 2.47, front + .10);
    // The tall cottages have a second, lived-in layer at street level.
    // Their shutters, shelves and little objects remain readable close up.
    if (variant === 2) {
      const wx = -width * .29, wy = 1.72;
      mesh(group, softBox, darkWood, wx, wy, front + .02, 1.45, 1.38, .10);
      mesh(group, softBox, deepGlass, wx, wy, front + .08, 1.22, 1.15, .06);
      for (const dx of [-.65, .65]) mesh(group, softBox, cream, wx + dx, wy, front + .14, .11, 1.42, .14);
      for (const dy of [-.64, .64]) mesh(group, softBox, cream, wx, wy + dy, front + .14, 1.42, .10, .14);
      mesh(group, softBox, paleWood, wx, wy, front + .13, .06, 1.24, .09);
      mesh(group, softBox, paleWood, wx, wy + .15, front + .13, 1.28, .06, .09);
      for (const dx of [-.97, .97]) {
        mesh(group, softBox, shutter, wx + dx, wy, front + .11, .44, 1.38, .11);
        for (let slat = 0; slat < 6; slat++) mesh(group, softBox, tealSun, wx + dx, wy - .49 + slat * .20, front + .19, .36, .045, .035);
      }
      mesh(group, softBox, paleWood, wx, wy - .79, front + .25, 1.6, .18, .50);
      flowerPot(group, wx - .30, wy - .70, front + .24, .45);
    } else if (variant === 1) {
      const wx = width * .27;
      mesh(group, softBox, darkWood, wx, 1.86, front + .015, 2.14, 1.64, .10);
      mesh(group, softBox, deepGlass, wx, 1.86, front + .075, 1.93, 1.43, .035);
      for (const dx of [-1.02, 0, 1.02]) mesh(group, softBox, paleWood, wx + dx, 1.86, front + .13, .07, 1.60, .10);
      for (const dy of [-.77, .03, .77]) mesh(group, softBox, paleWood, wx, 1.86 + dy, front + .13, 2.13, .075, .10);
      for (let book = 0; book < 8; book++) {
        const item = mesh(group, softBox, book % 3 === 0 ? roofRed : book % 3 === 1 ? shutter : cream,
          wx - .79 + book * .22, 1.45 + (book % 3) * .035, front + .16, .12, .35 + (book % 3) * .07, .14);
        item.rotation.z = (book % 3 - 1) * .07;
      }
    }
    // Tapered chimney, flue, and small exposed brick courses.
    mesh(group, softBox, color, -width * .28, eave + roofHeight * .7, -depth * .18, .78, 2.65, .83);
    solidBox(group, -width * .28, eave + roofHeight * .7 + .08, -depth * .18, .98, 2.92, 1.03, 0, "chimney");
    mesh(group, softBox, stone, -width * .28, eave + roofHeight * .7 + 1.31, -depth * .18, .98, .23, 1.03);
    mesh(group, softBox, darkWood, -width * .28, eave + roofHeight * .7 + 1.44, -depth * .18, .54, .025, .57);
    for (let i = 0; i < 5; i++) mesh(group, softBox, i % 2 ? terracotta : roofRedTiles, -width * .28 + (i % 2 ? .13 : -.14), eave + roofHeight * .7 - .6 + i * .35, -depth * .18 + .43, .43, .16, .045);
    flowerPot(group, -width * .41, .44, front + .7, .95);
    flowerPot(group, width * .39, .44, front + .6, .75);
    for (let i = 0; i < 16; i++) {
      const yy = .5 + i * .19;
      const xx = -width / 2 + .12 + Math.sin(i * .8) * .16;
      const ivy = mesh(group, sphere, i % 3 ? leaf : leafLight, xx, yy, front + .17, .18, .14, .06); ivy.rotation.z = i * 1.7;
      if (i % 3 === 0) mesh(group, sphere, leafLight, xx + .21, yy + .07, front + .16, .15, .1, .06).rotation.z = -.6;
    }
    if (variant === 1) {
      // A striped canvas awning, scalloped hem, and produce counter.
      const canopyW = width * .60;
      solidSlopeZ(group, 0, 3.08, front + 1.18, canopyW + .02, .13, 1.92, .16, "shop-canopy");
      for (let i = 0; i < 9; i++) {
        const xx = (i - 4) * canopyW / 9;
        const canopy = mesh(group, softBox, i % 2 ? linen : shutter, xx, 3.08, front + 1.18, canopyW / 9 + .015, .08, 1.92); canopy.rotation.x = .16;
        mesh(group, sphere, i % 2 ? linen : shutter, xx, 2.88, front + 2.12, canopyW / 18 + .01, .17, .07);
      }
      for (const side of [-1, 1]) {
        mesh(group, cylinder, paleWood, side * canopyW / 2, 1.5, front + 2.1, .055, 3, .055);
        solidCylinder(group, side * canopyW / 2, 1.5, front + 2.1, .065, 3, "canopy-post");
      }
      mesh(group, softBox, wood, width * .26, .88, front + 1.1, 2.0, .85, .8);
      solidBox(group, width * .26, .88, front + 1.1, 2.0, .85, .8, 0, "shop-counter");
      for (let i = 0; i < 12; i++) mesh(group, sphere, i % 3 ? lemon : roofRedTiles, width * .26 - .65 + (i % 4) * .4, 1.38 + Math.floor(i / 8) * .13, front + .9 + Math.floor(i / 4) % 2 * .3, .17, .15, .16);
    } else if (variant === 2) {
      // A timber porch changes the silhouette of the nearest cottage.
      const porch = new THREE.Group(); porch.position.set(width * .18, 0, front + .8); group.add(porch);
      roofSurface(porch, width * .41, 1.8, 2.88, .8, roof === roofBlue);
      for (const sx of [-1, 1]) {
        mesh(porch, softBox, wood, sx * width * .19, 1.48, 1.1, .14, 2.95, .14);
        solidBox(porch, sx * width * .19, 1.48, 1.1, .14, 2.95, .14, 0, "porch-post");
      }
      barrel(group, width * .39, .4, front + .7, .65);
    }
    // A hanging shop sign with a small book-shaped relief is actual geometry.
    if (variant !== 2) {
      beam(group, new THREE.Vector3(-width * .39, 3.72, front), new THREE.Vector3(-width * .39, 3.72, front + 1.15), .045, iron);
      mesh(group, softBox, darkWood, -width * .39, 3.26, front + .95, 1.0, .7, .14);
      mesh(group, softBox, paleWood, -width * .39, 3.26, front + 1.035, .82, .52, .035);
      for (const dx of [-.16, .16]) mesh(group, softBox, cream, -width * .39 + dx, 3.27, front + 1.065, .28, .32, .035).rotation.z = dx * .35;
    }
    return group;
  }

  // A copper clock turret and an enamel fascia identify the village post office
  // from the square. Its lantern and flared eaves share the solid roof envelope.
  const postOffice = makeBuilding(-9,-3,8.8,7,5.3,-.08,plaster,roofRed,2);
  const tower = new THREE.Group();
  tower.position.set(1.55,5.9,-.6);postOffice.add(tower);
  const copper=material("#43837d"), copperEdge=material("#84ac94"), brick=material("#ad583d");
  mesh(tower,softBox,brick,0,1.86,0,2.65,3.72,2.65);
  solidBox(tower,0,1.86,0,2.65,3.72,2.65,0,"post-turret");
  for(const y of [2.25,3.67,4.02]){
    mesh(tower,softBox,y>3.8?copper:cream,0,y,0,2.91,.17,2.91);
    solidBox(tower,0,y,0,2.91,.17,2.91,0,"post-cornice");
  }
  for(let wall=0;wall<4;wall++){
    const face=new THREE.Group();face.rotation.y=wall*Math.PI/2;tower.add(face);
    const dial=mesh(face,cylinder,cream,0,2.96,1.342,.58,.09,.58);
    dial.rotation.x=Math.PI/2;
    mesh(face,rimGeometry,iron,0,2.96,1.41,.581);
    for(let hour=0;hour<12;hour++){
      const angle=hour*Math.PI/6;
      const tick=mesh(face,box,darkWood,Math.sin(angle)*.46,2.96+Math.cos(angle)*.46,1.415,.027,hour%3?.064:.12,.027);
      tick.rotation.z=-angle;
    }
    mesh(face,softBox,iron,.096,3.08,1.432,.044,.337,.031).rotation.z=-.66;
    mesh(face,softBox,iron,-.146,3.02,1.436,.039,.335,.032).rotation.z=1.16;
    mesh(face,sphere,amber,0,2.96,1.46,.052);
  }
  // Square-pitched copper roof, octagonal lantern, then a brass finial.
  const turretProfile=[new THREE.Vector2(.01,0),new THREE.Vector2(2.36,0),
    new THREE.Vector2(2.40,.12),new THREE.Vector2(1.62,.40),
    new THREE.Vector2(.94,1.21),new THREE.Vector2(.70,1.40)];
  const turretRoof=mesh(tower,geometry(new THREE.LatheGeometry(turretProfile,4)),copper,0,4.06,0);
  turretRoof.rotation.y=Math.PI/4;
  solidBox(tower,0,4.23,0,3.34,.37,3.34,0,"post-turret-eave");
  solidBox(tower,0,4.86,0,2.27,1.0,2.27,0,"post-turret-roof");
  mesh(tower,cylinder,windowGlass,0,5.82,0,.56,.77,.56);
  for(let k=0;k<8;k++){
    const a=k*Math.PI/4;
    mesh(tower,cylinder,paleWood,Math.cos(a)*.57,5.83,Math.sin(a)*.57,.043,.82,.043);
  }
  mesh(tower,cone,copperEdge,0,6.59,0,.83,1.14,.83);
  mesh(tower,cylinder,iron,0,7.25,0,.042,.74,.042);
  mesh(tower,sphere,lemon,0,7.6,0,.12);
  solidCylinder(tower,0,6.08,0,.64,1.46,"post-lantern");
  mesh(postOffice,softBox,shutter,-1.9,3.12,3.7,2.20,.47,.16);
  mesh(postOffice,softBox,paleWood,-1.9,3.12,3.79,.65,.31,.044);
  for(const side of [-1,1]){
    mesh(postOffice,box,shutter,-1.9+side*.145,3.16,3.819,.33,.033,.014).rotation.z=side*.42;
    for(let k=0;k<2;k++)mesh(postOffice,softBox,cream,-1.9+side*(.57-k*.045),3.18-k*.105,3.79,.35-k*.10,.04,.025);
  }
  makeBuilding(25, -29, 10, 7.5, 6.1, .05, cream, roofBlue, 1);
  makeBuilding(9, -18, 6.5, 6.2, 4.4, -.18, peach, roofRed, 1);
  makeBuilding(-15, -31, 7.6, 6.5, 5.2, .22, cream, roofBlue, 2);
  makeBuilding(2, -48, 7.4, 8.5, 9.4, -.30, plaster, roofRed, 0);
  makeBuilding(24, -56, 7, 6.2, 5, .12, peach, roofBlue, 2);
  makeBuilding(39, -36, 6.4, 5.7, 4.4, -.3, cream, roofRed, 0);

  // The harbour's lighthouse is a landmark, rather than a navigational wall.
  const lighthouse = new THREE.Group();
  lighthouse.position.set(-30, terrainHeight(-30, -40), -40);
  root.add(lighthouse);
  mesh(lighthouse, cylinder, cream, 0, 6.2, 0, 2.25, 12.4, 2.25);
  mesh(lighthouse, cylinder, roofRed, 0, 9.2, 0, 2.3, 1.5, 2.3);
  mesh(lighthouse, cylinder, darkWood, 0, 12.45, 0, 2.9, .35, 2.9);
  mesh(lighthouse, cylinder, windowGlass, 0, 13.5, 0, 1.7, 1.8, 1.7);
  mesh(lighthouse, cone, roofBlue, 0, 15.3, 0, 2.7, 2.1, 2.7);
  for (let a = 0; a < 8; a++) {
    const angle = a * Math.PI / 4;
    mesh(lighthouse, cylinder, cream, Math.cos(angle) * 1.85, 13.5, Math.sin(angle) * 1.85, .1, 2.1, .1);
  }
  for(const y of [2.6,6.1]) mesh(lighthouse,cylinder,roofRed,0,y,0,2.27,1.18,2.27);
  for(const y of [4.3,7.8,10.9]) {
    mesh(lighthouse,softBox,darkWood,0,y,2.2,.49,.91,.16);
    mesh(lighthouse,softBox,windowGlass,0,y+.02,2.29,.30,.64,.04);
  }
  const balcony=mesh(lighthouse,geometry(new THREE.TorusGeometry(2.65,.065,5,40)),iron,0,13.22,0);
  balcony.rotation.x=Math.PI/2;
  for(let i=0;i<16;i++)mesh(lighthouse,cylinder,iron,2.65*Math.cos(i*Math.PI/8),12.87,2.65*Math.sin(i*Math.PI/8),.036,.74,.036);
  solidCylinder(lighthouse, 0, 6.2, 0, 2.3, 12.4, "lighthouse-tower");
  solidCylinder(lighthouse, 0, 12.45, 0, 2.9, .35, "lighthouse-gallery");
  solidCylinder(lighthouse, 0, 13.5, 0, 1.95, 2.1, "lighthouse-lantern");
  solidCylinder(lighthouse, 0, 15.3, 0, 2.7, 2.1, "lighthouse-roof");

  // A gull has two swept, folded wings. A single instanced draw animates
  // both wings of the flock on its lazy circuit above the inlet.
  const wingGeometry=geometry(new THREE.BufferGeometry());
  wingGeometry.setAttribute("position",new THREE.Float32BufferAttribute([
    0,0,.10, .55,.16,.13, .45,.15,-.18,
    0,0,.10, .45,.15,-.18, 0,-.04,-.20,
    .55,.16,.13, 1.06,.08,-.28, .45,.15,-.18,
  ],3));
  wingGeometry.computeVertexNormals();
  const gulls=new THREE.InstancedMesh(wingGeometry,material("#fff7df",{side:THREE.DoubleSide}),16);
  gulls.frustumCulled=false;root.add(gulls);staticInstances.push(gulls);
  const gullPose=new THREE.Object3D(), wingPose=new THREE.Object3D(), wingMatrix=new THREE.Matrix4();
  function flyGulls(time:number){
    for(let i=0;i<8;i++){
      const t=time*.087+i*.48;
      gullPose.position.set(-61+Math.cos(t)*16+i%3*1.6,11+Math.sin(t*1.68)*1.55+i*.36,15+Math.sin(t)*10);
      gullPose.rotation.set(0,-t,Math.sin(t)*.14);
      gullPose.updateMatrix();
      for(let j=0;j<2;j++){
        const side=j?1:-1;
        wingPose.scale.set(side,1,1);
        wingPose.rotation.z=side*(.15+Math.sin(t*17+i)*.34);
        wingPose.updateMatrix();
        wingMatrix.multiplyMatrices(gullPose.matrix,wingPose.matrix);
        gulls.setMatrixAt(i*2+j,wingMatrix);
      }
    }
    gulls.instanceMatrix.needsUpdate=true;
  }
  // The wind station stands on the seaward side of the downhill trail.
  const mastX=-7.4,mastZ=50,mastBase=terrainHeight(mastX,mastZ);
  const mastTop=mastBase+6.4;
  mesh(root,cylinder,wood,mastX,mastBase+3.2,mastZ,.102,6.4,.102);
  solidCylinder(root,mastX,mastBase+3.2,mastZ,.11,6.4,"signal-mast");
  for(let i=0;i<4;i++)mesh(root,cylinder,i%2?cream:roofRed,mastX,mastTop-.20-i*.28,mastZ,.108,.28,.108);
  const sock=new THREE.Group();sock.position.set(mastX,mastTop,mastZ);
  root.add(sock);
  // A sloping, tapered open fabric tube catches the same wind as the grass.
  for(let i=0;i<7;i++){
    const r=.44-i*.041;
    const g=geometry(new THREE.CylinderGeometry(r-.041,r,.46,24,1,true));
    const panel=new THREE.Mesh(g,i%2?linen:roofRed);
    panel.rotation.z=-Math.PI*.5;
    panel.position.set(.2+i*.45,Math.sin(i*.57)*.16-i*.077,0);
    sock.add(panel);
  }
  const windRing=new THREE.Mesh(geometry(new THREE.TorusGeometry(.44,.024,6,32)),iron);
  windRing.rotation.y=Math.PI/2;sock.add(windRing);
  const mastHead=mesh(root,sphere,lemon,mastX,mastTop+.49,mastZ,.12);
  mastHead.castShadow=false;

  // The old coastal railway crosses the saddle on masonry arches. Each pier
  // continues into the sloping ground and the arch opening remains passable.
  const masonry = material("#cbb693"), archTrim = material("#f1dbac");
  const viaduct = new THREE.Group(); root.add(viaduct);
  const deckY = terrainHeight(12,-69)+8.5, span=9.2, spring=deckY-5.5;
  for(let bay=0;bay<7;bay++){
    const x=-34+span*bay,z=-69, r=3.65;
    const pillarY=terrainHeight(x,z)-3;
    const pillarH=deckY-pillarY;
    if(pillarH>0){
      mesh(viaduct,box,masonry,x,pillarY+pillarH/2,z,span-2*r,pillarH,2.5);
      solidBox(viaduct,x,pillarY+pillarH/2,z,span-2*r,pillarH,2.5,0,"railway-pier");
    }
    if(bay===6)break;
    const archX=x+span/2, shape=new THREE.Shape();
    shape.moveTo(-r,deckY-spring);shape.lineTo(r,deckY-spring);shape.lineTo(r,0);
    shape.absarc(0,0,r,0,Math.PI,false);shape.closePath();
    const arch=geometry(new THREE.ExtrudeGeometry(shape,{depth:2.5,bevelEnabled:false,curveSegments:18}));
    mesh(viaduct,arch,masonry,archX,spring,z-1.25);
    for(let i=0;i<17;i++){
      const angle=(i+.5)*Math.PI/17;
      const stone=mesh(viaduct,box,archTrim,archX+Math.cos(angle)*(r+.18),spring+Math.sin(angle)*(r+.18),z+.02,.42,.71,2.62);
      stone.rotation.z=angle;
    }
    for(let n=0;n<16;n++){
      const xx=-r+(n+.5)*2*r/16;
      const foot=spring+Math.sqrt(Math.max(0,r*r-xx*xx));
      solidBox(viaduct,archX+xx,(deckY+foot)/2,z,2*r/16,deckY-foot,2.60,0,"railway-arch");
    }
    mesh(viaduct,box,archTrim,archX,deckY+.19,z,span,.38,2.93);
    solidBox(viaduct,archX,deckY+.19,z,span,.38,2.93,0,"railway-deck");
  }

  // A shared sandy footpath is optional; walking is permitted on every surface.
  const roadPoints = [[-33, 29], [-8, 20], [0, 10], [10, -10], [26, -40], [47, -66], [66, -91], [85, -126], [110, -160], [133, -196]];
  const roadCurve = new THREE.CatmullRomCurve3(roadPoints.map(([x, z]) => new THREE.Vector3(x, 0, z)));
  const roadVertices: number[] = [], roadIndices: number[] = [], roadEdges: number[] = [];
  for (let i = 0; i <= 240; i++) {
    const t = i / 240;
    const point = roadCurve.getPoint(t), tangent = roadCurve.getTangent(t);
    const normal = new THREE.Vector3(-tangent.z, 0, tangent.x).normalize();
    const width = 2.25 - t * .55 + Math.sin(i * .73) * .12 + Math.sin(i * .27) * .13;
    for (const side of [-1, -.66, 0, .66, 1]) {
      const x = point.x + normal.x * width * side, z = point.z + normal.z * width * side;
      roadVertices.push(x, terrainHeight(x, z) + .025, z);
      roadEdges.push(1 - Math.abs(side));
    }
    if (i < 240) for (let col = 0; col < 4; col++) { const j = i * 5 + col; roadIndices.push(j, j + 1, j + 5, j + 1, j + 6, j + 5); }
  }
  const roadGeo = geometry(new THREE.BufferGeometry());
  roadGeo.setAttribute("position", new THREE.Float32BufferAttribute(roadVertices, 3));
  roadGeo.setAttribute("pathEdge", new THREE.Float32BufferAttribute(roadEdges, 1));
  roadGeo.setIndex(roadIndices);
  roadGeo.computeVertexNormals();
  paving.add(roadGeo);
  const pathMaterial = material("#c9b98c");
  const paintPath = pathMaterial.onBeforeCompile;
  pathMaterial.onBeforeCompile = (shader, renderer) => {
    paintPath(shader, renderer);
    shader.vertexShader = shader.vertexShader.replace("#include <common>", "#include <common>\nattribute float pathEdge; varying float vPathEdge;");
    shader.vertexShader = shader.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\nvPathEdge=pathEdge;");
    shader.fragmentShader = shader.fragmentShader.replace("#include <common>", "#include <common>\nvarying float vPathEdge;");
    shader.fragmentShader = shader.fragmentShader.replace("#include <color_fragment>", `
      float pathGrain=pigmentNoise(vPigmentPosition.xz*9.0)*.10+pigmentNoise(vPigmentPosition.xz*2.1)*.10;
      if(vPathEdge<pathGrain) discard;
      #include <color_fragment>`);
  };
  pathMaterial.customProgramCacheKey = () => `windborne-painted-path-v1-${mobile}`;
  mesh(root, roadGeo, pathMaterial, 0, 0, 0).castShadow = false;
  const plazaVertices: number[] = [0, terrainHeight(0, 15) + .018, 15], plazaIndices: number[] = [];
  for (let i = 0; i <= 48; i++) {
    const angle = i / 48 * Math.PI * 2, radius = 6.1 + Math.sin(angle * 3) * .4;
    const x = Math.cos(angle) * radius, z = 15 + Math.sin(angle) * radius;
    plazaVertices.push(x, terrainHeight(x, z) + .018, z);
    if (i < 48) plazaIndices.push(0, i + 2, i + 1);
  }
  const plazaGeo = geometry(new THREE.BufferGeometry());
  plazaGeo.setAttribute("position", new THREE.Float32BufferAttribute(plazaVertices, 3));
  plazaGeo.setAttribute("pathEdge", new THREE.Float32BufferAttribute([1, ...Array(49).fill(0)], 1));
  plazaGeo.setIndex(plazaIndices);
  plazaGeo.computeVertexNormals();
  paving.add(plazaGeo);
  mesh(root, plazaGeo, pathMaterial, 0, 0, 0).castShadow = false;

  const pavingMatrices: THREE.Matrix4[][] = [[], [], []];
  const cobbleDummy = new THREE.Object3D();
  for (let row = -19; row <= 19; row++) for (let col = -18; col <= 18; col++) {
    const x = col * .49 + (row % 2) * .24, z = 15 + row * .40;
    const edge = Math.hypot(x, z - 15), random = hash2(col + 500, row + 700);
    if (edge > 5.8 + Math.sin(row * .8) * .36 || random < (edge > 5 ? .22 : .035)) continue;
    cobbleDummy.position.set(x + (random - .5) * .11, terrainHeight(x, z) + .03, z + (hash2(row, col) - .5) * .09);
    cobbleDummy.scale.set(.44 + random * .08, .027 + random * .012, .35 + random * .055);
    cobbleDummy.rotation.set((random - .5) * .025, (random - .5) * .35, (random - .5) * .02);
    cobbleDummy.updateMatrix();
    pavingMatrices[Math.floor(random * 3)].push(cobbleDummy.matrix.clone());
  }
  // Sparse uneven stones fade into sand and grass; the road never becomes a
  // wide tiled platform. Small peripheral pieces break its geometric edge.
  for (let step = 0; step < 290; step++) {
    const t = step / 290, point = roadCurve.getPoint(t), tangent = roadCurve.getTangent(t);
    const normal = new THREE.Vector3(-tangent.z, 0, tangent.x).normalize();
    if (Math.hypot(point.x, point.z - 15) < 6.3) continue;
    for (let side = -1; side <= 1; side++) {
      const random = hash2(step + 88, side + 26);
      if (random < .30 || (t > .2 && random < .75)) continue;
      const lateral = side * (1.2 + random * .65) + (random - .5) * .5;
      const x = point.x + normal.x * lateral, z = point.z + normal.z * lateral;
      cobbleDummy.position.set(x, terrainHeight(x, z) + .045, z);
      cobbleDummy.scale.set(.33 + random * .28, .05, .25 + random * .19);
      cobbleDummy.rotation.set(0, random * Math.PI, 0); cobbleDummy.updateMatrix();
      pavingMatrices[Math.floor(random * 3)].push(cobbleDummy.matrix.clone());
    }
  }
  [pavingStone, pavingWarm, pavingCool].forEach((mat, index) => {
    const cobbles = new THREE.InstancedMesh(cobbleBox, mat, pavingMatrices[index].length);
    pavingMatrices[index].forEach((matrix, i) => {
      cobbles.setMatrixAt(i, matrix);
      paving.add(cobbleBox, matrix);
    });
    cobbles.receiveShadow = true; cobbles.castShadow = true;
    root.add(cobbles); staticInstances.push(cobbles);
  });

  function bench(x: number, z: number, rotation: number) {
    const group = new THREE.Group();
    group.position.set(x, terrainHeight(x, z), z);
    group.rotation.y = rotation;
    group.scale.setScalar(.66);
    root.add(group);
    for (const side of [-1, 1]) {
      mesh(group, box, darkWood, side * 1.25, .42, 0, .15, .85, .85);
      mesh(group, box, darkWood, side * 1.25, .95, -.3, .12, 1.65, .14);
    }
    for (let slat = 0; slat < 4; slat++) mesh(group, box, paleWood, 0, .8, -.35 + slat * .23, 3.1, .13, .18);
    for (let slat = 0; slat < 3; slat++) mesh(group, box, wood, 0, 1.15 + slat * .23, -.34, 3.1, .16, .12);
    solidBox(group, 0, .8, -.005, 3.1, .13, .87, 0, "bench-seat");
    for (const side of [-1, 1]) solidBox(group, side * 1.25, .42, 0, .15, .85, .85, 0, "bench-leg");
    solidBox(group, 0, 1.38, -.34, 3.1, .71, .17, 0, "bench-back");
    for (const side of [-1, 1]) solidBox(group, side * 1.25, .95, -.3, .14, 1.65, .16, 0, "bench-support");
    flowerPot(group, -2.15, 0, 0, 1.2);
  }
  bench(-10.5, 15, -.22);
  bench(10.5, 10, -.55);
  const villageWell = new THREE.Group();
  villageWell.position.set(8.9, terrainHeight(8.9, 21), 21);
  root.add(villageWell);
  mesh(villageWell, cylinder, stone, 0, .45, 0, 1.18, .9, 1.18);
  mesh(villageWell, cylinder, darkWood, 0, .92, 0, .82, .04, .82);
  for (const side of [-1, 1]) mesh(villageWell, softBox, wood, side * .97, 1.7, 0, .15, 3, .15);
  mesh(villageWell, softBox, roofBlue, 0, 3.15, 0, 3.1, .16, 2.2).rotation.z = -.08;
  beam(villageWell, new THREE.Vector3(-1, 2.4, 0), new THREE.Vector3(1, 2.4, 0), .09, darkWood);
  mesh(villageWell, cylinder, paleWood, .6, 1.2, .6, .27, .45, .27);
  solidCylinder(villageWell, 0, .46, 0, 1.18, .92, "well-stone");
  for (const side of [-1, 1]) solidBox(villageWell, side * .97, 1.7, 0, .15, 3, .15, 0, "well-post");
  solidSlopeX(villageWell, 0, 3.15, 0, 3.1, .16, 2.2, -.08, "well-roof");
  solidBeam(villageWell, new THREE.Vector3(-1, 2.4, 0), new THREE.Vector3(1, 2.4, 0), .09, "well-crossbar");
  solidCylinder(villageWell, .6, 1.2, .6, .27, .45, "well-bucket");
  // A low, irregular harbour wall leaves the square and every entry open.
  for (let i = 0; i < 11; i++) {
    const x = -16 - i * .62, z = 22 - i * .71;
    const block = mesh(root, box, i % 3 ? stone : pavingWarm, x, terrainHeight(x, z) + .42, z, .83, .84 + hash2(i, 19) * .08, .82);
    block.rotation.y = .27;
    solidBox(root, x, terrainHeight(x, z) + .42, z, .83, .84 + hash2(i, 19) * .08, .82, .27, "harbor-wall");
    if (i % 3 === 0) mesh(root, sphere, bush, x, terrainHeight(x, z) + .88, z, .45, .28, .4);
  }
  function treeBase(x: number, z: number, scale: number) {
    const reach = .79 * scale;
    return Math.min(walkSurfaceHeight(x, z), walkSurfaceHeight(x - reach, z),
      walkSurfaceHeight(x + reach, z), walkSurfaceHeight(x, z - reach), walkSurfaceHeight(x, z + reach)) - .03 * scale;
  }
  const villageFlowers: { x: number; z: number; height: number; scale: number }[] = [];
  const villageShrubs: { x: number; z: number; height: number; scale: number }[] = [];
  for (const [tx, tz, size] of [[-15, 11, .95], [14, 18, 1.1], [33, -5, .85], [-29, -17, .9]]) {
    const y = treeBase(tx, tz, size);
    foliage.addTree(root, tx, y, tz, size, hash2(tx, tz) * 1000, (matrix) => crownProxy(staticCollisionRoot, matrix));
    solidCylinder(root, tx, y + .38 * size, tz, .76 * size, .76 * size, "tree-roots");
    solidCylinder(root, tx, y + 3.0 * size, tz, .48 * size, 6 * size, "tree-trunk");
    for (let i = 0; i < 4; i++) {
      const angle = hash2(tx, tz + i) * 3.8, radius = 1.05 + hash2(i, tx) * 1.7;
      const x = tx + Math.sin(angle) * radius, z = tz + Math.cos(angle) * radius;
      villageShrubs.push({ x, z, height: walkSurfaceHeight(x, z), scale: .32 + .35 * hash2(tx + i, tz) });
    }
  }
  for (let i = 0; i < (mobile ? 110 : 185); i++) {
    const angle = hash2(i + 63, 929) * Math.PI * 2, radius = 8.3 + hash2(i + 76, 45) * 18;
    const x = Math.sin(angle) * radius, z = 15 + Math.cos(angle) * radius;
    if (terrainHeight(x, z) < .7 || distanceToRoad(x, z) < 2.55 || staticObstacles.some((o) => Math.hypot(x - o.x, z - o.z) < o.radius + 1.4)) continue;
    const point = { x, z, height: walkSurfaceHeight(x, z), scale: .20 };
    villageFlowers.push(point);
    if (i % 14 === 0) villageShrubs.push({ ...point, scale: .55 + hash2(i, 99) * .35 });
  }
  for(const [cx,cz,spread] of [[-8,62,3.1],[-18,60.5,2.9],[-19,68,2.6],[-7,68,2.3],[-11,51,2.9]]){
    for(let i=0;i<(mobile?16:26);i++){
      const a=hash2(cx+i,cz)*Math.PI*2, radius=Math.sqrt(hash2(cx,cz+i))*spread;
      const x=cx+Math.cos(a)*radius,z=cz+Math.sin(a)*radius;
      villageFlowers.push({x,z,height:walkSurfaceHeight(x,z),scale:.23});
    }
  }
  staticFoliage.push(foliage.addChunk(root, [], villageShrubs, villageFlowers, true));

  const postbox = new THREE.Group();
  postbox.position.set(-1, terrainHeight(-1, 5), 5);
  postbox.scale.setScalar(.61);
  root.add(postbox);
  mesh(postbox, cylinder, darkWood, 0, .8, 0, .18, 1.6, .18);
  mesh(postbox, softBox, roofRed, 0, 1.95, 0, .95, 1.1, .7);
  mesh(postbox, sphere, roofRed, 0, 2.5, 0, .48, .23, .36);
  mesh(postbox, softBox, darkWood, 0, 2.12, .36, .6, .08, .04);
  mesh(postbox, softBox, cream, 0, 1.82, .36, .4, .3, .04);
  solidCylinder(postbox, 0, .8, 0, .18, 1.6, "postbox-post");
  solidBox(postbox, 0, 2.0, 0, .96, 1.47, .73, 0, "postbox-body");

  const cameraStand = new THREE.Group();
  cameraStand.position.set(20, terrainHeight(20, -20), -20);
  root.add(cameraStand);
  for (let i = 0; i < 3; i++) {
    const a = i / 3 * Math.PI * 2;
    beam(cameraStand, new THREE.Vector3(Math.sin(a) * .6, 0, Math.cos(a) * .6), new THREE.Vector3(0, 1.6, 0), .06, darkWood);
    solidBeam(cameraStand, new THREE.Vector3(Math.sin(a) * .6, 0, Math.cos(a) * .6), new THREE.Vector3(0, 1.6, 0), .065, "camera-tripod");
  }
  mesh(cameraStand, softBox, wood, 0, 1.85, 0, 1, .65, .55);
  const lens = mesh(cameraStand, cylinder, darkWood, 0, 1.85, .4, .23, .4, .23);
  lens.rotation.x = Math.PI / 2;
  solidBox(cameraStand, 0, 1.85, 0, 1, .65, .55, 0, "camera-body");
  solidBox(cameraStand, 0, 1.85, .4, .46, .46, .4, 0, "camera-lens");

  function noticeboard(x: number, z: number) {
    const group = new THREE.Group();
    group.position.set(x, terrainHeight(x, z), z);
    root.add(group);
    for (const side of [-1, 1]) mesh(group, box, wood, side * 1.35, 1.65, 0, .19, 3.3, .19);
    mesh(group, box, darkWood, 0, 2.8, 0, 3.3, 2.2, .3);
    mesh(group, box, paleWood, 0, 2.8, .18, 2.95, 1.85, .08);
    const cap = mesh(group, box, roofBlue, 0, 4.03, 0, 3.9, .25, 1.1);
    cap.rotation.z = -.025;
    for (const [x, y, tilt] of [[-.7, 2.85, -.1], [.35, 2.9, .1], [.85, 2.5, -.06]]) {
      const paper = mesh(group, box, cream, x, y, .26, .75, .95, .025);
      paper.rotation.z = tilt;
    }
    for (const side of [-1, 1]) solidBox(group, side * 1.35, 1.65, 0, .19, 3.3, .19, 0, "noticeboard-post");
    solidBox(group, 0, 2.8, .03, 3.3, 2.2, .38, 0, "noticeboard-panel");
    solidSlopeX(group, 0, 4.03, 0, 3.9, .25, 1.1, -.025, "noticeboard-roof");
  }
  noticeboard(66, -94);

  const mill = new THREE.Group();
  mill.position.set(110, terrainHeight(110, -173), -173);
  root.add(mill);
  const towerGeo = geometry(new THREE.CylinderGeometry(2.3, 3.6, 12.8, 32));
  mesh(mill, towerGeo, cream, 0, 6.4, 0);
  mesh(mill, cone, roofRed, 0, 14.5, 0, 3.8, 4, 3.8);
  mesh(mill, softBox, darkWood, 0, 1.55, 3.51, 1.7, 3.1, .2);
  mesh(mill, softBox, windowGlass, 0, 6, 3.02, 1.1, 1.5, .14);
  const millArch = geometry(new THREE.TorusGeometry(.90, .13, 6, 18, Math.PI));
  mesh(mill, millArch, paleWood, 0, 2.15, 3.58);
  for (const side of [-1, 1]) mesh(mill, softBox, paleWood, side * .90, 1.1, 3.58, .25, 2.2, .18);
  for (let board = -3; board <= 3; board++) mesh(mill, softBox, board % 2 ? wood : paleWood, board * .21, 1.18, 3.64, .19, 2.24, .07);
  const millDoorTop = geometry(new THREE.CircleGeometry(.76, 18, 0, Math.PI));
  mesh(mill, millDoorTop, wood, 0, 2.15, 3.63);
  mesh(mill, softBox, iron, .42, 1.35, 3.71, .09, .26, .06);
  mesh(mill, sphere, amber, .43, 1.36, 3.76, .05);
  mesh(mill, softBox, stone, 0, .12, 3.94, 2.4, .24, 1.15);
  for (const side of [-1, 1]) mesh(mill, softBox, cream, side * .65, 6, 3.13, .12, 1.8, .14);
  for (const side of [-1, 1]) mesh(mill, softBox, cream, 0, 6 + side * .82, 3.13, 1.4, .13, .14);
  mesh(mill, softBox, paleWood, 0, 6, 3.16, .065, 1.65, .08);
  mesh(mill, softBox, paleWood, 0, 6.17, 3.16, 1.3, .065, .08);
  lantern(mill, -1.35, 2.35, 3.39);
  for (let i = 0; i < 26; i++) {
    const angle = i / 26 * Math.PI * 2;
    if (Math.cos(angle) > .86) continue;
    const baseStone = mesh(mill, cobbleBox, i % 3 ? stone : pavingWarm,
      Math.sin(angle) * 3.55, .27, Math.cos(angle) * 3.55, .78, .52, .40);
    baseStone.rotation.y = angle;
  }
  const sails = new THREE.Group();
  // Mount the blades high enough to clear the path, including a jumping
  // traveler. The axle joins the hub to the tower rather than floating in air.
  sails.position.set(0, 12.35, 3.45);
  sails.scale.setScalar(.82);
  mill.add(sails);
  const axle = mesh(mill, cylinder, darkWood, 0, 12.35, 2.93, .28, 1.14, .28);
  axle.rotation.x = Math.PI / 2;
  for (let i = 0; i < 4; i++) {
    const arm = new THREE.Group();
    arm.rotation.z = i * Math.PI / 2;
    sails.add(arm);
    mesh(arm, softBox, wood, 0, 4.6, 0, .18, 10, .2);
    mesh(arm, softBox, sailMaterial, .75, 5.8, .01, 1.5, 6.6, .065);
    for (let j = 0; j < 5; j++) mesh(arm, softBox, paleWood, .75, 3 + j * 1.4, .07, 1.65, .07, .1);
  }
  mesh(sails, sphere, darkWood, 0, 0, .1, .56);
  const movingBlades = new THREE.Group();
  sails.getWorldPosition(movingBlades.position);
  movingBlades.scale.copy(sails.scale);
  movingBlades.layers.set(1);
  collisionRoot.add(movingBlades);
  for (const part of sails.children) {
    if (!(part instanceof THREE.Group)) continue;
    const arm = new THREE.Group();
    arm.quaternion.copy(part.quaternion);
    arm.layers.set(1);
    movingBlades.add(arm);
    for (const beam of part.children) {
      const proxy = new THREE.Mesh(box, collisionMaterial);
      proxy.position.copy(beam.position); proxy.scale.copy(beam.scale);
      proxy.layers.set(1);
      arm.add(proxy);
    }
  }
  movingBlades.updateMatrixWorld(true);
  // The mill narrows toward its roof. Short stacked cylinders match the
  // visible taper; the old one-radius infinite wall did neither.
  for (let level = 0; level < 13; level++) {
    const lower = level * 12.8 / 13, upper = (level + 1) * 12.8 / 13;
    solidCylinder(mill, 0, (lower + upper) / 2, 0, 3.6 - lower / 12.8 * 1.3, upper - lower, "mill-tower");
  }
  for (let level = 0; level < 8; level++) {
    const lower = 12.5 + level * .5;
    solidCylinder(mill, 0, lower + .25, 0, 3.8 * (1 - level / 8), .5, "mill-roof");
  }
  solidBox(mill, 0, 1.55, 3.6, 1.95, 3.1, .35, 0, "mill-door");
  solidBox(mill, 0, .12, 3.94, 2.4, .24, 1.15, 0, "mill-step");
  makeBuilding(121, -174, 6, 5.5, 3.8, -.15, peach, roofBlue);

  function fence(points: number[][]) {
    for (let i = 0; i < points.length; i++) {
      const [x, z] = points[i], y = terrainHeight(x, z);
      mesh(root, box, paleWood, x, y + .8, z, .18, 1.6, .18);
      solidBox(root, x, y + .8, z, .18, 1.6, .18, 0, "fence-post");
      if (i) {
        const [px, pz] = points[i - 1], py = terrainHeight(px, pz);
        for (const h of [.55, 1.15]) {
          const a = new THREE.Vector3(px, py + h, pz), b = new THREE.Vector3(x, y + h, z);
          beam(root, a, b, .055, paleWood);
          solidBeam(root, a, b, .06, "fence-rail");
        }
      }
    }
  }
  fence([[-19, 4], [-22, 1], [-25, -2], [-27, -6], [-29, -10]]);
  fence([[92, -153], [95, -158], [98, -163], [101, -168]]);
  fence([[121, -148], [126, -153], [130, -158], [133, -164]]);

  // Short quay laid against the sandy shelf, and a moored low-slung wooden boat.
  const quay = new THREE.Group();
  quay.position.set(-33, walkSurfaceHeight(-33, 29) + .14, 29);
  quay.rotation.y = .23;
  root.add(quay);
  const dockWood = ["#a99777", "#ae9c7e", "#a49173"].map((tint) => painted.material(tint, {}, "wood"));
  const deckLength = 7.4, boardCount = 29, spacing = deckLength / boardCount;
  for (let i = 0; i < boardCount; i++) {
    const x = -i * spacing;
    const board = mesh(quay, softBox, dockWood[Math.floor(hash2(i, 66) * 3)], x, 0, 0, spacing - .009, .085, 3.25);
    solidBox(quay, x, 0, 0, board.scale.x, board.scale.y, board.scale.z, 0, "quay-plank");
  }
  for (const z of [-1.17, 1.17]) {
    const centerX = -deckLength / 2 + spacing / 2;
    mesh(quay, softBox, darkWood, centerX, -.15, z, deckLength, .22, .16);
    solidBox(quay, centerX, -.15, z, deckLength, .22, .16, 0, "quay-stringer");
  }
  for (const x of [0,-3.6,-7.15]) for (const z of [-1.56,1.56]) {
    const point = quay.localToWorld(new THREE.Vector3(x,0,z));
    const bottom = walkSurfaceHeight(point.x,point.z) - quay.position.y - .28;
    const top = .49;
    mesh(quay, cylinder, wood, x, (top+bottom)/2, z, .13, top-bottom, .13);
    solidCylinder(quay, x, (top+bottom)/2, z, .13, top-bottom, "quay-pile");
  }
  const boat = new THREE.Group();
  boat.position.set(-47, .45, 34);
  boat.rotation.y = -.32;
  root.add(boat);
  const boatSolidStart = staticObstacles.length;
  const boatProxyStart = staticCollisionRoot.children.length;
  const hullGeo = geometry(new THREE.SphereGeometry(1, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2));
  const hull = mesh(boat, hullGeo, roofBlue, 0, .5, 0, 2.1, 1.2, 5.3);
  hull.rotation.x = Math.PI;
  mesh(boat, cylinder, paleWood, 0, .485, 0, 2.1, .05, 5.3);
  mesh(boat, box, paleWood, 0, .5, 0, 3, .15, 6.9);
  mesh(boat, cylinder, darkWood, 0, 5.2, -.2, .09, 10, .09);
  const boatSailGeo = geometry(new THREE.BufferGeometry());
  boatSailGeo.setAttribute("position", new THREE.Float32BufferAttribute([.15, 1.5, -.2, .15, 9.8, -.2, 3.4, 2.4, -.2], 3));
  boatSailGeo.computeVertexNormals();
  mesh(boat, boatSailGeo, sailMaterial, 0, 0, 0);
  // Cross-sections follow the elliptical gunwale. Their tops sit beneath the
  // planks and track the same gentle swell as the visible deck.
  const hullSections = 16, sectionDepth = 10.6 / hullSections;
  for (let i = 0; i < hullSections; i++) {
    const z = -5.3 + (i + .5) * sectionDepth;
    const width = 4.2 * Math.sqrt(1 - (z / 5.3) ** 2);
    solidBox(boat, 0, -.095, z, width, 1.21, sectionDepth, 0, "boat-hull");
  }
  solidBox(boat, 0, .5, 0, 3, .15, 6.9, 0, "boat-deck");
  solidCylinder(boat, 0, 5.2, -.2, .11, 10, "boat-mast");
  for (let level = 0; level < 12; level++) {
    const yy = 1.5 + (level + .5) * 8.3 / 12;
    const left = .15, right = yy < 2.4 ? .15 + (yy - 1.5) / .9 * 3.25 : .15 + (9.8 - yy) / 7.4 * 3.25;
    solidBox(boat, (left + right) / 2, yy, -.2, Math.max(.04, right - left), 8.3 / 12, .07, 0, "boat-sail");
  }
  const boatSolids = staticObstacles.slice(boatSolidStart).map((solid) => ({ solid, minY: solid.minY, maxY: solid.maxY }));
  const boatProxies = staticCollisionRoot.children.slice(boatProxyStart).map((proxy) => ({ proxy, baseY: proxy.matrix.elements[13] }));

  // The sea follows the viewer only at a scale beyond visibility: its edges
  // stay kilometres outside the fog horizon, including while swimming.
  const waterUniforms = {
    time: { value: 0 },
    shallow: { value: new THREE.Color("#61daca") },
    deep: { value: new THREE.Color("#187da2") },
    fogColor: { value: new THREE.Color("#88c4cd") },
  };
  const waterMaterial = new THREE.ShaderMaterial({
    uniforms: waterUniforms, transparent: true, opacity: .92, depthWrite: false,
    vertexShader: `varying vec3 vWorld; varying float vDistance;
      void main(){vec4 world=modelMatrix*vec4(position,1.);vWorld=world.xyz;vec4 mv=viewMatrix*world;vDistance=-mv.z;gl_Position=projectionMatrix*mv;}`,
    fragmentShader: `uniform float time;uniform vec3 shallow;uniform vec3 deep;uniform vec3 fogColor;varying vec3 vWorld;varying float vDistance;
      void main(){
        vec2 p=vWorld.xz;
        float coast=p.x+48.-8.*sin(p.y*.012)-6.*sin(p.y*.032);
        float angle=p.x*.14+p.y*.045+time*.53;
        vec2 flow=p+vec2(sin(p.y*.19+time*.31)*1.9,sin(angle)*1.55);
        float shelf=smoothstep(-29.,5.,coast);
        vec3 color=mix(deep,shallow,shelf*.91+.045*sin(angle));
        float crest=sin(flow.y*1.4+sin(flow.x*.37))+.58*sin(flow.x*.74+flow.y*.83-time*.39);
        float detail=1.-smoothstep(.45,1.5,fwidth(crest));
        float ripple=smoothstep(1.24,1.39,crest)*detail*(1.-smoothstep(45.,170.,vDistance));
        color=mix(color,vec3(.50,.85,.79),ripple*.63);
        float tide=sin(time*.74+p.y*.21)*.58+sin(p.y*.85)*.18;
        float foam=1.-smoothstep(.18,.86,abs(coast-3.6+tide));
        float wake=1.-smoothstep(.05,.38,abs(coast+1.55+tide+sin(p.y*.24-time*.46)));
        color=mix(color,vec3(.91,.96,.82),max(foam*.88,wake*.47*smoothstep(-.3,.7,sin(flow.y*.81))));
        color=mix(color,fogColor,smoothstep(100.,355.,vDistance));gl_FragColor=vec4(color,.97);
      #include <colorspace_fragment>
      }`,
    side: THREE.DoubleSide,
  });
  materials.add(waterMaterial);
  const water = new THREE.Mesh(geometry(new THREE.PlaneGeometry(6000, 6000)), waterMaterial);
  water.rotation.x = -Math.PI / 2;
  water.position.y = SEA_LEVEL + .035;
  root.add(water);

  // The skerries have a submerged apron, exposed strata, a broken crest and
  // a turf cap. The walkable triangle index uses the same eroded surface.
  const cliffMaterial=material("#ffffff",{vertexColors:true});
  const coatCliff=cliffMaterial.onBeforeCompile;
  cliffMaterial.onBeforeCompile=(shader,renderer)=>{
    coatCliff.call(cliffMaterial,shader,renderer);
    shader.fragmentShader=shader.fragmentShader.replace("#include <roughnessmap_fragment>",`
      #include <roughnessmap_fragment>
      vec3 rockP=vPigmentPosition;
      float strata=sin(rockP.y*5.4+.57*rockP.x+.32*rockP.z+pigmentNoise(rockP.xz*.22)*3.);
      float cleft=smoothstep(.63,.91,pigmentNoise(vec2(rockP.x+rockP.z,rockP.y*.38)*1.55));
      float side=1.-smoothstep(.48,.85,abs(normalize(vPigmentNormal).y));
      diffuseColor.rgb*=1.+side*(strata*.071-cleft*.21);
    `);
  };
  cliffMaterial.customProgramCacheKey=()=>"windborne-chalk-cliff";
  const shelves = [
    [1.14,-.30,"#657f7c"],[1.07,.01,"#b3b8a1"],[.91,.16,"#d5cfab"],
    [.88,.31,"#8b9e92"],[.88,.43,"#cbd1b8"],[.86,.67,"#e4d8b0"],
    [.84,.71,"#668b5e"],[.57,.84,"#8da86a"],[.27,.96,"#a5b571"],[.001,1,"#97b06f"],
  ] as const;
  function outcrop(seed:number){
    const pos:number[]=[],rgb:number[]=[],indices:number[]=[],sides=39;
    const shade=new THREE.Color();
    shelves.forEach(([rad,elevation,col],row)=>{
      for(let i=0;i<sides;i++){
        const a=i*Math.PI*2/sides;
        const coast=.78+.19*Math.sin(3*a+seed)+.07*Math.sin(8*a+seed*.73)+.07*hash2(i,seed);
        const x=Math.cos(a)*rad*coast,z=Math.sin(a)*rad*coast;
        const spine=.46+.38*Math.cos(x*2.4+seed)+.18*Math.sin(a*2.0+seed*.43)*rad;
        const y=elevation<0?elevation:elevation*(.40+spine+noise2(x*5+seed,z*3)*.45);
        pos.push(x,y,z);
        shade.set(col).multiplyScalar(.91+.15*hash2(i,row+seed));rgb.push(shade.r,shade.g,shade.b);
        if(row===0)continue;
        const n=row*sides+i,next=row*sides+(i+1)%sides;
        indices.push(n-sides,n,next-sides,next-sides,n,next);
      }
    });
    const g=geometry(new THREE.BufferGeometry());
    g.setAttribute("position",new THREE.Float32BufferAttribute(pos,3));
    g.setAttribute("color",new THREE.Float32BufferAttribute(rgb,3));
    g.setIndex(indices);
    const flat=geometry(g.toNonIndexed());
    flat.computeVertexNormals();return flat;
  }
  const stacks=[[-119,-13,30,13,14],[-153,-32,21,20,16],[-102,-9,7,5,6],[-90,-15,4,3.2,3.7],[-174,-72,49,21,19],[-113,79,26,16,18]];
  for(let i=0;i<13;i++){
    stacks.push([-260-hash2(i,70)*280,-310+hash2(i,71)*780,48+hash2(i,73)*80,13+hash2(i,74)*26,30+hash2(i,75)*36]);
  }
  stacks.forEach(([x,z,w,h,d],i)=>{
    const g=outcrop(i+1),island=mesh(root,g,cliffMaterial,x,-.24,z,w,h,d);
    island.rotation.y=hash2(i,76)*2.4;
    island.castShadow=false;island.updateMatrix();islands.add(g,island.matrix);
  });
  for (const point of LANDMARKS) {
    const group = new THREE.Group();
    // A small painted wooden waymarker signals each destination without HUD pins.
    group.position.set(point.x + 2.2, terrainHeight(point.x + 2.2, point.z), point.z);
    group.scale.setScalar(.70);
    mesh(group, box, wood, 0, 1.1, 0, .11, 2.2, .11);
    mesh(group, softBox, shutter, 0, 1.9, 0, 1.1, .45, .13);
    mesh(group, softBox, cream, .02, 1.9, .073, .50, .043, .025);
    for (const side of [-1, 1]) {
      mesh(group, softBox, cream, -.18, 1.9 + side * .055, .073, .18, .048, .025).rotation.z = side * .62;
    }
    root.add(group);
    solidBox(group, 0, 1.1, 0, .11, 2.2, .11, 0, "waymarker-post");
    solidBox(group, 0, 1.9, 0, 1.1, .45, .16, 0, "waymarker-board");
  }

  // Bake architectural detail by material. Windows, timber and flowers stay
  // modelled, but the village does not cost a draw call for every little beam.
  const animatedRoots = new Set<THREE.Object3D>([sails, boat]);
  const isAnimated = (item: THREE.Object3D) => {
    for (let ancestor: THREE.Object3D | null = item; ancestor; ancestor = ancestor.parent) if (animatedRoots.has(ancestor)) return true;
    return false;
  };
  const bake = (items: THREE.Mesh[], parent: THREE.Object3D) => {
    const batches = new Map<string, { mat: THREE.Material; casts: boolean; receives: boolean; parts: THREE.BufferGeometry[] }>();
    parent.updateWorldMatrix(true, false);
    const inverse = parent.matrixWorld.clone().invert();
    items.forEach((item) => {
      item.updateWorldMatrix(true, false);
      const source = item.geometry.index ? item.geometry.toNonIndexed() : item.geometry.clone();
      const mat = item.material as THREE.Material;
      if (mat.userData.surface === "wood") {
        // Preserve the original board axes as the meshes are merged; grain
        // follows a sloping beam, a vertical post or an individual dock board.
        source.computeBoundingBox();
        const scale = item.getWorldScale(new THREE.Vector3());
        const extent = source.boundingBox!.getSize(new THREE.Vector3()).multiply(scale);
        const along = extent.x > extent.y && extent.x > extent.z ? 0 : extent.z > extent.y ? 2 : 1;
        const offset = hash2(item.matrixWorld.elements[12], item.matrixWorld.elements[14])*13;
        const positions = source.getAttribute("position"), grain = new Float32Array(positions.count*2);
        const local = new THREE.Vector3();
        for (let i=0; i<positions.count; i++) {
          local.fromBufferAttribute(positions,i).multiply(scale);
          grain[i*2] = local.getComponent(along) + offset;
          grain[i*2+1] = local.getComponent((along+1)%3) + local.getComponent((along+2)%3)*.83 + offset;
        }
        source.setAttribute("woodGrain",new THREE.BufferAttribute(grain,2));
      }
      source.deleteAttribute("uv");
      source.applyMatrix4(inverse.clone().multiply(item.matrixWorld));
      const key = `${mat.uuid}:${item.castShadow}:${item.receiveShadow}`;
      if (!batches.has(key)) batches.set(key, { mat, casts: item.castShadow, receives: item.receiveShadow, parts: [] });
      batches.get(key)!.parts.push(source);
      item.removeFromParent();
    });
    batches.forEach(({ mat, casts, receives, parts }) => {
      const merged = mergeGeometries(parts, false);
      parts.forEach((part) => part.dispose());
      if (!merged) return;
      geometries.add(merged);
      const item = new THREE.Mesh(merged, mat);
      item.castShadow = casts;
      item.receiveShadow = receives;
      parent.add(item);
    });
  };
  bake(meshes.filter((item) => !isAnimated(item)), root);
  for (const group of animatedRoots) {
    const parts: THREE.Mesh[] = [];
    group.traverse((item) => { if (item instanceof THREE.Mesh) parts.push(item); });
    bake(parts, group);
  }

  const matrix = new THREE.Matrix4();
  const quaternion = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const tempPosition = new THREE.Vector3(), tempScale = new THREE.Vector3();
  const compose = (x: number, y: number, z: number, sx: number, sy: number, sz: number, rotation = 0) => {
    tempPosition.set(x, y, z); tempScale.set(sx, sy, sz); quaternion.setFromAxisAngle(up, rotation);
    matrix.compose(tempPosition, quaternion, tempScale);
    return matrix;
  };
  function distanceToRoad(x: number, z: number) {
    let nearest = Infinity;
    for (let i = 0; i < roadPoints.length - 1; i++) {
      const [ax, az] = roadPoints[i], [bx, bz] = roadPoints[i + 1];
      const t = THREE.MathUtils.clamp(((x - ax) * (bx - ax) + (z - az) * (bz - az)) / ((bx - ax) ** 2 + (bz - az) ** 2), 0, 1);
      nearest = Math.min(nearest, Math.hypot(x - ax - t * (bx - ax), z - az - t * (bz - az)));
    }
    return nearest;
  }
  const reserved = (x: number, z: number, padding: number) =>
    Math.hypot(x, z - 10) < 22 + padding || Math.hypot(x + 12, z - 64) < 15 + padding ||
    staticObstacles.some((item) => Math.hypot(x - item.x, z - item.z) < item.radius + padding + 2) ||
    LANDMARKS.some((item) => Math.hypot(x - item.x, z - item.z) < 5 + padding) ||
    distanceToRoad(x, z) < 5 + padding;

  const staticProxies = staticCollisionRoot.children.map((object) => ({ object, bounds: new THREE.Box3().setFromObject(object) }));
  const intersectsXZ = (point: PointXZ, radius: number, bounds: THREE.Box3) => {
    const dx = Math.max(0, bounds.min.x - point.x, point.x - bounds.max.x);
    const dz = Math.max(0, bounds.min.z - point.z, point.z - bounds.max.z);
    return dx * dx + dz * dz <= radius * radius;
  };
  function forNearbyChunks(point: PointXZ, radius: number, visit: (chunk: Chunk) => void) {
    // A wide crown can overhang the neighbouring terrain chunk.
    const reach = radius + 11;
    const minX = Math.floor((point.x - reach) / chunkSize + .5), maxX = Math.floor((point.x + reach) / chunkSize + .5);
    const minZ = Math.floor((point.z - reach) / chunkSize + .5), maxZ = Math.floor((point.z + reach) / chunkSize + .5);
    for (let cx = minX; cx <= maxX; cx++) for (let cz = minZ; cz <= maxZ; cz++) {
      const chunk = chunks.get(`${cx}:${cz}`);
      if (chunk) visit(chunk);
    }
  }

  function walkSurfaceHeight(x: number, z: number) {
    const cx = Math.floor(x / chunkSize + .5), cz = Math.floor(z / chunkSize + .5);
    const localX = (x - cx * chunkSize + chunkSize / 2) / groundSpacing;
    const localZ = (z - cz * chunkSize + chunkSize / 2) / groundSpacing;
    const ix = Math.min(segments - 1, Math.floor(localX)), iz = Math.min(segments - 1, Math.floor(localZ));
    const u = localX - ix, v = localZ - iz;
    const positions = chunks.get(`${cx}:${cz}`)?.ground.getAttribute("position");
    const vertex = iz * (segments + 1) + ix;
    // Before a fast-travel destination has streamed, evaluate the same three
    // grid vertices from the source terrain. Both paths share the diagonal.
    const x0 = (cx - .5) * chunkSize + ix * groundSpacing, z0 = (cz - .5) * chunkSize + iz * groundSpacing;
    const b = positions ? positions.getY(vertex + 1) : terrainHeight(x0 + groundSpacing, z0);
    const c = positions ? positions.getY(vertex + segments + 1) : terrainHeight(x0, z0 + groundSpacing);
    let ground: number;
    if (u + v <= 1) {
      const a = positions ? positions.getY(vertex) : terrainHeight(x0, z0);
      ground = a + u * (b - a) + v * (c - a);
    } else {
      const d = positions ? positions.getY(vertex + segments + 2) : terrainHeight(x0 + groundSpacing, z0 + groundSpacing);
      ground = d + (1 - u) * (c - d) + (1 - v) * (b - d);
    }
    return paving.height(x, z, islands.height(x, z, ground));
  }

  function makeChunk(cx: number, cz: number): Chunk {
    const group = new THREE.Group();
    const obstacles: Obstacle[] = [];
    group.name = `land:${cx}:${cz}`;
    group.userData.centerX = cx * chunkSize;
    group.userData.centerZ = cz * chunkSize;
    const terrain = new THREE.PlaneGeometry(chunkSize, chunkSize, segments, segments);
    terrain.rotateX(-Math.PI / 2);
    const vertices = terrain.getAttribute("position");
    const normals = terrain.getAttribute("normal");
    const colors: number[] = [];
    const color = new THREE.Color();
    const terrainNormal = new THREE.Vector3();
    for (let i = 0; i < vertices.count; i++) {
      const x = vertices.getX(i) + cx * chunkSize, z = vertices.getZ(i) + cz * chunkSize;
      const y = terrainHeight(x, z), coast = shoreDistance(x, z);
      vertices.setXYZ(i, x, y, z);
      // Analytic samples on both sides of a chunk edge keep the lighting
      // continuous when adjacent chunks are created at different times.
      terrainNormal.set(terrainHeight(x - .4, z) - terrainHeight(x + .4, z), .8, terrainHeight(x, z - .4) - terrainHeight(x, z + .4)).normalize();
      normals.setXYZ(i, terrainNormal.x, terrainNormal.y, terrainNormal.z);
      const patch = noise2(x * .032, z * .032);
      color.copy(palette.grass).lerp(palette.meadow, smoothstep(.25, .82, patch));
      color.lerp(palette.warmGrass, smoothstep(20, 48, y) * .33);
      color.lerp(palette.darkGrass, (1 - smoothstep(.05, .5, patch)) * .18);
      color.lerp(palette.sand, 1 - smoothstep(8, 25, coast));
      if (y < 0) color.copy(palette.shallow).lerp(palette.sand, .4);
      colors.push(color.r, color.g, color.b);
    }
    terrain.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
    const ground = new THREE.Mesh(terrain, groundMaterial);
    ground.receiveShadow = true;
    group.add(ground);

    const treePoints: { x: number; z: number; height: number; scale: number }[] = [];
    const shrubPoints: { x: number; z: number; height: number; scale: number }[] = [];
    const flowers: { x: number; z: number; height: number; scale: number }[] = [];
    const rocks: { x: number; z: number; height: number; scale: number }[] = [];
    for (let i = 0; i < (mobile ? 38 : 62); i++) {
      const x = (cx + hash2(cx * 139 + i, cz * 41 + 3) - .5) * chunkSize;
      const z = (cz + hash2(cx * 83 + i, cz * 97 + 11) - .5) * chunkSize;
      const y = walkSurfaceHeight(x, z);
      if (y < .6 || reserved(x, z, 2)) continue;
      const point = { x, z, height: y, scale: .72 + hash2(x, z) * 1.1 };
      if (i % 5 === 0) {
        point.height = treeBase(x, z, point.scale);
        treePoints.push(point);
        obstacles.push({ shape: "cylinder", x, z, radius: .76 * point.scale, minY: point.height, maxY: point.height + .76 * point.scale, id: `tree-roots:${cx}:${cz}:${i}` });
        obstacles.push({ shape: "cylinder", x, z, radius: .48 * point.scale, minY: point.height, maxY: point.height + 6 * point.scale, id: `tree-trunk:${cx}:${cz}:${i}` });
      } else if (i % 5 < 3) shrubPoints.push(point);
      else {
        rocks.push(point);
        obstacles.push({ shape: "cylinder", x, z, radius: .8 * point.scale, minY: y - .22 * point.scale, maxY: y + .78 * point.scale, id: `rock:${cx}:${cz}:${i}` });
      }
    }
    for (let i = 0; i < (mobile ? 60 : 135); i++) {
      const x = (cx + hash2(cx * 43 + i, cz * 23 + 13) - .5) * chunkSize;
      const z = (cz + hash2(cx * 47 + i, cz * 37 + 15) - .5) * chunkSize;
      const y = walkSurfaceHeight(x, z);
      if (y > 1.8 && !reserved(x, z, 0)) flowers.push({ x, z, height: y, scale: .13 + hash2(z, x) * .15 });
    }
    const instanced = (geo: THREE.BufferGeometry, mat: THREE.Material, count: number, casts = true) => {
      if (!count) return null;
      const instances = new THREE.InstancedMesh(geo, mat, count);
      instances.castShadow = casts;
      instances.receiveShadow = true;
      group.add(instances);
      return instances;
    };
    const canopyGroup = new THREE.Group();
    canopyGroup.layers.set(1);
    const crowns: CameraProxy[] = [];
    const foliageChunk = foliage.addChunk(group, treePoints, shrubPoints, flowers, Math.abs(cx - chunkX) <= 1 && Math.abs(cz - chunkZ) <= 1,
      (matrix) => crowns.push(crownProxy(canopyGroup, matrix)));
    const stones = instanced(sphere, stone, rocks.length);
    rocks.forEach((p, i) => stones!.setMatrixAt(i, compose(p.x, p.height + .28 * p.scale, p.z, .7 * p.scale, .5 * p.scale, .8 * p.scale, hash2(p.x, p.z) * 6)));

    for (const object of group.children) if (object instanceof THREE.InstancedMesh) {
      object.instanceMatrix.needsUpdate = true;
      object.computeBoundingSphere();
    }
    const chunkCollisionGroup = new THREE.Group();
    chunkCollisionGroup.name = `solid-land:${cx}:${cz}`;
    chunkCollisionGroup.layers.set(1);
    // Keep each solid addressable by the broad phase. A group-wide
    // InstancedMesh raycast would test every instance for every camera probe.
    for (const solid of obstacles) {
      const proxy = new THREE.Mesh(collisionCylinder, collisionMaterial);
      proxy.layers.set(1);
      proxy.matrixAutoUpdate = false; proxy.matrixWorldAutoUpdate = false;
      proxy.matrix.copy(compose(solid.x, (solid.minY + solid.maxY) / 2, solid.z, solid.radius, solid.maxY - solid.minY, solid.radius));
      proxy.matrixWorld.copy(proxy.matrix);
      chunkCollisionGroup.add(proxy);
    }
    chunkCollisionGroup.add(canopyGroup);
    collisionRoot.add(chunkCollisionGroup);
    root.add(group);
    return { group, collisionGroup: chunkCollisionGroup, ground: terrain, obstacles, crowns, disposeFoliage: foliageChunk.dispose };
  }

  function stream(position: THREE.Vector3) {
    const cx = Math.floor(position.x / chunkSize + .5), cz = Math.floor(position.z / chunkSize + .5);
    if (cx === chunkX && cz === chunkZ) return;
    chunkX = cx; chunkZ = cz;
    const desired = new Set<string>();
    for (let dz = -chunkRadius; dz <= chunkRadius; dz++) for (let dx = -chunkRadius; dx <= chunkRadius; dx++) {
      const x = cx + dx, z = cz + dz, key = `${x}:${z}`;
      desired.add(key);
      if (!chunks.has(key)) chunks.set(key, makeChunk(x, z));
    }
    for (const [key, chunk] of chunks) if (!desired.has(key)) {
      root.remove(chunk.group);
      collisionRoot.remove(chunk.collisionGroup);
      chunk.disposeFoliage();
      chunk.ground.dispose();
      chunk.group.traverse((object) => { if (object instanceof THREE.InstancedMesh) object.dispose(); });
      chunks.delete(key);
    }
  }
  const meadow = createMeadow(mobile, walkSurfaceHeight, (x,z) =>
    shoreDistance(x,z)>19 && distanceToRoad(x,z)>2.65 && Math.hypot(x,z-15)>6.5);
  root.add(meadow.group);

  return {
    update(_dt: number, time: number, position: THREE.Vector3) {
      if (disposed) return;
      stream(position);
      foliage.update(time, position);
      meadow.update(reducedMotion ? 0 : time, position.x, position.z);
      airmail.update(reducedMotion ? 0 : time);
      flyGulls(reducedMotion ? 0 : time);
      sock.rotation.y=-.30+(reducedMotion?0:Math.sin(time*.47)*.1);
      sock.rotation.z=reducedMotion?0:Math.sin(time*1.32)*.06;
      sky.position.copy(position);
      // The cache extends a complete chunk beyond the fog. Whole chunks whose
      // nearest corner is already invisible can skip both colour and shadows.
      for (const chunk of chunks.values()) chunk.group.visible = Math.hypot(chunk.group.userData.centerX - position.x, chunk.group.userData.centerZ - position.z) < (mobile ? 350 : 390);
      if (!reducedMotion) {
        sails.rotation.z = -time * .2;
        movingBlades.rotation.z = sails.rotation.z;
        movingBlades.updateMatrixWorld(true);
        const swell = Math.sin(time * .65) * .09;
        boat.position.y = .45 + swell;
        for (const { solid, minY, maxY } of boatSolids) { solid.minY = minY + swell; solid.maxY = maxY + swell; }
        for (const { proxy, baseY } of boatProxies) {
          proxy.matrix.elements[13] = baseY + swell;
          proxy.matrixWorld.copy(proxy.matrix);
        }
        waterUniforms.time.value = time;

      }
      // A following sunlight frustum keeps real contact shadows on the player
      // and nearby trees throughout a journey, rather than only at spawn.
      sunlight.target.position.set(position.x, position.y, position.z);
      sunlight.position.set(position.x - 75, position.y + 110, position.z + 65);
      sunlight.target.updateMatrixWorld();
      water.position.x = Math.round(position.x / 500) * 500;
      water.position.z = Math.round(position.z / 500) * 500;
    },
    walkSurfaceHeight,
    atlasHeight: (x: number, z: number) => islands.height(x, z, terrainHeight(x, z)),
    obstacles: (position?: PointXZ, radius = 3) => {
      if (!position) return [...staticObstacles, ...Array.from(chunks.values()).flatMap((chunk) => chunk.obstacles)];
      const within = (s: Obstacle) => (s.x - position.x) ** 2 + (s.z - position.z) ** 2 <= (radius + s.radius) ** 2;
      const nearby = staticObstacles.filter(within);
      forNearbyChunks(position, radius, (chunk) => { for (const item of chunk.obstacles) if (within(item)) nearby.push(item); });
      return nearby;
    },
    collisionRoot: () => collisionRoot,
    collisionMeshes: (position?: PointXZ, radius = 26) => {
      if (!position) return collisionRoot.children;
      const nearby: THREE.Object3D[] = [];
      for (const proxy of staticProxies) if (intersectsXZ(position, radius, proxy.bounds)) nearby.push(proxy.object);
      if (Math.hypot(position.x - movingBlades.position.x, position.z - movingBlades.position.z) <= radius + 9) nearby.push(movingBlades);
      forNearbyChunks(position, radius, (chunk) => {
        for (const crown of chunk.crowns) if (intersectsXZ(position, radius, crown.bounds)) nearby.push(crown.object);
        chunk.obstacles.forEach((s, i) => {
          if ((s.x - position.x) ** 2 + (s.z - position.z) ** 2 <= (s.radius + radius) ** 2) nearby.push(chunk.collisionGroup.children[i]);
        });
      });
      return nearby;
    },
    stats: () => ({ chunks: chunks.size, staticColliders: staticObstacles.length }),
    dispose() {
      if (disposed) return;
      disposed = true;
      scene.remove(root);
      scene.remove(collisionRoot);
      for (const chunk of chunks.values()) {
        chunk.disposeFoliage();
        chunk.ground.dispose();
        chunk.group.traverse((object) => { if (object instanceof THREE.InstancedMesh) object.dispose(); });
      }
      chunks.clear();
      paving.clear();
      islands.clear();
      collisionRoot.clear(); staticCollisionRoot.clear();
      staticFoliage.forEach((batch) => batch.dispose());
      foliage.dispose();
      airmail.dispose(); meadow.dispose();
      painted.dispose();
      geometries.forEach((geo) => geo.dispose());
      materials.forEach((mat) => mat.dispose());
      textures.forEach((texture) => texture.dispose());
      staticInstances.forEach((instances) => instances.dispose());
      sunlight.shadow.map?.dispose();
    },
  };
}
