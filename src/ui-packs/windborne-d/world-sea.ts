import * as THREE from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';
import type { CoastClimate } from './world-climate';
import { MAIN_VIEW_DETAIL_LAYER } from './world-render-quality';

type SeaOptions = { mobile: boolean; reducedMotion: boolean };

function applyPalette(output: THREE.Color, colors: THREE.Color[], daylight: number, twilight: number, overcast: number) {
  output.copy(colors[0]).lerp(colors[1], daylight)
    .lerp(colors[2], twilight * (1 - .7 * overcast))
    .lerp(colors[3], overcast * (.35 + .65 * daylight));
}

// A small, repeatable value-noise texture serves both clouds and ripples. Its
// filtering supplies smooth noise without a costly fragment-shader hash loop.
function createNoiseTexture() {
  const size = 256;
  const pixels = new Uint8Array(size * size * 4);
  let seed = 17321;
  for (let i = 0; i < pixels.length; i += 4) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    pixels[i] = seed >>> 24;
    pixels[i + 1] = seed >>> 16;
    pixels[i + 2] = seed >>> 8;
    pixels[i + 3] = 255;
  }
  const texture = new THREE.DataTexture(pixels, size, size, THREE.RGBAFormat);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

/** A camera-independent sky and a real planar reflection of the whole scene. */
export function createSea(scene: THREE.Scene, renderer: THREE.WebGLRenderer, options: SeaOptions) {
  const root = new THREE.Group();
  root.name = 'windborne-coastal-sky-and-sea';
  scene.add(root);
  const horizon = new THREE.Color('#c4abaf');
  const previousBackground = scene.background;
  const previousFog = scene.fog;
  const background = horizon.clone();
  const fog = new THREE.FogExp2(horizon, .0026);
  scene.background = background;
  scene.fog = fog;
  const noise = createNoiseTexture();
  const zenith = new THREE.Color();
  const twilightColor = new THREE.Color();
  const sunColor = new THREE.Color();
  const cloudShade = new THREE.Color();
  const cloudLight = new THREE.Color();
  const waterColor = new THREE.Color();
  const sunDirection = new THREE.Vector3();
  const sunAzimuth = new THREE.Vector2();
  const moonDirection = new THREE.Vector3();
  const cloudDrift = new THREE.Vector2();
  const windOffset = new THREE.Vector2();
  const gustDirection = new THREE.Vector2();
  const skyExposure = { value: 0.75 };
  const cover = { value: .18 };
  const storm = { value: 0 };
  const twilight = { value: .7 };
  const moonlight = { value: 0 };
  const sunVisibility = { value: 1 };
  const starTransmission = { value: 1 };
  const palettes = {
    zenith: ['#0f1e3f', '#176cb3', '#575a97', '#3d607b'].map(color => new THREE.Color(color)),
    horizon: ['#354e69', '#bcf1f2', '#ffbea0', '#9ebdc6'].map(color => new THREE.Color(color)),
    cloudShade: ['#213554', '#86b9da', '#95799e', '#647e99'].map(color => new THREE.Color(color)),
    cloudLight: ['#465878', '#fffbea', '#ffd3a7', '#ccdae0'].map(color => new THREE.Color(color)),
    sea: ['#0e3044', '#158a94', '#3a687d', '#255b6b'].map(color => new THREE.Color(color)),
  };
  const sunGold = new THREE.Color('#ff9760');
  const sunWhite = new THREE.Color('#fff5d3');
  const rainCloud = new THREE.Color('#4e5867');
  const rainHorizon = new THREE.Color('#6c8090');
  const eveningAura = new THREE.Color('#ffad85');
  const morningAura = new THREE.Color('#ffd3a2');
  const morningBlue = new THREE.Color('#6078a5');
  const eveningRose = new THREE.Color('#cd8695');
  const worldUp = new THREE.Vector3(0, 1, 0);
  let lastWeatherTime: number | undefined;

  const skyMaterial = new THREE.ShaderMaterial({
    name: 'WindborneCoastalSky',
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      noiseMap: { value: noise },
      cloudDrift: { value: cloudDrift },
      zenith: { value: zenith },
      horizon: { value: horizon },
      twilightColor: { value: twilightColor },
      sunColor: { value: sunColor },
      sunDirection: { value: sunDirection },
      sunAzimuth: { value: sunAzimuth },
      moonDirection: { value: moonDirection },
      cloudShade: { value: cloudShade },
      cloudLight: { value: cloudLight },
      daylight: skyExposure,
      cover,
      storm,
      twilight,
      moonlight,
      sunVisibility,
      starTransmission,
    },
    vertexShader: `
      varying vec3 direction;
      void main() {
        direction = position;
        // Removing camera translation keeps the dome at infinity. Writing its
        // depth explicitly also works with the reflection camera's clip plane.
        gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.);
        gl_Position.z = gl_Position.w;
      }
    `,
    fragmentShader: `
      uniform sampler2D noiseMap;
      uniform float daylight, cover, storm, twilight, moonlight, sunVisibility, starTransmission;
      uniform vec2 cloudDrift, sunAzimuth;
      uniform vec3 zenith, horizon, twilightColor, cloudShade, cloudLight;
      uniform vec3 sunDirection, moonDirection, sunColor;
      varying vec3 direction;
      float noise(vec2 p) {
        vec2 cell = floor(p);
        vec2 f = fract(p);
        f = f * f * (3. - 2. * f);
        return texture2D(noiseMap, (cell + f + .5) / 256.).r;
      }
      float fbm(vec2 p) {
        float value = .5 * noise(p);
        p = mat2(.8, -.6, .6, .8) * p * 2.03 + 11.7;
        value += .25 * noise(p);
        p = mat2(.8, -.6, .6, .8) * p * 2.01 + 8.4;
        value += .125 * noise(p);
        p = mat2(.8, -.6, .6, .8) * p * 2.05;
        value += .0625 * noise(p);
        return value;
      }
      void main() {
        vec3 d = normalize(direction);
        float elevation = max(d.y, 0.);
        vec3 color = mix(horizon, zenith, pow(elevation, .23));
        float facingSun = max(dot(d.xz, sunAzimuth), 0.);
        float warmth = pow(facingSun, 4.) * exp(-elevation * 7.) * twilight * (1. - .86 * storm);
        color = mix(color, twilightColor, warmth * .77);

        float sunDistance = length(d - sunDirection);
        float sunEdge = max(.001, fwidth(sunDistance));
        // The low sun is gently enlarged through the haze at the horizon.
        float sunRadius = mix(.008, .013, twilight);
        float sunDisk = 1. - smoothstep(sunRadius - sunEdge, sunRadius + sunEdge, sunDistance);
        float sunHalo = exp(-sunDistance * 17.) * (.25 + .72 * twilight) + exp(-sunDistance * 5.) * twilight * .25;
        color += sunColor * (sunDisk * 4.7 + sunHalo) * sunVisibility * smoothstep(-.016, .012, d.y);

        // A spherical grid lets the night sky remain fixed while the camera pans.
        vec2 starPosition = vec2(atan(d.z, d.x) + 3.14159265, asin(clamp(d.y, -1., 1.))) * 142.;
        vec2 starCell = floor(starPosition);
        vec3 starSeed = texture2D(noiseMap, (starCell + .5) / 256.).rgb;
        vec2 starCenter = mix(vec2(.24), vec2(.76), starSeed.gb);
        float starDistance = length((fract(starPosition) - starCenter) * vec2(max(.7, length(d.xz)), 1.));
        float starRadius = mix(.018, .105, starSeed.g * starSeed.g);
        float starWidth = min(.13, max(.028, fwidth(starPosition.y) * .54));
        float stars = 1. - smoothstep(starRadius, starRadius + starWidth, starDistance);
        stars *= step(.965, starSeed.r) * smoothstep(.06, .32, elevation);
        vec3 starColor = mix(vec3(.58, .74, 1.), vec3(1., .78, .57), starSeed.g * starSeed.g);
        color += starColor * stars * (.075 + .25 * starSeed.b) * pow(1. - daylight, 3.) * (1. - twilight) * (1. - storm) * starTransmission;

        vec3 moonRight = normalize(cross(moonDirection, vec3(0., 1., 0.)));
        vec3 moonUp = normalize(cross(moonRight, moonDirection));
        vec2 moonUV = vec2(dot(d, moonRight), dot(d, moonUp));
        float facingMoon = step(.9, dot(d, moonDirection));
        float moon = 1. - smoothstep(.011, .0125, length(moonUV));
        float relief = texture2D(noiseMap, moonUV * 9. + vec2(.47, .29)).r;
        float disk = moon * (.76 + relief * .18);
        float moonHalo = exp(-dot(moonUV, moonUV) * 1550.) * .064;
        color += vec3(.76, .86, 1.) * (disk * 1.4 + moonHalo) * facingMoon * moonlight * smoothstep(-.018, .018, d.y);

        vec2 p = d.xz / (elevation + .22) * 2.7;
        p -= cloudDrift;
        float body = fbm(p + vec2(9.1, 17.8));
        float detail = fbm(p * 2.4 + vec2(8.5, 1.2));
        float density = body + detail * .16 + .23 * cover;
        float clouds = smoothstep(.59, .68, density);
        clouds *= smoothstep(.002, mix(.08, .025, storm), elevation);
        clouds *= mix(1. - smoothstep(.72, 1., elevation) * .52, 1., storm);
        // Sample toward the light for a soft, sunlit rim and cooler cloud bases.
        float edge = fbm(p + vec2(9.1, 17.8) + sunAzimuth * .17 - d.xz * .14);
        float lit = smoothstep(-.055, .16, body - edge + (detail - .41) * .26);
        float rim = (1. - smoothstep(.62, .71, density)) * daylight * (1. - storm);
        vec3 cloudColor = mix(cloudShade, cloudLight, lit);
        cloudColor = mix(cloudColor, cloudLight * 1.24, rim * .76);
        cloudColor = mix(cloudColor, twilightColor, warmth * (.17 + .25 * smoothstep(.34, .68, edge)));
        color = mix(color, cloudColor, clouds * mix(.94, 1., storm));

        // Long high cirrus give the horizon scale on clear days and at twilight.
        float wisps = fbm(vec2(p.x * .45, p.y * 3.2) + 34.);
        wisps = smoothstep(.58, .79, wisps) * smoothstep(.04, .2, elevation);
        color = mix(color, cloudLight, wisps * .14 * (1. - clouds) * (1. - storm));
        gl_FragColor = vec4(color, 1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 20), skyMaterial);
  sky.name = 'coastal-sky-dome';
  sky.frustumCulled = false;
  // Shade only the pixels left by terrain and sea. The sky stays in the
  // opaque pass, so transparent rain still draws over it.
  sky.renderOrder = 1000;
  root.add(sky);

  const seaGeometry = new THREE.PlaneGeometry(12000, 12000);
  const sea = new Reflector(seaGeometry, {
    textureWidth: 1,
    textureHeight: 1,
    multisample: 0,
    clipBias: .001,
    shader: {
      name: 'WindborneReflectedSea',
      uniforms: {
        tDiffuse: { value: null },
        textureMatrix: { value: new THREE.Matrix4() },
        reflectionTexel: { value: new THREE.Vector2() },
        color: { value: new THREE.Color('#376d73') },
        time: { value: 0 },
        eye: { value: new THREE.Vector3() },
        zenith: { value: zenith },
        horizon: { value: horizon },
        noiseMap: { value: noise },
        sunDirection: { value: sunDirection },
        moonDirection: { value: moonDirection },
        sunColor: { value: sunColor },
        windDirection: { value: gustDirection },
        windOffset: { value: windOffset },
        wind: { value: .2 },
        rain: { value: 0 },
        fogDensity: { value: fog.density },
        sunVisibility,
        moonlight,
        storm,
      },
      vertexShader: `
        uniform mat4 textureMatrix;
        varying vec4 reflectionCoord;
        varying vec3 worldPosition;
        void main() {
          reflectionCoord = textureMatrix * vec4(position, 1.);
          worldPosition = (modelMatrix * vec4(position, 1.)).xyz;
          gl_Position = projectionMatrix * viewMatrix * vec4(worldPosition, 1.);
        }
      `,
      fragmentShader: `
        uniform sampler2D tDiffuse, noiseMap;
        uniform vec2 reflectionTexel, windDirection, windOffset;
        uniform vec3 color, eye, zenith, horizon, sunDirection, moonDirection, sunColor;
        uniform float time, wind, rain, fogDensity, sunVisibility, moonlight, storm;
        varying vec4 reflectionCoord;
        varying vec3 worldPosition;
        vec3 rainRipple(vec2 p, float footprint) {
          vec2 tile = p * 1.65;
          vec3 seed = texture2D(noiseMap, (floor(tile) + .5) / 256.).rgb;
          float life = fract(time * mix(.83, 1.27, seed.r) + seed.g);
          vec2 drop = fract(tile) - mix(vec2(.32), vec2(.68), seed.rg);
          float radius = length(drop);
          float phase = radius - life * mix(.13, .28, seed.r);
          float envelope = (1. - life) * smoothstep(0., .09, life) * step(seed.b, rain);
          float ring = exp(-abs(phase) * 46.) * envelope * (1. - smoothstep(.017, .115, footprint));
          return vec3(drop / max(radius, .005) * sin(phase * 135.) * ring, ring);
        }
        void main() {
          vec2 p = worldPosition.xz;
          vec2 perpendicular = vec2(-windDirection.y, windDirection.x);
          float a = dot(p - windOffset, windDirection * .45 + perpendicular * .18) - time * .38;
          float b = dot(p - windOffset * 1.1, windDirection * .67 - perpendicular * .28) - time * .32;
          float c = dot(p - windOffset * .8, windDirection * .91 + perpendicular * .48) - time * .53;
          // At a grazing angle a single pixel can span several crests. Fade
          // each wave as its projected frequency approaches the Nyquist limit.
          // Broad currents break up parallel bands before the footprint test.
          vec3 current = texture2D(noiseMap, (p - windOffset * .54) * .00094).rgb - .5;
          vec3 phase = vec3(a, b, c) + current * vec3(2.7, 3.5, 4.8);
          vec3 resolved = 1. - smoothstep(vec3(1.), vec3(3.14159), fwidth(phase));
          vec3 waves = cos(phase) * resolved;
          vec2 grain = texture2D(noiseMap, (p - windOffset) * .017).gb - .5;
          vec2 slope = windDirection * (waves.x * .033 + waves.y * .022) + perpendicular * (waves.x * .015 - waves.y * .012);
          slope += vec2(waves.z, sin(phase.z) * resolved.z) * .01 + grain * .027;
          slope *= mix(.56, 2.6, wind);
          vec3 impacts = vec3(0.);
          if (rain > .005) {
            impacts = rainRipple(p, length(fwidth(p)));
            slope += impacts.xy * .091;
          }
          vec3 normal = normalize(vec3(-slope.x, 1., -slope.y));
          vec3 toEye = eye - worldPosition;
          float distanceToEye = length(toEye);
          vec3 view = normalize(toEye);
          float fresnel = pow(1. - max(dot(view, normal), 0.), 4.);
          vec2 distortion = slope * .11 * smoothstep(0., 8., distanceToEye);
          vec2 uv = reflectionCoord.xy / max(.00001, reflectionCoord.w) + distortion;
          vec3 reflected = texture2D(tDiffuse, uv).rgb;
          vec2 tap = reflectionTexel * vec2(.5, 1.);
          reflected += texture2D(tDiffuse, uv + tap).rgb;
          reflected += texture2D(tDiffuse, uv - tap).rgb;
          reflected /= 3.;
          // The old projection still maps this world point into a reused
          // reflection. Where it has no coverage, blend into the current sky.
          float edge = min(min(uv.x, uv.y), 1. - max(uv.x, uv.y));
          if (edge < .024 || reflectionCoord.w <= 0.) {
            float skyHeight = sqrt(max(reflect(-view, normal).y, 0.));
            vec3 sky = mix(horizon, zenith, skyHeight);
            reflected = mix(sky, reflected, smoothstep(0., .024, edge) * step(.00001, reflectionCoord.w));
          }
          vec3 base = color * (.97 + current.r * .16 + waves.x * waves.y * .046);
          vec3 surface = mix(base, reflected, .19 + .48 * fresnel - .13 * storm);
          float flecks = smoothstep(.54, .84, waves.z * .42 + grain.y + current.b * .38);
          surface += horizon * flecks * (.12 + .2 * sunVisibility) * (1. - storm);
          float sunFacing = max(dot(normalize(view + sunDirection + vec3(0., .0001, 0.)), normal), 0.);
          float sunGlint = pow(sunFacing, mix(250., 110., wind));
          float sunPath = pow(sunFacing, mix(54., 34., wind));
          surface += sunColor * (sunGlint * .82 + sunPath * .17) * sunVisibility;
          float moonGlint = pow(max(dot(normalize(view + moonDirection + vec3(0., .0001, 0.)), normal), 0.), 164.);
          surface += vec3(.57, .70, .95) * moonGlint * moonlight * .18;
          surface += mix(color, horizon, .7) * impacts.z * (.09 + .12 * storm);
          if (wind > .39) {
            vec2 streakPosition = p - windOffset * 1.9;
            vec2 streakUV = vec2(dot(streakPosition, windDirection) * .009, dot(streakPosition, perpendicular) * .043);
            float streak = smoothstep(.55, .77, texture2D(noiseMap, streakUV).g);
            float crest = pow(max(0., sin(phase.x)), 5.) * resolved.x;
            surface += mix(horizon, vec3(.7, .82, .82), .14) * streak * crest * smoothstep(.39, .9, wind) * .17;
          }
          float haze = 1. - exp(-pow(distanceToEye * fogDensity, 2.));
          surface = mix(surface, horizon, haze);
          gl_FragColor = vec4(surface, 1.);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    },
    color: '#376d73',
  });
  sea.name = 'reflecting-tidal-sea';
  sea.rotation.x = -Math.PI / 2;
  sea.position.y = -.025;
  sea.frustumCulled = false;
  // Let the depth buffer reject water behind the quay and pier.
  sea.renderOrder = 900;
  const seaMaterial = sea.material as THREE.ShaderMaterial;
  // Reflector clones its inputs. Share the atmospheric uniforms with the sky
  // and release the unused texture clone so the noise retains one owner.
  (seaMaterial.uniforms.noiseMap.value as THREE.Texture).dispose();
  Object.assign(seaMaterial.uniforms, {
    noiseMap: { value: noise },
    color: { value: waterColor },
    zenith: { value: zenith },
    horizon: { value: horizon },
    sunDirection: { value: sunDirection },
    moonDirection: { value: moonDirection },
    sunColor: { value: sunColor },
    windDirection: { value: gustDirection },
    windOffset: { value: windOffset },
    sunVisibility,
    moonlight,
    storm,
  });
  root.add(sea);
  const capture = sea.onBeforeRender.bind(sea);
  const capturedView = new THREE.Matrix4();
  const capturedProjection = new THREE.Matrix4();
  const capturedPosition = new THREE.Vector3();
  const capturedDirection = new THREE.Vector3();
  const viewPosition = new THREE.Vector3();
  const viewDirection = new THREE.Vector3();
  const turnLimit = Math.cos(THREE.MathUtils.degToRad(5));
  let atWaterline = false;
  let skippedSinceCapture = false;
  let lastCapture = -Infinity;
  sea.onBeforeRender = (...args) => {
    const camera = args[2];
    const now = performance.now();
    const elapsed = now - lastCapture;
    viewPosition.setFromMatrixPosition(camera.matrixWorld);
    viewDirection.setFromMatrixColumn(camera.matrixWorld, 2);
    // Keep the captured texture and its projection matrix together. On land,
    // reuse one frame even when a slow device can't meet the ideal cadence.
    // A close swimmer needs its current pose in the reflection every frame.
    if (!atWaterline && capturedProjection.equals(camera.projectionMatrix)) {
      const still = capturedView.equals(camera.matrixWorld);
      const smallMotion = capturedPosition.distanceToSquared(viewPosition) < .75 ** 2 && capturedDirection.dot(viewDirection) > turnLimit;
      if ((still && elapsed < 100) || (!still && smallMotion && elapsed < 240 && (!skippedSinceCapture || elapsed < 28))) {
        skippedSinceCapture = true;
        return;
      }
    }
    // Starlight scatters in the rough surface. Preserve clouds and the moon in
    // the reflection without making the small stars read like particles in water.
    starTransmission.value = .07;
    skyMaterial.uniformsNeedUpdate = true;
    // The outer pass already updated every object in this scene. Reflector
    // updates its own camera, so another scene-wide matrix walk is redundant.
    const updateWorldMatrices = scene.matrixWorldAutoUpdate;
    scene.matrixWorldAutoUpdate = false;
    const reflectionCamera = sea.getReflectionCamera(camera);
    reflectionCamera.layers.mask = camera.layers.mask;
    reflectionCamera.layers.disable(MAIN_VIEW_DETAIL_LAYER);
    try {
      capture(...args);
    } finally {
      scene.matrixWorldAutoUpdate = updateWorldMatrices;
      starTransmission.value = 1;
      skyMaterial.uniformsNeedUpdate = true;
    }
    capturedView.copy(camera.matrixWorld);
    capturedProjection.copy(camera.projectionMatrix);
    capturedPosition.copy(viewPosition);
    capturedDirection.copy(viewDirection);
    skippedSinceCapture = false;
    lastCapture = now;
  };
  const reflectionLimit = Math.min(renderer.capabilities.maxTextureSize, options.mobile ? 768 : 1100);

  return {
    resize(width: number, height: number) {
      // The water shader softens reflection detail through the ripple normals.
      // Keep that secondary texture smaller than the sharp main view.
      const scale = Math.min(options.mobile ? .38 : .42, reflectionLimit / Math.max(width, height));
      const w = Math.max(1, Math.round(width * scale));
      const h = Math.max(1, Math.round(height * scale));
      sea.getRenderTarget().setSize(w, h);
      seaMaterial.uniforms.reflectionTexel.value.set(1 / w, 1 / h);
      lastCapture = -Infinity;
    },
    update(time: number, player: THREE.Vector3, climate: CoastClimate) {
      atWaterline = player.y <= 0;
      const { daylight, cloud, rain, snow, wind, frost, windX, windZ, sunX, sunY, sunZ } = climate;
      const lapse = lastWeatherTime === undefined ? 0 : Math.max(0, Math.min(.12, time - lastWeatherTime));
      lastWeatherTime = time;
      const overcast = Math.max(rain * .87, snow * .69, THREE.MathUtils.smoothstep(cloud, .48, 1.) * .86);
      const twilightAmount = climate.twilight;
      const morning = THREE.MathUtils.smoothstep(sunX, -.2, .2);
      skyExposure.value = daylight;
      cover.value = Math.max(cloud, overcast * .85);
      storm.value = overcast;
      twilight.value = twilightAmount;
      sunDirection.set(sunX, sunY, sunZ).normalize();
      if (Math.hypot(sunX, sunZ) > .001) sunAzimuth.set(sunX, sunZ).normalize();
      moonDirection.copy(sunDirection).negate().applyAxisAngle(worldUp, -.19);
      moonDirection.y += .12;
      moonDirection.normalize();
      sunVisibility.value = THREE.MathUtils.smoothstep(sunY, -.026, .02) * (1 - .98 * overcast);
      moonlight.value = THREE.MathUtils.smoothstep(moonDirection.y, -.025, .05) * (1 - daylight) ** 2 * (1 - overcast * .9);
      sunColor.copy(sunGold).lerp(sunWhite, THREE.MathUtils.smoothstep(sunY, .032, .42));
      twilightColor.copy(eveningAura).lerp(morningAura, morning);

      applyPalette(zenith, palettes.zenith, daylight, twilightAmount, overcast);
      applyPalette(horizon, palettes.horizon, daylight, twilightAmount, overcast);
      applyPalette(cloudShade, palettes.cloudShade, daylight, twilightAmount, overcast);
      applyPalette(cloudLight, palettes.cloudLight, daylight, twilightAmount, overcast);
      applyPalette(waterColor, palettes.sea, daylight, twilightAmount, overcast);
      const clearTwilight = twilightAmount * (1 - overcast);
      zenith.lerp(morningBlue, clearTwilight * morning * .52);
      horizon.lerp(eveningRose, clearTwilight * (1 - morning) * .33);
      cloudLight.lerp(eveningRose, clearTwilight * (1 - morning) * .37);
      const rainlight = rain * daylight;
      horizon.lerp(rainHorizon, rainlight * .67);
      zenith.lerp(rainCloud, rainlight * .59);
      cloudLight.lerp(rainCloud, rainlight * .63);
      background.copy(horizon);
      fog.color.copy(horizon);
      fog.density = .0022 + cloud * .00065 + rain * .0073 + snow * .0064 + frost * .0019;
      seaMaterial.uniforms.fogDensity.value = fog.density;
      seaMaterial.uniforms.wind.value = wind;
      seaMaterial.uniforms.rain.value = rain;
      seaMaterial.uniforms.time.value = options.reducedMotion ? 0 : time;
      gustDirection.set(windX, windZ);
      if (!options.reducedMotion) {
        cloudDrift.addScaledVector(gustDirection, lapse * (.012 + wind * .049));
        windOffset.addScaledVector(gustDirection, lapse * (.035 + wind * .32));
      }
      if (Math.abs(sea.position.x - player.x) > 1000 || Math.abs(sea.position.z - player.z) > 1000) {
        sea.position.x = player.x; sea.position.z = player.z;
        lastCapture = -Infinity;
      }
    },
    beforeRender(camera: THREE.Camera) {
      seaMaterial.uniforms.eye.value.setFromMatrixPosition(camera.matrixWorld);
    },
    dispose() {
      sea.dispose();
      seaGeometry.dispose();
      sky.geometry.dispose();
      skyMaterial.dispose();
      noise.dispose();
      root.removeFromParent();
      if (scene.background === background) scene.background = previousBackground;
      if (scene.fog === fog) scene.fog = previousFog;
    },
  };
}
