import * as THREE from 'three';
import { hash2 } from './terrain.mjs';
import type { CoastClimate } from './world-climate';
import { MAIN_VIEW_DETAIL_LAYER } from './world-render-quality';

const surfaceSize = 56;
const surfaceSpan = 84;
const surfaceStep = surfaceSpan / surfaceSize;
const dryFrost = new THREE.Color('#dce9ec');
const settledSnow = new THREE.Color('#e6eff0');

// The waiting shelter's authored roof isn't solid in the movement solver.
// Its overhang still intercepts rain and keeps the deck immediately under it dry.
const skyExposure = `
  uniform sampler2D coastSurfaces;
  uniform vec2 coastSurfaceOrigin;
  float coastSurfaceHeight(vec2 point) {
    vec2 uv = (point - coastSurfaceOrigin) / ${surfaceSpan}.;
    float height = texture2D(coastSurfaces, clamp(uv, 0., 1.)).r;
    float inRange = step(0., min(uv.x, uv.y)) * step(max(uv.x, uv.y), 1.);
    vec2 shelter = abs(point - vec2(49., 48.));
    float onShelter = step(shelter.x, 3.78) * step(shelter.y, 3.05);
    float roofSlope = min(1., shelter.x / 3.78);
    float roof = 5.21 - 1.02 * roofSlope - .12 * sin(roofSlope * 3.14159) + .13 * pow(roofSlope, 5.);
    return max(height * inRange, roof * onShelter);
  }
`;

const grainShader = `
  float coastHash(vec2 cell) {
    vec3 p3 = fract(vec3(cell.xyx) * .1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }
  float coastGrain(vec2 point) {
    vec2 cell = floor(point);
    vec2 f = fract(point);
    f = f * f * (3. - 2. * f);
    return mix(mix(coastHash(cell), coastHash(cell + vec2(1., 0.)), f.x),
               mix(coastHash(cell + vec2(0., 1.)), coastHash(cell + 1.), f.x), f.y);
  }
`;

type SurfaceUniforms = {
  coastSurfaces: { value: THREE.DataTexture };
  coastSurfaceOrigin: { value: THREE.Vector2 };
  coastCover: { value: THREE.Vector3 };
  coastFlex: { value: THREE.Vector4 };
  coastFeet: { value: THREE.Vector3 };
  coastForward: { value: THREE.Vector2 };
};

function weatherWorldMaterials(root: THREE.Group, uniforms: SurfaceUniforms) {
  const restored = new Map<THREE.MeshStandardMaterial, { compile: THREE.Material['onBeforeCompile']; cacheKey: THREE.Material['customProgramCacheKey'] }>();
  root.traverse((object) => {
    if (!(object instanceof THREE.Mesh) || !object.layers.isEnabled(0)) return;
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
      if (!(material instanceof THREE.MeshStandardMaterial) || restored.has(material) || material.transparent
          || /glass|interiors|alpha|outline/i.test(material.name)) continue;
      const compile = material.onBeforeCompile;
      const cacheKey = material.customProgramCacheKey;
      const baseKey = cacheKey.call(material);
      const movingFoliage = object.geometry.hasAttribute('windWeight');
      restored.set(material, { compile, cacheKey });
      material.customProgramCacheKey = () => `${baseKey}:windborne-surface-weather:${movingFoliage}`;
      material.onBeforeCompile = function (shader, renderer) {
        compile.call(this, shader, renderer);
        Object.assign(shader.uniforms, uniforms, { coastFrostColor: { value: dryFrost }, coastSnowColor: { value: settledSnow } });
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\nvarying vec3 vCoastSurface;')
          .replace('#include <project_vertex>', `
            #include <project_vertex>
            vec4 coastVertex = vec4(transformed, 1.);
            #ifdef USE_BATCHING
              coastVertex = batchingMatrix * coastVertex;
            #endif
            #ifdef USE_INSTANCING
              coastVertex = instanceMatrix * coastVertex;
            #endif
            vCoastSurface = (modelMatrix * coastVertex).xyz;
          `);
        if (movingFoliage) {
          shader.vertexShader = shader.vertexShader
            .replace('#include <common>', '#include <common>\nattribute float windWeight;\nuniform vec4 coastFlex;')
            .replace('#include <begin_vertex>', `
              #include <begin_vertex>
              float windPhase = dot(position.xz, coastFlex.xy * .16) + position.y * .077;
              float sway = sin(coastFlex.w * 2.7 - windPhase) * .21 + sin(coastFlex.w * 1.44 + windPhase * .63) * .14;
              transformed.xz += coastFlex.xy * windWeight * coastFlex.z * (.18 + sway);
            `);
        }
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', `
            #include <common>
            varying vec3 vCoastSurface;
            uniform vec3 coastCover, coastFrostColor, coastSnowColor;
            uniform vec3 coastFeet;
            uniform vec2 coastForward;
            ${skyExposure}
            ${grainShader}
          `)
          .replace('#include <normal_fragment_maps>', `
            #include <normal_fragment_maps>
            if (max(coastCover.x, max(coastCover.y, coastCover.z)) > .003) {
              float up = transformDirectionByInverseViewMatrix(normal, viewMatrix).y;
              float settling = smoothstep(.18, .86, up);
              vec2 surface = vCoastSurface.xz;
              float underCover = smoothstep(.5, 1.65, coastSurfaceHeight(surface) - vCoastSurface.y);
              float wet = coastCover.x * (1. - underCover * .85);
              float mottling = coastGrain(surface * 1.55) * .64 + coastGrain(surface * .23) * .36;
              float puddle = smoothstep(.44, .72, mottling) * settling * wet;
              diffuseColor.rgb *= 1. - wet * (.12 + .16 * settling) - puddle * .15;
              roughnessFactor = max(.13, roughnessFactor * (1. - wet * .27 - puddle * .43));
              float frost = coastCover.y * (1. - underCover * .62);
              float snow = coastCover.z * (1. - underCover * .94);
              if (max(frost, snow) > .003) {
                float detail = coastGrain(surface * 8.1 + vCoastSurface.y * 2.7);
                float resolved = 1. - smoothstep(.04, .16, length(fwidth(surface)));
                float frostPattern = smoothstep(.34, .64, mottling + (detail - .5) * .21 * resolved);
                float crystals = frost * settling * (.13 + .45 * frostPattern);
                float drift = snow * smoothstep(.15, .83, up + (mottling - .5) * .32) * (.7 + .30 * frostPattern);
                diffuseColor.rgb = mix(diffuseColor.rgb, coastFrostColor, crystals);
                diffuseColor.rgb = mix(diffuseColor.rgb, coastSnowColor, drift);
                roughnessFactor = mix(roughnessFactor, .81, max(crystals, drift));
              }
            }
          `)
          .replace('#include <aomap_fragment>', `
            #include <aomap_fragment>
            // Soft ambient contact on the actual receiving surface. Keep the
            // directional shadow and emissive lights independent of this term.
            vec3 relative = vCoastSurface - coastFeet;
            if (dot(relative, relative) < 4.) {
              float up = transformDirectionByInverseViewMatrix(normal, viewMatrix).y;
              float lift = smoothstep(.02, 1.45, -relative.y);
              float receiver = smoothstep(.3, .88, up) * (1. - smoothstep(.03, .24, relative.y));
              vec2 local = vec2(dot(relative.xz, vec2(coastForward.y, -coastForward.x)),
                                dot(relative.xz, coastForward) + .055);
              local.y *= .72;
              float radius2 = dot(local, local);
              float belly = .54 * exp2(-radius2 * (4.8 - lift * 1.3));
              float contact = .31 * exp2(-radius2 * 12. - abs(relative.y) * 7.);
              float occlusion = receiver * (1. - lift) * (belly + contact);
              reflectedLight.indirectDiffuse *= 1. - occlusion;
              reflectedLight.indirectSpecular *= 1. - occlusion * .75;
            }
          `);
      };
      material.needsUpdate = true;
    }
  });
  return () => {
    for (const [material, { compile, cacheKey }] of restored) {
      material.onBeforeCompile = compile;
      material.customProgramCacheKey = cacheKey;
      material.needsUpdate = true;
    }
  };
}

const weatherParticlesVertex = `
  attribute vec4 aSeed;
  uniform vec3 origin, drift;
  uniform vec2 breeze;
  uniform float elapsed, intensity, daylight;
  varying vec2 shape;
  varying float alpha, variant;
  ${skyExposure}
  #include <fog_pars_vertex>
  void main() {
    shape = position.xy * 2.;
    variant = aSeed.w;
    const float span = 58.;
    const float ceiling = 28.;
    vec2 offset = aSeed.xz * span + drift.xz;
    float y = mod(aSeed.y * ceiling - elapsed * mix(.79, 1.26, aSeed.w) - origin.y + 5., ceiling) - 5.;
    #ifdef SNOW
      offset += vec2(sin(elapsed * 1.7 + variant * 27.), cos(elapsed * 1.2 + variant * 31.)) * .49;
    #endif
    #ifdef WIND
      y += sin(elapsed * .73 + aSeed.z * 19.) * 1.12;
    #endif
    vec2 field = mod(offset - origin.xz + span / 2., span) - span / 2.;
    vec3 world = vec3(origin.x + field.x, origin.y + y, origin.z + field.y);
    vec4 mvPosition = viewMatrix * vec4(world, 1.);
    float distance = length(mvPosition.xyz);
    float surface = coastSurfaceHeight(world.xz);
    float population = fract(dot(aSeed, vec4(.613, .197, 3.71, 2.28))) * .82;
    float amount = smoothstep(population, population + .18, intensity);
    alpha = amount * smoothstep(1.3, 4.1, distance) * (1. - smoothstep(20., 35., max(abs(field.x), abs(field.y))));
    alpha *= smoothstep(.04, .49, world.y - surface) * (1. - smoothstep(15., 22., y));

    #ifdef RAIN
      vec3 flow = mat3(viewMatrix) * vec3(breeze.x, -16., breeze.y);
      vec2 axis = normalize(flow.xy + vec2(0., -.0001));
      float width = mix(.013, .028, variant);
      float streak = mix(.35, .99, variant);
      mvPosition.xy += axis * position.y * streak + vec2(-axis.y, axis.x) * position.x * width;
    #elif defined(SNOW)
      float angle = variant * 32. + elapsed * mix(.7, 1.35, variant);
      float size = mix(.038, .143, variant * variant);
      mat2 turn = mat2(cos(angle), sin(angle), -sin(angle), cos(angle));
      mvPosition.xy += turn * (position.xy * vec2(size, size * (.7 + .3 * sin(angle))));
    #else
      vec3 flow = mat3(viewMatrix) * vec3(breeze.x, .5, breeze.y);
      vec2 axis = normalize(flow.xy + vec2(0., -.0001));
      mvPosition.xy += axis * position.x * mix(.056, .24, variant) + vec2(-axis.y, axis.x) * position.y * .047;
      alpha *= (1. - smoothstep(1.5, 7., world.y - surface)) * (.4 + .6 * sin(elapsed + variant * 19.) * sin(elapsed + variant * 19.));
    #endif
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`;

const weatherParticlesFragment = `
  uniform float daylight;
  varying vec2 shape;
  varying float alpha, variant;
  #include <fog_pars_fragment>
  void main() {
    float opacity;
    vec3 pigment;
    #ifdef RAIN
      opacity = (1. - smoothstep(.16, 1., abs(shape.x))) * smoothstep(-1., .04, shape.y) *
                (1. - smoothstep(.50, 1., shape.y)) * mix(.29, .62, variant);
      pigment = mix(vec3(.32, .45, .64), vec3(.57, .67, .75), daylight);
    #elif defined(SNOW)
      float outline = length(shape);
      float angle = atan(shape.y, shape.x);
      opacity = (1. - smoothstep(.24, .76 + .17 * cos(angle * 6.), outline)) * mix(.63, .94, variant);
      pigment = mix(vec3(.49, .61, .75), vec3(.95, .97, .96), daylight);
    #else
      opacity = (1. - smoothstep(.16, 1., dot(shape, shape))) * mix(.34, .56, variant);
      pigment = mix(vec3(.35, .31, .24), vec3(.66, .54, .32), daylight);
    #endif
    if (opacity * alpha < .012) discard;
    gl_FragColor = vec4(pigment, opacity * alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }
`;

function createParticles(kind: 'RAIN' | 'SNOW' | 'WIND', count: number, offset: number, surfaces: SurfaceUniforms) {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-.5, -.5, 0, .5, -.5, 0, .5, .5, 0, -.5, .5, 0], 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  const seeds = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    for (let j = 0; j < 4; j++) seeds[i * 4 + j] = hash2(i + offset, j * 17 + 8);
  }
  geometry.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 4));
  geometry.instanceCount = count;
  const uniforms = {
    ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
    coastSurfaces: surfaces.coastSurfaces, coastSurfaceOrigin: surfaces.coastSurfaceOrigin,
    origin: { value: new THREE.Vector3() }, drift: { value: new THREE.Vector3() },
    elapsed: { value: 0 }, intensity: { value: 0 }, daylight: { value: 1 }, breeze: { value: new THREE.Vector2() },
  };
  const material = new THREE.ShaderMaterial({
    name: `Windborne${kind}`, uniforms, defines: { [kind]: 1 }, transparent: true,
    depthWrite: false, fog: true, vertexShader: weatherParticlesVertex, fragmentShader: weatherParticlesFragment,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = `coastal-${kind.toLowerCase()}`;
  // Small, short-lived particles contribute little to the blurred sea
  // reflection. Keep their full pass for the main view.
  mesh.layers.set(MAIN_VIEW_DETAIL_LAYER);
  mesh.visible = false;
  mesh.frustumCulled = false;
  mesh.renderOrder = 4;
  return { mesh, uniforms, dispose() { geometry.dispose(); material.dispose(); } };
}

/** The cloth follows the same wind as the rain, open water and drifting cloud. */
function createWindsock() {
  const group = new THREE.Group();
  group.name = 'pier-windsock';
  // Fasten the base to the northeast cedar post below the shelter's zinc roof.
  group.position.set(52.2, 4.38, 45.7);
  const poleGeometry = new THREE.CylinderGeometry(.035, .043, 1.34, 12);
  const metal = new THREE.MeshStandardMaterial({ color: '#5b6565', metalness: .55, roughness: .68 });
  const pole = new THREE.Mesh(poleGeometry, metal);
  pole.position.y = .62;
  const rimGeometry = new THREE.TorusGeometry(.19, .014, 6, 20);
  rimGeometry.rotateY(Math.PI / 2);
  const rim = new THREE.Mesh(rimGeometry, metal);
  rim.position.x = .145;
  const armGeometry = new THREE.CylinderGeometry(.018, .018, .175, 8);
  armGeometry.rotateZ(-Math.PI / 2);
  const arm = new THREE.Mesh(armGeometry, metal);
  arm.position.set(.074, .185, 0);
  const clothPivot = new THREE.Group();
  clothPivot.position.y = 1.07;
  clothPivot.add(rim, arm);
  group.add(pole, clothPivot);
  const stripes = ['#a55344', '#d3ba96', '#ad5d47', '#d7bd99', '#ad5d47'];
  const sides = 14;
  const positions = new Float32Array(stripes.length * 2 * (sides + 1) * 3);
  const colors = new Float32Array(positions.length);
  const indices: number[] = [];
  for (let band = 0; band < stripes.length; band++) {
    const pigment = new THREE.Color(stripes[band]);
    const first = band * 2 * (sides + 1);
    for (let side = 0; side <= sides; side++) {
      const a = first + side;
      const b = a + sides + 1;
      pigment.toArray(colors, a * 3); pigment.toArray(colors, b * 3);
      if (side < sides) indices.push(a, a + 1, b, b, a + 1, b + 1);
    }
  }
  const clothGeometry = new THREE.BufferGeometry();
  const vertices = new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage);
  clothGeometry.setAttribute('position', vertices);
  clothGeometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  clothGeometry.setIndex(indices);
  const clothMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .88, side: THREE.DoubleSide });
  const cloth = new THREE.Mesh(clothGeometry, clothMaterial);
  cloth.frustumCulled = false;
  clothPivot.add(cloth);
  return {
    group,
    update(elapsed: number, x: number, z: number, wind: number) {
      clothPivot.rotation.y = Math.atan2(-z, x);
      const gust = Math.sin(elapsed * 2.45) * .08 * wind;
      const lift = .23 + wind * .72 + gust;
      for (let band = 0; band < stripes.length; band++) {
        for (let end = 0; end < 2; end++) {
          const t = (band + end) / stripes.length;
          const ring = (2 * band + end) * (sides + 1);
          const radius = .19 * (1 - t * .67);
          const hang = -(1 - lift) * t ** 1.4;
          const flutter = Math.sin(elapsed * 4.4 - t * 8.5) * t * wind * .075;
          for (let i = 0; i <= sides; i++) {
            const angle = i / sides * Math.PI * 2;
            vertices.setXYZ(ring + i, .145 + t * (lift * .94 + .20) + Math.sin(angle) * radius * (1 - lift) * t,
              hang + radius * Math.sin(angle), Math.cos(angle) * radius + flutter);
          }
        }
      }
      vertices.needsUpdate = true;
      clothGeometry.computeVertexNormals();
    },
    dispose() {
      group.removeFromParent();
      poleGeometry.dispose(); rimGeometry.dispose(); armGeometry.dispose(); clothGeometry.dispose(); clothMaterial.dispose(); metal.dispose();
    },
  };
}

export function createStationWeather(
  root: THREE.Group,
  options: { mobile: boolean; reducedMotion: boolean },
  ground: (x: number, z: number) => number,
) {
  const surfaceHeights = new Float32Array(surfaceSize * surfaceSize);
  const previousSurfaces = new Float32Array(surfaceHeights.length);
  const surfaceMap = new THREE.DataTexture(surfaceHeights, surfaceSize, surfaceSize, THREE.RedFormat, THREE.FloatType);
  const uniforms = {
    coastSurfaces: { value: surfaceMap },
    coastSurfaceOrigin: { value: new THREE.Vector2(Infinity, Infinity) },
    coastCover: { value: new THREE.Vector3() },
    coastFlex: { value: new THREE.Vector4() },
    coastFeet: { value: new THREE.Vector3() },
    coastForward: { value: new THREE.Vector2() },
  };
  const resetMaterials = weatherWorldMaterials(root, uniforms);
  const rain = createParticles('RAIN', options.mobile ? 1800 : 3500, 0, uniforms);
  const snow = createParticles('SNOW', options.mobile ? 1100 : 2140, 3900, uniforms);
  const leaves = createParticles('WIND', options.mobile ? 240 : 465, 6150, uniforms);
  const windsock = createWindsock();
  root.add(rain.mesh, snow.mesh, leaves.mesh, windsock.group);
  const origin = new THREE.Vector3();
  const velocity = new THREE.Vector2();
  let elapsed = 0;
  let snowCover = 0;

  function updateSurfaces(x: number, z: number) {
    const start = uniforms.coastSurfaceOrigin.value;
    const left = Math.floor(x / 9) * 9 - surfaceSpan / 2;
    const near = Math.floor(z / 9) * 9 - surfaceSpan / 2;
    if (left === start.x && near === start.y) return;
    const shiftX = (left - start.x) / surfaceStep;
    const shiftZ = (near - start.y) / surfaceStep;
    previousSurfaces.set(surfaceHeights);
    start.set(left, near);
    for (let row = 0; row < surfaceSize; row++) {
      for (let column = 0; column < surfaceSize; column++) {
        const previousColumn = column + shiftX;
        const previousRow = row + shiftZ;
        const overlap = previousColumn >= 0 && previousColumn < surfaceSize && previousRow >= 0 && previousRow < surfaceSize;
        surfaceHeights[row * surfaceSize + column] = overlap
          ? previousSurfaces[previousRow * surfaceSize + previousColumn]
          : Math.max(0, ground(left + (column + .5) * surfaceStep, near + (row + .5) * surfaceStep));
      }
    }
    surfaceMap.needsUpdate = true;
  }

  function updateParticles(
    particles: ReturnType<typeof createParticles>, dt: number, strength: number, fall: number, breeze: number, daylight: number,
  ) {
    particles.mesh.visible = strength > .008;
    if (!particles.mesh.visible) return;
    const values = particles.uniforms;
    values.origin.value.copy(origin);
    values.intensity.value = strength;
    values.daylight.value = daylight;
    values.breeze.value.copy(velocity).multiplyScalar(breeze);
    values.elapsed.value += dt * fall;
    values.drift.value.x += values.breeze.value.x * dt;
    values.drift.value.z += values.breeze.value.y * dt;
    // Horizontal advection repeats one full volume, with no jump at the wrap.
    values.drift.value.x %= 58;
    values.drift.value.z %= 58;
  }

  return {
    setContact(feet: THREE.Vector3, heading: number) {
      uniforms.coastFeet.value.copy(feet);
      uniforms.coastForward.value.set(Math.sin(heading), Math.cos(heading));
    },
    update(dt: number, camera: THREE.Camera, climate: CoastClimate) {
      origin.setFromMatrixPosition(camera.matrixWorld);
      const motionDt = options.reducedMotion ? 0 : dt;
      elapsed += motionDt;
      const buildup = climate.snow > snowCover ? .26 : .065;
      snowCover = THREE.MathUtils.damp(snowCover, climate.snow, buildup, dt);
      const windborne = THREE.MathUtils.smoothstep(climate.wind, .52, 1) * (1 - climate.rain * .9) * (1 - climate.snow * .9);
      const gust = Math.sin(elapsed * 1.6) * .10 + Math.sin(elapsed * .49 + 1.2) * .16;
      const force = Math.max(0, climate.wind * (1 + gust));
      velocity.set(climate.windX, climate.windZ).multiplyScalar(.24 + force * 6.5);
      uniforms.coastFlex.value.set(climate.windX, climate.windZ, force, elapsed);
      // The dry-day baseline is below a visible surface film. Keep expensive
      // per-fragment weather grain and shelter sampling for actual wet/icy ground.
      const wetness = THREE.MathUtils.smoothstep(climate.wetness, .06, 1);
      const frost = THREE.MathUtils.smoothstep(climate.frost, .07, 1);
      if (Math.max(climate.rain, climate.snow, windborne, wetness, frost, snowCover) > .003) {
        updateSurfaces(origin.x, origin.z);
      }
      uniforms.coastCover.value.set(wetness, frost, snowCover);
      const density = options.reducedMotion ? .52 : 1;
      updateParticles(rain, motionDt, climate.rain * density, 16.2, 1, climate.daylight);
      updateParticles(snow, motionDt, climate.snow * density, 1.44, .47, climate.daylight);
      updateParticles(leaves, motionDt, windborne * density, .34, 1.5, climate.daylight);
      windsock.update(elapsed, climate.windX, climate.windZ, Math.min(1, force));
    },
    dispose() {
      resetMaterials();
      rain.mesh.removeFromParent(); snow.mesh.removeFromParent(); leaves.mesh.removeFromParent();
      rain.dispose(); snow.dispose(); leaves.dispose(); windsock.dispose(); surfaceMap.dispose();
    },
  };
}
