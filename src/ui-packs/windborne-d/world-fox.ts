import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import foxUrl from "./assets/fox.glb?url";
import { FOX_SWIM_PITCH } from "./world-model.mjs";

type FoxState = {
  speed: number;
  grounded: boolean;
  swimming: boolean;
  heading: number;
  waterDepth?: number;
  solids?: readonly unknown[];
};

// The source mesh has separate vertices at every triangle and UV seam. Smooth
// neighbouring faces without welding UVs, weights, or opposite sides of ears.
function softenCoatNormals(geometry: THREE.BufferGeometry) {
  geometry.computeVertexNormals();
  const positions = geometry.getAttribute('position');
  const normals = geometry.getAttribute('normal');
  const neighbours = new Map<string, number[]>();
  for (let i = 0; i < positions.count; i++) {
    const key = `${Math.round(positions.getX(i) * 1000)},${Math.round(positions.getY(i) * 1000)},${Math.round(positions.getZ(i) * 1000)}`;
    const entries = neighbours.get(key);
    if (entries) entries.push(i);
    else neighbours.set(key, [i]);
  }
  const smooth = new Float32Array(normals.count * 3);
  const original = new THREE.Vector3(), adjacent = new THREE.Vector3(), sum = new THREE.Vector3();
  for (const indices of neighbours.values()) {
    for (const index of indices) {
      original.fromBufferAttribute(normals, index);
      sum.set(0, 0, 0);
      for (const neighbour of indices) {
        adjacent.fromBufferAttribute(normals, neighbour);
        if (original.dot(adjacent) > .26) sum.add(adjacent);
      }
      sum.normalize().toArray(smooth, index * 3);
    }
  }
  geometry.setAttribute('normal', new THREE.BufferAttribute(smooth, 3));
}

function shadeCoat(material: THREE.MeshStandardMaterial) {
  material.flatShading = false;
  material.roughness = .94;
  material.metalness = 0;
  if (material.map) material.map.anisotropy = 4;
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 foxCoatPosition;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nfoxCoatPosition = position;');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `
      #include <common>
      varying vec3 foxCoatPosition;
      float coatHash(vec3 p) {
        return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453);
      }
      float coatNoise(vec3 p) {
        vec3 i = floor(p), f = fract(p);
        f = f * f * (3. - 2. * f);
        return mix(mix(mix(coatHash(i), coatHash(i + vec3(1,0,0)), f.x),
          mix(coatHash(i + vec3(0,1,0)), coatHash(i + vec3(1,1,0)), f.x), f.y),
          mix(mix(coatHash(i + vec3(0,0,1)), coatHash(i + vec3(1,0,1)), f.x),
          mix(coatHash(i + vec3(0,1,1)), coatHash(i + vec3(1,1,1)), f.x), f.y), f.z);
      }
    `).replace('#include <map_fragment>', `
      #include <map_fragment>
      vec3 coat = diffuseColor.rgb;
      float ginger = smoothstep(.06, .24, coat.r - coat.g) * smoothstep(.02, .12, coat.g - coat.b);
      vec3 p = foxCoatPosition;
      float mottling = coatNoise(p * .095);
      float back = smoothstep(39., 61., p.y) * (1. - smoothstep(25., 54., p.z));
      vec3 rust = mix(vec3(.33, .115, .045), vec3(.53, .225, .095), mottling);
      rust = mix(rust, vec3(.225, .078, .035), back * .5);
      diffuseColor.rgb = mix(coat, rust, ginger);
      float ivory = smoothstep(.6, .88, min(coat.r, min(coat.g, coat.b)));
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.83, .74, .59), ivory * .4);
      float fibres = sin(p.z * 6.8 + coatNoise(p * vec3(.7, .3, .15)) * 10. + p.y * 2.1);
      float grain = coatNoise(p * vec3(2.8, 1.8, .45));
      diffuseColor.rgb *= 1. + (grain - .5) * .105 + fibres * .012;
    `);
  };
  material.customProgramCacheKey = () => 'station-fox-illustrated-coat-v1';
  material.needsUpdate = true;
}

function makeNeckerchief(model: THREE.Group) {
  const neck = model.getObjectByName('b_Neck_04');
  if (!neck) return;
  const scarf = new THREE.Group();
  scarf.name = 'fox-berry-neckerchief';
  const cloth = new THREE.MeshStandardMaterial({ color: '#873d47', roughness: .98 });
  const seam = new THREE.MeshStandardMaterial({ color: '#c68a73', roughness: 1 });
  const collar = new THREE.Mesh(new THREE.TorusGeometry(12, 1.35, 10, 48), cloth);
  collar.position.set(0, 53, 25.5);
  collar.scale.set(.85, 1.15, 2.2);
  collar.rotation.x = -.43;
  scarf.add(collar);

  const shape = new THREE.Shape();
  shape.moveTo(-8.6, 0);
  shape.quadraticCurveTo(0, -2.1, 8.6, 0);
  shape.quadraticCurveTo(7.5, -7.5, .8, -16.5);
  shape.quadraticCurveTo(-5.9, -10.4, -8.6, 0);
  const flap = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, {
    depth: .6, bevelEnabled: true, bevelThickness: .25, bevelSize: .3, bevelSegments: 2, curveSegments: 12,
  }), cloth);
  flap.position.set(0, 44, 33.8);
  flap.rotation.x = -.13;
  scarf.add(flap);
  const edge = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-7.7, -.8, 1), new THREE.Vector3(-5.1, -8.6, 1),
    new THREE.Vector3(.8, -15.2, 1), new THREE.Vector3(6.4, -7.6, 1),
    new THREE.Vector3(7.8, -.9, 1),
  ]);
  flap.add(new THREE.Mesh(new THREE.TubeGeometry(edge, 38, .18, 5, false), seam));
  const knot = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 8), cloth);
  knot.position.set(-10.5, 53, 26);
  knot.scale.set(2.2, 1.7, 1.5);
  scarf.add(knot);

  // Bind model-space cloth to the authored neck without inheriting a second
  // scale. It follows survey, walking, running and head movements naturally.
  model.updateMatrixWorld(true);
  scarf.applyMatrix4(new THREE.Matrix4().copy(neck.matrixWorld).invert().multiply(model.matrixWorld));
  neck.add(scarf);
}

function makeFace(model: THREE.Group) {
  const head = model.getObjectByName('b_Head_05');
  if (!head) return;
  const face = new THREE.Group();
  face.name = 'fox-eyes-and-nose';
  const ink = new THREE.MeshStandardMaterial({ color: '#241d1b', roughness: .38 });
  const catchlight = new THREE.MeshStandardMaterial({ color: '#fff1d4', roughness: .35 });
  const sphere = new THREE.SphereGeometry(1, 16, 12);
  for (const side of [-1, 1]) {
    const eye = new THREE.Mesh(sphere, ink);
    eye.position.set(side * 9.95, 61, 50.2);
    eye.scale.set(.7, 1.15, 1.65);
    eye.rotation.z = side * -.18;
    face.add(eye);
    const glint = new THREE.Mesh(sphere, catchlight);
    glint.position.set(side * 10.52, 61.45, 50.65);
    glint.scale.set(.2, .28, .28);
    face.add(glint);
  }
  const nose = new THREE.Mesh(sphere, ink);
  nose.position.set(0, 55.1, 65.2);
  nose.scale.set(1.8, 1.15, 1.15);
  face.add(nose);
  model.updateMatrixWorld(true);
  face.applyMatrix4(new THREE.Matrix4().copy(head.matrixWorld).invert().multiply(model.matrixWorld));
  head.add(face);
}

/** The authored skeleton faces +Z, matching the world's movement heading. */
export async function createFox() {
  const asset = await new GLTFLoader().loadAsync(foxUrl);
  const group = new THREE.Group();
  group.name = "windborne-fox";
  const model = asset.scene;
  model.scale.setScalar(.014);
  group.add(model);
  model.traverse((object) => {
    if (!(object instanceof THREE.SkinnedMesh)) return;
    softenCoatNormals(object.geometry);
    const coatMaterials = Array.isArray(object.material) ? object.material : [object.material];
    for (const material of coatMaterials) {
      if (material instanceof THREE.MeshStandardMaterial) shadeCoat(material);
    }
  });
  makeNeckerchief(model);
  makeFace(model);

  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  const skeletons = new Set<THREE.Skeleton>();
  model.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    object.castShadow = true;
    object.receiveShadow = true;
    // Animated ears and tail extend beyond the unposed mesh's cached bounds.
    object.frustumCulled = false;
    geometries.add(object.geometry);
    if (object instanceof THREE.SkinnedMesh) skeletons.add(object.skeleton);
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
      materials.add(material);
      for (const value of Object.values(material)) {
        if (value instanceof THREE.Texture) textures.add(value);
      }
    }
  });

  const mixer = new THREE.AnimationMixer(model);
  const action = (name: string) => {
    const clip = THREE.AnimationClip.findByName(asset.animations, name);
    if (!clip) throw new Error(`Fox animation is missing: ${name}`);
    return mixer.clipAction(clip).setEffectiveWeight(0).play();
  };
  const idle = action("Survey");
  const walk = action("Walk");
  const run = action("Run");
  idle.setEffectiveWeight(1);
  // These clips have a few centimetres of below-zero toe motion. Each lift
  // follows the blended animation so the standing fox still meets the ground.
  const footLift = { idle: .002, walk: .029, run: .052 };
  model.position.y = footLift.idle;
  let walkWeight = 0;
  let runWeight = 0;

  return {
    group,
    update(dt: number, _time: number, state: FoxState) {
      const step = THREE.MathUtils.clamp(dt, 0, .12);
      const speed = Math.max(0, state.speed);
      const moving = THREE.MathUtils.smoothstep(speed, .04, .45);
      const fast = state.swimming ? 0 : THREE.MathUtils.smoothstep(speed, 1.8, 3.7);
      const blend = 1 - Math.exp(-step * 12);
      walkWeight = THREE.MathUtils.lerp(walkWeight, moving * (1 - fast), blend);
      runWeight = THREE.MathUtils.lerp(runWeight, moving * fast, blend);
      const idleWeight = Math.max(0, 1 - walkWeight - runWeight);
      idle.setEffectiveWeight(idleWeight);
      walk.setEffectiveWeight(walkWeight);
      run.setEffectiveWeight(runWeight);
      walk.setEffectiveTimeScale(THREE.MathUtils.clamp(speed / 1.6, .15, 2.6));
      run.setEffectiveTimeScale(THREE.MathUtils.clamp(speed / 4.8, .3, 2.4));
      mixer.update(step);
      model.position.y = idleWeight * footLift.idle + walkWeight * footLift.walk + runWeight * footLift.run;
      group.rotation.y = state.heading;
      model.rotation.x = state.swimming ? THREE.MathUtils.lerp(model.rotation.x, FOX_SWIM_PITCH, blend) : 0;
    },
    dispose() {
      mixer.stopAllAction();
      mixer.uncacheRoot(model);
      for (const geometry of geometries) geometry.dispose();
      for (const material of materials) material.dispose();
      for (const skeleton of skeletons) skeleton.dispose();
      for (const texture of textures) {
        texture.dispose();
        const image = texture.source.data;
        if (typeof ImageBitmap !== "undefined" && image instanceof ImageBitmap) image.close();
      }
      group.removeFromParent();
    },
  };
}
