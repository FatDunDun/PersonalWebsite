import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createQuayTerrainGeometry, enamelSign, landmarkNames, pierWood, quayPaving } from './station-surfaces';
import { createHeadland } from './station-headland';
import { createPierShelter } from './station-pier';
import { createStreetDetails } from './station-street';
import { createGulls } from './station-gulls';
import { createSea } from './world-sea';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import stationUrl from './assets/station.glb?url';
import dracoJS from 'three/examples/jsm/libs/draco/draco_wasm_wrapper.js?url';
import dracoWasm from 'three/examples/jsm/libs/draco/draco_decoder.wasm?url';
import { LANDMARKS, RAILWAY, routeSurfaceHeight, PIER_START, PIER_LENGTH, PIER_WIDTH, PIER_YAW, hash2 } from './terrain.mjs';
import { createStationCollision } from './station-collision';
import { createStationWeather } from './station-weather';
import type { CoastClimate } from './world-climate';
import { MAIN_VIEW_DETAIL_LAYER } from './world-render-quality';

type Point = { x: number; y?: number; z: number };
type Solid = { shape: string; x: number; z: number; halfX: number; halfZ: number; rotation: number; minY: number; maxY: number };

// One depth-tested pass for the light scattered around all the paper lanterns
// and pier lamps. A full-screen bloom pass would also wash out the painted signs.
function lampHalos(centers: THREE.Vector3[]) {
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { strength: { value: 0 } },
    vertexShader: `
      varying float facing;
      void main() {
        vec4 p = modelViewMatrix * instanceMatrix * vec4(position, 1.);
        facing = max(dot(normalMatrix * normal, normalize(-p.xyz)), 0.);
        gl_Position = projectionMatrix * p;
      }
    `,
    fragmentShader: `
      uniform float strength;
      varying float facing;
      void main() {
        float falloff = pow(facing, 6.) * .32 + pow(facing, 24.) * .68;
        gl_FragColor = vec4(1., .64, .24, strength * falloff);
      }
    `,
  });
  const halos = new THREE.InstancedMesh(new THREE.SphereGeometry(1.25, 18, 12), material, centers.length);
  const transform = new THREE.Matrix4();
  centers.forEach((center, i) => halos.setMatrixAt(i, transform.makeTranslation(center)));
  halos.name = 'coastal-lantern-halos';
  return halos;
}

export async function createStation(scene: THREE.Scene, renderer: THREE.WebGLRenderer, options: { mobile: boolean; reducedMotion: boolean; highlandName: string; availablePanels: string[] }) {
  const root = new THREE.Group();
  scene.add(root);
  scene.background = new THREE.Color('#8ba7be');
  scene.fog = new THREE.FogExp2('#8ba7be', .0022);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  const environmentMap = pmrem.fromScene(room, .04);
  scene.environment = environmentMap.texture;
  scene.environmentIntensity = .38;
  room.dispose(); pmrem.dispose();
  const hemisphere = new THREE.HemisphereLight('#cad5f3', '#726478', 1.5);
  root.add(hemisphere);
  const sun = new THREE.DirectionalLight('#ffd8ad', 2.5);
  sun.position.set(-46, 42, 33);
  sun.target.position.set(9, .5, 9);
  sun.castShadow = true;
  sun.shadow.mapSize.setScalar(options.mobile ? 1024 : 1536);
  Object.assign(sun.shadow.camera, { left: -58, right: 58, top: 58, bottom: -58, near: 1, far: 230 });
  sun.shadow.autoUpdate = false; sun.shadow.needsUpdate = true;
  sun.shadow.normalBias = .035;
  sun.shadow.bias = -.00015;
  sun.shadow.camera.updateProjectionMatrix();
  root.add(sun, sun.target);
  const skylight = new THREE.DirectionalLight('#a8bee8', .68); skylight.position.set(18, 22, -35); root.add(skylight);

  const nightLights: { light: THREE.PointLight; intensity: number }[] = [];
  const emissiveWindows = new Map<THREE.MeshStandardMaterial, number>();
  function registerNightLight(light: THREE.PointLight) {
    nightLights.push({ light, intensity: light.intensity });
    root.add(light);
  }
  for (const x of [-6, 7]) {
    const shopLight = new THREE.PointLight('#ffb062', 50, 12, 2);
    shopLight.position.set(x, 4.5, 18.4); registerNightLight(shopLight);
  }
  const sea = createSea(scene, renderer, options);

  const quaySpan = 110;
  const ground = new THREE.Mesh(createQuayTerrainGeometry(quaySpan, 96), quayPaving(quaySpan));
  ground.name = 'station-quay-ground';
  ground.receiveShadow = true; root.add(ground);

  const decoder = new DRACOLoader().setDecoderPath({ js: dracoJS, wasm: dracoWasm });
  decoder.setWorkerLimit(2);
  const loader = new GLTFLoader().setDRACOLoader(decoder);
  const gltf = await loader.loadAsync(stationUrl);
  decoder.dispose();
  const structures = new THREE.Group(); root.add(structures);
  const station = gltf.scene;
  station.scale.setScalar(.065); station.position.set(5.6, 13.9, 1.65);
  station.traverse(object => {
    if (!(object instanceof THREE.Mesh)) return;
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    // The authored outline is an expanded shell around the same model.
    // Duplicate silhouettes and alpha-blended glass add no useful shadow.
    object.castShadow = materials.some(material => material.name !== 'outline' && !material.transparent);
    object.receiveShadow = materials.some(material => material.name !== 'outline');
    if (!object.receiveShadow) object.layers.set(MAIN_VIEW_DETAIL_LAYER);
    for (const material of materials) {
      if (material instanceof THREE.MeshStandardMaterial) {
        material.envMapIntensity = .45;
        if (material.name === 'interiors' || material.name === 'glassmat') {
          material.emissive.set(material.name === 'interiors' ? '#ffbf68' : '#ffad58');
          material.emissiveIntensity = material.name === 'interiors' ? 1.8 : .57;
          emissiveWindows.set(material, material.emissiveIntensity);
        }
        if (material.map) material.map.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
      }
    }
  });
  structures.add(station); station.updateMatrixWorld(true);
  const mixer = new THREE.AnimationMixer(station);
  for (const clip of gltf.animations) {
    // The train stays parked beside the platform, with static collision.
    const ambient = clip.clone();
    ambient.tracks = ambient.tracks.filter(track => !/Object675|Object680|Object681/.test(track.name));
    mixer.clipAction(ambient).play();
    for (const track of ambient.tracks) {
      const name = THREE.PropertyBinding.parseTrackName(track.name).nodeName;
      const node = THREE.PropertyBinding.findNode(station, name);
      if (node instanceof THREE.Object3D) node.userData.stationCollision = false;
    }
  }

  const solids: Solid[] = [];
  const proxies = new THREE.Group(); root.add(proxies);
  const proxyMaterial = new THREE.MeshBasicMaterial();
  const wood = pierWood();
  const darkMetal = new THREE.MeshStandardMaterial({ color: '#344a50', roughness: .6, metalness: .45 });
  const glass = new THREE.MeshStandardMaterial({ color: '#ffda91', emissive: '#ffd087', emissiveIntensity: 1.3, roughness: .4 });
  const boxes: THREE.Mesh<THREE.BoxGeometry, THREE.Material>[] = [];
  function box(x: number, y: number, z: number, w: number, h: number, d: number, material: THREE.Material, solid = false) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
    if (material === wood) {
      const tone = .7 + hash2(x, z) * .34;
      const colors = new Float32Array(mesh.geometry.getAttribute('position').count * 3).fill(tone);
      mesh.geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    }
    mesh.position.set(x, y, z); mesh.castShadow = true; mesh.receiveShadow = true; structures.add(mesh); boxes.push(mesh);
    if (solid) {
      solids.push({ shape: 'box', x, z, halfX: w / 2, halfZ: d / 2, minY: y - h / 2, maxY: y + h / 2, rotation: 0 });
      const proxy = new THREE.Mesh(mesh.geometry, proxyMaterial); proxy.position.copy(mesh.position); proxy.layers.set(1); proxies.add(proxy);
    }
    return mesh;
  }
  // The coastal railway continues beyond the station in both directions.
  // Its walkway is continuous, so exploring never ends at the model's edge.
  const concrete = new THREE.MeshStandardMaterial({ name: 'railway-concrete', color: '#7c898c', roughness: .95 });
  const rail = new THREE.MeshStandardMaterial({ color: '#535e60', roughness: .4, metalness: .65 });
  const deckThickness = .5;
  const extensionLength = RAILWAY.end - RAILWAY.start, extensionCenter = (RAILWAY.start + RAILWAY.end) / 2;
  for (const side of [-1, 1]) {
    box(side * extensionCenter, RAILWAY.deckY - deckThickness / 2, RAILWAY.centerZ, extensionLength, deckThickness, RAILWAY.maxZ - RAILWAY.minZ, concrete);
    for (const z of [-15.25, -13.55]) box(side * extensionCenter, .99, z, extensionLength, .13, .09, rail);
    for (let i = 0; i < 180; i++) box(side * (25 + i * 1.8), .85, RAILWAY.centerZ, .18, .08, 2.8, wood);
    for (let i = 0; i < 18; i++) {
      const x = side * (27 + i * 19);
      box(x, -1.2, -14.4, .65, 3, 3.7, concrete);
      box(x, 4.4, -16.55, .15, 7.2, .15, darkMetal, true);
      box(x, 7.85, -15.6, .11, .12, 2.2, darkMetal);
      const cablePoints = [new THREE.Vector3(x, 7.9, -14.6), new THREE.Vector3(x + side * 9.5, 7.4, -14.6), new THREE.Vector3(x + side * 19, 7.9, -14.6)];
      const cable = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(cablePoints), 10, .018, 3, false), darkMetal);
      root.add(cable);
    }
  }
  // Decking follows the same centreline and width used by feet and the atlas.
  const alongX = Math.sin(PIER_YAW), alongZ = Math.cos(PIER_YAW);
  const boardCount = 138;
  for (let i = 0; i < boardCount; i++) {
    const d = (i + .5) * PIER_LENGTH / boardCount;
    const board = box(PIER_START.x + alongX * d, .87, PIER_START.z + alongZ * d, PIER_WIDTH, .14, PIER_LENGTH / boardCount, wood);
    board.rotation.y = PIER_YAW;
    board.userData.stationCollision = false;
  }
  for (const side of [-1, 1]) {
    const off = side * (PIER_WIDTH / 2 - .15);
    const cx = PIER_START.x + alongZ * off, cz = PIER_START.z - alongX * off;
    box(cx + alongX * PIER_LENGTH / 2, .64, cz + alongZ * PIER_LENGTH / 2, .18, .3, PIER_LENGTH, wood).rotation.y = PIER_YAW;
    for (let i = 0; i <= 10; i++) {
      const d = PIER_LENGTH * i / 10;
      box(cx + alongX * d, -.33, cz + alongZ * d, .24, 2.05, .24, wood).rotation.y = PIER_YAW;
    }
  }
  for (let i = 0; i < 25; i++) box(49, .85, 44.16 + i * .32, 9, .16, .32, wood);
  // Tide-darkened piles and joists keep the end platform physically grounded.
  for (const x of [45.2, 49, 52.8]) {
    box(x, .57, 48, .26, .42, 8, wood);
    for (const z of [44.7, 48, 51.3]) {
      box(x, -.93, z, .33, 3.4, .33, wood);
      box(x, .24, z, .345, .095, .345, darkMetal);
    }
  }
  for (const z of [44.4, 51.6]) box(49, .61, z, 8.95, .32, .16, wood);
  for (let i = 0; i < 8; i++) {
    box(47.1, .93 - (i + 1) * .23 - .065, 52.19 + i * .38, 2.2, .13, .37, wood);
  }
  const pierLights: THREE.Vector3[] = [];
  function lantern(x: number, z: number, y = .9) {
    pierLights.push(new THREE.Vector3(x, y + 2.58, z));
    box(x, y + 1.4, z, .09, 2.8, .09, darkMetal, true);
    box(x, y + 2.83, z, .52, .09, .52, darkMetal);
    box(x, y + 2.58, z, .32, .42, .32, glass);
    box(x, y + 2.34, z, .44, .08, .44, darkMetal);
    const glow = new THREE.PointLight('#ffc57c', 6, 6, 2); glow.position.set(x, y + 2.4, z); registerNightLight(glow);
  }
  for (const [x, z] of [[-20, 18], [17, 23], [-20, -13], [23, -10], [20, 30.9], [34, 40.1]]) lantern(x, z);
  // Small scene objects mark actual content positions. Their labels live in the accessible UI.
  for (const point of LANDMARKS.filter(p => options.availablePanels.includes(p.panel))) {
    const y = point.region === 'highland' ? .94 : .9;
    box(point.x, y + .6, point.z, .12, 1.2, .12, darkMetal, true);
    box(point.x, y + 1.2, point.z, .9, .52, .12, wood, true);
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(.87, .48), enamelSign(landmarkNames[point.id]));
    sign.position.set(point.x, y + 1.2, point.z + .062); root.add(sign);
  }
  // Jointed stone edging follows the same rounded footprint as the ground.
  const curbSize = [1.02, 1.35, .62] as const;
  const curbGeometry = new RoundedBoxGeometry(...curbSize, 2, .07);
  const curbBlock = new THREE.BoxGeometry(...curbSize);
  const curbCollision = new THREE.Group();
  const curbMaterial = new THREE.MeshStandardMaterial({ color: '#6c7d81', roughness: .92 });
  const curbTransforms: THREE.Matrix4[] = [];
  const transform = new THREE.Object3D();
  for (let side = 0; side < 4; side++) {
    const angle = side * Math.PI / 2;
    for (let i = 0; i < 40; i++) {
      const localX = -19.5 + i, localZ = 24.7;
      transform.position.set(localX * Math.cos(angle) + localZ * Math.sin(angle), .17, -localX * Math.sin(angle) + localZ * Math.cos(angle));
      transform.rotation.set(0, angle, 0); transform.updateMatrix(); curbTransforms.push(transform.matrix.clone());
    }
    for (let i = 0; i < 8; i++) {
      const a = angle + (i + .5) * Math.PI / 16;
      transform.position.set(Math.cos(angle + Math.PI / 4) * 28.284 + Math.cos(a) * 4.7, .17, Math.sin(angle + Math.PI / 4) * 28.284 + Math.sin(a) * 4.7);
      transform.rotation.set(0, -a - Math.PI / 2, 0); transform.updateMatrix(); curbTransforms.push(transform.matrix.clone());
    }
  }
  const curb = new THREE.InstancedMesh(curbGeometry, curbMaterial, curbTransforms.length);
  curbTransforms.forEach((matrix, i) => {
    curb.setMatrixAt(i, matrix);
    const block = new THREE.Mesh(curbBlock, proxyMaterial);
    block.matrixAutoUpdate = false;
    block.matrix.copy(matrix);
    curbCollision.add(block);
  });
  curb.castShadow = true; curb.receiveShadow = true; root.add(curb);
  structures.add(curbCollision);
  // A reading bench at the end of the pier.
  for (let plank = 0; plank < 4; plank++) box(50, 1.48, 49.8 + plank * .18, 2.7, .1, .15, wood, true);
  for (const side of [-1, 1]) box(50 + side * 1.05, 1.2, 50, .12, .5, .7, darkMetal, true);
  box(50, 1.97, 50.45, 2.7, .63, .08, wood, true);
  const headland = createHeadland();
  const street = createStreetDetails();
  const shelter = createPierShelter(options.highlandName, options.availablePanels);
  structures.add(headland.group, street.group, shelter.group);
  structures.updateMatrixWorld(true);
  const collision = createStationCollision(structures, [ground, headland.terrain], 'pig');
  // The octree now owns the transformed triangles for each quay stone.
  curbCollision.removeFromParent();
  curbBlock.dispose();
  // Static props share a draw call per material, including their shadow pass.
  const batches = new Map<THREE.Material, THREE.BufferGeometry[]>();
  for (const mesh of boxes) {
    const list = batches.get(mesh.material) || [];
    list.push(mesh.geometry.clone().applyMatrix4(mesh.matrixWorld)); batches.set(mesh.material, list);
    mesh.removeFromParent();
    if (!proxies.children.some(proxy => proxy instanceof THREE.Mesh && proxy.geometry === mesh.geometry)) mesh.geometry.dispose();
  }
  for (const [material, geometries] of batches) {
    const geometry = mergeGeometries(geometries)!;
    const mesh = new THREE.Mesh(geometry, material); mesh.castShadow = true; mesh.receiveShadow = true; root.add(mesh);
    geometries.forEach(value => value.dispose());
  }
  proxies.updateMatrixWorld(true);
  const halos = lampHalos([...pierLights, ...street.lanternCenters]);
  const gulls = createGulls(options.reducedMotion);
  root.add(halos, gulls.mesh);
  const effects = createStationWeather(root, options, (x, z) => collision.supportHeight(x, z, 65, routeSurfaceHeight(x, z)));
  const sunlightDay = new THREE.Color('#ffedd5'), sunlightTwilight = new THREE.Color('#ffb084');
  const skyDay = new THREE.Color('#d8e9ff'), skyNight = new THREE.Color('#899ff9');
  const skyWeather = new THREE.Color('#b7cbde'), skyTwilight = new THREE.Color('#f5c5ad');
  const bounceNight = hemisphere.groundColor.clone(), bounceDay = new THREE.Color('#ab8d76');
  const moonlight = new THREE.Color('#8fa9ff');
  const lightDirection = new THREE.Vector3();
  const shadowDirection = new THREE.Vector3();
  const shadowPlayer = new THREE.Vector3();
  const shadowCenter = new THREE.Vector3(9, .5, 9);
  let playerY = .9, lastShadow = -Infinity;
  let lampsLit = false;
  let shadowWasLit = false;
  function walkSurfaceHeight(x: number, z: number, feetY = playerY) {
    return collision.supportHeight(x, z, feetY + .32, routeSurfaceHeight(x, z));
  }
  return {
    walkSurfaceHeight,
    atlasHeight: routeSurfaceHeight,
    resolvePlayer: collision.resolve,
    placePlayer: collision.place,
    cameraLimit: collision.cameraLimit,
    obstacles: (_point: Point) => solids,
    collisionMeshes: (_point: Point, _distance: number) => [proxies],
    update(dt: number, time: number, player: THREE.Vector3, climate: CoastClimate, heading = 0) {
      playerY = player.y;
      effects.setContact(player, heading);
      gulls.update(dt, climate);
      const direct = THREE.MathUtils.smoothstep(climate.sunY, -.035, .24);
      const overcast = THREE.MathUtils.smoothstep(climate.cloud, .3, 1);
      const glow = Math.max(1 - climate.daylight, overcast * .31) * .89 + .11;
      // In daylight the fixtures still have painted glass, while their local
      // light sources are off. Two thresholds avoid swapping lighting
      // programs repeatedly around dusk.
      lampsLit = lampsLit ? glow > .19 : glow > .23;
      const illumination = lampsLit ? (glow - .19) / .81 : 0;
      sun.color.copy(sunlightDay).lerp(sunlightTwilight, climate.twilight * .94);
      sun.intensity = direct * (2.4 - overcast * 1.92);
      hemisphere.color.copy(skyNight).lerp(skyDay, climate.daylight)
        .lerp(skyTwilight, climate.twilight * (1 - overcast) * .38).lerp(skyWeather, overcast * .55);
      hemisphere.groundColor.copy(bounceNight).lerp(bounceDay, climate.daylight);
      hemisphere.intensity = .58 + climate.daylight * (.94 - overcast * .09);
      skylight.color.copy(moonlight).lerp(skyDay, climate.daylight);
      skylight.intensity = .27 + climate.daylight * .42;
      scene.environmentIntensity = .16 + climate.daylight * .25;
      for (const { light, intensity } of nightLights) {
        light.visible = lampsLit;
        light.intensity = intensity * illumination;
      }
      for (const [material, intensity] of emissiveWindows) material.emissiveIntensity = intensity * illumination;
      glass.emissiveIntensity = 1.4 * glow;
      halos.visible = lampsLit;
      halos.material.uniforms.strength.value = illumination * .48;
      street.setLanternLevel(glow);
      shelter.setLampLevel(glow, illumination);

      lightDirection.set(climate.sunX, Math.max(.075, climate.sunY), climate.sunZ).normalize();
      const lit = sun.intensity > .055;
      const sinceShadow = time - lastShadow;
      const traveledFromCenter = Math.hypot(player.x - shadowCenter.x, player.z - shadowCenter.z) > 7 ||
        Math.max(.5, player.y) > shadowCenter.y + 5 || Math.max(.5, player.y) < shadowCenter.y - 5;
      const movedOnLand = player.y > 0 && shadowPlayer.distanceToSquared(player) > .22 ** 2;
      const sunMoved = lightDirection.distanceToSquared(shadowDirection) > .007 ** 2;
      if (lit && (!shadowWasLit || sinceShadow > (options.mobile ? .16 : .115) &&
        (traveledFromCenter || movedOnLand || sunMoved || sinceShadow > .65))) {
        if (traveledFromCenter) {
          shadowCenter.set(Math.round(player.x / 2) * 2, Math.max(.5, Math.round(player.y / 2) * 2), Math.round(player.z / 2) * 2);
        }
        shadowDirection.copy(lightDirection);
        shadowPlayer.copy(player);
        sun.target.position.copy(shadowCenter);
        sun.position.copy(shadowDirection).multiplyScalar(103).add(shadowCenter);
        sun.shadow.needsUpdate = true;
        lastShadow = time;
      } else if (!lit) {
        sun.position.copy(lightDirection).multiplyScalar(103).add(sun.target.position);
      }
      shadowWasLit = lit;
      if (!options.reducedMotion) mixer.update(dt);
      sea.update(time, player, climate);
    },
    resize: sea.resize,
    beforeRender(camera: THREE.Camera, dt: number, climate: CoastClimate) {
      effects.update(dt, camera, climate);
      sea.beforeRender(camera);
    },
    stats: () => ({ chunks: 1 }),
    dispose() {
      mixer.stopAllAction(); mixer.uncacheRoot(station); effects.dispose(); collision.dispose(); sea.dispose();
      const geometries = new Set<THREE.BufferGeometry>(), materials = new Set<THREE.Material>(), textures = new Set<THREE.Texture>();
      root.traverse(object => {
        if (!(object instanceof THREE.Mesh)) return;
        geometries.add(object.geometry);
        for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
          materials.add(material);
          for (const value of Object.values(material)) if (value instanceof THREE.Texture) textures.add(value);
        }
      });
      geometries.forEach(value => value.dispose()); materials.forEach(value => value.dispose()); textures.forEach(value => value.dispose());
      environmentMap.dispose(); scene.remove(root); scene.environment = null;
    },
  };
}
